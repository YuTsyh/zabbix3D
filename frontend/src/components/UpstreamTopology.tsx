import { cablingText } from '../i18n/cabling';
import { usePanelBody } from './PanelBody';
import { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import {
  buildDeviceNameIndex,
  traceNetworkNeighbors,
  tracePowerUpstream,
  type TopologyHop,
} from '../utils';
import { CableIcon, LightningIcon } from './Icons';
import { indexDeviceConnections, type ConnectionIndex, type DeviceConnectionRow } from '../lib/connectionIndex';
import css from './dashboard/Telemetry.module.css';
import ConnectionMap from './LazyConnectionMap';
import styles from './DashboardView.module.css';

interface UpstreamTopologyProps {
  deviceId: string;
  rooms: any[];
  connections: readonly DeviceConnectionRow[];
  connectionIndex?: ConnectionIndex;
  onSelectDeviceId?: (id: string) => void;
  onLocateDeviceId?: (id: string) => void;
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
  connectionIndex,
  onSelectDeviceId,
  onLocateDeviceId,
  onExpandedRelatedIdsChange,
  defaultExpanded = false,
}: UpstreamTopologyProps) {
  const { language } = useLanguage();
  const [mapOpen, setMapOpen] = useState(false);
  const [expanded, setExpanded] = useState(defaultExpanded);

  const body = usePanelBody(expanded);
  const directory = useMemo(() => connectionIndex ?? indexDeviceConnections(connections), [connectionIndex, connections]);
  const showNames = body.present || mapOpen;
  const index = useMemo(() => showNames ? buildDeviceNameIndex(rooms) : new Map(), [rooms, showNames]);
  const powerChains = useMemo(
    () => body.present ? tracePowerUpstream(deviceId, directory.getGraph(), index) : [],
    [body.present, deviceId, directory, index]
  );
  const netChains = useMemo(
    () => body.present ? traceNetworkNeighbors(deviceId, directory.getGraph(), index).map(hop => [hop]) : [],
    [body.present, deviceId, directory, index]
  );

  const loads = useMemo(() => !body.present ? [] : (directory.getGraph().get(deviceId) ?? [])
    .filter(edge => edge.kind === 'load')
    .map(edge => [{
      deviceId: edge.id, deviceName: index.get(edge.id)?.name ?? edge.id,
      viaLocalPort: edge.local, viaPeerPort: edge.peer, kind: 'power' as const,
    }]), [body.present, deviceId, directory, index]);
  const sections = [
    { title: cablingText(language, 'upstreamTopology.powerSources'), chains: powerChains, kind: 'feed' },
    { title: cablingText(language, 'upstreamTopology.poweredDevices'), chains: loads, kind: 'load' },
    { title: cablingText(language, 'upstreamTopology.networkPeers'), chains: netChains, kind: 'network' },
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

  if (!directory.forDevice(deviceId).incident.length) return null;
  return <>
    <div className={css.row}>
      <button type="button" className={css.disclosure} aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>
        {cablingText(language, 'upstreamTopology.connections')} {body.present && <small>{relatedIds.length}</small>}
      </button>
      <button type="button" data-tour="open-map" className={css.mapButton} onClick={() => setMapOpen(true)}>
        {cablingText(language, 'upstreamTopology.2dMap')}
      </button>
    </div>
    {mapOpen && <ConnectionMap zh={language === 'zh'} id={deviceId} index={index} cables={connections}
      connectionIndex={directory} close={() => setMapOpen(false)} locate={onLocateDeviceId ?? onSelectDeviceId} />}
    {body.present && <div {...body.props}><div>
      {!relatedIds.length && <p>{cablingText(language, 'upstreamTopology.unknownPortTypes')}</p>}
      {sections.map(({ title, chains, kind }) => chains.length ? (
        <div className={styles.topoSection} key={kind}>
          <div className={styles.topoSectionTitle}>
            {kind === 'network' ? <CableIcon size={13} /> : <LightningIcon size={13} />}
            {title}
          </div>
          <ChainView chains={chains} load={kind === 'load'} onSelect={onSelectDeviceId} />
        </div>
      ) : null)}
    </div></div>}
  </>;
}
