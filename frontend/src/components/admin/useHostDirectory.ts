import { useEffect, useRef, useState } from 'react';
import { requestJson } from '../../api/client';

type DirectoryHost = { hostid: string; name?: string; host?: string; alias?: string; aliasScope?: string };

export function useHostDirectory(showAdmin: boolean, activeTab: string) {
  const [zabbixHosts, setZabbixHosts] = useState<DirectoryHost[]>([]);
  const [hostState, setHostState] = useState<'loading' | 'error' | 'ready'>('loading');
  const hostRequest = useRef<AbortController | null>(null);
  const fetchZabbixHosts = async () => {
    hostRequest.current?.abort();
    const controller = new AbortController();
    hostRequest.current = controller;
    setHostState('loading');
    try {
      const { hosts, scope } = await requestJson<{ hosts: DirectoryHost[]; scope: string }>(
        '/api/zabbix/hosts', { signal: controller.signal });
      if (!Array.isArray(hosts)) throw new Error();
      if (!controller.signal.aborted) {
        setZabbixHosts(hosts.map((host: DirectoryHost) => ({ ...host, aliasScope: scope })));
        setHostState('ready');
      }
    } catch {
      if (!controller.signal.aborted) setHostState('error');
    }
  };

  const [zabbixSearch, setZabbixSearch] = useState('');
  const [selectedZabbixHostId, setSelectedZabbixHostId] = useState<string | null>(null);

  useEffect(() => {
    if (!showAdmin) return;
    return () => {
      hostRequest.current?.abort();
      setZabbixHosts([]);
      setHostState('loading');
    };
  }, [showAdmin]);

  // The directory can contain thousands of hosts. Other tabs do not need it.
  useEffect(() => {
    if (showAdmin && activeTab === 'zabbix') void fetchZabbixHosts();
  }, [activeTab, showAdmin]);

  return { zabbixHosts, setZabbixHosts, hostState, fetchZabbixHosts, zabbixSearch, setZabbixSearch,
    selectedZabbixHostId, setSelectedZabbixHostId };
}
