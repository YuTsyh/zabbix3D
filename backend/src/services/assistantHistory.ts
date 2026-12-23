import { prisma } from '../prisma.js';
import { openData, sealData } from './assistantProvider.js';

const limit = 20;
const purpose = (userId:string, roomId:string) => JSON.stringify(['assistant.history.v1',userId,roomId]);

// Only server-generated replies may enter the archive. Provider turns, keys and
// conversation handles are deliberately absent from this read-only transcript.
type Exchange = {
  question: string; answer: string; observed: string; scope: 'room'|'device'; scopeName: string;
  devices: {ref:string; id:string}[]; total:number;
};

export async function saveHistory(userId:string,roomId:string,exchange:Exchange) {
  const payload=sealData(purpose(userId,roomId),exchange);
  const where={userId,roomId};
  await prisma.$transaction(async tx=>{
    await tx.assistantHistory.create({data:{...where,payload}});
    const oldest=await tx.assistantHistory.findFirst({where,orderBy:{id:'desc'},skip:limit,select:{id:true}});
    if(oldest)await tx.assistantHistory.deleteMany({where:{...where,id:{lte:oldest.id}}});
  });
}

export async function readHistory(userId:string,roomId:string):Promise<Exchange[]> {
  const rows=await prisma.assistantHistory.findMany({where:{userId,roomId},orderBy:{id:'desc'},take:limit,select:{payload:true}});
  return rows.reverse().map(row=>openData(purpose(userId,roomId),row.payload));
}

export function clearHistory(userId:string,roomId:string) {
  return prisma.assistantHistory.deleteMany({where:{userId,roomId}});
}
