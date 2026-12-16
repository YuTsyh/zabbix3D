import { PanelBody } from './PanelBody';
import { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import {
  buildDeviceNameIndex,
  traceNetworkNeighbors,
  tracePowerUpstream,
  type TopologyHop,
} from '../utils';
import { CableIcon, LightningIcon } from './Icons';
import { buildGraph } from '../lib/connectionGraph';
import css from './dashboard/Telemetry.module.css';
import ConnectionMap from './ConnectionMap';
import styles from './DashboardView.module.css';

interface UpstreamTopologyProps {
  deviceId: string;
  rooms: any[];
  connections: any[];
  onSelectDeviceId?: (id: string) => void;
  /**
   * When expanded, report upstream/network peer ids so 3D can treat them as related.
   * Collapsed / unmount → empty array.
   */
  onExpandedRelatedIdsChange?: (ids: string[]) => void;
  /** Default collapsed */
  defaultExpanded?: boolean;
}

function ChainView({
  chains,
  onSelect,
  load,
}: {
  chains: TopologyHop[][];
  onSelect?: (id: string) => void;
  load: boolean;
}) {
  return (
    <div className={styles.topoChains}>
      {chains.map((chain, ci) => (
        <div key={ci} className={styles.topoChain}>
          {chain.map((hop, hi) => (
            <span key={`${hop.deviceId}-${hi}`} className={styles.topoHopWrap}>
              {hi > 0 && <span className={styles.topoArrow} aria-hidden>←</span>}
              <button
                type="button"
                data-tour="topo-peer" className={styles.topoNode}
                onClick={() => onSelect?.(hop.deviceId)}
                title={hop.deviceName}
              >
                <span className={styles.topoNodeName}>{hop.deviceName}</span>
                {hop.deviceType && (
                  <span className={styles.topoNodeMeta}>{hop.deviceType}</span>
                )}
                <span className={styles.topoNodePorts}>
                  {hop.viaLocalPort} {hop.kind === 'network' ? '↔' : load ? '→' : '←'} {hop.viaPeerPort}
                </span>
              </button>
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

export default function UpstreamTopology({
  deviceId,
  rooms,
  connections,
  onSelectDeviceId,
  onExpandedRelatedIdsChange,
  defaultExpanded = false,
}: UpstreamTopologyProps) {
  const { language } = useLanguage();
  const [mapOpen, setMapOpen] = useState(false);
  const [expanded, setExpanded] = useState(defaultExpanded);

  const index = useMemo(() => buildDeviceNameIndex(rooms), [rooms]);
  const powerChains = useMemo(
    () => tracePowerUpstream(deviceId, connections, index),
    [deviceId, connections, index]
  );
  const netHops = useMemo(
    () => traceNetworkNeighbors(deviceId, connections, index),
    [deviceId, connections, index]
  );
  const netChains = useMemo(() => netHops.map((h) => [h]), [netHops]);

  const loads = useMemo(() => (buildGraph(connections).get(deviceId) ?? [])
    .filter(edge => edge.kind === 'load')
    .map(edge => [{
      deviceId: edge.id, deviceName: index.get(edge.id)?.name ?? edge.id,
      viaLocalPort: edge.local, viaPeerPort: edge.peer, kind: 'power' as const,
    }]), [deviceId, connections, index]);
  const sections = [
    { title: language === 'zh' ? '供電來源' : 'Power sources', chains: powerChains, kind: 'feed' },
    { title: language === 'zh' ? '受電設備' : 'Powered devices', chains: loads, kind: 'load' },
    { title: language === 'zh' ? '網路鄰居' : 'Network peers', chains: netChains, kind: 'network' },
  ];
  const relatedIds = useMemo(() => Array.from(new Set(
    [...powerChains, ...loads, ...netChains].flat().map(hop => hop.deviceId)
  )), [powerChains, loads, netChains]);
  useEffect(() => { setExpanded(defaultExpanded); }, [deviceId, defaultExpanded]);
  useEffect(() => {
    if (!expanded) return;
    onExpandedRelatedIdsChange?.(relatedIds);
    return () => onExpandedRelatedIdsChange?.([]);
  }, [expanded, relatedIds, onExpandedRelatedIdsChange]);

  if (!connections.some(c => c.sourceDeviceId === deviceId || c.targetDeviceId === deviceId)) return null;
  return <>
    <div className={css.row}>
      <button type="button" className={css.disclosure} aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>
        {language === 'zh' ? '連接關係' : 'Connections'} <small>{relatedIds.length}</small>
      </button>
      <button type="button" data-tour="open-map" className={css.mapButton} onClick={() => setMapOpen(true)}>
        {language === 'zh' ? '2D 線路圖' : '2D map'}
      </button>
    </div>
    {mapOpen && <ConnectionMap zh={language === 'zh'} id={deviceId} index={index} cables={connections}
      close={() => setMapOpen(false)} locate={onSelectDeviceId} />}
    <PanelBody open={expanded}>
      {!relatedIds.length && <p>{language === 'zh' ? '無法判斷連接埠類型' : 'Unknown port types'}</p>}
      {sections.map(({ title, chains, kind }) => chains.length ? (
        <div className={styles.topoSection} key={kind}>
          <div className={styles.topoSectionTitle}>
            {kind === 'network' ? <CableIcon size={13} /> : <LightningIcon size={13} />}
            {title}
          </div>
          <ChainView chains={chains} load={kind === 'load'} onSelect={onSelectDeviceId} />
        </div>
      ) : null)}
    </PanelBody>
  </>;
}
