import { useState, useRef } from 'react';
import { parsePinnedMetricKeys } from '../../utils/pinnedMetrics';
import type { DeviceData } from '../Device3D';

function legacy(host: string) {
  try { return parsePinnedMetricKeys(JSON.parse(localStorage.getItem('vmPinnedKeys_' + host) ?? '[]')); }
  catch { return []; }
}

// Legacy browser pins are promoted only when the user edits that VM.
// Serialize edits per host to avoid rapid clicks saving out of order.
export function useVmPins(device: DeviceData | null, disabled: boolean, refresh: () => Promise<void>, zh: boolean) {
  const queue = useRef(new Map<string, Promise<void>>());
  const [pending, setPending] = useState<Record<string, string[]>>({});
  const pins: Record<string, string[]> = {};
  for (const vm of device?.metrics?.virtualMachines ?? []) {
    const host = vm.hostId;
    pins[host] = pending[host] ?? device?.vmPins?.[host] ?? legacy(host);
  }
  function toggle(host: string, key: string) {
    if (disabled || !device || !pins[host]) return;
    const current = pins[host];
    const keys = current.includes(key) ? current.filter(k => k !== key) : [...current, key];
    if (keys.length > 40 || key.length > 256) {
      window.alert(zh ? '最多釘選 40 項，每個鍵值上限 256 字元。' : 'Up to 40 pins with keys of 256 characters or fewer.');
      return;
    }
    setPending(prev => ({ ...prev, [host]: keys }));
    const task: Promise<void> = (queue.current.get(host) ?? Promise.resolve()).then(async () => {
      try {
        const res = await fetch('/api/devices/' + encodeURIComponent(device.id) + '/vm-pins', {
          method: 'PATCH', headers: { 'Content-Type':'application/json' }, body: JSON.stringify({host,keys}),
        });
        if (!res.ok) throw Error();
        try { localStorage.removeItem('vmPinnedKeys_' + host); } catch { /* optional cache */ }
      } catch {
        if (queue.current.get(host) === task) window.alert(zh ? 'VM 釘選儲存失敗，請重新整理後重試。' : 'VM pins were not saved. Refresh and retry.');
      } finally {
        if (queue.current.get(host) === task) await refresh();
        if (queue.current.get(host) === task) {
          queue.current.delete(host);
          setPending(prev => { const next={...prev}; delete next[host]; return next; });
        }
      }
    });
    queue.current.set(host,task);
  }
  return {vmPinnedKeys:pins, toggleVmPinKey:toggle};
}
