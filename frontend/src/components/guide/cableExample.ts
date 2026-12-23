import { hasDuplexFace, type Wire } from '../../lib/devicePorts';
import type { OperationRow, Operations } from '../../lib/operations';

export type CableExample = {
  id: string;
  deviceId: string;
  peerId: string;
  port: string;
  peerPort: string;
  socket: boolean;
};

const portOrder = new Intl.Collator('en', {numeric:true});

function hasPort(row: OperationRow, port: string) {
  const model = row.device.assetModel;
  const match = /^(Outlet|Power Input|Port) ([1-9]\d*)$/.exec(port);
  if (!match) return false;
  const count = match[1] === 'Outlet' ? model.powerOutlets
    : match[1] === 'Power Input' ? model.powerInputs : model.networkPorts;
  return Number(match[2]) <= (count ?? 0);
}

// Only endpoints available together in one canvas can demonstrate a real trace.
// Include unmonitored devices and evaluate both directions of each connection.
export function chooseCableExample(
  { byId }: Pick<Operations, 'byId'>, wires: Wire[], roomId?: string, deviceId?: string, pinned?: string | null,
): CableExample | null {
  const options: Array<{ sample: CableExample; rank: number }> = [];
  const counts = new Map<string, number>();
  function add(id: string, local: OperationRow, peer: OperationRow, port: string, peerPort: string) {
    const socket = port.startsWith('Outlet ') && hasDuplexFace(local.device.assetModel);
    const rank = (local.id === deviceId ? 8 : 0) + (id === pinned ? 4 : 0)
      + (local.room.id === roomId ? 2 : 0) + Number(socket);
    counts.set(local.id, (counts.get(local.id) ?? 0) + 1);
    options.push({ rank, sample: { id, deviceId: local.id, peerId: peer.id, port, peerPort, socket } });
  }
  for (const wire of wires) {
    const { id, sourceDeviceId, targetDeviceId, sourcePort, targetPort } = wire;
    if (!id || !sourceDeviceId || !targetDeviceId || !sourcePort || !targetPort) continue;
    const a = byId.get(sourceDeviceId), b = byId.get(targetDeviceId);
    if (!a || !b || a === b || a.room.id !== b.room.id || !hasPort(a, sourcePort) || !hasPort(b, targetPort)) continue;
    add(id, a, b, sourcePort, targetPort);
    add(id, b, a, targetPort, sourcePort);
  }
  // Only one example is needed. Avoid sorting every link when opening help.
  let best = options[0];
  for (let i=1;i<options.length;i++) {
    const a=options[i], b=best;
    const order = b.rank - a.rank
      || counts.get(b.sample.deviceId)! - counts.get(a.sample.deviceId)!
      || a.sample.deviceId.localeCompare(b.sample.deviceId)
      || portOrder.compare(a.sample.port,b.sample.port);
    if (order<0) best=a;
  }
  return best?.sample ?? null;
}
