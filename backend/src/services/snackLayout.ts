import { randomUUID } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client.js';
import { readSnacks, settleBags, snackPrefix } from '../utils/kuai.js';

export const snackLayout = {
  racks:{ include:{devices:{select:{uPosition:true,assetModel:{select:{heightU:true}}}}} },
  devices:{where:{rackId:null},include:{assetModel:true}},
} as const;

// Run in the placement transaction, after all U displacement has succeeded.
// Removing an obstructed bag must also invalidate stale editor revisions.
export async function reconcileBags(tx:Prisma.TransactionClient, ids?: (string|null|undefined)[]) {
  const where=ids ? {in:ids.filter(Boolean).map(id=>snackPrefix+id)} : {startsWith:snackPrefix};
  const rows=await tx.appSetting.findMany({where:{key:where}});
  for(const row of rows){
    const current=readSnacks(row.value);
    if(!current.items.length)continue;
    const room=await tx.room.findUnique({where:{id:row.key.slice(snackPrefix.length)},include:snackLayout});
    if(!room)continue;
    const items=settleBags(room,current.items,true);
    if(JSON.stringify(items)===JSON.stringify(current.items))continue;
    await tx.appSetting.update({where:{key:row.key},data:{value:JSON.stringify({revision:randomUUID(),items})}});
  }
}
