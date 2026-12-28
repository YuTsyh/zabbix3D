import type { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { splitHostIds } from '../utils/hostIds.js';
import { AssistantError, type Message } from './assistantProvider.js';
import { scopedStatusCache } from './deviceHealth.js';
import { resourceForecast } from './resourceForecast.js';
import { rootCauses } from './rootCauses.js';
import { ZabbixClient } from './zabbix.js';
import { interfaceSourceScope } from './zabbixConnection.js';

export function monitoringSite(app: FastifyInstance) {
  return app.monitoring.info().configured ? interfaceSourceScope(app.monitoring.get()) : 'offline';
}

export function diagnosisQuery(raw: unknown) {
  const { roomId, deviceId, slot, language } = raw as Record<string, unknown>;
  if (typeof roomId !== 'string' || !roomId.trim() || roomId.length > 128 ||
      typeof deviceId !== 'string' || !deviceId.trim() || deviceId.length > 128 ||
      typeof slot !== 'string' || !/^[1-9]\d{0,3}$/.test(slot) || (language !== 'zh' && language !== 'en')) {
    throw new AssistantError('invalid');
  }
  return { roomId, deviceId, slot:Number(slot), language };
}

type Target = ReturnType<typeof diagnosisQuery>;

export async function subject({roomId,deviceId,slot}:Target) {
  const device = await prisma.device.findFirst({
    where:{ id:deviceId, OR:[{roomId,rackId:null},{rack:{roomId}}] },
    select:{id:true,zabbixHostId:true},
  });
  if (!device || slot > splitHostIds(device.zabbixHostId).length) throw new AssistantError('empty',404);
  return device;
}

export async function diagnose(app:FastifyInstance, target:Target) {
  const site = monitoringSite(app);
  if (!site) throw new AssistantError('unavailable',503);
  const client = site === 'offline' ? undefined : new ZabbixClient({...app.monitoring.get(),timeoutMs:3000});
  const device = await subject(target);
  if (site !== monitoringSite(app)) throw new AssistantError('changed',409);
  const now = Date.now();
  const { intervalSec } = app.syncOptions();
  const host = splitHostIds(device.zabbixHostId)[target.slot-1];
  const [diagnosis, forecasts] = await Promise.all([
    rootCauses(device, now, intervalSec, site, target.roomId),
    scopedStatusCache([{zabbixHostId:host}],site).then(cache => {
      const sample = cache.get(host);
      if (sample && !host.startsWith('demo:') && JSON.parse(sample.metrics).interfaceAliasScope !== site) {
        cache.delete(host);
      }
      return resourceForecast({device,slot:target.slot,cache,now,intervalSec,client});
    }),
  ]);
  if ((await subject(target)).zabbixHostId !== device.zabbixHostId || site !== monitoringSite(app)) {
    throw new AssistantError('changed',409);
  }
  return { site, binding:device.zabbixHostId, report:{asOf:now, ...diagnosis, forecasts} };
}

type Report = Awaited<ReturnType<typeof diagnose>>['report'];

export function diagnosisMessages({asOf,candidates,checked,missing,truncated,forecasts}:Report, target:Target):Message[] {
  const evidence = {
    checked, missing, truncated,
    candidates:candidates.map((cause,index) => ({
      ref:'C'+(index+1), relation:cause.relation, category:cause.category, slot:cause.slot,
      severity:cause.severity, demo:cause.demo, signals:cause.signals, related:cause.related,
      ageMinutes:cause.startedAt === null ? null : Math.max(0,Math.floor((asOf - cause.startedAt)/60000)),
    })),
    forecastSlot:target.slot,
    utilization:forecasts.map(row => ({
      metric:row.metric, quality:row.quality, demo:row.demo, samples:row.samples,
      currentPct:row.current, baselinePct:row.baseline, pointsPerDay:row.slopePerDay,
      hoursTo95:row.criticalHours, diskHoursToFull:row.fullHours, anomaly:row.anomaly,
    })),
  };
  const language = target.language === 'zh' ? 'Traditional Chinese (Taiwan)' : 'English';
  return [
    {role:'system', content:[
      'Reply concisely in '+language+'. Review only the supplied monitoring evidence.',
      'Separate plausible causes, counterevidence and read-only checks. Cite hypotheses with [C1], [C2] etc only if present.',
      'Host and VM alerts are on the selected device. Power and network alerts are direct neighbors in the same room.',
      'Slot 1 is primary. Other slots are linked hosts. Forecasts concern only the selected device and forecastSlot.',
      'Correlation does not prove causation. Do not assume a link is down or an outage is certain.',
      'Hourly percentages have a 30-day projection limit. Null means unknown, zero hours means already reached.',
      'Use supplied estimates only. State gaps, mixed evidence and demo data. Do not give commands or request secrets.',
    ].join(' ')},
    {role:'user',content:JSON.stringify(evidence)},
  ];
}
