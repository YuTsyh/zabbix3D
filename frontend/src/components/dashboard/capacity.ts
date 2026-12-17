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
  let start=0,largest=0,gap=0;
  for(let u=1;u<=rack.heightU;u++){
    gap=used.has(u)?0:gap+1;
    if(gap>largest){largest=gap;start=u-gap+1}
  }
  return {used:used.size,free:rack.heightU-used.size,start,largest,network,outlets,connected,powered,alerts,due};
}
