import { useState } from 'react';
import { downloadText, insightsText as text, percent, type Inspections } from '../../lib/insights';
import { locationLabel, type OperationRow, type Operations } from '../../lib/operations';
import s from './OperationsCenter.module.css';

const taipei = new Intl.DateTimeFormat('sv-SE',{ timeZone:'Asia/Taipei',dateStyle:'short',timeStyle:'short' });
const reasons = ['criticalAsset','alert','atRisk','gaps','reasonContract'] as const;

export default function InspectionReports({lang,data,feed,locate}:{
  lang:string; data:Operations; feed:Inspections; locate:(row:OperationRow)=>void;
}) {
  const [period,setPeriod] = useState<'day'|'week'>('day');
  const [selected,select] = useState('');
  const list = period==='day' ? feed.days : feed.weeks;
  const report = list.find(item=>item.start===selected) ?? list[0];
  if (!report) return <p>{text(lang,'empty')}</p>;
  const title = text(lang,period==='day'?'dayTitle':'weekTitle')+' · '+report.start;
  const windowLabel = taipei.format(report.first)+' → '+taipei.format(report.at);
  const samples = text(lang,'sample',{n:report.samples});
  const note = feed.preview && report===list[0] ? text(lang,'preview') : '';
  const demo = report.demo ? text(lang,'demo')+' · '+report.demo : '';
  const groups = [
    { title:text(lang,'last'), values:[
      [text(lang,'units'),report.total], [text(lang,'alerting'),report.alerting], [text(lang,'critical'),report.critical],
      [text(lang,'overall'),report.average??'—'], [text(lang,'scored'),report.scored],
      [text(lang,'gaps'),report.gaps], [text(lang,'unlinked'),report.unlinked],
      [text(lang,'due',{n:report.reminder}),report.due], [text(lang,'expired'),report.expired],
    ] },
    { title:text(lang,'peaks'), values:[
      [text(lang,'peakAlerting'),report.peakAlerting], [text(lang,'cpu'),percent(report.cpu)],
      [text(lang,'memory'),percent(report.memory)], [text(lang,'disk'),percent(report.disk)],
    ] },
  ];
  const actions = report.attention.map(item=>{
    const row = data.byId.get(item.id);
    const name = row ? row.name+' · '+locationLabel(row,lang) : text(lang,'removed');
    const reason = text(lang,reasons[item.rank])+(item.score===null ? '' : ' · '+item.score+'/100');
    return { id:item.id, row, name, reason };
  });
  function download() {
    const lines = [title,samples,windowLabel,demo,note,feed.unavailable ? text(lang,'unavailable') : '',
      ...groups.flatMap(group=>['',group.title,...group.values.map(pair=>pair.join('   '))]),
      '',text(lang,'attention'),text(lang,'follow'),
      ...actions.map(item => item.name.replace(/[\r\n\t]/g,' ')+'   '+item.reason)];
    if (!actions.length) lines.push(text(lang,'good'));
    downloadText('inspection-'+period+'-'+report.start+'.txt', lines.join('\r\n'));
  }
  return <>
    <div className={s.period}>
      <div>{(['day','week'] as const).map(key =>
        <button key={key} data-period={key} aria-pressed={period===key}
          onClick={()=>{setPeriod(key);select('');}}>{text(lang,key)}</button>)}</div>
      <select value={report.start} aria-label={text(lang,'period')} onChange={e=>select(e.target.value)}>
        {list.map(r=><option key={r.start} value={r.start}>{r.start}</option>)}
      </select>
      <button className={s.download} data-download onClick={download}>{text(lang,'download')} ↓</button>
    </div>
    <section data-report-view className={s.report}>
      <h3>{title}</h3>
      <p>{samples} {demo && ' · '+demo}</p>
      <p>{text(lang,'window')} {windowLabel}</p>
      {feed.unavailable && <p role="alert" className={s.warn}>{text(lang,'unavailable')}</p>}
      {note && <p className={s.warn}>{note}</p>}
      <div className={s.columns}>
        {groups.map(group=><section key={group.title}>
          <h4>{group.title}</h4>
          <dl>{group.values.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
        </section>)}
      </div>
      <h4>{text(lang,'attention')}</h4>
      {!actions.length ? <p>{text(lang,'good')}</p> : <>
        <p>{text(lang,'follow')}</p>
        {actions.map(({id,row,name,reason})=><div className={s.action} key={id}>
          {row ? <button className={s.locate} data-locate onClick={()=>locate(row)}>{name} ↗</button> : <span>{name}</span>}
          <span>{reason}</span>
        </div>)}
      </>}
    </section>
  </>;
}
