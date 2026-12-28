import { requestJson, RequestError } from '../api/client';
import { withDeadline } from './request';

export function whileVisible(start: () => () => void) {
  let stop: (() => void) | undefined;
  function update() {
    if (document.hidden) {
      stop?.();
      stop = undefined;
    } else stop ??= start();
  }
  document.addEventListener('visibilitychange', update);
  update();
  return () => {
    document.removeEventListener('visibilitychange', update);
    stop?.();
  };
}

type Read<T> = {
  url: string;
  body?: string;
  intervalMs?: number;
  receive: (data: T) => void;
  failed: () => void;
  expireSession: () => void;
};

export function readWhileVisible<T>({ url, body, intervalMs, receive, failed, expireSession }: Read<T>) {
  let complete = false;
  return whileVisible(() => {
    let timer: number | undefined;
    let active: AbortController | undefined;
    async function read() {
      if (complete || document.hidden) return;
      active = new AbortController();
      try {
        const result = await withDeadline(signal => requestJson<T>(url, {
          method: body ? 'POST' : 'GET', body, cache: 'no-store', signal,
        }), active);
        if (!active) return;
        receive(result);
      } catch (error) {
        if (!active) return;
        if (error instanceof RequestError && error.status === 401) {
          complete = true;
          expireSession();
          return;
        }
        failed();
      }
      active = undefined;
      if (intervalMs) timer = window.setTimeout(read, intervalMs);
      else complete = true;
    }
    void read();
    return () => {
      window.clearTimeout(timer);
      active?.abort();
      active = undefined;
    };
  });
}
