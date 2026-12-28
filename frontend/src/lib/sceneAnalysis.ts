import { defineCatalog } from '../i18n/runtime';
import zh from '../i18n/zh-TW/analysis.json';
import en from '../i18n/en/analysis.json';
import { heatColor } from './heatmap';
import type { HealthReading } from './insights';
import type { FaultImpact } from './faultSimulation';
import type { DeviceConnectionRow } from './connectionIndex';

export const analysisText = defineCatalog('analysis', zh, en);
export const metrics = ['cpu','memory','disk','risk'] as const;
export type Metric = typeof metrics[number];
export type Replay = {
  intervalSec: number;
  unavailable: boolean;
  deviceIds: string[];
  frames: { at: number; states: string }[];
};
export type Paint = { color: string; label: string; rank: number; changed?: boolean };
export type Layer = {
  colors: Map<string, string>;
  details: Map<string, Paint>;
  caption: string;
  cut?: DeviceConnectionRow;
  pick: (id: string) => void;
};

export function heatReading(lang: string, metric: Metric, row?: HealthReading): Paint {
  const value = metric === 'risk' ? (row?.score == null ? null : 100 - row.score) : row?.[metric] ?? null;
  const label = value === null ? analysisText(lang,'unknown')
    : metric === 'risk' ? analysisText(lang,'riskUnit',{n:value}) : Number(value.toFixed(1)) + '%';
  return { color:heatColor(value), label, rank:value ?? -1 };
}

export const impacts = ['failed','power','network','uncertain','alternate'] as const;
const impactColors = { failed:'#f43f5e', power:'#f97316', network:'#fbbf24', uncertain:'#c084fc', alternate:'#2dd4bf' };
export function faultReading(lang: string, outcome?: FaultImpact): Paint {
  return outcome
    ? { color:impactColors[outcome], label:analysisText(lang,outcome), rank:impacts.length - impacts.indexOf(outcome) }
    : { color:heatColor(null), label:analysisText(lang,'unchanged'), rank:0 };
}

export const states = ['C','W','O','U','-'] as const;
type State = typeof states[number];
export const stateColors = { C:'#fb3858', W:'#fbbf24', O:'#34d399', U:'#94a3b8', '-':'#475569' };
export function frameReadings(lang: string, replay: Replay, index: number) {
  const frame = replay.frames[index];
  const previous = replay.frames[index - 1];
  const details = new Map<string, Paint>();
  const counts = { C:0, W:0, O:0, U:0, '-':0 };
  let changes = 0;
  replay.deviceIds.forEach((id,i) => {
    const state = frame.states[i] as State;
    const prior = previous?.states[i] as State | undefined;
    const changed = !!prior && prior !== '-' && state !== '-' && prior !== state;
    if (changed) changes++;
    counts[state]++;
    const label = (changed ? analysisText(lang,prior) + ' → ' : '') + analysisText(lang,state);
    details.set(id, { color:stateColors[state], label, changed, rank:(changed ? 10 : 0) + states.length - states.indexOf(state) });
  });
  return { details, counts, changes, gap:!!previous && frame.at - previous.at > replay.intervalSec * 1500 };
}
