import type { CameraViewState } from '../scene/cameraTypes';
import type {RackData} from '../Rack3D';
import type {Operations} from '../../lib/operations';
import {isNetworkPort,isPowerOutletPort} from '../../lib/cableGeometry';

export function capacity(rack:RackData,ports:Map<string,Set<string>>,ops:Operations,days:number) {
  const used=new Set<number>();
  let network=0, outlets=0, connected=0, powered=0, alerts=0,due=0;
  for(const device of rack.devices){
    const {id,uPosition,assetModel:model}=device;
    if(uPosition)for(let i=uPosition;i<=rack.heightU && i<uPosition+(model.heightU||1);i++)used.add(i);
    network+=model.networkPorts??0;
    outlets+=model.powerOutlets??0;
    for(const port of ports.get(id)??[]){
      if(isNetworkPort(port))connected++;
      if(isPowerOutletPort(port))powered++;
    }
    const row=ops.byId.get(id);
    if(row && (row.status==='CRITICAL'||row.status==='WARNING'))alerts++;
    if(row?.remaining!=null && row.remaining<=days)due++;
  }
  const gaps: { start: number; end: number; size: number }[] = [];
  let start = 0, largest = 0;
  for (let u = 1; u <= rack.heightU;) {
    if (used.has(u)) { u++; continue; }
    const first = u;
    while (u <= rack.heightU && !used.has(u)) u++;
    const size = u - first;
    gaps.push({ start: first, end: u - 1, size });
    if (size > largest) { largest = size; start = first; }
  }
  return {used:used.size,free:rack.heightU-used.size,start,largest,gaps,network,outlets,connected,powered,alerts,due};
}

// Fit the front face, including the cap, inside a 45° vertical field of view.
export function rackView(rack: RackData, aspect = 1): CameraViewState {
  const mid = (rack.heightU * .05 + .092) / 2;
  const angle = rack.rotation * Math.PI / 180;
  const distance = (rack.depth || 1) / 2 + Math.max(mid, (rack.width || .6) / (2 * Math.max(.1, aspect))) * 2.85;
  return {
    target: [rack.x, mid, rack.y],
    position: [rack.x + Math.sin(angle) * distance, mid + .12, rack.y + Math.cos(angle) * distance],
  };
}
