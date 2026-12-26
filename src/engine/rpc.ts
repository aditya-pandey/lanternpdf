/** Smallest possible typed calls between the page and a worker. */
export type Handlers = Record<string, (...args: never[]) => unknown>;
export type Remote<H extends Handlers> = {
  [K in keyof H]: (...args: Parameters<H[K]>) => Promise<Awaited<ReturnType<H[K]>>>;
};

interface Call {
  id: number;
  name: string;
  args: unknown[];
}
type Reply = { event: unknown } | { id: number; value: unknown } | { id: number; error: { message: string; reason?: string } };

const passed = new WeakMap<object, Transferable[]>();

/** Marks what a handler's result hands over instead of copying. */
export function handOver<T extends object>(value: T, transfer: Transferable[]): T {
  passed.set(value, transfer);
  return value;
}

/** Sends progress to the page while a call is still running. */
export const report = (event: unknown): void => (self as unknown as DedicatedWorkerGlobalScope).postMessage({ event } satisfies Reply);

export function serve(handlers: Handlers): void {
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  scope.onmessage = async ({ data }: MessageEvent<Call>) => {
    try {
      const value = await (handlers[data.name] as (...args: unknown[]) => unknown)(...data.args);
      const transfer = value && typeof value === 'object' ? passed.get(value) : undefined;
      scope.postMessage({ id: data.id, value } satisfies Reply, transfer ?? []);
    } catch (caught) {
      const error = caught as Error & { reason?: string };
      scope.postMessage({ id: data.id, error: { message: error.message || String(caught), reason: error.reason } } satisfies Reply);
    }
  };
}

export class WorkerError extends Error {
  constructor(message: string, readonly reason?: string) {
    super(message);
  }
}

export const NO_ENGINE = 'The PDF engine did not start.';

export function connect<H extends Handlers>(worker: Worker, onEvent: (event: never) => void = () => {}): { remote: Remote<H>; close(): void } {
  const open = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let next = 0;
  let heard = false;
  /** Why nothing will answer here any more. A script that cannot be loaded says so once, often before the first call. */
  let gone: Error | null = null;
  const end = (error: Error) => {
    gone ??= error;
    for (const call of open.values()) call.reject(gone);
    open.clear();
  };
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    heard = true;
    if ('event' in data) return onEvent(data.event as never);
    const call = open.get(data.id);
    open.delete(data.id);
    if (!call) return;
    if ('error' in data) call.reject(new WorkerError(data.error.message, data.error.reason));
    else call.resolve(data.value);
  };
  worker.onerror = (event) => end(new WorkerError(event.message || (heard ? 'The PDF engine stopped.' : NO_ENGINE), 'crashed'));
  const remote = new Proxy({} as Remote<H>, {
    get: (_target, name: string) =>
      (...args: unknown[]) =>
        new Promise((resolve, reject) => {
          if (gone) return reject(gone);
          const id = next++;
          open.set(id, { resolve, reject });
          worker.postMessage({ id, name, args } satisfies Call);
        }),
  });
  return {
    remote,
    close: () => {
      worker.terminate();
      end(new WorkerError('Stopped.', 'closed'));
    },
  };
}
