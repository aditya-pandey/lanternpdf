import { expect, test } from 'vitest';
import { connect } from '../src/engine/rpc.ts';

/** As much of a worker as a call needs. */
const stand = () => {
  const sent: { id: number }[] = [];
  return { sent, postMessage: (call: { id: number }) => sent.push(call), terminate() {} } as unknown as Worker & { sent: typeof sent };
};
const settles = (call: Promise<unknown>) => Promise.race([call.then(() => 'answered', (e: Error & { reason?: string }) => `${e.reason}: ${e.message}`), new Promise((r) => setTimeout(r, 200, 'still waiting'))]);
type Handlers = { open(): string };

test('a call to a worker that never loaded fails at once', async () => {
  const worker = stand();
  const { remote } = connect<Handlers>(worker);
  // A script that cannot be loaded says so before anybody asked anything, and gives no reason.
  worker.onerror!(new Event('error') as ErrorEvent);
  expect(await settles(remote.open())).toBe('crashed: The PDF engine did not start.');
  expect(await settles(remote.open())).toBe('crashed: The PDF engine did not start.');
});

test('a worker that stops later fails the calls it has and every one after', async () => {
  const worker = stand();
  const { remote } = connect<Handlers>(worker);
  const first = remote.open();
  worker.onmessage!({ data: { id: worker.sent[0]!.id, value: 'yes' } } as MessageEvent);
  expect(await settles(first)).toBe('answered');
  const second = remote.open();
  worker.onerror!(new Event('error') as ErrorEvent);
  expect(await settles(second)).toBe('crashed: The PDF engine stopped.');
  expect(await settles(remote.open())).toBe('crashed: The PDF engine stopped.');
});

test('a call after closing does not wait either', async () => {
  const { remote, close } = connect<Handlers>(stand());
  const open = remote.open();
  close();
  expect(await settles(open)).toBe('closed: Stopped.');
  expect(await settles(remote.open())).toBe('closed: Stopped.');
});
