/** One sitting at the scanner: photos that wait, the one in the hand, and pages on their way to the table. */
import type { Corners, Crop, Look } from '../core/recipe.ts';
import type { Draft } from '../core/session.ts';
import { count } from '../core/words.ts';
import { quartersOf, quarterTurns, turnCrop, usable, WHOLE } from '../engine/flatten.ts';
import type { Size } from '../engine/pdfium.ts';
import type { Remote } from '../engine/rpc.ts';
import type { ScanWorker } from '../engine/scan.worker.ts';
import type { Arrived, From } from '../host/bridge.ts';

export type { Draft };

/** A finished page, with everything it takes to make it again. */
export interface Made {
  photo: Blob;
  corners: Corners;
  look: Look;
  crop: Crop | null;
  pdf: Blob;
  /** Let go once the page is on the table, and the table is stored. */
  draft?: string;
  /** The same for a photo that only the phone has. */
  done?(): void;
}

/** What a sitting needs from the rest of the app. */
export interface Around {
  /** One page is made again. No other photo comes after it. */
  once: boolean;
  /** Pictures of the table are cropped one after the other, each in a sitting of its own. This is where it stands among them. */
  among?: { nth: number; of: number };
  /** How many other pages show the same picture. They change along with it. */
  copies?: number;
  hire(): { remote: Remote<ScanWorker>; close(): void };
  photograph(from: From): Promise<Arrived[]>;
  /** Stores an accepted photo at once, so that it comes back if the browser is closed before its page is made. Calls `stored` when that worked. */
  keep(draft: Omit<Draft, 'id'> & { id?: string }, stored: () => void): string;
  drop(draft: string): void;
  lay(made: Made): Promise<void>;
  say(text: string): void;
  fail(text: string): void;
  /** Takes back what `fail` said, by how it began. */
  fixed(start: string): void;
  /** `on` when nobody called it off, so the next picture may come. */
  end(on: boolean): void;
}

/** What is known of a photo before it is looked at. `turn` is how the page lies on the table. */
interface Before {
  corners?: Corners;
  look?: Look;
  turn?: number;
  /** Quarters that are already in the corners and the crop. */
  turned?: number;
  crop?: Crop | null;
  /** It is only there to be cropped. */
  direct?: boolean;
  /** Nobody has looked for paper in it. */
  unsought?: boolean;
}
interface Waiting {
  name: string;
  refused?: string;
  read(): Promise<Blob>;
  before?: Before;
  /** It was accepted already, and is stored under this name. */
  draft?: string;
  /** This browser could read it before, so it is no unknown kind of photo. */
  known?: boolean;
  /** Tells the phone that it need not keep this photo any longer. */
  done?(): void;
  /** What was said when it could not be read. */
  said?: string;
  /** The photo this one is taken for. It comes back if this one cannot be read. */
  instead?: Waiting;
}
interface Held {
  name: string;
  corners: Corners;
  look: Look;
  /** The part of the flat page to keep. Null is all of it. */
  crop: Crop | null;
  draft?: string;
  done?(): void;
  photo: Blob;
  size: Size;
  /** The photo as the screen shows it. */
  picture: ImageBitmap;
  /** Whether the paper was found beyond doubt. */
  sure: boolean;
  /** Quarters to the right, already in `corners`. Corners can be dragged anywhere, so they do not tell it. */
  turned: number;
}

/** Where the corners start when nothing was found: a little inside, so that they can be seen and grabbed. */
const INSIDE: Corners = [{ x: 0.08, y: 0.08 }, { x: 0.92, y: 0.08 }, { x: 0.92, y: 0.92 }, { x: 0.08, y: 0.92 }];
/** The finished page is made while somebody still looks at it. Then it is on the table as soon as they go on. */
const RESTING = 1200;

const reasonOf = (error: unknown) => (error as { reason?: string } | undefined)?.reason;
const why = (error: unknown) => (error as Error | undefined)?.message || String(error);
/** A browser that knows no HEIC will not know it the next time either. */
const hopeless = ({ name, known }: Waiting) => !known && /\.(heic|heif)$/i.test(name);
const unreadable = (one: Waiting) => (hopeless(one) ? 'this browser cannot read this kind of photo. Save it as a JPEG and choose that.' : 'this could not be read as a photo. If this device was short of memory, it helps to try again.');

export class Sitting {
  /** The next one is first. */
  private waiting = $state.raw<Waiting[]>([]);
  hand = $state.raw<Held | null>(null);
  step = $state<'corners' | 'look' | 'crop'>('corners');
  /** Opened to be cropped, so the frame comes first, and Done there ends it. */
  direct = $state(false);
  /** The flat page. */
  face = $state.raw<ImageBitmap | null>(null);
  /** A photo is being read and its paper looked for. */
  reading = $state(false);
  /** The flat page is being drawn anew. */
  drawing = $state(false);
  /** The last page goes to the table, and then this is over. */
  finishing = $state(false);
  /** Somebody wants to go, with photos that are not on the table yet. */
  leaving = $state(false);
  /** Pages on the table. */
  laid = $state(0);
  private begun = $state(0);
  /** Photos that could not be read. They can be tried again. */
  private aside = $state.raw<Waiting[]>([]);

  /** The photo that is being read. */
  private now: Waiting | null = null;
  /** What was kept before the frame was opened. */
  private before: Crop | null = null;
  /** The picture as it came to be cropped. Without a change there is nothing to make anew. */
  private asItWas = '';
  /** Nobody has looked for paper in it yet. */
  private unsought = false;
  private completed = false;
  private accepted: number;
  private look: Look = 'colour';
  private engine: { remote: Remote<ScanWorker>; close(): void } | null = null;
  /** The photo the engine has. */
  private held: Blob | null = null;
  private line: Promise<unknown> = Promise.resolve();
  private pending: Promise<unknown> = Promise.resolve();
  private asked = 0;
  private round = 0;
  private over = false;
  private rest: ReturnType<typeof setTimeout> | undefined;
  private early: { photo: Blob; key: string; pdf: Promise<Blob> } | null = null;

  /** `already` pages of this scan lie on the table since the last visit. */
  constructor(readonly around: Around, already = 0) {
    this.laid = this.accepted = already;
  }

  get once() {
    return this.around.once;
  }
  /** This photo is the first, second … of those that came together. */
  get nth() {
    return this.around.among?.nth ?? this.begun;
  }
  get of() {
    return this.around.among?.of ?? this.begun + this.waiting.length;
  }
  get more() {
    return this.waiting.length > 0;
  }
  get failed() {
    return this.aside.length;
  }
  /** Photos that are not on the table yet, also those that could not be read. */
  get left() {
    return (this.hand || this.reading ? 1 : 0) + this.waiting.length + this.aside.length;
  }
  get usable() {
    return !!this.hand && usable(this.hand.corners, this.hand.size);
  }

  // Photos

  /** Has to be called right in the press of a button, or no browser opens its camera. */
  async photograph(from: From = 'any'): Promise<void> {
    this.take(await this.around.photograph(from));
  }

  take(files: Arrived[], before?: Before): void {
    this.queue(files.map((file) => ({ name: file.name, refused: file.refused, read: () => file.read(), done: () => file.done?.(), before })));
  }
  /** Photos that were accepted before the browser was closed. */
  resume(drafts: Draft[]): void {
    this.queue(drafts.map(({ id, name, photo, corners, look, crop }) => ({ name, read: async () => photo, before: { corners, look, crop }, draft: id, known: true })));
  }
  /** Photos that could not be read get another chance. */
  again(): void {
    const { aside } = this;
    this.aside = [];
    aside.forEach((one) => this.around.fixed(one.said!));
    this.queue(aside);
  }
  private queue(more: Waiting[]): void {
    if (this.over || !more.length) return;
    if (!this.hand && !this.reading && !this.waiting.length) this.begun = 0;
    this.leaving = false;
    this.waiting = [...this.waiting, ...more];
    void this.bring();
  }

  /** Another photo in place of this one. When the camera is closed again or its photo cannot be read, this one stays. */
  async retake(): Promise<void> {
    const old = this.hand;
    const [file, ...more] = await this.around.photograph('any');
    if (!file || this.over) return;
    let instead: Waiting | undefined;
    if (old && this.hand?.photo === old.photo) {
      instead = this.asWaiting(this.hand);
      this.release();
      this.begun--;
    }
    this.waiting = [{ name: file.name, refused: file.refused, read: () => file.read(), done: () => file.done?.(), instead }, ...more, ...this.waiting];
    void this.bring();
  }
  private asWaiting({ name, photo, corners, look, crop, turned, draft, done }: Held): Waiting {
    return { name, read: async () => photo, before: { corners, look, crop, turned, direct: this.direct }, draft, done, known: true };
  }

  /** Goes on without this photo. */
  skip(): void {
    if (!this.hand) return;
    this.drop(this.hand);
    this.release();
    this.around.say('Photo left out.');
    void this.bring();
  }

  /** Takes the next photo into the hand. */
  private async bring(): Promise<void> {
    const [one, ...rest] = this.waiting;
    if (!one || this.reading || this.hand || this.over) return;
    const { round } = this;
    this.waiting = rest;
    this.now = one;
    this.begun++;
    this.reading = true;
    let again = false;
    try {
      if (one.refused) throw new Error(one.refused);
      const { before } = one;
      const photo = await one.read().catch((error: unknown) => {
        again = true;
        throw error;
      });
      // A browser that runs out of memory says the same as for a broken photo. So each one gets a second try, in an engine with nothing else in it.
      const { size, picture, corners, sure } = await this.run(
        null,
        async (remote) => {
          this.held = null;
          const taken = await remote.take(photo, !before?.corners && !before?.direct);
          this.held = photo;
          return taken;
        },
        true,
      ).catch(() => {
        again = !hopeless(one);
        throw new Error(unreadable(one));
      });
      if (round !== this.round) return picture.close();
      if (one.instead) this.drop(one.instead);
      const [as, turn] = [before?.corners ?? corners ?? (before?.direct ? WHOLE : INSIDE), ((before?.turn ?? 0) / 90) % 4];
      this.hand = {
        name: one.name, photo, size, picture, draft: one.draft, done: one.done, sure: sure || !!before?.corners, look: before?.look ?? this.look,
        crop: before?.crop ? turnCrop(before.crop, turn) : null, corners: quarterTurns(as, turn), turned: ((before?.turned ?? quartersOf(as)) + turn) % 4,
      };
      this.direct = !!before?.direct;
      if (this.direct) {
        this.unsought = !!before!.unsought;
        // One that comes back because its page could not be made is already changed.
        this.asItWas ||= this.keyOf(this.hand);
        return this.frame();
      }
      this.step = 'corners';
      this.around.say(`${this.hand.sure ? 'Paper found. Check its corners.' : 'The edges of the paper are not clear. Set its corners yourself.'} Arrow keys move a corner, and Shift moves it faster.`);
    } catch (error) {
      if (round !== this.round) return;
      const said = `${one.name}: ${why(error)}`;
      this.around.fail(said);
      // The page on the table stays as it is.
      if (this.once) return (this.completed = true), this.end();
      if (one.instead) {
        this.waiting = [one.instead, ...this.waiting];
        this.begun--;
      }
      if (again) this.aside = [...this.aside, { ...one, said, instead: undefined }];
      else this.drop(one);
    } finally {
      if (round === this.round) {
        this.reading = false;
        this.now = null;
      }
    }
    if (!this.hand) void this.bring();
  }

  private drop(...ones: (Pick<Waiting, 'draft' | 'done'> | null | undefined)[]): void {
    for (const one of ones) {
      if (one?.draft) this.around.drop(one.draft);
      one?.done?.();
    }
  }
  private release(): void {
    this.hand?.picture.close();
    this.hand = null;
    this.forgetFace();
    this.leaving = false;
  }
  private forgetFace(): void {
    clearTimeout(this.rest);
    this.asked++;
    this.drawing = false;
    this.face?.close();
    this.face = null;
  }

  // The page

  move(corners: Corners): void {
    // The frame lay on another page.
    if (this.hand) this.hand = { ...this.hand, corners, crop: null };
  }
  /** All of the photo, turned as the page is now. */
  whole(): void {
    if (this.hand) this.move(quarterTurns(WHOLE, this.hand.turned));
  }
  straighten(): void {
    if (!this.hand) return;
    if (!this.usable) return this.around.say('The corners cross. Move them apart.');
    this.step = 'look';
    void this.show();
  }
  back(): void {
    const { hand } = this;
    if (!hand) return;
    this.step = 'corners';
    this.forgetFace();
    if (this.unsought) void this.seek(hand);
  }
  /** A picture that came to be cropped may be paper after all. */
  private async seek(hand: Held): Promise<void> {
    this.unsought = false;
    const found = await this.run(hand.photo, (remote) => remote.seek()).catch(() => null);
    // Somebody may have moved a corner by now.
    if (!found || this.hand !== hand || this.step !== 'corners') return;
    this.hand = { ...hand, corners: quarterTurns(found.corners, hand.turned), sure: found.sure, look: this.look, crop: null };
  }

  // The frame around the part to keep

  /** Shows the whole flat page again, with the frame on it. */
  frame(): void {
    const { hand } = this;
    if (!hand) return;
    this.before = hand.crop;
    this.step = 'crop';
    this.forgetFace();
    void this.show();
    this.around.say('Drag the frame to what you want to keep. Arrow keys move its edges, and Shift moves them faster.');
  }
  keepOnly(crop: Crop | null): void {
    if (!this.hand) return;
    const all = !crop || (crop.width > 0.999 && crop.height > 0.999);
    this.hand = { ...this.hand, crop: all ? null : crop };
  }
  /** Goes on with the framed part. Without `yes` the part from before comes back. */
  framed(yes = true): void {
    if (!this.hand || this.step !== 'crop') return;
    if (!yes) this.keepOnly(this.before);
    this.step = 'look';
    this.forgetFace();
    void this.show();
  }
  choose(look: Look): void {
    if (!this.hand) return;
    this.look = look;
    this.hand = { ...this.hand, look };
    void this.show();
  }
  /** A quarter to the right. */
  turn(): void {
    if (!this.hand) return;
    this.hand = { ...this.hand, corners: quarterTurns(this.hand.corners, 1), crop: this.hand.crop && turnCrop(this.hand.crop, 1), turned: (this.hand.turned + 1) % 4 };
    this.before &&= turnCrop(this.before, 1);
    // The frame must not lie over the page as it was.
    if (this.step === 'crop') this.forgetFace();
    void this.show();
    this.around.say('Turned right.');
  }

  private async show(): Promise<void> {
    const { hand } = this;
    if (!hand) return;
    clearTimeout(this.rest);
    const nth = ++this.asked;
    const framing = this.step === 'crop';
    this.drawing = true;
    try {
      // Somebody may have chosen again before it was this one's turn.
      const face = await this.run(hand.photo, async (remote) => (nth === this.asked ? remote.show(hand.corners, hand.look, framing ? null : hand.crop) : null));
      if (!face) return;
      if (nth !== this.asked) return face.close();
      this.face?.close();
      this.face = face;
      if (!framing) this.rest = setTimeout(() => void this.build(hand).catch(() => {}), RESTING);
    } catch (error) {
      if (nth === this.asked) this.around.fail(`This page could not be shown. ${why(error)}`);
    } finally {
      if (nth === this.asked) this.drawing = false;
    }
  }

  private keyOf({ corners, look, crop }: Held): string {
    return JSON.stringify([corners, look, crop]);
  }
  private build(hand: Held): Promise<Blob> {
    const key = this.keyOf(hand);
    if (this.early?.photo !== hand.photo || this.early.key !== key) {
      const pdf = this.run(hand.photo, (remote) => remote.page(hand.corners, hand.look, hand.crop));
      const early = (this.early = { photo: hand.photo, key, pdf });
      // What went wrong once is tried again when the page is really wanted.
      pdf.catch(() => this.early === early && (this.early = null));
    }
    return this.early.pdf;
  }

  /** Puts a page on the table. If that fails, its photo comes back with everything that was chosen for it. */
  private lay(hand: Held): Promise<boolean> {
    const { name, photo, corners, look, crop } = hand;
    const draft = this.once ? undefined : this.around.keep({ id: hand.draft, name, photo, corners, look, crop, nth: this.accepted++ }, () => hand.done?.());
    const failed = `${name} did not become a page`;
    const work = this.build(hand)
      .then((pdf) => this.around.lay({ photo, corners, look, crop, pdf, draft, done: () => hand.done?.() }))
      .then(
        () => {
          this.laid++;
          this.around.fixed(failed);
          if (!this.once) this.around.say(`${count(this.laid, 'page')} scanned.`);
          return true;
        },
        (error: unknown) => {
          this.around.fail(`${failed}, so it is back in the scanner. ${why(error)}`);
          this.waiting = [this.asWaiting({ ...hand, draft }), ...this.waiting];
          this.begun--;
          void this.bring();
          return false;
        },
      );
    this.pending = Promise.all([this.pending, work]);
    return work;
  }

  /** This page goes to the table, and the next photo comes: one that waits, or a new one. */
  next(): void {
    const { hand } = this;
    if (!hand || this.step !== 'look' || this.finishing) return;
    void this.lay(hand);
    this.release();
    if (this.more) void this.bring();
    else void this.photograph();
    // The camera needs the memory more than an engine that has nothing left to do.
    const { pending } = this;
    void pending.then(() => {
      if (pending === this.pending && !this.hand && !this.reading && !this.more) this.dismiss();
    });
  }

  async finish(): Promise<void> {
    const { hand } = this;
    if (this.finishing || (hand && this.step !== 'look' && !(this.direct && this.step === 'crop'))) return;
    this.finishing = true;
    // The page stays in view until it is on the table.
    if (hand && !(this.direct && this.keyOf(hand) === this.asItWas)) await this.lay(hand);
    await this.pending;
    this.finishing = false;
    if (this.over) return;
    if (hand) this.release();
    // A page that failed on its way, or a photo that came in the meantime.
    if (this.more || this.hand || this.reading) return void this.bring();
    this.completed = true;
    this.leave();
  }

  // Going

  leave(sure = false): void {
    if (this.finishing || this.over) return;
    if (!sure && !this.once && this.left) return void (this.leaving = true);
    this.round++;
    this.drop(this.hand, this.now, this.now?.instead, ...this.waiting);
    this.reading = false;
    this.now = null;
    this.waiting = [];
    this.release();
    void this.pending.then(() => {
      // Only a page that failed on its way can be waiting now.
      if (this.more || this.hand || this.reading) return void this.bring();
      this.end();
    });
  }
  stay(): void {
    this.leaving = false;
  }

  private end(): void {
    if (this.over) return;
    this.over = true;
    this.drop(...this.aside);
    this.release();
    this.dismiss();
    this.around.end(this.completed);
  }

  // The engine

  private dismiss(): void {
    this.engine?.close();
    this.engine = this.held = this.early = null;
  }

  /** One job after the other, because the engine holds one photo at a time. One that dies, as when memory runs out, is replaced once. With `always` it is replaced for any fault. */
  private run<T>(photo: Blob | null, work: (remote: Remote<ScanWorker>) => Promise<T>, always = false): Promise<T> {
    const go = async () => {
      if (this.over) throw new Error('The scanner is closed.');
      const { remote } = (this.engine ??= this.around.hire());
      if (photo && this.held !== photo) {
        this.held = null;
        (await remote.take(photo, false)).picture.close();
        this.held = photo;
      }
      return work(remote);
    };
    const job = this.line.then(go).catch((error: unknown) => {
      if (!(always || reasonOf(error) === 'crashed') || this.over) throw error;
      this.dismiss();
      return go();
    });
    this.line = job.catch(() => {});
    return job;
  }
}
