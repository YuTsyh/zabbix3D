import {expect,it} from 'vitest';
import {sampleTime} from './sampleTime';
import {restoreDiff} from '../admin/restoreDiff';

it('only flags overdue samples with a known interval',()=>{
  const age=(delay:string, seconds:number)=>sampleTime({lastclock:10,delay},'en',(seconds+10)*1000)?.stale;
  expect(age('1m',900)).toBe(false);
  expect(age('60',901)).toBe(true);
  expect(age('1h',10800)).toBe(false);
  expect(age('1h',10801)).toBe(true);
  expect(age('1m;10m/1-5,09:00-18:00',86400)).toBe(false);
  expect(sampleTime(undefined,'en')).toBeUndefined();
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

it('marks samples stale only after three simple polling intervals or the 15-minute minimum', () => {
  for (const [delay, threshold] of [['5s',900],['300',900],['15m',2700],['1h',10800],['2d',518400]] as const) {
    for (const delta of [-1,0,1]) for (const lang of ['zh','en']) {
      const now = (100+threshold+delta)*1000;
      expect(sampleTime({lastclock:100,delay}, lang, now)?.stale).toBe(delta>0);
      expect(sampleTime({lastclock:100,delay:delay+';custom'}, lang, now)?.stale).toBe(false);
    }
  }
});

it('preview change counts are invariant to key and row order and invert on swapping snapshots', () => {
  for (let n=1; n<=16; n++) {
    const items = Array.from({length:n},(_,i)=>({id:'d/'+i,name:'device '+i}));
    const before = {rooms:[],connections:[],settings:[],assetModels:items};
    const reordered = items.map(({id,name})=>({name,id})).reverse();
    expect(restoreDiff(before,{...before,assetModels:reordered})).toEqual({added:0,removed:0,changed:0});
    const after = {...before, assetModels:[...reordered.slice(1),{id:'new'},{id:'spare'}]};
    expect(restoreDiff(before,after)).toEqual({added:2,removed:1,changed:0});
    expect(restoreDiff(after,before)).toEqual({added:1,removed:2,changed:0});
  }
});

it('the preview distinguishes identical bag names and separator characters across rooms', () => {
  for (const id of ['a','b','c']) {
    const room = (roomId:string,bagId:string,x:number) =>
      ({id:roomId,devices:[],racks:[],snacks:[{id:bagId,x}]});
    const inventory = (x:number) => ({rooms:[room(id+'/room','bag',x),room(id,'room/bag',1)],
      connections:[],settings:[],assetModels:[]});
    expect(restoreDiff(inventory(1),inventory(2))).toEqual({added:0,removed:0,changed:1});
  }
});
