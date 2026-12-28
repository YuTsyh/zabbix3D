import { createHash } from 'node:crypto';
import { prisma } from '../prisma.js';
import { splitHostNames } from '../utils/hostIds.js';
import { AssistantError } from './assistantProvider.js';
import type { Query } from './assistantSnapshot.js';

export type Topic = 'cpu'|'memory'|'disk'|'network'|'alerts'|'contracts'|'overview'|'events';
export type Focus = { topics: Topic[]; targets: string[]; limit: number; criticalOnly?: boolean };
const clean = (s: string) => s.normalize('NFKC').toLowerCase().trim();
export function shortMessage(input: string) {
  const text = clean(input).replace(/[\s?!.。~]+/g,'');
  if (/^(?:測試|测试|連線測試|測試連線|測試一下|測試ai|ai測試|test|testing|ping|testconnection|test123|測試123)$/.test(text)) return 'test';
  if (/^(?:hi|hello|hey|你好|您好|哈囉|嗨|在嗎|謝謝|感謝|多謝|thanks?|thankyou|help|你能做什麼|你可以做什麼)$/.test(text)) return 'greeting';
}

const keywords: [Topic,RegExp][] = [
  ['cpu',/cpu|處理器|处理器|負載|负载|processor/],
  ['memory',/記憶體|内存|memory|\bram\b/],
  ['disk',/磁碟|硬碟|儲存|容量|空间|空間|硬盘|磁盘|storage|disk|filesystem|datastore/],
  ['network',/網路|網卡|網絡|流量|頻寬|带宽|网络|network|traffic|bandwidth|\b(?:rx|tx|bps)\b/],
  ['contracts',/合約|合同|到期|保固|維保|过期|過期|contract|expir|warrant/],
  ['alerts',/告警|警報|报警|警告|異常|异常|嚴重|故障|alert|problem|alarm|issue|critical|warning|incident/],
];
const numerals: Record<string,number> = {一:1,兩:2,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10};
function requestedCount(text:string) {
  const m = text.match(/(?:最近|最新|前|top|last|newest|latest|recent)\s*(?:的\s*)?(\d+|[一二兩三四五六七八九十]+|one|two|three|four|five|six|seven|eight|nine|ten)(?!\d|\s*(?:小時|分鐘|天|日|週|分|秒|hours?|days?|minutes?))/)
    ?? text.match(/(\d+|[一二兩三四五六七八九十]+)\s*[筆個台則]/);
  const s = m?.[1];
  if (!s) return;
  const n = numerals[s] ?? (s.includes('十') ? (numerals[s.split('十')[0]] || 1)*10 + (numerals[s.split('十')[1]] || 0) : Number(s));
  return Math.max(1,Math.min(20,n));
}

export function chooseFocus(input: string, targets:string[], previous?:Focus):Focus {
  const text = clean(input);
  const count = requestedCount(text);
  const room = /全(?:部|室|機房)|整(?:間|體|個機房)|所有|全體|哪些|哪台|\b(?:room|all|which|top)\b/.test(text);
  const follow = /^(?:那|它|他|這|該|再|為什麼|為何|如何|原因|怎麼|還有|接著|詳細|what about|and\b|why\b|how\b|it\b|more\b|those\b)/.test(text) || /呢[?。]?$/.test(text);
  let topics = keywords.filter(([,re])=>re.test(text)).map(([topic])=>topic);
  const critical = /嚴重|严重|重大告警|高嚴重度|\bcritical\b|high.severity/i.test(text)
    && !/嚴重\s*(?:和|及|與|跟|、)\s*警告|critical\s*(?:and|or|,|&)\s*warnings?/i.test(text);
  const historical = /最近|最新|歷史|已恢復|過去|recent|latest|last|history|\bresolved\b/.test(text);
  const criticalOnly = critical && !historical;
  if (criticalOnly && !topics.includes('alerts')) topics.push('alerts');
  if (!criticalOnly && (/事件|events?\b|incidents?\b/.test(text) || (count && !topics.length && /[筆則]/.test(text)) || (topics.includes('alerts') && (count || /最近|最新|歷史|清單|列出|recent|latest|last|list|history/.test(text))))) {
    topics = ['events'];
  } else if (!topics.length && /資源|资源|resources?/.test(text)) topics = ['cpu','memory','disk'];
  else if (!topics.length && previous && follow && !previous.topics.includes('events')) topics = previous.topics;
  else if (!topics.length && (targets.length || /狀況|狀態|機房|概況|健康|快照|總覽|概覽|巡檢|維運|重點|優先|檢查|整體|維護|監控|status|snapshot|overview|health|maintenance|monitor|urgent|prioriti/.test(text))) topics = ['overview'];
  return { topics, criticalOnly:criticalOnly || (follow && !!previous?.criticalOnly && topics===previous.topics), targets: targets.length || !follow || room ? targets : previous?.targets ?? [],
    limit: count ?? Math.max(Math.min(20,targets.length), topics[0]==='overview' ? 8 : 5) };
}

// Match inventory only inside the selected boundary. Assign references before filtering.
export async function resolveScope(q:Query, previous?:Focus) {
  const assets = await prisma.device.findMany({
    where:{ id:q.deviceId, OR:[{roomId:q.roomId,rackId:null},{rack:{roomId:q.roomId}}] },
    orderBy:{id:'asc'},
    select:{id:true,name:true,zabbixHostName:true,contractEndDate:true,zabbixHostId:true,assetModel:{select:{type:true}}},
  });
  if (!assets.length) throw new AssistantError('empty',404);
  const fingerprint = createHash('sha256').update(JSON.stringify(assets.map(a=>[a.id,a.zabbixHostId]))).digest('hex');
  const rows = assets.map((a,i)=>({...a,ref:'D'+(i+1)}));
  const names = new Map<string,Set<string>>();
  const text=clean(q.question);
  for(const row of rows) {
    for(const name of [row.name, ...splitHostNames(row.zabbixHostName)]) {
      const key=clean(name);
      if(key.length<2 || !text.includes(key))continue;
      if(!names.has(key))names.set(key,new Set());
      names.get(key)!.add(row.ref);
    }
  }
  let question=q.question.normalize('NFKC');
  const targets=new Set<string>();
  for(const key of [...names.keys()].sort((a,b)=>b.length-a.length)){
    const escaped=key.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');
    const re=new RegExp('(?<![a-z0-9_])'+escaped+'(?![a-z0-9_])','gi');
    question=question.replace(re,()=>{
      const refs=[...names.get(key)!];
      for(const ref of refs) targets.add(ref);
      return refs.map(ref=>'['+ref+']').join(' ');
    });
  }
  for(const match of question.matchAll(/(?<![a-z0-9_])d([1-9]\d*)(?![a-z0-9_])/gi)) targets.add('D'+match[1]);
  const focus=chooseFocus(question,[...targets],previous);
  const chosen=focus.targets.length ? rows.filter(row=>focus.targets.includes(row.ref)) : rows;
  const unmatched=(chosen.length!==focus.targets.length && focus.targets.length>0) ||
    /\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(question);
  return { rows:chosen, fingerprint, question, focus, unmatched };
}
export type Selection = Awaited<ReturnType<typeof resolveScope>> & {site:string; checkSite:()=>void};
