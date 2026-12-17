import type {FastifyInstance,FastifyRequest} from 'fastify';
import type {Prisma} from '../generated/prisma/client.js';
import {requireAdmin} from '../middleware/auth.js';
import {prisma} from '../prisma.js';

type Asset={id:string;name:string;rackId:string|null;roomId:string|null;uPosition:number|null;
  x:number|null;y:number|null;z:number|null;rotation:number|null;zabbixHostId:string|null;assetModelId:string};
type Cable={sourceDeviceId:string;targetDeviceId:string;sourcePort:string;targetPort:string};
type Tx=Prisma.TransactionClient;

// A single log entry per operation, with exact endpoint IDs for both cable ends.
export async function record(tx:Tx,request:FastifyRequest,ids:string[],action:string,text:string) {
  const detail=JSON.stringify({ids,text});
  await tx.systemLog.create({data:{category:'assets',action:'device.'+action,detail,
    userId:request.user.id,username:request.user.username,ip:request.ip}});
}
export async function recordAsset(tx:Tx,request:FastifyRequest,asset:Asset,before?:Asset) {
  const changes:string[]=[];
  const fields=['rackId','roomId','uPosition','x','y','z','rotation'] as const;
  if(!before || fields.some(key=>before[key]!==asset[key])){
    const position=async(d:Asset)=>d.rackId
      ? ((await tx.rack.findUnique({where:{id:d.rackId},select:{name:true}}))?.name??'—')+' U'+d.uPosition
      : ((await tx.room.findFirst({where:{id:d.roomId??''},select:{name:true}}))?.name??'—')+' ('+[d.x,d.y,d.z].join(', ')+') '+(d.rotation??0)+'°';
    changes.push((before?await position(before)+' → ':'')+await position(asset));
  }
  if(before && before.name!==asset.name) changes.push(before.name+' → '+asset.name);
  if(before && before.assetModelId!==asset.assetModelId)changes.push('Model');
  if(before && before.zabbixHostId!==asset.zabbixHostId)
    changes.push('Zabbix '+(before.zabbixHostId||'—')+' → '+(asset.zabbixHostId||'—'));
  if(changes.length)await record(tx,request,[asset.id],before?'update':'create',[asset.name,...changes].join(' · '));
}
export async function recordWire(tx:Tx,req:FastifyRequest,wire:Cable,connected:boolean){
  const ids=[wire.sourceDeviceId,wire.targetDeviceId];
  const nodes=await tx.device.findMany({where:{id:{in:ids}},select:{id:true,name:true}});
  const names=ids.map(id=>nodes.find(n=>n.id===id)?.name??'—');
  await record(tx,req,ids,connected?'connect':'disconnect',
    names[0]+' '+wire.sourcePort+' ↔ '+names[1]+' '+wire.targetPort);
}
export function registerHistory(app:FastifyInstance){
  app.get<{Params:{id:string}}>('/api/admin/devices/:id/history',{preHandler:requireAdmin},async req=>{
    // Use the cheap text filter only to narrow candidates. A device ID can also
    // occur in an unrelated entry's text. Count exact matches, not candidates.
    const limit = 50;
    const select = {occurredAt:true,action:true,detail:true,username:true,id:true} as const;
    const entries: Array<{occurredAt:Date;action:string;detail:string;username:string|null;id:number}> = [];
    let after: {occurredAt:Date;id:number} | undefined;
    while (entries.length < limit) {
      const page = await prisma.systemLog.findMany({
        where: {
          category:'assets', action:{startsWith:'device.'},
          detail:{contains:JSON.stringify(req.params.id)},
          ...(after ? { OR: [
            { occurredAt: { lt: after.occurredAt } },
            { occurredAt: after.occurredAt, id: { lt: after.id } },
          ] } : {}),
        },
        select,
        orderBy:[{occurredAt:'desc'},{id:'desc'}], take:limit,
      });
      for (const row of page) {
        let data: { ids?: unknown; text?: unknown } | null;
        try { data = JSON.parse(row.detail ?? 'null'); } catch { continue; }
        if (Array.isArray(data?.ids) && data.ids.includes(req.params.id) && typeof data.text === 'string') {
          entries.push({...row, detail:data.text});
          if (entries.length === limit) break;
        }
      }
      if (page.length < limit) break;
      after = page.at(-1);
    }
    return entries;
  });
}
