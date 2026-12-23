import { RequestError, requestJson } from '../../api/client';
import type { AssistantKey } from '../../i18n/assistant';

export type Translate = (key: AssistantKey) => string;
export type Settings = {
  revision: string; enabled: boolean; origin?: string; model?: string; endpoint?: string;
  hasKey?: boolean; legacyTokens?: boolean; guidance?: string; maxTokens?: number;
  modelRouting?:boolean; timeoutSeconds?: number; historyTurns?: number; temperature?: number;
};
export type Result = {
  historyUnavailable?:boolean;
  kind?: 'noCritical'|'test'|'greeting'|'noMatch'|'clarify'|'unsupported'|'events'|'limited';
  topics?:string[]; retryAfter?:number; feed?:'history'|'active'|'cached';
  events?:{ref:string; clock:number; name:string; severity:number; recovered?:boolean; demo?:boolean}[];
  localAlerts?:{ref:string;title:string;host?:string;severity:number;acknowledged?:boolean;maintenance:boolean;
    startedAt:string|null;cachedAt:string|null;ageMinutes:number|null}[];
  readings?:{ref:string; peakPct?:{cpu?:number;memory?:number;disk?:number}; cpuPct?:number; memoryPct?:number; diskPct?:number; rxBps?:number; txBps?:number; activeAlerts?:number; contractDaysUTC?:number}[];
  question: string; conversation?: string; answer: string; observed: string; total: number;
  devices: { ref: string; id: string }[];
};
export const adminPath = '/api/admin/assistant';
export const chatPath = '/api/assistant/chat';
export function forget(conversation?: string) {
  if (conversation) void requestJson(chatPath + '/' + encodeURIComponent(conversation),
    { method:'DELETE', keepalive:true }).catch(() => {});
}
export function failure(error: unknown): AssistantKey {
  if (error instanceof RequestError) {
    if (error.status === 401 || error.status === 403) return 'error.auth';
    if (['invalid','catalog','endpoint','newKey','denied','busy','localLimit','providerLimit','inProgress','planner','unavailable','model','format','timeout',
      'empty','expired','changed','disabled','locked'].includes(error.message)) return ('error.' + error.message) as AssistantKey;
  }
  return 'error.unavailable';
}
