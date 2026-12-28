import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import type { Operations } from '../lib/operations';
import { whileVisible } from '../lib/visibleRead';
import type { Forecast } from '../components/dashboard/ForecastCards';
import { pinLimit } from './useWorkspace';

export type CapacityRow = {
  id: string;
  binding: string;
  forecasts: Pick<Forecast, 'metric' | 'quality' | 'current' | 'criticalHours'>[];
};
type Entry = { row: CapacityRow; expires: number };
type Target = Pick<CapacityRow, 'id' | 'binding'>;

const minute = 60_000;
const ttl = 15 * minute;
const batchSize = 3;

export function useCapacity(workspace: string | undefined, pins: string[], data: Operations) {
  const { expireSession } = useAuth();
  const targets = pins.slice(0, pinLimit).flatMap(id => {
    const binding = data.byId.get(id)?.device.zabbixHostId;
    return binding ? [{ id, binding }] : [];
  });
  const key = JSON.stringify(targets);
  const requests = useRef<number[]>([]);
  const [cache, publish] = useState<{ workspace: string; entries: Map<string, Entry> }>();

  useEffect(() => {
    if (!workspace) {
      publish(undefined);
      return;
    }
    const selected: Target[] = JSON.parse(key);
    const entries = new Map<string, Entry>();
    if (cache?.workspace === workspace) {
      for (const { id, binding } of selected) {
        const hit = cache.entries.get(id);
        if (hit?.row.binding === binding) entries.set(id, hit);
      }
    }
    const scope = workspace;
    const update = () => publish({ workspace: scope, entries: new Map(entries) });
    update();
    if (!selected.length) return;
    return whileVisible(() => {
      let stopped = false;
      let timer: number;
      let active: AbortController | undefined;
      async function next() {
        if (stopped || document.hidden) return;
        const now = Date.now();
        const due = selected.filter(({ id }) => (entries.get(id)?.expires ?? 0) <= now);
        if (due.some(({ id }) => entries.has(id))) {
          for (const { id } of due) entries.delete(id);
          update();
        }
        requests.current = requests.current.filter(time => time + minute > now);
        if (!due.length || requests.current.length >= 8) {
          const wake = due.length ? requests.current[0] + minute
            : Math.min(...selected.map(({ id }) => entries.get(id)!.expires));
          timer = window.setTimeout(next, Math.max(1, wake - now));
          return;
        }
        const batch = due.slice(0, batchSize);
        const params = new URLSearchParams({ workspace: scope, ids: JSON.stringify(batch.map(t => t.id)) });
        const controller = new AbortController();
        active = controller;
        const timeout = window.setTimeout(() => controller.abort(), 27_000);
        requests.current.push(now);
        let rows: CapacityRow[] = [];
        try {
          const res = await fetch('/api/operations/capacity?' + params, { signal: controller.signal, cache: 'no-store' });
          if (stopped) return;
          if (res.status === 401) return expireSession();
          if (res.ok) {
            const body = await res.json();
            if (body.workspace === workspace && Array.isArray(body.rows)) rows = body.rows;
          }
        } catch {
          rows = [];
        } finally {
          window.clearTimeout(timeout);
          active = undefined;
        }
        if (stopped) return;
        for (const target of batch) {
          const row = rows.find(r => r?.id === target.id && r.binding === target.binding && Array.isArray(r.forecasts));
          entries.set(target.id, {
            row: row ?? { ...target, forecasts: [] },
            expires: Date.now() + (row?.forecasts.length ? ttl : minute),
          });
        }
        update();
        void next();
      }
      timer = window.setTimeout(next, 200);
      return () => {
        stopped = true;
        window.clearTimeout(timer);
        active?.abort();
      };
    });
  }, [workspace, key, expireSession]);

  const visible = new Map<string, CapacityRow>();
  if (workspace && cache?.workspace === workspace) {
    for (const { id, binding } of targets) {
      const hit = cache.entries.get(id);
      if (hit && hit.expires > Date.now() && hit.row.binding === binding) visible.set(id, hit.row);
    }
  }
  return visible;
}
