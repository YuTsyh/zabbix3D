import type { ConnectionIndex } from '../../lib/connectionIndex';
import { linkKind } from '../../lib/connectionGraph';
import { useMemo, useState } from 'react';
import { CableIcon, CloseIcon, LightningIcon, PowerIcon } from '../Icons';
import { listDevicesInRoom } from '../../utils';
import { compatiblePeers, listAllPorts, neededPeerType, type PairPortType } from '../../lib/devicePorts';
export { freePortsOfType, neededPeerType } from '../../lib/devicePorts';

export type PairingSource = {
  deviceId: string;
  port: string;
  type: PairPortType;
  deviceName: string;
};

type PortEntry = { name: string; type: PairPortType };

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

/** Power: Outlet is always source; Input is target. Net: pairing side as source. */
export function buildCreateArgs(
  pairing: PairingSource,
  peerId: string,
  peerPort: string
): { srcId: string; srcPort: string; tgtId: string; tgtPort: string } {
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
  connectionIndex: ConnectionIndex;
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
    rooms,
    selectedRoom,
    connectionIndex,
    pairingSource,
    setPairingSource,
    onCreateConnection,
    onDeleteConnection,
    onSelectDeviceById,
    onPickPairingPeer,
    pinnedCableId,
    onPinnedCableChange,
  } = props;

  const connections = connectionIndex.forDevice(selectedDevice.id).incident;
  const occupied = useMemo(() => {
    const byPort = new Map<string, typeof connections[number]>();
    for (const c of connections) {
      if (c.sourcePort && c.sourceDeviceId === selectedDevice.id && !byPort.has(c.sourcePort)) byPort.set(c.sourcePort, c);
      if (c.targetPort && c.targetDeviceId === selectedDevice.id && !byPort.has(c.targetPort)) byPort.set(c.targetPort, c);
    }
    return byPort;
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

  const pairingTargets = useMemo(() => {
    if (!pairingSource || pairingSource.deviceId !== selectedDevice.id) return [];
    const room = selectedRoom
      || rooms.find((r: any) =>
        (r.devices || []).some((d: any) => d.id === selectedDevice.id)
        || (r.racks || []).some((rk: any) =>
          (rk.devices || []).some((d: any) => d.id === selectedDevice.id)
        )
      );
    if (!room) return [];
    const roomDevices = listDevicesInRoom(room);
    return compatiblePeers(roomDevices, pairingSource, connectionIndex).map(({ device: d, freePorts }) => ({
      id: d.id, name: d.name as string, freePorts,
      place: d.placement === 'FLOOR'
        ? (language === 'zh' ? '地板' : 'Floor')
        : [d.rackName, d.uPosition != null ? `U${d.uPosition}` : ''].filter(Boolean).join(' '),
    }));
  }, [pairingSource, selectedDevice.id, selectedRoom, rooms, connectionIndex, language]);

  const isPairingHere = pairingSource != null && pairingSource.deviceId === selectedDevice.id;
  const isPairingPeer = pairingSource != null && !isPairingHere;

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
          && !occupied.has(p.name)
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
          <div style={{ fontSize: '.78rem', color: 'var(--text-muted)' }}>
            {language === 'zh'
              ? `可連接的設備（尚有 ${typeLabel(needType!, language)} 空埠）`
              : `Devices with free ${typeLabel(needType!, 'en')} ports`}
          </div>
          {pairingTargets.length === 0 && (
            <div style={{ color: 'var(--color-warning)', fontSize: '.78rem' }}>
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
                <div style={{ fontSize: '.73rem', color: 'var(--text-muted)', marginTop: 2 }}>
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

  const [showFree, setShowFree] = useState(false);
  const freeCount = ports.filter(port => !occupied.has(port.name)).length;
  const canFold = !pairingSource && freeCount > 0 && freeCount < ports.length;
  if (ports.length === 0) {
    return (
      <div>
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
    <div style={{ display: 'grid', gap: 6, paddingBottom: 10 }}>
      {pairingBanner}
      {canFold && <button type="button" className="btn-cyber" aria-expanded={showFree}
        style={{ padding: '6px 10px', fontSize: '.74rem', justifySelf: 'start' }} onClick={() => setShowFree(!showFree)}>
        {language === 'zh' ? (showFree ? '隱藏空埠' : '顯示空埠') : (showFree ? 'Hide free ports' : 'Show free ports')} · {freeCount}
      </button>}
      {/* Full port list — peer mode: finishable ports first so「接上」is easy to find on PDUs */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {ports.filter(p => !canFold || showFree || occupied.has(p.name))
          .sort((a, b) => {
            if (!isPairingPeer || !needType) return 0;
            const aFin = a.type === needType ? 0 : 1;
            const bFin = b.type === needType ? 0 : 1;
            return aFin - bFin;
          })
          .map((port) => {
          const conn = occupied.get(port.name);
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
                  <span style={{ color: 'var(--text-muted)', fontSize: '.73rem' }}>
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
                const kind = linkKind(peer.localPort, peer.peerPort);
                const direction = kind === 'feed' ? '←' : kind === 'load' ? '→' : kind === 'network' ? '↔' : '·';
                const label = String(conn.portLabel || '').trim();
                const [a, b, extra] = label.split(/\s*(?:->|➔|→|➡|↔)\s*/);
                const automatic = extra === undefined && (
                  (a === peer.localPort && b === peer.peerPort) || (b === peer.localPort && a === peer.peerPort)
                );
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
                        fontSize: '.78rem',
                      }}
                      data-tour="cable-connection" data-wire={conn.id} aria-pressed={pinned}
                      title={language === 'zh' ? '點一下在 3D 固定高亮' : 'Pin highlight in 3D'}
                      disabled={!conn.id}
                      onClick={() => onPinnedCableChange(pinned ? null : conn.id ?? null)}
                    >
                      <div style={{ fontWeight: 600 }}>
                        {direction} {peer.peerName} · {peer.peerPort}
                        {pinned ? ' ★' : ''}
                      </div>
                      {label && !automatic && <span style={{ color: 'var(--text-secondary)' }}>{label}</span>}
                    </button>
                    <button
                      type="button"
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--text-secondary)',
                        cursor: 'pointer',
                        fontSize: '.73rem',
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
                      disabled={!conn.id}
                      onClick={() => { if (conn.id) void onDeleteConnection(conn.id); }}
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
