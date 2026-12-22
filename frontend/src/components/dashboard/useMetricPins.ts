import { monitoringText } from '../../i18n/monitoring';
import { useEffect, useRef, useState } from 'react';
import type { DeviceData } from '../../domain/device';
import { parsePinnedMetricKeys, MAX_KEY_LEN, MAX_PINNED_KEYS } from '../../utils/pinnedMetrics';
import { readPreference, writePreference } from '../../lib/preferences';
import { withDeadline } from '../../lib/request';

export type PinReceipt = { id: string; host?: string; keys: string[] };
type Edit = { keys: string[]; task: Promise<void>; controller: AbortController; receipt?: PinReceipt };
type Refresh = (receipt?: PinReceipt) => Promise<void>;

export function withConfirmedPins(device: DeviceData, { id, host, keys }: PinReceipt): DeviceData {
  if (!host) return device.id === id ? { ...device, pinnedMetricKeys: keys } : device;
  if (!device.metrics?.virtualMachines?.some(vm => vm.hostId === host)) return device;
  return { ...device, vmPins: { ...device.vmPins, [host]: keys } };
}

type Failure = { kind: 'limit' | 'save' | 'refresh'; name: string };

// A primary pin belongs to a device. VM pins belong to a host, which may be
// linked to multiple devices. Never promote a legacy browser pin just by looking.
export function useMetricPins(device: DeviceData | null, disabled: boolean, refresh: Refresh, lang: string) {
  const queue = useRef(new Map<string, Edit>());
  const active = useRef(new Set<AbortController>());
  const [pending, setPending] = useState(new Map<string, string[]>());
  function showPending() {
    setPending(new Map(Array.from(queue.current, ([target, edit]) => [target, edit.keys])));
  }
  const [failure, setFailure] = useState<Failure>();
  useEffect(() => {
    const edits = queue.current;
    const requests = active.current;
    if (disabled) {
      setPending(new Map());
      setFailure(undefined);
    }
    return () => {
      for (const request of requests) request.abort();
      requests.clear();
      edits.clear();
    };
  }, [disabled]);

  function read(target: string, stored: unknown) {
    if (disabled) return parsePinnedMetricKeys(stored);
    return pending.get(target) ?? parsePinnedMetricKeys(stored ?? readPreference(target));
  }
  const primary = 'pinnedKeys_' + device?.id;
  const pinnedKeys = device ? read(primary, device.pinnedMetricKeys) : [];
  const vmPinnedKeys = Object.fromEntries((device?.metrics?.virtualMachines ?? []).map(vm => [
    vm.hostId, read('vmPinnedKeys_' + vm.hostId, device?.vmPins?.[vm.hostId]),
  ]));

  function toggle(key: string, host?: string) {
    if (!device || disabled || (host !== undefined && (!host || !Object.hasOwn(vmPinnedKeys, host)))) return;
    const { id, name } = device;
    const target = host ? 'vmPinnedKeys_' + host : primary;
    const previous = queue.current.get(target);
    // The ref includes clicks made before the next React render.
    const current = previous?.keys ?? (host ? vmPinnedKeys[host] : pinnedKeys);
    const keys = current.includes(key) ? current.filter(k => k !== key) : [...current, key];
    if (!key || key !== key.trim() || key.length > MAX_KEY_LEN || keys.length > MAX_PINNED_KEYS) {
      setFailure({ kind: 'limit', name });
      return;
    }
    setFailure(undefined);
    const controller = new AbortController();
    const latest = () => queue.current.get(target)?.controller === controller;
    const task = (previous?.task ?? Promise.resolve()).then(async () => {
      // Logout/unmount invalidates queued edits as well as an active request.
      if (!queue.current.has(target)) return;
      active.current.add(controller);
      let verified = false;
      try {
        await withDeadline(async signal => {
          const endpoint = host ? 'vm-pins' : 'pinned-metrics';
          const response = await fetch('/api/devices/' + encodeURIComponent(id) + '/' + endpoint, {
            method: 'PATCH', signal, headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ host, keys }),
          });
          if (!response.ok) throw new Error('Pin update rejected');
          const receipt = await response.json();
          const saved = host ? receipt.host === host && receipt.keys : receipt.id === id && receipt.pinnedMetricKeys;
          if (JSON.stringify(saved) !== JSON.stringify(keys)) throw new Error('Pin receipt mismatch');
        }, controller);
        const currentEdit = queue.current.get(target);
        if (!controller.signal.aborted && currentEdit) {
          verified = true;
          currentEdit.receipt = { id, host, keys };
          writePreference(target, null);
        }
      } catch {
        if (latest()) setFailure({ kind: 'save', name });
      } finally {
        active.current.delete(controller);
      }
      // Reconcile even when a response was lost: the write may have landed.
      if (!latest()) return;
      try { await refresh(queue.current.get(target)?.receipt); }
      catch { if (verified && latest()) setFailure({ kind: 'refresh', name }); }
      if (!latest()) return;
      queue.current.delete(target);
      showPending();
    });
    queue.current.set(target, { keys, task, controller, receipt: previous?.receipt });
    showPending();
  }

  const messages = {
    limit: monitoringText(lang, 'useMetricPins.upTo40PinsWithKeysOf'),
    save: monitoringText(lang, 'useMetricPins.pinChangesNotConfirmedCheckTheCurrent'),
    refresh: monitoringText(lang, 'useMetricPins.couldNotRefreshPinsPleaseReload'),
  };
  return {
    pinnedKeys, vmPinnedKeys,
    togglePinKey: (key: string) => toggle(key),
    toggleVmPinKey: (host: string, key: string) => toggle(key, host),
    pinError: failure && failure.name + ' · ' + messages[failure.kind],
    clearPinError: () => setFailure(undefined),
  };
}
