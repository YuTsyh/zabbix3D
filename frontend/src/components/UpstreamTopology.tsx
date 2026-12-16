import { PanelBody } from './PanelBody';
import { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import {
  buildDeviceNameIndex,
  traceNetworkNeighbors,
  tracePowerUpstream,
  type TopologyHop,
} from '../utils';
import { CableIcon, LightningIcon, PowerIcon } from './Icons';
import ConnectionMap from './ConnectionMap';
import styles from './DashboardView.module.css';

interface UpstreamTopologyProps {
  deviceId: string;
  deviceName: string;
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
  emptyZh,
  emptyEn,
  language,
}: {
  chains: TopologyHop[][];
  onSelect?: (id: string) => void;
  emptyZh: string;
  emptyEn: string;
  language: string;
}) {
  if (!chains.length) {
    return (
      <div className={styles.topoEmpty}>
        {language === 'zh' ? emptyZh : emptyEn}
      </div>
    );
  }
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
                title={`${hop.viaLocalPort} <- ${hop.viaPeerPort}`}
              >
                <span className={styles.topoNodeName}>{hop.deviceName}</span>
                {hop.deviceType && (
                  <span className={styles.topoNodeMeta}>{hop.deviceType}</span>
                )}
                <span className={styles.topoNodePorts}>
                  {hop.viaPeerPort} {'->'} {hop.viaLocalPort}
                </span>
              </button>
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Collect all device ids appearing in power upstream chains + network neighbors. */
export function collectTopologyRelatedIds(
  deviceId: string,
  connections: any[],
  rooms: any[]
): string[] {
  const index = buildDeviceNameIndex(rooms);
  const powerChains = tracePowerUpstream(deviceId, connections, index);
  const netHops = traceNetworkNeighbors(deviceId, connections, index);
  const ids = new Set<string>();
  for (const chain of powerChains) {
    for (const hop of chain) {
      if (hop.deviceId) ids.add(hop.deviceId);
    }
  }
  for (const hop of netHops) {
    if (hop.deviceId) ids.add(hop.deviceId);
  }
  return Array.from(ids);
}

export default function UpstreamTopology({
  deviceId,
  deviceName,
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

  const relatedIds = useMemo(
    () => collectTopologyRelatedIds(deviceId, connections, rooms),
    [deviceId, connections, rooms]
  );

  // Reset collapse when device changes
  useEffect(() => {
    setExpanded(defaultExpanded);
  }, [deviceId, defaultExpanded]);

  useEffect(() => {
    onExpandedRelatedIdsChange?.(expanded ? relatedIds : []);
    return () => {
      onExpandedRelatedIdsChange?.([]);
    };
  }, [expanded, relatedIds, onExpandedRelatedIdsChange]);

  const hopCount = relatedIds.length;

  return (
    <div className={styles.topoPanel} style={{ marginTop: 12 }}>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          background: 'none',
          border: 'none',
          padding: '4px 0',
          cursor: 'pointer',
          color: 'inherit',
        }}
        aria-expanded={expanded}
      >
        <span className={styles.blockTitle} style={{ margin: 0 }}>
          {expanded ? '▼' : '▶'}{' '}
          {language === 'zh' ? '連接關係' : 'Connections'}
          {hopCount > 0 ? (
            <span style={{ fontWeight: 400, color: 'var(--text-muted)', marginLeft: 6 }}>
              ({hopCount})
            </span>
          ) : null}
        </span>
        <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>
          {expanded
            ? (language === 'zh' ? '收合' : 'Hide')
            : (language === 'zh' ? '展開' : 'Show')}
        </span>
      </button>

      <div className="panel-summary" aria-hidden={expanded}>
        <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)', paddingTop: 2 }}>
          {language === 'zh'
            ? '展開可看供電來源／網路鄰居，並在 3D 一併高亮上游相關設備'
            : 'Expand for power/network path; 3D highlights upstream peers'}
        </div>
      </div>

      <PanelBody open={expanded}>
          <button type="button" data-tour="open-map" className={styles.topoNode} onClick={() => setMapOpen(true)}>
            {language === 'zh' ? '2D 連接圖與影響預覽' : '2D map & impact preview'} ↗
          </button>
          {mapOpen && <ConnectionMap zh={language === 'zh'} id={deviceId} index={index} cables={connections}
            close={() => setMapOpen(false)} locate={onSelectDeviceId} />}
          <div className={styles.topoSelf} style={{ marginTop: 8 }}>
            <span className={styles.topoSelfLabel}>
              {language === 'zh' ? '這台設備' : 'This device'}
            </span>
            <strong>{deviceName}</strong>
          </div>

          <div className={styles.topoSection}>
            <div className={styles.topoSectionTitle}>
              <LightningIcon size={12} style={{ color: 'var(--tone-warn)' }} />
              {language === 'zh' ? '供電來源（← 往電源端）' : 'Power source (<- toward supply)'}
            </div>
            <div className={styles.topoHint}>
              {language === 'zh'
                ? '從這台的電源輸入往回找插座、PDU、UPS'
                : 'From power-in ports back to outlet / PDU / UPS'}
            </div>
            <ChainView
              chains={powerChains}
              onSelect={onSelectDeviceId}
              emptyZh="目前沒有電源線路可追"
              emptyEn="No power path found"
              language={language}
            />
          </div>

          <div className={styles.topoSection}>
            <div className={styles.topoSectionTitle}>
              <CableIcon size={12} style={{ color: 'var(--color-neon)' }} />
              {language === 'zh' ? '相連網路設備' : 'Linked network devices'}
            </div>
            <div className={styles.topoHint}>
              {language === 'zh'
                ? '透過網路埠直接相連的設備（點一下可切換）'
                : 'Devices linked by network ports (click to select)'}
            </div>
            <ChainView
              chains={netChains}
              onSelect={onSelectDeviceId}
              emptyZh="目前沒有網路線路"
              emptyEn="No network links"
              language={language}
            />
          </div>

          <div className={styles.topoLegend}>
            <PowerIcon size={10} />
            <span>
              {language === 'zh'
                ? '箭頭 ← 表示往這台設備的方向；展開時上游設備會在 3D 顯示為相關'
                : 'Arrow <- toward this device; expanded peers stay solid in 3D'}
            </span>
          </div>
      </PanelBody>
    </div>
  );
}
