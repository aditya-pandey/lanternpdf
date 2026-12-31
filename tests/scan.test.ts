import { describe, expect, it, vi } from 'vitest';
import type { Corners, Crop, Look } from '../src/core/recipe.ts';
import type { Arrived } from '../src/host/bridge.ts';
import { Sitting, type Draft, type Made } from '../src/ui/scan.svelte.ts';

const whole: Corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
const found: Corners = [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }];
const photo = (name: string): Arrived => ({ name, read: async () => new Blob([name]) });

/** Stands in for the worker, the camera and the table. Its pages say what they were made from. */
function setUp({ once = false, camera = [] as Arrived[][], already = 0 } = {}) {
  const bitmap = () => ({ close: vi.fn(), width: 10, height: 10 }) as unknown as ImageBitmap;
  const calls: string[] = [];
  const laid: { photo: string; look: Look; pdf: string; corners: Corners; crop?: Crop }[] = [];
  /** Photos that would come back if the browser were closed now. */
  const kept = new Map<string, Draft>();
  const [said, failed, fixed]: [string[], string[], string[]] = [[], [], []];
  const state = { hired: 0, closed: 0, sure: true, crash: '' as string, refuse: '' as string, holds: '', ended: 0, tight: 0, slow: Promise.resolve(), stores: true, keeps: true, on: false };
  const crash = (name: string) => {
    calls.push(name);
    if (state.crash !== name) return;
    state.crash = '';
    throw Object.assign(new Error('The PDF engine stopped.'), { reason: 'crashed' });
  };
  const sitting = new Sitting({
    once,
    hire: () => {
      state.hired++;
      state.holds = '';
      return {
        remote: {
          take: async (blob: Blob, look = true) => {
            const name = await blob.text();
            crash(`take ${name}`);
            if (name.startsWith('broken')) throw new Error('no picture');
            if (state.tight-- > 0) throw new RangeError('Out of memory');
            state.holds = name;
            return { size: { width: 300, height: 400 }, picture: bitmap(), corners: look ? found : null, sure: look && state.sure };
          },
          seek: async () => (crash(`seek ${state.holds}`), { corners: found, sure: state.sure }),
          show: async (_: Corners, look: Look, crop: Crop | null) => (crash(`show ${look} ${state.holds}${crop ? ' cropped' : ''}`), bitmap()),
          page: async (_: Corners, look: Look) => {
            crash(`page ${look} ${state.holds}`);
            const page = new Blob([`${state.holds} ${look}`]);
            await state.slow;
            return page;
          },
        },
        close: () => void state.closed++,
      };
    },
    photograph: async () => (calls.push(`camera, ${kept.size} kept`), camera.shift() ?? []),
    keep: (draft, stored) => {
      const id = draft.id ?? `f${kept.size}${draft.nth}`;
      kept.set(id, { ...draft, id });
      if (state.stores) queueMicrotask(stored);
      return id;
    },
    drop: (id) => void kept.delete(id),
    lay: async ({ photo, look, pdf, corners, crop, draft, done }: Made) => {
      if (state.refuse) throw new Error(state.refuse);
      laid.push({ photo: await photo.text(), look, pdf: await pdf.text(), corners, ...(crop && { crop }) });
      if (draft) kept.delete(draft);
      if (state.keeps) done?.();
    },
    say: (text) => said.push(text),
    fail: (text) => failed.push(text),
    fixed: (start) => fixed.push(start),
    end: (on) => (state.ended++, void (state.on = on)),
  }, already);
  return { sitting, calls, laid, said, failed, fixed, state, kept };
}
const inHand = (sitting: Sitting, name: string) => vi.waitFor(() => expect(sitting.hand?.name).toBe(name));
const flat = (sitting: Sitting) => vi.waitFor(() => expect(sitting.face).toBeTruthy());

describe('a sitting', () => {
  it('takes a photo, finds the paper, lays it flat and puts it on the table', async () => {
    const { sitting, laid, said, state } = setUp({ camera: [[photo('a')]] });
    await sitting.photograph();
    await inHand(sitting, 'a');
    expect(sitting.step).toBe('corners');
    expect(sitting.hand).toMatchObject({ corners: found, sure: true, look: 'colour' });
    expect(said.at(-1)).toMatch(/corners/i);
    sitting.straighten();
    expect(sitting.step).toBe('look');
    await flat(sitting);
    await sitting.finish();
    expect(laid).toEqual([{ photo: 'a', look: 'colour', pdf: 'a colour', corners: found }]);
    expect(state).toMatchObject({ ended: 1, closed: 1, hired: 1 });
  });

  it('says when the edges of the paper are not clear', async () => {
    const { sitting, said, state } = setUp();
    state.sure = false;
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    expect(sitting.hand!.sure).toBe(false);
    expect(said.at(-1)).toMatch(/not clear/);
  });

  it('goes through several photos in their order, and keeps the look that was chosen', async () => {
    const { sitting, laid } = setUp();
    sitting.take([photo('a'), photo('b'), photo('c')]);
    await inHand(sitting, 'a');
    expect([sitting.nth, sitting.of]).toEqual([1, 3]);
    sitting.straighten();
    sitting.choose('black');
    sitting.next();
    await inHand(sitting, 'b');
    expect([sitting.nth, sitting.of, sitting.step]).toEqual([2, 3, 'corners']);
    sitting.straighten();
    sitting.next();
    await inHand(sitting, 'c');
    sitting.straighten();
    sitting.choose('photo');
    await sitting.finish();
    expect(laid.map((l) => l.pdf)).toEqual(['a black', 'b black', 'c photo']);
  });

  it('never makes a page from the photo that came after it', async () => {
    const { sitting, laid } = setUp();
    sitting.take([photo('a'), photo('b')]);
    await inHand(sitting, 'a');
    sitting.straighten();
    // Straight on, before the page was even drawn.
    sitting.next();
    await inHand(sitting, 'b');
    await vi.waitFor(() => expect(laid.length).toBe(1));
    expect(laid[0]!.pdf).toBe('a colour');
  });

  it('makes a new page for a photo taken again, though its corners and its look are the same', async () => {
    const { sitting, laid, calls } = setUp({ camera: [[photo('b')], [photo('c')]] });
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    sitting.straighten();
    // Long enough for the page to be made in advance.
    await vi.waitFor(() => expect(calls).toContain('page colour a'), 3000);
    await sitting.retake();
    await inHand(sitting, 'b');
    sitting.straighten();
    sitting.next();
    await inHand(sitting, 'c');
    sitting.straighten();
    await sitting.finish();
    expect(laid.map((l) => l.pdf)).toEqual(['b colour', 'c colour']);
  });

  it('turns the page by turning its corners', async () => {
    const { sitting, laid } = setUp();
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    sitting.straighten();
    sitting.turn();
    await sitting.finish();
    expect(laid[0]!.corners).toEqual([found[3], found[0], found[1], found[2]]);
  });

  it('keeps a turn when the whole photo is taken', async () => {
    const { sitting, laid } = setUp();
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    sitting.straighten();
    sitting.turn();
    sitting.back();
    sitting.whole();
    sitting.straighten();
    await sitting.finish();
    expect(laid[0]!.corners).toEqual([whole[3], whole[0], whole[1], whole[2]]);
  });

  it('does not turn the page because a corner was dragged far', async () => {
    const { sitting } = setUp();
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    sitting.move([found[0], { x: 0, y: 0 }, found[2], found[3]]);
    sitting.whole();
    expect(sitting.hand!.corners).toEqual(whole);
    expect(sitting.hand!.turned).toBe(0);
    sitting.turn();
    expect(sitting.hand!.turned).toBe(1);
  });

  it('shows a page as it lies on the table, turned, also when its paper is still to be found', async () => {
    for (const [corners, want] of [[undefined, found], [whole, whole]] as const) {
      const { sitting } = setUp({ once: true });
      sitting.take([photo('a')], { corners, turn: 270 });
      await inHand(sitting, 'a');
      expect(sitting.hand!.corners).toEqual([want[1], want[2], want[3], want[0]]);
    }
  });

  it('does not lay a page flat whose corners cross, and says why', async () => {
    const { sitting, said } = setUp();
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    sitting.move([whole[1], whole[0], whole[2], whole[3]]);
    expect(sitting.usable).toBe(false);
    sitting.straighten();
    expect(sitting.step).toBe('corners');
    expect(said.at(-1)).toMatch(/corners cross/);
    sitting.move(whole);
    sitting.straighten();
    expect(sitting.step).toBe('look');
  });

  it('shows only the look that was chosen last', async () => {
    const { sitting, calls } = setUp();
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    sitting.straighten();
    sitting.choose('grey');
    sitting.choose('black');
    await flat(sitting);
    await vi.waitFor(() => expect(sitting.drawing).toBe(false));
    expect(calls.filter((c) => c.startsWith('show')).at(-1)).toBe('show black a');
    expect(calls.filter((c) => c.startsWith('show')).length).toBeLessThan(3);
  });
});

describe('when the browser is closed while its camera is open', () => {
  it('every accepted photo was stored before the camera opened, until its page is on the table', async () => {
    const { sitting, calls, kept, laid, state } = setUp();
    let on = () => {};
    state.slow = new Promise<void>((r) => (on = r));
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    expect(kept.size).toBe(0);
    sitting.move(whole);
    sitting.straighten();
    sitting.choose('grey');
    sitting.next();
    expect(calls).toContain('camera, 1 kept');
    expect(laid).toHaveLength(0);
    expect([...kept.values()][0]).toMatchObject({ name: 'a', corners: whole, look: 'grey', nth: 0 });
    on();
    await vi.waitFor(() => expect(laid).toHaveLength(1));
    expect(kept.size).toBe(0);
  });

  it('what was left over comes back as it was accepted, and stays stored until it is a page or is left out', async () => {
    const drafts: Draft[] = ['a', 'b', 'c'].map((name, i) => ({ id: `f${i}`, name, photo: new Blob([name]), corners: whole, look: 'black', nth: i + 1 }));
    const { sitting, kept, laid, state } = setUp({ already: 1 });
    for (const draft of drafts) kept.set(draft.id, draft);
    expect(sitting.laid).toBe(1);
    sitting.resume(drafts);
    await inHand(sitting, 'a');
    expect(sitting.hand).toMatchObject({ corners: whole, look: 'black' });
    sitting.straighten();
    sitting.next();
    await vi.waitFor(() => expect(laid).toHaveLength(1));
    await inHand(sitting, 'b');
    expect([...kept.keys()]).toEqual(['f1', 'f2']);
    sitting.skip();
    await inHand(sitting, 'c');
    expect([...kept.keys()]).toEqual(['f2']);
    sitting.leave();
    expect(kept.size).toBe(1);
    sitting.leave(true);
    await vi.waitFor(() => expect(state.ended).toBe(1));
    expect(kept.size).toBe(0);
  });

  it('nothing of the photo is held in memory while the camera is open', async () => {
    const { sitting, state, laid } = setUp({ camera: [[], [photo('b')]] });
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    sitting.straighten();
    sitting.next();
    await vi.waitFor(() => expect(state.closed).toBe(1));
    expect(laid).toHaveLength(1);
    await sitting.photograph();
    await inHand(sitting, 'b');
    expect(state.hired).toBe(2);
  });
});

describe('a photo that only the phone has', () => {
  const own = (name: string) => ({ ...photo(name), done: vi.fn() });

  it('stays there until it is stored here', async () => {
    const { sitting, state } = setUp();
    const [a, b] = [own('a'), own('b')];
    sitting.take([a, b]);
    await inHand(sitting, 'a');
    sitting.straighten();
    await flat(sitting);
    expect(a.done).not.toHaveBeenCalled();
    let on = () => {};
    state.slow = new Promise((yes) => (on = yes));
    sitting.next();
    await vi.waitFor(() => expect(a.done, 'before its page is made').toHaveBeenCalled());
    on();
    await inHand(sitting, 'b');
    expect(b.done).not.toHaveBeenCalled();
  });

  it('stays there until its page is on the table when it cannot be stored', async () => {
    const { sitting, state } = setUp();
    const a = own('a');
    [state.stores, state.refuse] = [false, 'No room.'];
    sitting.take([a]);
    await inHand(sitting, 'a');
    sitting.straighten();
    sitting.next();
    await inHand(sitting, 'a');
    expect(a.done).not.toHaveBeenCalled();
    state.refuse = '';
    sitting.straighten();
    sitting.next();
    await vi.waitFor(() => expect(a.done).toHaveBeenCalled());
  });

  it('stays there as long as the table with its page cannot be stored either', async () => {
    const { sitting, state, laid } = setUp();
    const a = own('a');
    [state.stores, state.keeps] = [false, false];
    sitting.take([a]);
    await inHand(sitting, 'a');
    sitting.straighten();
    sitting.next();
    await vi.waitFor(() => expect(laid).toHaveLength(1));
    await vi.waitFor(() => expect(state.closed).toBe(1));
    expect(a.done).not.toHaveBeenCalled();
  });

  it('stays there when it could not be fetched, and can be tried again', async () => {
    const { sitting, failed, fixed } = setUp();
    let tries = 0;
    const a = { ...own('a'), read: async () => (tries++ ? new Blob(['a']) : Promise.reject(new Error('Failed to fetch'))) };
    sitting.take([a]);
    await vi.waitFor(() => expect(sitting.failed).toBe(1));
    expect(failed).toEqual(['a: Failed to fetch']);
    expect(a.done).not.toHaveBeenCalled();
    sitting.again();
    await inHand(sitting, 'a');
    expect(fixed).toContain('a: Failed to fetch');
  });

  it('is let go when it is left out, taken anew, unreadable or not wanted any more', async () => {
    const [a, b, c, d, e] = [own('a'), own('b'), own('c'), own('d'), own('e')];
    const { sitting } = setUp({ camera: [[b]] });
    sitting.take([a]);
    await inHand(sitting, 'a');
    await sitting.retake();
    await inHand(sitting, 'b');
    expect([a.done.mock.calls.length, b.done.mock.calls.length]).toEqual([1, 0]);
    sitting.skip();
    expect(b.done).toHaveBeenCalled();
    sitting.take([c, d, e]);
    await inHand(sitting, 'c');
    sitting.leave(true);
    for (const one of [c, d, e]) expect(one.done).toHaveBeenCalled();
  });
});

describe('when something goes wrong', () => {
  it('a photo for which there was no room gets a fresh engine, and can be tried again', async () => {
    const { sitting, state, failed, fixed } = setUp();
    state.tight = 1;
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    expect([state.hired, failed.length]).toEqual([2, 0]);
    sitting.skip();
    state.tight = 2;
    sitting.take([photo('b')]);
    await vi.waitFor(() => expect(failed).toHaveLength(1));
    expect(failed[0]).toMatch(/memory/);
    expect(sitting.failed).toBe(1);
    sitting.again();
    await inHand(sitting, 'b');
    expect(sitting.failed).toBe(0);
    expect(fixed, 'nothing still says that it could not be read').toContain(failed[0]);
  });

  it('a photo that this browser could read before can be tried again, also a HEIC one', async () => {
    const draft: Draft = { id: 'f1', name: 'IMG_1.HEIC', photo: new Blob(['a']), corners: whole, look: 'grey', nth: 0 };
    const { sitting, state, failed, kept } = setUp();
    kept.set(draft.id, draft);
    state.tight = 2;
    sitting.resume([draft]);
    await vi.waitFor(() => expect(failed).toHaveLength(1));
    expect(failed[0]).toMatch(/memory/);
    expect([sitting.failed, kept.size]).toEqual([1, 1]);
    sitting.again();
    await inHand(sitting, 'IMG_1.HEIC');
    expect(sitting.hand).toMatchObject({ corners: whole, look: 'grey', draft: 'f1' });
  });

  it('a HEIC photo that came back from the hand can be tried again too', async () => {
    const heic: Arrived = { name: 'IMG_2.HEIC', read: async () => new Blob(['a']) };
    const { sitting, state, failed } = setUp({ camera: [[photo('broken.jpg')]] });
    sitting.take([heic]);
    await inHand(sitting, 'IMG_2.HEIC');
    state.tight = 2;
    await sitting.retake();
    await vi.waitFor(() => expect(failed).toHaveLength(2));
    expect(failed[1]).toMatch(/^IMG_2.*memory/);
    expect(sitting.failed).toBe(2);
  });

  it('the photo in the hand comes back when the one taken in its place cannot be read', async () => {
    const { sitting, failed } = setUp({ camera: [[photo('broken.jpg')]] });
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    sitting.move(whole);
    await sitting.retake();
    await vi.waitFor(() => expect(failed).toHaveLength(1));
    await inHand(sitting, 'a');
    expect(sitting.hand!.corners).toEqual(whole);
    expect([sitting.nth, sitting.of]).toEqual([1, 1]);
  });

  it('a page that was only to be made again closes the scanner when its photo cannot be read', async () => {
    const { sitting, state, failed } = setUp({ once: true });
    sitting.take([photo('broken.jpg')]);
    await vi.waitFor(() => expect(state.ended).toBe(1));
    expect(failed).toHaveLength(1);
    expect(state.hired).toBe(state.closed);
  });

  it('a photo that comes while the last page is still on its way is not thrown away', async () => {
    const { sitting, state, laid } = setUp();
    let on = () => {};
    state.slow = new Promise<void>((r) => (on = r));
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    sitting.straighten();
    sitting.next();
    const over = sitting.finish();
    sitting.take([photo('b')]);
    on();
    await over;
    await inHand(sitting, 'b');
    expect(state.ended).toBe(0);
    expect(laid).toHaveLength(1);
  });

  it('a page that failed on its way while Done was pressed is back in the scanner', async () => {
    const { sitting, state } = setUp();
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    sitting.straighten();
    state.refuse = 'No room.';
    sitting.next();
    await sitting.finish();
    await inHand(sitting, 'a');
    expect(state.ended).toBe(0);
  });

  it('no engine is left running after the scanner has closed', async () => {
    const ways: ((sitting: Sitting) => void)[] = [
      (s) => (s.straighten(), s.turn(), s.turn()),
      (s) => (s.straighten(), s.choose('grey'), s.choose('black')),
      (s) => s.take([photo('b')]),
      () => {},
    ];
    for (const way of ways) {
      const { sitting, state } = setUp();
      sitting.take([photo('a')]);
      await inHand(sitting, 'a');
      way(sitting);
      sitting.leave(true);
      await vi.waitFor(() => expect(state.ended).toBe(1));
      await new Promise((r) => setTimeout(r, 30));
      expect(state.hired).toBe(state.closed);
    }
  });

  it('a photo that cannot be read is named, and the next one comes', async () => {
    const { sitting, failed } = setUp();
    sitting.take([photo('broken.jpg'), { name: 'folder', refused: 'this is a folder.', read: async () => new Blob() }, photo('b')]);
    await inHand(sitting, 'b');
    expect(failed).toHaveLength(2);
    expect(failed[0]).toMatch(/^broken\.jpg: /);
    expect(failed[1]).toBe('folder: this is a folder.');
  });

  it('says of a kind of photo that this browser does not know what to do', async () => {
    const { sitting, failed } = setUp();
    sitting.take([photo('broken.HEIC')]);
    await vi.waitFor(() => expect(failed).toHaveLength(1));
    expect(failed[0]).toMatch(/JPEG/);
  });

  it('an engine that dies is replaced, and the photo in the hand stays', async () => {
    const { sitting, laid, state } = setUp();
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    state.crash = 'show colour a';
    sitting.straighten();
    await flat(sitting);
    expect(state.hired).toBe(2);
    await sitting.finish();
    expect(laid[0]!.pdf).toBe('a colour');
  });

  it('a page that could not be kept comes back as it was, and the scanner stays open', async () => {
    const { sitting, laid, failed, fixed, state } = setUp();
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    sitting.move(whole);
    sitting.straighten();
    sitting.choose('grey');
    state.refuse = 'No room.';
    await sitting.finish();
    expect(failed.at(-1)).toMatch(/No room\./);
    expect(state.ended).toBe(0);
    await inHand(sitting, 'a');
    expect(sitting.hand).toMatchObject({ corners: whole, look: 'grey' });
    state.refuse = '';
    sitting.straighten();
    expect(fixed).toEqual([]);
    await sitting.finish();
    expect(laid).toEqual([{ photo: 'a', look: 'grey', pdf: 'a grey', corners: whole }]);
    expect(state.ended).toBe(1);
    // The message is no longer true.
    expect(failed[0]!.startsWith(fixed[0]!)).toBe(true);
  });

  it('a camera that is closed again leaves the photo in the hand', async () => {
    const { sitting } = setUp({ camera: [[], [photo('b')]] });
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    await sitting.retake();
    expect(sitting.hand!.name).toBe('a');
    await sitting.retake();
    await inHand(sitting, 'b');
  });
});

describe('leaving', () => {
  it('asks when a photo is not on the table yet', async () => {
    const { sitting, state, laid } = setUp();
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    sitting.leave();
    expect(sitting.leaving).toBe(true);
    expect(state.ended).toBe(0);
    sitting.stay();
    expect(sitting.leaving).toBe(false);
    sitting.leave();
    sitting.leave(true);
    await vi.waitFor(() => expect(state.ended).toBe(1));
    expect(laid).toEqual([]);
  });

  it('asks when only photos are left that could not be read, and keeps them until the answer', async () => {
    for (const go of ['leave', 'finish'] as const) {
      const { sitting, state, kept, laid, failed } = setUp();
      const drafts: Draft[] = ['a', 'b'].map((name, i) => ({ id: `f${i}`, name, photo: new Blob([name]), corners: whole, look: 'grey', nth: i }));
      for (const draft of drafts) kept.set(draft.id, draft);
      state.tight = 2;
      sitting.resume(drafts);
      await vi.waitFor(() => expect(failed).toHaveLength(1));
      await inHand(sitting, 'b');
      expect(sitting.left).toBe(2);
      sitting.straighten();
      await sitting.finish();
      expect(laid).toHaveLength(1);
      sitting.stay();
      await sitting[go]();
      expect([go, state.ended, sitting.leaving, sitting.left, kept.size]).toEqual([go, 0, true, 1, 1]);
      sitting.leave(true);
      await vi.waitFor(() => expect(state.ended).toBe(1));
      expect(kept.size).toBe(0);
    }
  });

  it('waits for pages that are still on their way', async () => {
    const { sitting, state, laid } = setUp();
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    sitting.straighten();
    sitting.next();
    sitting.leave();
    await vi.waitFor(() => expect(state.ended).toBe(1));
    expect(laid).toHaveLength(1);
  });

  it('needs no question when a page is only made again', async () => {
    const { sitting, state } = setUp({ once: true });
    sitting.take([photo('a')], { corners: whole, look: 'grey' });
    await inHand(sitting, 'a');
    expect(sitting.hand).toMatchObject({ corners: whole, look: 'grey' });
    sitting.leave();
    await vi.waitFor(() => expect(state.ended).toBe(1));
  });

  it('a photo that arrives when everything is over is let go', async () => {
    const { sitting, state } = setUp();
    sitting.leave();
    await vi.waitFor(() => expect(state.ended).toBe(1));
    sitting.take([photo('late')]);
    await new Promise((r) => setTimeout(r, 20));
    expect(sitting.hand).toBeNull();
    expect(state.hired).toBe(0);
  });
});

describe('cropping', () => {
  const part: Crop = { x: 0.1, y: 0.2, width: 0.5, height: 0.25 };
  /** Opened from the table, as a picture that is only there to be cropped. */
  const direct = { look: 'photo' as const, direct: true, unsought: true };
  const opened = async () => {
    const all = setUp({ once: true });
    all.sitting.take([photo('a')], direct);
    await inHand(all.sitting, 'a');
    await flat(all.sitting);
    return all;
  };

  it('a page that was laid flat can be cropped further, and turning it turns the part', async () => {
    const { sitting, laid, calls } = setUp();
    sitting.take([photo('a')]);
    await inHand(sitting, 'a');
    sitting.straighten();
    await flat(sitting);
    sitting.frame();
    expect(sitting.step).toBe('crop');
    sitting.keepOnly(part);
    await flat(sitting);
    // The frame lies on the whole page.
    expect(calls.at(-1)).toBe('show colour a');
    sitting.framed();
    await vi.waitFor(() => expect(calls.at(-1)).toBe('show colour a cropped'));
    sitting.turn();
    expect(sitting.hand!.crop).toEqual({ x: 0.55, y: 0.1, width: 0.25, height: 0.5 });
    await sitting.finish();
    expect(laid[0]!.crop).toEqual({ x: 0.55, y: 0.1, width: 0.25, height: 0.5 });
  });
  it('calling it off brings the old part back, and moved corners let go of it', async () => {
    const { sitting } = setUp();
    sitting.take([photo('a')], { crop: part });
    await inHand(sitting, 'a');
    sitting.straighten();
    sitting.frame();
    sitting.keepOnly(null);
    sitting.framed(false);
    expect(sitting.hand!.crop).toEqual(part);
    sitting.back();
    sitting.move(whole);
    expect(sitting.hand!.crop).toBeNull();
  });
  it('a picture from the table is cropped at once, keeps its colours, and the next one may come', async () => {
    const { sitting, laid, state, calls } = await opened();
    expect([sitting.step, calls]).toEqual(['crop', ['take a', 'show photo a']]);
    sitting.keepOnly(part);
    await sitting.finish();
    expect(laid).toEqual([{ photo: 'a', look: 'photo', pdf: 'a photo', corners: whole, crop: part }]);
    expect(state).toMatchObject({ ended: 1, on: true });
  });
  it('a picture that nobody changed is not made anew', async () => {
    const { sitting, laid, state } = await opened();
    sitting.keepOnly(part);
    sitting.keepOnly({ x: 0, y: 0, width: 1, height: 1 });
    await sitting.finish();
    expect([laid, state.ended, state.on]).toEqual([[], 1, true]);
  });
  it('closing it changes nothing and calls off the ones after it', async () => {
    const { sitting, laid, state } = await opened();
    sitting.keepOnly(part);
    sitting.leave();
    await vi.waitFor(() => expect(state.ended).toBe(1));
    expect([laid, state.on]).toEqual([[], false]);
  });
  it('a page that could not be made comes back changed, and a second try makes it', async () => {
    const { sitting, laid, state } = await opened();
    sitting.keepOnly(part);
    state.refuse = 'no room';
    await sitting.finish();
    await vi.waitFor(() => expect(sitting.hand?.crop).toEqual(part));
    state.refuse = '';
    await sitting.finish();
    expect(laid.map((one) => one.crop)).toEqual([part]);
  });
  it('its paper is looked for once somebody wants it straight', async () => {
    const { sitting } = await opened();
    sitting.back();
    await vi.waitFor(() => expect(sitting.hand!.corners).toEqual(found));
    expect(sitting.hand).toMatchObject({ look: 'colour', crop: null });
  });
});
