import { useMemo } from 'react';
import styles from '../DashboardView.module.css';
import { CableIcon, CloseIcon, LightningIcon, PowerIcon } from '../Icons';
import {
  deviceHasFreeCompatiblePort,
  listDevicesInRoom,
  type PairPortType,
} from '../../utils';
export type PairingSource = {
  deviceId: string;
  port: string;
  type: PairPortType;
  deviceName: string;
};

/** ASCII-safe link separator (avoid broken `` in some encodings). */
export const PORT_LINK = '->';

type PortEntry = { name: string; type: PairPortType };

function portCount(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : parseInt(String(raw ?? '0'), 10);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function listAllPorts(model: any): PortEntry[] {
  const ports: PortEntry[] = [];
  const inputs = portCount(model?.powerInputs);
  const outlets = portCount(model?.powerOutlets);
  const nets = portCount(model?.networkPorts);
  for (let i = 1; i <= inputs; i++) {
    ports.push({ name: `Power Input ${i}`, type: 'INPUT' });
  }
  for (let i = 1; i <= outlets; i++) {
    ports.push({ name: `Outlet ${i}`, type: 'OUTLET' });
  }
  for (let i = 1; i <= nets; i++) {
    ports.push({ name: `Port ${i}`, type: 'NET' });
  }
  return ports;
}

function findPortConnection(deviceId: string, port: string, connections: any[]) {
  return (connections || []).find(
    (c: any) =>
      (c.sourceDeviceId === deviceId && c.sourcePort === port)
      || (c.targetDeviceId === deviceId && c.targetPort === port)
  );
}

function peerInfo(deviceId: string, conn: any) {
  if (conn.sourceDeviceId === deviceId) {
    return {
      peerId: conn.targetDeviceId,
      peerPort: conn.targetPort,
      peerName: conn.targetDevice?.name || String(conn.targetDeviceId || '?').slice(0, 8),
      localPort: conn.sourcePort,
    };
  }
  return {
    peerId: conn.sourceDeviceId,
    peerPort: conn.sourcePort,
    peerName: conn.sourceDevice?.name || String(conn.sourceDeviceId || '?').slice(0, 8),
    localPort: conn.targetPort,
  };
}

/** Compatible free port type needed on the peer. */
export function neededPeerType(sourceType: PairPortType): PairPortType {
  if (sourceType === 'INPUT') return 'OUTLET';
  if (sourceType === 'OUTLET') return 'INPUT';
  return 'NET';
}

export function freePortsOfType(device: any, type: PairPortType, connections: any[]): string[] {
  if (!device?.assetModel) return [];
  const used = new Set<string>();
  for (const c of connections || []) {
    if (c.sourceDeviceId === device.id && c.sourcePort) used.add(c.sourcePort);
    if (c.targetDeviceId === device.id && c.targetPort) used.add(c.targetPort);
  }
  const model = device.assetModel;
  const names: string[] = [];
  if (type === 'INPUT') {
    const nMax = portCount(model.powerInputs);
    for (let i = 1; i <= nMax; i++) {
      const n = `Power Input ${i}`;
      if (!used.has(n)) names.push(n);
    }
  } else if (type === 'OUTLET') {
    const nMax = portCount(model.powerOutlets);
    for (let i = 1; i <= nMax; i++) {
      const n = `Outlet ${i}`;
      if (!used.has(n)) names.push(n);
    }
  } else {
    const nMax = portCount(model.networkPorts);
    for (let i = 1; i <= nMax; i++) {
      const n = `Port ${i}`;
      if (!used.has(n)) names.push(n);
    }
  }
  return names;
}

/** Power: Outlet is always source; Input is target. Net: pairing side as source. */
export function buildCreateArgs(
  pairing: PairingSource,
  peerId: string,
  peerPort: string
): { srcId: string; srcPort: string; tgtId: string; tgtPort: string } {
  if (pairing.type === 'OUTLET') {
    return { srcId: pairing.deviceId, srcPort: pairing.port, tgtId: peerId, tgtPort: peerPort };
  }
  if (pairing.type === 'INPUT') {
    return { srcId: peerId, srcPort: peerPort, tgtId: pairing.deviceId, tgtPort: pairing.port };
  }
  return { srcId: pairing.deviceId, srcPort: pairing.port, tgtId: peerId, tgtPort: peerPort };
}

function typeLabel(type: PairPortType, language: 'en' | 'zh') {
  if (language === 'zh') {
    if (type === 'INPUT') return '電源輸入';
    if (type === 'OUTLET') return '電源輸出';
    return '網路';
  }
  if (type === 'INPUT') return 'Power in';
  if (type === 'OUTLET') return 'Power out';
  return 'Network';
}

function TypeIcon({ type }: { type: PairPortType }) {
  if (type === 'INPUT') return <PowerIcon size={12} style={{ color: 'var(--tone-warn)' }} />;
  if (type === 'OUTLET') return <LightningIcon size={12} style={{ color: 'var(--tone-warn)' }} />;
  return <CableIcon size={12} style={{ color: 'var(--color-neon)' }} />;
}

export interface DeviceCablingPanelProps {
  canManage: boolean;
  selectedDevice: any;
  language: 'en' | 'zh';
  t: (key: string) => string;
  rooms: any[];
  selectedRoom: any | null;
  allConnections: any[];
  outboundConnections: any[];
  inboundConnections: any[];
  pairingSource: PairingSource | null;
  setPairingSource: (p: PairingSource | null) => void;
  onCreateConnection: (srcId: string, srcPort: string, tgtId: string, tgtPort: string) => Promise<boolean>;
  onDeleteConnection: (connId: string) => Promise<boolean>;
  onSelectDeviceById: (id: string) => void;
  /** Connect mode: jump selection to peer B (keep pairingSource; user clicks「接上」). */
  onPickPairingPeer?: (deviceId: string) => void;
  pinnedCableId: string | null;
  onPinnedCableChange: (id: string | null) => void;
}

/**
 * Pre-split pairing UX:
 * 1) List every port on this device
 * 2) Free port → "連接" enters connect mode
 * 3) Show other devices that still have free compatible ports; click jumps to them
 * 4) On peer device, free matching ports show "接上" to finish (or pick in 3D)
 */
export default function DeviceCablingPanel(props: DeviceCablingPanelProps) {
  const {
    canManage,
    selectedDevice,
    language,
    t,
    rooms,
    selectedRoom,
    allConnections,
    outboundConnections,
    inboundConnections,
    pairingSource,
    setPairingSource,
    onCreateConnection,
    onDeleteConnection,
    onSelectDeviceById,
    onPickPairingPeer,
    pinnedCableId,
    onPinnedCableChange,
  } = props;

  const connections = useMemo(() => {
    if (allConnections.length > 0) return allConnections;
    return [...outboundConnections, ...inboundConnections];
  }, [allConnections, outboundConnections, inboundConnections]);

  const deviceConns = useMemo(() => {
    const id = selectedDevice.id;
    return connections.filter(
      (c: any) => c.sourceDeviceId === id || c.targetDeviceId === id
    );
  }, [selectedDevice.id, connections]);

  // Prefer nested model; fall back to top-level counts if assetModel missing fields
  const ports = useMemo(() => {
    const m = selectedDevice.assetModel || {};
    return listAllPorts({
      powerInputs: m.powerInputs ?? selectedDevice.powerInputs,
      powerOutlets: m.powerOutlets ?? selectedDevice.powerOutlets,
      networkPorts: m.networkPorts ?? selectedDevice.networkPorts,
    });
  }, [selectedDevice]);

  const roomDevices = useMemo(() => {
    const room = selectedRoom
      || rooms.find((r: any) =>
        (r.devices || []).some((d: any) => d.id === selectedDevice.id)
        || (r.racks || []).some((rk: any) =>
          (rk.devices || []).some((d: any) => d.id === selectedDevice.id)
        )
      );
    if (!room) return [];
    return listDevicesInRoom(room);
  }, [selectedRoom, rooms, selectedDevice.id]);

  /** Devices with at least one free port compatible with current pairing. */
  const pairingTargets = useMemo(() => {
    if (!pairingSource) return [];
    return roomDevices
      .filter(
        (d: any) =>
          d.id !== pairingSource.deviceId
          && deviceHasFreeCompatiblePort(d, pairingSource.type, connections)
      )
      .map((d: any) => {
        const free = freePortsOfType(d, neededPeerType(pairingSource.type), connections);
        const place =
          d.placement === 'FLOOR'
            ? (language === 'zh' ? '地板' : 'Floor')
            : [d.rackName, d.uPosition != null ? `U${d.uPosition}` : ''].filter(Boolean).join(' ');
        return {
          id: d.id,
          name: d.name as string,
          place,
          freePorts: free,
        };
      });
  }, [pairingSource, roomDevices, connections, language]);

  const isPairingHere =
    pairingSource != null && pairingSource.deviceId === selectedDevice.id;
  const isPairingPeer =
    pairingSource != null && pairingSource.deviceId !== selectedDevice.id;

  const startPair = (port: PortEntry) => {
    // Peer device during connect mode: never start a new pair (would replace A→B and look like "reset")
    if (pairingSource && pairingSource.deviceId !== selectedDevice.id) {
      return;
    }
    if (
      pairingSource
      && pairingSource.deviceId === selectedDevice.id
      && pairingSource.port === port.name
    ) {
      setPairingSource(null);
      return;
    }
    setPairingSource({
      deviceId: selectedDevice.id,
      port: port.name,
      type: port.type,
      deviceName: selectedDevice.name,
    });
  };

  const finishOnThisPort = async (port: PortEntry) => {
    if (!pairingSource) return;
    if (port.type !== neededPeerType(pairingSource.type)) return;
    const { srcId, srcPort, tgtId, tgtPort } = buildCreateArgs(
      pairingSource,
      selectedDevice.id,
      port.name
    );
    const ok = await onCreateConnection(srcId, srcPort, tgtId, tgtPort);
    if (ok) setPairingSource(null);
  };

  const jumpToTarget = (deviceId: string) => {
    if (onPickPairingPeer) {
      onPickPairingPeer(deviceId);
      return;
    }
    onSelectDeviceById(deviceId);
  };

  /** One-click link onto peer's first free compatible port (no need to open B first). */
  const linkToTargetFirstFree = async (deviceId: string, freePorts: string[]) => {
    if (!pairingSource || freePorts.length === 0) return;
    const { srcId, srcPort, tgtId, tgtPort } = buildCreateArgs(
      pairingSource,
      deviceId,
      freePorts[0]
    );
    const ok = await onCreateConnection(srcId, srcPort, tgtId, tgtPort);
    if (ok) setPairingSource(null);
  };

  const needType = pairingSource ? neededPeerType(pairingSource.type) : null;
  const peerFinishCount =
    isPairingPeer && needType
      ? ports.filter(
        (p) =>
          p.type === needType
          && !findPortConnection(selectedDevice.id, p.name, deviceConns)
      ).length
      : 0;

  const pairingBanner = pairingSource ? (
    <div
      style={{
        padding: '10px 12px',
        borderRadius: 4,
        border: '1px solid var(--color-neon)',
        background: 'rgba(0, 240, 255, 0.08)',
        fontSize: '0.72rem',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <div>
          <div style={{ color: 'var(--text-secondary)', marginBottom: 4 }}>
            {language === 'zh' ? '連接模式' : 'Connect mode'}
          </div>
          <div>
            <strong style={{ color: 'var(--color-neon)' }}>{pairingSource.deviceName}</strong>
            <span style={{ color: 'var(--text-muted)' }}> · {pairingSource.port}</span>
          </div>
          <div style={{ marginTop: 6, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
            {isPairingHere
              ? (language === 'zh'
                ? `請點下方可連設備或 3D 點 B，再到 B 上按「接上」。`
                : `Click a target below or in 3D, then press Link on B.`)
              : peerFinishCount > 0
                ? (language === 'zh'
                  ? `請在下方按相容空埠的「接上」（需 ${typeLabel(needType!, language)}）。`
                  : `Press Link on a free ${typeLabel(needType!, 'en')} port.`)
                : (language === 'zh'
                  ? `此設備沒有可用的「${typeLabel(needType!, language)}」空埠，請換一台或取消。`
                  : `No free ${typeLabel(needType!, 'en')} port here — pick another device or Cancel.`)}
          </div>
        </div>
        <button
          type="button"
          className="btn-cyber"
          style={{ padding: '4px 10px', fontSize: '0.65rem', flexShrink: 0 }}
          onClick={() => setPairingSource(null)}
        >
          {language === 'zh' ? '取消' : 'Cancel'}
        </button>
      </div>

      {isPairingHere && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
            {language === 'zh'
              ? `可連接的設備（尚有 ${typeLabel(needType!, language)} 空埠）`
              : `Devices with free ${typeLabel(needType!, 'en')} ports`}
          </div>
          {pairingTargets.length === 0 && (
            <div style={{ color: 'var(--color-warning)', fontSize: '0.68rem' }}>
              {language === 'zh'
                ? '此機房沒有其他可接的設備'
                : 'No other devices with free matching ports in this room'}
            </div>
          )}
          {pairingTargets.map((d) => (
            <div
              key={d.id}
              style={{
                textAlign: 'left',
                background: 'var(--surface-inset)',
                border: '1px solid var(--border-glass)',
                borderRadius: 4,
                padding: '8px 10px',
                color: 'var(--text-primary)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <button
                type="button"
                onClick={() => jumpToTarget(d.id)}
                style={{
                  textAlign: 'left',
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  cursor: 'pointer',
                  color: 'inherit',
                  flex: 1,
                  minWidth: 0,
                }}
              >
                <div style={{ fontWeight: 600, color: 'var(--color-neon)' }}>{d.name}</div>
                <div style={{ fontSize: '0.65rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                  {d.place}
                  {d.freePorts.length > 0
                    ? ` · ${language === 'zh' ? '空埠' : 'free'}: ${d.freePorts.slice(0, 4).join(', ')}${d.freePorts.length > 4 ? '…' : ''}`
                    : ''}
                </div>
                <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', marginTop: 2 }}>
                  {language === 'zh' ? '點名稱選取，或右側直接「接上」' : 'Click name to select, or Link'}
                </div>
              </button>
              {d.freePorts.length > 0 && (
                <button
                  type="button"
                  className="btn-cyber"
                  style={{
                    padding: '4px 10px',
                    fontSize: '0.65rem',
                    flexShrink: 0,
                    borderColor: 'var(--color-neon)',
                  }}
                  onClick={() => { void linkToTargetFirstFree(d.id, d.freePorts); }}
                >
                  {language === 'zh' ? '接上' : 'Link'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  ) : null;

  if (ports.length === 0) {
    return (
      <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ borderTop: '1px solid var(--border-glass)', margin: '8px 0' }} />
        <span className={styles.blockTitle} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <CableIcon size={12} style={{ color: 'var(--color-neon)' }} />
          {t('cablingOutletMappings')}
        </span>
        {pairingBanner}
        <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 6 }}>
          {language === 'zh'
            ? '此型號尚未設定接線埠。請在管理 → 型號 設定電源輸入／輸出與網路埠數量。'
            : 'No ports on this model. Set counts under Admin → Models.'}
        </div>
      </div>
    );
  }

  return (
    <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
      <div style={{ borderTop: '1px solid var(--border-glass)', margin: '8px 0' }} />
      <span className={styles.blockTitle} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <CableIcon size={12} style={{ color: 'var(--color-neon)' }} />
        {t('cablingOutletMappings')}
      </span>

      {pairingBanner}

      {/* Full port list — peer mode: finishable ports first so「接上」is easy to find on PDUs */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {[...ports]
          .sort((a, b) => {
            if (!isPairingPeer || !needType) return 0;
            const aFin = a.type === needType ? 0 : 1;
            const bFin = b.type === needType ? 0 : 1;
            return aFin - bFin;
          })
          .map((port) => {
          const conn = findPortConnection(selectedDevice.id, port.name, deviceConns);
          const isActivePair =
            pairingSource != null
            && pairingSource.deviceId === selectedDevice.id
            && pairingSource.port === port.name;
          const canFinish =
            isPairingPeer
            && pairingSource != null
            && !conn
            && port.type === neededPeerType(pairingSource.type);
          // On peer B: only「接上」for matching free ports — never「連接」(would replace pair source)
          const showAction = !conn && (canFinish || !isPairingPeer);

          return (
            <div
              key={port.name}
              style={{
                fontSize: '0.7rem',
                background: isActivePair
                  ? 'rgba(0, 240, 255, 0.12)'
                  : canFinish
                    ? 'rgba(0, 255, 135, 0.08)'
                    : 'rgba(255,255,255,0.02)',
                border: `1px solid ${
                  isActivePair
                    ? 'var(--color-neon)'
                    : canFinish
                      ? 'rgba(0, 255, 135, 0.45)'
                      : pinnedCableId && conn?.id === pinnedCableId
                        ? 'var(--color-neon)'
                        : 'var(--stroke)'
                }`,
                padding: '8px 10px',
                borderRadius: 4,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                  <TypeIcon type={port.type} />
                  <span style={{ color: 'var(--text-muted)', fontSize: '0.62rem' }}>
                    [{typeLabel(port.type, language)}]
                  </span>
                  <span style={{ color: 'var(--text-primary)' }}>{port.name}</span>
                </span>

                {canManage && showAction && (
                  <button
                    type="button"
                    className="btn-cyber"
                    style={{
                      padding: '3px 10px',
                      fontSize: '0.65rem',
                      borderColor: canFinish || isActivePair ? 'var(--color-neon)' : undefined,
                    }}
                    onClick={() => {
                      if (canFinish) void finishOnThisPort(port);
                      else startPair(port);
                    }}
                  >
                    {canFinish
                      ? (language === 'zh' ? '接上' : 'Link')
                      : isActivePair
                        ? (language === 'zh' ? '取消' : 'Cancel')
                        : (language === 'zh' ? '連接' : 'Connect')}
                  </button>
                )}
              </div>

              {conn && (() => {
                const peer = peerInfo(selectedDevice.id, conn);
                const pinned = pinnedCableId === conn.id;
                const rawLabel = conn.portLabel
                  ? String(conn.portLabel)
                  : `${peer.localPort} ${PORT_LINK} ${peer.peerPort}`;
                const label = rawLabel
                  .replace(/\uFFFD/g, PORT_LINK)
                  .replace(/\u2794|\u2192|\u27A1/g, PORT_LINK)
                  .replace(/\s*\?\?\s*/g, ` ${PORT_LINK} `);
                return (
                  <div
                    style={{
                      marginTop: 6,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <button
                      type="button"
                      style={{
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        textAlign: 'left',
                        flex: 1,
                        cursor: 'pointer',
                        color: 'var(--color-neon)',
                        fontSize: '0.68rem',
                      }}
                      data-tour="cable-connection" data-wire={conn.id} aria-pressed={pinned}
                      title={language === 'zh' ? '點一下在 3D 固定高亮' : 'Pin highlight in 3D'}
                      onClick={() => onPinnedCableChange(pinned ? null : conn.id)}
                    >
                      <div style={{ fontWeight: 600 }}>
                        {label}
                        {pinned ? ' *' : ''}
                      </div>
                      <div style={{ color: 'var(--text-secondary)', marginTop: 2 }}>
                        {PORT_LINK} {peer.peerName} · {peer.peerPort}
                      </div>
                    </button>
                    <button
                      type="button"
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--text-secondary)',
                        cursor: 'pointer',
                        fontSize: '0.62rem',
                        textDecoration: 'underline',
                      }}
                      onClick={() => onSelectDeviceById(peer.peerId)}
                    >
                      {language === 'zh' ? '查看' : 'Open'}
                    </button>
                    {canManage && (<button
                      type="button"
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--color-critical)',
                        cursor: 'pointer',
                        display: 'flex',
                        padding: 2,
                      }}
                      title={language === 'zh' ? '解除線路' : 'Remove cable'}
                      onClick={() => { void onDeleteConnection(conn.id); }}
                    >
                      <CloseIcon size={10} />
                    </button>)}
                  </div>
                );
              })()}
            </div>
          );
        })}
      </div>
    </div>
  );
}
