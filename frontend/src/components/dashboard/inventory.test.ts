import {expect,it} from 'vitest';
import {sampleTime} from './sampleTime';
import {restoreDiff} from '../admin/restoreDiff';

it('only flags overdue samples with a known interval',()=>{
  const age=(delay:string, seconds:number)=>sampleTime({lastclock:10,delay},false,(seconds+10)*1000)?.stale;
  expect(age('1m',900)).toBe(false);
  expect(age('60',901)).toBe(true);
  expect(age('1h',10800)).toBe(false);
  expect(age('1h',10801)).toBe(true);
  expect(age('1m;10m/1-5,09:00-18:00',86400)).toBe(false);
  expect(sampleTime(undefined,false)).toBeUndefined();
});
it('detects changes by stable identity, including removals',()=>{
  const base={rooms:[],connections:[],assetModels:[{id:'a',name:'old'},{id:'b'}],settings:[{key:'k',value:2}]};
  expect(restoreDiff(base,{...base,assetModels:[{name:'old',id:'a'},{id:'c'}],settings:[{key:'k',value:1}]}))
    .toEqual({added:1,removed:1,changed:1});
});