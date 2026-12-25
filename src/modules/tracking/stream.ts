import type { Response } from 'express';

export type StopSubscription = () => Promise<void>;
export type Subscribe<T> = (emit: (value: T) => void) => Promise<StopSubscription | null>;

// Returns false when the source does not exist. The caller can then send a 404.
export async function streamEvents<T>(res: Response, subscribe: Subscribe<T>): Promise<boolean> {
  let closed = false;
  let started = false;
  let latest: string | undefined;
  let stop: StopSubscription | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;

  const close = () => {
    if (closed) return;
    closed = true;
    if (heartbeat) clearInterval(heartbeat);
    if (stop) {
      const release = stop;
      stop = undefined;
      void release().catch(() => { /* The connection is already closed. */ });
    }
  };
  const write = (frame: string) => {
    if (closed) return;
    if (!res.write(frame)) {
      close();
      res.destroy();
    }
  };
  const emit = (value: T) => {
    if (closed) return;
    const frame = 'event: tracking\ndata: ' + JSON.stringify(value) + '\n\n';
    if (!started) latest = frame;
    else write(frame);
  };
  res.once('close', close);
  try {
    const subscription = await subscribe(emit);
    if (!subscription) {
      res.off('close', close);
      close();
      return false;
    }
    if (closed) {
      await subscription();
      return true;
    }
    stop = subscription;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    started = true;
    if (latest) write(latest);
    if (!closed) {
      heartbeat = setInterval(() => write(': heartbeat\n\n'), 15000);
      heartbeat.unref();
    }
    return true;
  } catch (error) {
    res.off('close', close);
    close();
    throw error;
  }
}
