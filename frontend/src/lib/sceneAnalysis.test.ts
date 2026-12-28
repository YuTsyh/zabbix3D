import { expect, test } from 'vitest';
import { frameReadings, heatReading, type Replay } from './sceneAnalysis';
import { heatColor } from './heatmap';
import type { HealthReading } from './insights';

test('heatmap separates a measured zero, an unavailable score and a high risk', () => {
  const reading: HealthReading = {
    id:'a', score:null, issue:'partial', alarms:0, demo:false,
    cpu:0, memory:42, disk:null, penalties:{alert:0, cpu:0, memory:0, disk:0},
  };
  expect(heatReading('en','cpu',reading)).toEqual({ label:'0%', color:heatColor(0), rank:0 });
  expect(heatReading('en','risk',reading).color).toBe(heatColor(null));
  expect(heatReading('en','risk',{...reading,score:10,issue:null}).rank).toBe(90);
  expect(heatReading('en','disk').label).toBe('No reading');
});

test('replay distinguishes missing devices from unknown readings and flags skipped intervals', () => {
  const replay: Replay = {
    deviceIds:['a','b','c','d'], intervalSec:300, unavailable:false,
    frames:[{at:0,states:'W-CO'},{at:300000,states:'OO-U'},{at:900000,states:'OO-O'}],
  };
  const initial = frameReadings('en',replay,0);
  expect(initial.changes).toBe(0);
  const next = frameReadings('en',replay,1);
  expect(next.changes).toBe(2);
  expect(next.details.get('a')?.label).toBe('Warning → OK');
  expect(next.details.get('d')?.label).toBe('OK → Unknown');
  expect(next.details.get('b')?.changed).toBe(false);
  expect(next.details.get('c')?.label).toBe('No sample');
  expect(next.counts).toEqual({ O:2, C:0, W:0, '-':1, U:1 });
  expect(next.gap).toBe(false);
  expect(frameReadings('en',replay,2).gap).toBe(true);
});
