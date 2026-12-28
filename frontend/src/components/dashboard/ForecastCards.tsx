import { defineCatalog } from '../../i18n/runtime';
import zh from '../../i18n/zh-TW/forecast.json';
import en from '../../i18n/en/forecast.json';
import { displayTime, zoneLabel } from '../../lib/displayTime';
import { insightsText, percent } from '../../lib/insights';
import s from './ForecastCards.module.css';

const forecastText = defineCatalog('forecast', zh, en);
export type Forecast = {
  metric: 'cpu' | 'memory' | 'disk';
  demo: boolean;
  quality: 'ready' | 'missing' | 'unsupported' | 'stale' | 'sparse' | 'gap' | 'noisy' | 'unavailable';
  samples: number;
  observedAt: number | null;
  current: number | null;
  baseline: number | null;
  slopePerDay: number | null;
  criticalHours: number | null;
  fullHours: number | null;
  anomaly: boolean;
  points: [number,number][];
};

function usage(value: number | null) {
  const label = percent(value);
  if (value !== null && value < 95 && label === '95%') return '<95%';
  if (value !== null && value < 100 && label === '100%') return '<100%';
  return label;
}

function estimate(lang: string, hours: number) {
  if (hours === 0) return forecastText(lang,'reached');
  return hours < 48 ? forecastText(lang,'hours',{n:hours})
    : forecastText(lang,'days',{n:Number((hours / 24).toFixed(1))});
}

function Sparkline({lang,metric,points}: {lang:string; metric:string; points:Forecast['points']}) {
  const start = points[0][0];
  const end = points[points.length - 1][0];
  const values = points.map(([,v]) => v);
  let gaps = false;
  const path = points.map(([at,value],i) => {
    const gap = i > 0 && at - points[i-1][0] > 1.5 * 3600000;
    if (gap) gaps = true;
    const x = end === start ? 220 : 220 * (at-start)/(end-start);
    const y = (100-value) / 2;
    const point = x.toFixed(2) + ' ' + y.toFixed(2);
    return i === 0 || gap ? 'M' + point + 'h0' : 'L' + point;
  }).join('');
  const label = forecastText(lang,'chart',{
    metric, start:displayTime(start,true), end:displayTime(end,true),
    low:usage(Math.min(...values)), high:usage(Math.max(...values)),
  });
  const description = gaps ? label + ' ' + forecastText(lang,'gaps') : label;
  return <svg role="img" aria-label={description}
    className={s.chart} viewBox="-2 -2 224 54" preserveAspectRatio="none" fill="none">
    <title>{description}</title>
    <path d="M0 2.5 H220" stroke="var(--tone-warn)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
    <path d={path} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      vectorEffect="non-scaling-stroke" />
  </svg>;
}

export default function ForecastCards({lang,rows}: {lang:string; rows:Forecast[]}) {
  return <section className={s.section} data-forecasts="">
    <div className={s.heading}>
      <h3>{forecastText(lang,'title')}</h3>
      {rows.some(row => row.demo) && <strong>{insightsText(lang,'demo')}</strong>}
      <small>{forecastText(lang,'basis')} · {zoneLabel}</small>
    </div>
    <div className={s.grid}>
      {rows.map(row => {
        const metric = insightsText(lang,row.metric);
        const slope = row.slopePerDay === null ? null : Number(row.slopePerDay.toFixed(2));
        const tone = row.criticalHours === 0 ? 'bad' : row.anomaly || row.criticalHours !== null ? 'warn' : 'normal';
        return <article key={row.metric} data-forecast={row.metric} data-quality={row.quality} data-tone={tone}
          className={s.card} aria-label={metric}>
          <div className={s.line}><h4>{metric}</h4><strong>{usage(row.current)}</strong></div>
          {!!row.points.length && <Sparkline lang={lang} metric={metric} points={row.points} />}
          {row.observedAt !== null && <small className={s.line}>
            <span>{forecastText(lang,'latest',{at:displayTime(row.observedAt,true).slice(5)})}</span>
            <span>{forecastText(lang,'samples',{n:row.samples})}</span>
          </small>}
          {row.anomaly && <strong>{forecastText(lang,'anomaly')}</strong>}
          <dl>
            {row.baseline !== null && <div className={s.line}>
              <dt>{forecastText(lang,'baseline')}</dt><dd>{usage(row.baseline)}</dd>
            </div>}
            {slope !== null && <div className={s.line}>
              <dt>{forecastText(lang,'slope')}</dt>
              <dd>{forecastText(lang,'points',{n:slope > 0 ? '+' + slope : slope})}</dd>
            </div>}
            {row.criticalHours !== null && <div className={s.line}>
              <dt>{forecastText(lang,'critical')}</dt><dd><strong>{estimate(lang,row.criticalHours)}</strong></dd>
            </div>}
            {row.fullHours !== null && <div className={s.line}>
              <dt>{forecastText(lang,'full')}</dt><dd><strong>{estimate(lang,row.fullHours)}</strong></dd>
            </div>}
          </dl>
          {(row.quality !== 'ready' || row.criticalHours === null) && <p>{forecastText(lang,row.quality)}</p>}
        </article>;
      })}
    </div>
    <small>{forecastText(lang,'horizon')}</small>
  </section>;
}
