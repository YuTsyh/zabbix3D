import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { withDeadline } from '../lib/request';

export function useMonitoringSync(isFallback: boolean, admin: boolean, fetchDashboardData: () => Promise<void>) {
  const { expireSession } = useAuth();
  const [zabbixSyncStatus, setZabbixSyncStatus] = useState<{
    sites?: {name:string;url:string}[]; web?: string; configured?: boolean;
    intervalSec?: number;
    clockOffset?: number;
    lastError: string | null;
    lastSuccessAt: string | null;
  } | null>(null);
  const [syncingZabbix, setSyncingZabbix] = useState(false);
  const [syncComplete, setSyncComplete] = useState(false);
  // Cancel stale status reads when an administrator starts a manual sync.
  const syncPoll = useRef<AbortController | null>(null);
  const manualSync = useRef<AbortController | null>(null);
  function cancelPoll() {
    syncPoll.current?.abort();
    syncPoll.current = null;
  }

  useEffect(() => {
    if (!syncComplete) return;
    const timer = window.setTimeout(() => setSyncComplete(false), 4000);
    return () => window.clearTimeout(timer);
  }, [syncComplete]);

  const handleForceZabbixSync = async () => {
    if (manualSync.current || isFallback || !admin) return;
    setSyncComplete(false);
    const controller = new AbortController();
    manualSync.current = controller;
    const { signal } = controller;
    cancelPoll();
    setSyncingZabbix(true);
    try {
      const res = await fetch('/api/sync/zabbix', { method: 'POST', signal });
      if (signal.aborted) return;
      if (res.status === 401) return expireSession();
      const data = await res.json();
      if (signal.aborted) return;
      if (!res.ok || !data.sync?.ok) throw new Error('Sync failed');
      const clockOffset = data.sync.serverTime - Date.now();
      setZabbixSyncStatus(prev => ({ ...prev, clockOffset, lastError: null, lastSuccessAt: data.sync.lastSuccessAt }));
      setSyncComplete(true);
      await fetchDashboardData();
    } catch {
      if (signal.aborted) return;
      setZabbixSyncStatus(prev => ({
        ...prev, lastError: 'failed',
        lastSuccessAt: prev?.lastSuccessAt ?? null,
      }));
    } finally {
      if (manualSync.current === controller) {
        manualSync.current = null;
        setSyncingZabbix(false);
      }
    }
  };

  function cancelSync() {
    cancelPoll();
    manualSync.current?.abort();
    manualSync.current = null;
    setSyncingZabbix(false);
    setSyncComplete(false);
  }

  useEffect(() => {
    if (isFallback) return;
    const pollSync = async () => {
      if (document.hidden || manualSync.current || syncPoll.current) return;
      const controller = new AbortController();
      syncPoll.current = controller;
      const { signal } = controller;
      try {
        const { res, data } = await withDeadline(async signal => {
          const res = await fetch('/api/sync/zabbix/status', { signal });
          return { res, data: res.ok ? await res.json() : null };
        }, controller);
        if (signal.aborted) return;
        if (res.status === 401) return expireSession();
        if (!res.ok) throw new Error('Status unavailable');
        setZabbixSyncStatus({
          sites:data.sites, web: data.web, configured: data.configured, intervalSec: data.intervalSec, clockOffset: data.serverTime - Date.now(),
          lastError: data.lastError ?? null,
          lastSuccessAt: data.lastSuccessAt ?? null,
        });
      } catch {
        if (syncPoll.current === controller) setZabbixSyncStatus(prev => ({
          ...prev, lastError: 'unavailable',
          lastSuccessAt: prev?.lastSuccessAt ?? null,
        }));
      } finally {
        if (syncPoll.current === controller) syncPoll.current = null;
      }
    };
    void pollSync();
    const interval = setInterval(() => { void pollSync(); }, 30000);
    document.addEventListener('visibilitychange', pollSync);
    return () => {
      document.removeEventListener('visibilitychange', pollSync);
      cancelSync();
      clearInterval(interval);
    };
  }, [expireSession, isFallback]);

  function connectionChanged(configured: boolean) {
    cancelSync();
    setZabbixSyncStatus({ configured, lastSuccessAt: null, lastError: null });
  }
  return { zabbixSyncStatus, syncingZabbix, syncComplete, handleForceZabbixSync, connectionChanged };
}
