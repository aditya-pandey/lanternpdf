/** What the desk says and remembers when the machine it runs on does something unexpected. The workers and the storage are stand-ins here. */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Arrived, HostBridge } from '../src/host/bridge.ts';

const { remote, stored } = vi.hoisted(() => ({
  remote: { openToRead: vi.fn(), open: vi.fn(), close: vi.fn(async () => {}), chapters: vi.fn(async () => []) },
  stored: { claim: vi.fn(async () => true), recall: vi.fn(async (): Promise<unknown> => null), leftOver: vi.fn(async () => []), keepRecipe: vi.fn(async () => {}), keepDraft: vi.fn(() => 'draft') },
}));
vi.mock('../src/engine/pages.worker.ts?worker', () => ({ default: class {} }));
vi.mock('../src/engine/scan.worker.ts?worker', () => ({ default: class {} }));
vi.mock('../src/export/export.worker.ts?worker', () => ({ default: class {} }));
vi.mock('../src/engine/rpc.ts', () => ({ connect: () => ({ remote, close: () => {} }) }));
vi.mock('../src/core/session.ts', () => ({ ...stored, keepFile: async (_: string, pdf: Blob) => pdf, filesIn: () => [], note: () => {}, dropFile: async () => {}, dropDraft: async () => {} }));
vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {} }));
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
const { Desk } = await import('../src/ui/desk.svelte.ts');

const size = { width: 300, height: 400 };
const pdf = (name: string, read: Arrived['read'] = async () => new Blob([name])): Arrived => ({ name, read });
function setUp(more: Partial<HostBridge> = {}) {
  const host = { kind: 'native', camera: true, listen: async () => {}, pick: vi.fn(async () => []), photograph: vi.fn(async () => []), save: vi.fn(async () => 'Saved.'), saveAll: vi.fn(async () => 'Saved.'), share: vi.fn(async () => {}), reading: vi.fn(), ...more } satisfies HostBridge;
  return { host, desk: new Desk(host) };
}
const last = (host: { reading: unknown }) => (host.reading as ReturnType<typeof vi.fn>).mock.lastCall![0] as Arrived | null;

afterAll(() => void vi.unstubAllGlobals());
beforeEach(() => {
  remote.openToRead.mockReset().mockResolvedValue([size]);
  remote.open.mockReset().mockImplementation(async (_: string, pdf: Blob) => ({ pages: [size], facts: {}, pdf }));
  stored.recall.mockReset().mockResolvedValue(null);
});

describe('the file in the reader', () => {
  const [a, b] = [pdf('a.pdf'), pdf('b.pdf')];

  it('stays the one that the phone keeps when another one cannot be opened', async () => {
    const { host, desk } = setUp();
    await desk.start();
    await desk.read(a);
    expect(last(host)).toBe(a);
    await desk.read(pdf('b.pdf', async () => Promise.reject(new Error('Gone.'))), true);
    expect(desk.book!.file!.name).toBe('a.pdf');
    expect(last(host)).toBe(a);
    expect(desk.guest, 'and the way back does not leave the app').toBe(false);
  });

  it('stays it when the password of another one is not given, or that one breaks while it is unlocked', async () => {
    const { host, desk } = setUp();
    await desk.start();
    await desk.read(a, true);
    remote.openToRead.mockRejectedValue(Object.assign(new Error(), { reason: 'password' }));
    await desk.read(b);
    expect([last(host), desk.guest]).toEqual([b, false]);
    desk.dropLocked();
    expect([last(host), desk.guest]).toEqual([a, true]);
    await desk.read(b);
    remote.openToRead.mockRejectedValue(new Error('Broken.'));
    await desk.unlock('x');
    expect([last(host), desk.guest]).toEqual([a, true]);
  });

  it('is no longer kept once it is closed or its place is taken by the table', async () => {
    const { host, desk } = setUp();
    await desk.start();
    await desk.read(a);
    desk.stopReading();
    expect(last(host)).toBeNull();
    await desk.read(a);
    await desk.lay([b, pdf('c.pdf')]);
    expect(desk.book).toBeNull();
    expect(last(host)).toBeNull();
  });
});

describe('what the phone says', () => {
  it('about its camera and its files is shown', async () => {
    const no = vi.fn(async () => Promise.reject(new Error('This phone has no app for that.')));
    const { desk } = setUp({ photograph: no, pick: no });
    await desk.start();
    desk.scan();
    await vi.waitFor(() => expect(desk.problems).toEqual(['This phone has no app for that.']));
    await desk.pick();
    expect(desk.problems).toHaveLength(2);
  });

  it('about the time it was closed is still there after a file or a photo came with it', async () => {
    const said = 'Lantern PDF was closed while it was saving.';
    for (const come of ['photo', 'file']) {
      const { desk } = setUp();
      desk.tell(said);
      await desk.start();
      if (come === 'photo') desk.scan([], [{ ...pdf('Photo.jpg', () => new Promise(() => {})), scan: true }]);
      else await desk.lay([pdf('a.pdf')]);
      expect(desk.problems, come).toEqual([said]);
    }
  });

  it('is not replaced when the last table cannot be brought back', async () => {
    stored.recall.mockRejectedValue(new Error('Broken.'));
    const { desk } = setUp();
    desk.tell('Not complete.');
    await desk.start();
    expect(desk.problems).toEqual(['Not complete.', 'Your last pages could not be brought back. Broken.']);
  });

  it('goes once somebody opens the scanner after reading it', async () => {
    const { desk } = setUp();
    await desk.start();
    desk.tell('Not complete.');
    desk.scan();
    expect(desk.problems).toEqual([]);
  });
});

const ready = () => ({ state: 'ready' as const, saved: null, files: [{ name: 'a.pdf', file: new Blob(['a']), size: 1, before: 1, blackouts: 0, pictures: [] }] as never });

describe('a place that never answers', () => {

  it('does not keep the file from being shared, nor the next one from being saved', async () => {
    const { host, desk } = setUp({ save: vi.fn(() => new Promise<string>(() => {})) });
    await desk.start();
    desk.work = ready();
    void desk.save();
    expect(desk.saving).toBe(true);
    void desk.save();
    expect(host.save, 'one press too many').toHaveBeenCalledTimes(1);
    await desk.share();
    expect(host.share).toHaveBeenCalledTimes(1);
    desk.work = ready();
    expect(desk.saving).toBe(false);
    void desk.save();
    expect(host.save).toHaveBeenCalledTimes(2);
  });
});

describe('two saves at once', () => {
  it('each say how they went, and neither takes back what was said about the other', async () => {
    const on: { yes(said: string): void; no(why: Error): void }[] = [];
    const { desk } = setUp({ save: vi.fn(() => new Promise<string>((yes, no) => on.push({ yes, no }))) });
    await desk.start();
    const save = () => { desk.work = ready(); return desk.save(); };
    let [first, second] = [save(), save()];
    on[0]!.no(new Error('The older file there is no longer complete.'));
    await first;
    on[1]!.yes('Saved.');
    await second;
    const older = 'Could not save the file without your latest change. The older file there is no longer complete.';
    expect(desk.problems).toEqual([older]);
    [first, second] = [save(), save()];
    on[3]!.no(new Error('No room.'));
    await second;
    on[2]!.yes('Saved a.pdf.');
    await first;
    expect(desk.problems, 'pressing Save took back what was there before').toEqual(['Could not save. No room.', 'Saved a.pdf. It does not have your latest change.']);
    void save();
    on[4]!.yes('Saved.');
    await vi.waitFor(() => expect(desk.problems.join()).not.toMatch(/No room/));
  });
});

describe('a photo that only the phone has', () => {
  const photo = () => ({ ...pdf('Photo.jpg'), scan: true, done: vi.fn() });
  const corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  const bitmap = () => ({ close: () => {}, width: 3, height: 4 });

  it('is let go only when this device has stored it, or the table with it', async () => {
    Object.assign(remote, { take: async () => ({ size, picture: bitmap(), corners, sure: true }), show: async () => bitmap(), page: async () => new Blob(['page']), photo: vi.fn() });
    stored.keepDraft.mockImplementation(() => 'draft');
    stored.keepRecipe.mockRejectedValueOnce(new Error('No room.'));
    const { desk } = setUp();
    await desk.start();
    const [a, b] = [photo(), photo()];
    desk.scan([], [a]);
    const sitting = desk.scanning!;
    const accept = async () => {
      await vi.waitFor(() => expect(sitting.hand).toBeTruthy());
      sitting.straighten();
      sitting.next();
    };
    await accept();
    await vi.waitFor(() => expect(desk.kept).toBe('no'));
    expect(desk.pageItems).toHaveLength(1);
    expect(a.done).not.toHaveBeenCalled();
    sitting.take([b]);
    await accept();
    await vi.waitFor(() => expect(b.done).toHaveBeenCalled());
    expect(a.done, 'the table is stored now, with both').toHaveBeenCalled();
  });
});
