import { test, expect } from 'vitest';
import { duration, matchesEvent, percent, type Alert } from './insights';

const event:Alert = {
  id:'a', name:'test', severity:4, startedAt:1000, recovered:false, recoveredAt:null,
  acknowledged:false, suppressed:false, maintenance:false, deviceIds:['a'], repeats:2, demo:false,
};

test('a recovered event never accumulates time after recovery, even if the end is unknown', () => {
  expect(duration(event,3662000,'en')).toBe('1h 1m');
  expect(duration({...event,recovered:true,recoveredAt:31000},3662000,'en')).toBe('30s');
  expect(duration({...event,recovered:true},3662000,'en')).toBe('—');
  expect(duration(event,0,'en')).toBe('—');
  expect(duration({...event,cachedAt:61000},3662000,'en')).toBe('1m');
  expect(matchesEvent({...event,cachedAt:61000},'active')).toBe(false);
});

test('pending events must be open and unacknowledged, recurring events may be recovered', () => {
  expect(matchesEvent(event,'pending')).toBe(true);
  expect(matchesEvent({...event,acknowledged:true},'pending')).toBe(false);
  expect(matchesEvent({...event,recovered:true},'pending')).toBe(false);
  expect(matchesEvent({...event,recovered:true},'repeat')).toBe(true);
  expect(matchesEvent({...event,severity:3},'high')).toBe(false);
  expect(matchesEvent(event,'high')).toBe(true);
  expect(percent(null)).toBe('—');
  expect(percent(0)).toBe('0%');
});
