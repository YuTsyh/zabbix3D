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
import {serialize,parseView,eventLink,resolveView} from './viewLinks';
import {buildOperations} from '../../lib/operations';

it('round-trips view fragments and refuses malformed camera coordinates',()=>{
  const view={position:[1,2,3],target:[0,1,2]} as const;
  expect(parseView(serialize({position:[...view.position],target:[...view.target]}))).toEqual(view);
  for(const raw of ['0,0,0,0,0,0','1,NaN,1,2,3,4','99999,0,0,0,0,0'])expect(parseView(raw)).toBeUndefined();
  expect(eventLink('https://example.org/','34','56')).toContain('triggerid=34&eventid=56');
  expect(eventLink('https://example.org/','3x','56')).toBeUndefined();
  const rooms=[{id:'r',name:'room',width:5,depth:5,height:3,racks:[]}];
  const data=buildOperations(rooms,0,30,{});
  expect(resolveView('#room=r',rooms,data)?.room.id).toBe('r');
  expect(resolveView('#device=404',rooms,data)).toBeUndefined();
});

import {validZone} from '../../lib/displayTime';
it('accepts valid time zones and restores the default for invalid storage',()=>{
  expect(validZone('UTC')).toBe('UTC');
  expect(validZone('Invalid/Zone')).toBe('Asia/Taipei');
});
