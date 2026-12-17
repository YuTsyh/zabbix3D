import { describe, expect, test, vi } from 'vitest';
import { splitHostIds } from '../utils/hostIds';
import { indexDeviceConnections } from '../lib/connectionIndex';
import { cableHistory } from './useDeviceConnections';

// Connection uniqueness is enforced on the API; this file keeps host-id helpers
// used alongside multi-host cabling UI covered.

describe('connection-related helpers', () => {
  test('multi-host ids split consistently for topology', () => {
    expect(splitHostIds('a，b,c')).toEqual(['a', 'b', 'c']);
  });

});

test('cable replay shares recreated IDs and refuses to advance after failed deletes', async () => {
  const id = { current: 'a' };
  const refs = new Map([['a', id]]);
  const refresh = vi.fn(async () => {});
  const create = cableHistory('create', id, {}, refs, refresh);
  const remove = cableHistory('delete', id, {}, refs, refresh);
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ id: 'b' }))
    .mockResolvedValueOnce(Response.json({ error: 'Conflict' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ id: 'c' }))
    .mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal('fetch', request);
  try {
    await remove.undo();
    await expect(create.undo()).rejects.toThrow('Conflict');
    expect(refs.get('b')).toBe(id);
    await create.undo();
    await create.redo();
    await remove.redo();
    expect(request.mock.calls.filter(([, init]) => init.method === 'DELETE').map(([url]) => url))
      .toEqual(['/api/device-connections/b', '/api/device-connections/b', '/api/device-connections/c']);
    expect(refresh).toHaveBeenCalledTimes(4);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('scene lookup agrees with ordered source or target selection for all pairs and self loops', () => {
  for (let n=1; n<=12; n++) {
    const ids = Array.from({length:n},(_,i)=>String(i));
    const rows = ids.flatMap(sourceDeviceId => ids.map(targetDeviceId => ({sourceDeviceId,targetDeviceId})));
    for (const snapshot of [rows, rows.slice().reverse(), rows.slice(2)]) {
      const index = indexDeviceConnections(snapshot);
      for (const id of [...ids, 'missing']) {
        const connected = snapshot.filter(c=>c.sourceDeviceId===id || c.targetDeviceId===id);
        expect(index.forDevice(id).incident).toEqual(connected);
        expect(index.forDevice(id)).toMatchObject({
          inbound: snapshot.filter(c=>c.targetDeviceId===id),
          outbound: snapshot.filter(c=>c.sourceDeviceId===id),
        });
      }
    }
  }
});

test('retries always delete the most recently recreated cable across repeated undo and redo', async () => {
  const id = {current:'first'};
  const refs = new Map([[id.current,id]]);
  let sequence = 0, fails = 0;
  const deleted: string[] = [];
  const action = cableHistory('create',id,{},refs,async () => {});
  vi.stubGlobal('fetch', async (url:string,init:RequestInit) => {
    if (init.method==='POST') return Response.json({id:'replacement/'+(++sequence)});
    deleted.push(url);
    return fails-- > 0 ? Response.json({error:'Conflict'},{status:409}) : Response.json({});
  });
  try {
    for (let i=0;i<16;i++) {
      const expected = i ? 'replacement/'+i : 'first';
      fails = i%4;
      while (fails>0) {
        await expect(action.undo()).rejects.toThrow('Conflict');
        expect([...refs.keys()]).toEqual([expected]);
      }
      await action.undo();
      expect(deleted.splice(0)).toEqual(Array(i%4+1).fill('/api/device-connections/'+encodeURIComponent(expected)));
      expect(refs.size).toBe(0);
      await action.redo();
      expect([...refs.keys()]).toEqual(['replacement/'+(i+1)]);
    }
  } finally { vi.unstubAllGlobals(); }
});
