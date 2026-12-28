import { AssistantError, modelTurn, type Call, type Provider, type Turn } from './assistantProvider.js';
import type { AlertDetail } from './assistantAlerts.js';
import { snapshot } from './assistantSnapshot.js';
import type { Selection, Topic } from './assistantScope.js';
import type { eventList } from './assistantEvents.js';
import { scopedStatusCache } from './linkedStatusCache.js';

const metrics = ['cpu','memory','disk','network'] as const;
const descriptions = {
  read_alerts:'Current active incidents by severity, category, host slot, acknowledgement, duration and affected device refs. Use for current problems, not historical incidents.',
  read_metrics:'Current utilization percentages or network rates in bps. Pick only the needed fields. For example, fields ["memory"] for memory pressure.',
  read_contracts:'Days remaining until contract expiry, soonest first. Negative values mean expired.',
  read_events:'Recent trigger events by start time, severity and recovery state. No raw text. Check the feed field for cache-only fallback.',
  inspect_hosts:'Inspect utilization of individual host slots on one previously returned device. Use only to investigate a linked host.',
};
type Tool = keyof typeof descriptions;
type Task = {name:Tool;topics:Topic[];limit:number;refs:string[]};
const maxReads=5, maxRounds=3;

function catalog(refs:string[], available:number) {
  const fields={type:'array',items:{type:'string',enum:metrics},minItems:1,maxItems:4};
  const limit={type:'integer',minimum:1,maximum:20,description:'Number of rows. Default 5. Request only what is needed.'};
  return (Object.keys(descriptions) as Tool[]).filter(name=>name!=='inspect_hosts'||refs.length).map(name=>{
    const readings=name==='read_metrics'||name==='inspect_hosts';
    const detail=name==='inspect_hosts';
    const properties={
      ...(!detail && {limit}),
      ...(readings && {fields}),
      ...(refs.length>0 && {refs:{type:'array',items:{type:'string',enum:refs},minItems:1,maxItems:detail?1:5,
        description:'Narrow to these previously observed device references.'}}),
    };
    return {type:'function',function:{name,description:descriptions[name]+' Remaining read budget: '+available+'.',
      parameters:{type:'object',properties,additionalProperties:false,required:detail?['fields','refs']:readings?['fields']:[]}}};
  });
}

function parse(call:Call,known:Set<string>,requested:number):Task | undefined {
  const name=call.function.name as Tool;
  if(!Object.hasOwn(descriptions,name))return;
  let args;
  try { args=JSON.parse(call.function.arguments); } catch { return; }
  if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!['limit','refs','fields'].includes(k)))return;
  const {limit= Math.min(5,requested),refs=[],fields}=args;
  if (!Number.isInteger(limit) || limit<1 || limit>20 || !Array.isArray(refs) || refs.length>5 ||
    refs.some(ref=>!known.has(ref)) || (args.refs!==undefined && !refs.length))return;
  const readings=name==='read_metrics'||name==='inspect_hosts';
  if(name==='inspect_hosts' && (refs.length!==1 || args.limit!==undefined))return;
  if(readings ? !Array.isArray(fields)||!fields.length||fields.length>4||fields.some(v=>!metrics.includes(v)) : fields!==undefined)return;
  const topics:Topic[]=readings ? [...new Set<Topic>(fields)].sort() :
    [name==='read_events'?'events':name==='read_alerts'?'alerts':'contracts'];
  return {name,topics,refs:[...new Set<string>(refs)].sort(),limit:Math.min(requested,limit)};
}

type Timeline = (scope:Selection)=>ReturnType<typeof eventList>;
export async function investigate(config:Provider, scope:Selection, messages:Turn[], signal:AbortSignal,
  timeline:Timeline, single:boolean, initial?:Awaited<ReturnType<typeof snapshot>>) {
  const known=new Set<string>();
  const topics=new Set<Topic>();
  const used=new Set<string>();
  const ids=new Set<string>();
  const devices=new Map<string,string>();
  const localAlerts:AlertDetail[] = initial?.localAlerts.slice() ?? [];
  if(initial){
    topics.add('alerts');
    for(const {ref,id} of initial.devices){known.add(ref);devices.set(ref,id);}
  }
  let cache:ReturnType<typeof scopedStatusCache>|undefined;
  let eventRead=false;
  const observed=new Date().toISOString();
  let remaining=maxReads-(initial?1:0);
  let finish=false;
  const evidence=()=>({observed,topics:[...topics],total:initial?.data.total ?? scope.rows.length,
    localAlerts:localAlerts.slice(0,5),
    devices:[...devices].map(([ref,id])=>({ref,id}))});
  for(let round=0;round<=maxRounds;round++){
    signal.throwIfAborted();
    scope.checkSite();
    const tools=round===maxRounds || finish || remaining===0 ? undefined :
      catalog([...known],remaining).filter(tool=>!initial || !['read_alerts','read_events'].includes(tool.function.name));
    const result=await modelTurn(config,messages,signal,tools).catch(error=>{
      if(used.size && error instanceof AssistantError && ['planner','model','format'].includes(error.code))
        throw new AssistantError('formatAfterRead',502);
      throw error;
    });
    scope.checkSite();
    if (!result.calls) {
      // A reply without a read is never evidence of a device state.
      if(!topics.size)throw new AssistantError('planner',502);
      return {...evidence(),answer:result.answer};
    }
    const calls=result.calls;
    const tasks=calls.map(call=>parse(call,known,scope.focus.limit));
    if(calls.length>remaining || calls.some(call=>ids.has(call.id)) || new Set(calls.map(c=>c.id)).size!==calls.length ||
       tasks.some(task=>!task || !tools?.some(tool=>tool.function.name===task.name)))return {kind:'clarify' as const};
    remaining-=calls.length;
    messages.push({role:'assistant',content:null,tool_calls:calls});
    for(const [i,call] of calls.entries()){
      ids.add(call.id);
      const task=tasks[i]!;
      const key=JSON.stringify(task);
      const supply=(value:object)=>messages.push({role:'tool',tool_call_id:call.id,content:JSON.stringify(value)});
      if(used.has(key) || (eventRead && task.name==='read_events')){
        supply({isError:true,reason:'Already read. Answer using the previous results.'});
        finish=true;
        continue;
      }
      used.add(key);
      const rows=task.refs.length ? scope.rows.filter(row=>task.refs.includes(row.ref)) : scope.rows;
      const view={...scope,rows,focus:{...scope.focus,topics:task.topics,limit:task.limit}};
      for(const topic of task.topics)topics.add(topic);
      const remember=(hits:{ref:string;id:string}[])=>{
        for(const {id,ref} of hits){known.add(ref);devices.set(ref,id);}
      };
      if(task.name==='read_events'){
        eventRead=true;
        const feed=await timeline(view);
        remember(feed.devices);
        // Explicit allowlist: never forward event names or the device lookup table.
        supply({feed:feed.feed,events:feed.events.map(({ref,clock,severity,recovered,demo})=>
          ({ref,started:new Date(clock*1000).toISOString(),severity,recovered,demo}))});
      } else {
        const needsCache=task.name!=='read_contracts';
        const data=await snapshot(view,single || task.name==='inspect_hosts',
          needsCache ? await (cache??=scopedStatusCache(scope.rows,scope.site)) : undefined);
        remember(data.devices);
        for(const entry of data.localAlerts) {
          if(!localAlerts.some(a=>a.ref===entry.ref && a.title===entry.title && a.startedAt===entry.startedAt && a.host===entry.host))
            localAlerts.push(entry);
        }
        supply(data.data);
      }
    }
  }
  throw new AssistantError('planner',502);
}
