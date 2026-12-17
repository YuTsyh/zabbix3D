import { assert, test } from 'vitest';
import { impact, sharedPeers } from './connectionGraph';
import { indexDeviceConnections } from './connectionIndex';

type LinkKind = 'network' | 'power';
type Link = { id: string; from: number; to: number; kind: LinkKind; swapped: boolean };
const id = (i: number) => `device-${i}`;
const sort = (xs: string[]) => xs.sort();

function envInt(name: string, fallback: number, upper: number) {
  const shell = globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> } };
  const raw = shell.process?.env?.[name];
  if (raw === undefined) return fallback;
  const n = Number(raw);
  assert(raw.trim() !== '' && Number.isInteger(n) && n >= 0 && n <= upper, `${name} must be an integer in 0..${upper}`);
  return n;
}

function fixture(seed: number, iteration: number) {
  // Per-case PRNG: replaying case k does not require replaying cases 0..k-1.
  let state = (seed ^ Math.imul(iteration + 1, 0x9e3779b9)) >>> 0;
  const roll = (n: number) => {
    state = (state + 0x9e3779b9) >>> 0;
    let x = Math.imul(state ^ (state >>> 16), 0x21f0aaad);
    x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
    return ((x ^ (x >>> 15)) >>> 0) % n;
  };
  const size = 3 + roll(9);
  const selected = roll(size);
  const alerts = Array.from({ length: size }, (_, i) => i).filter(() => roll(3) !== 0);
  const links: Link[] = [];
  const count = roll(size * 3);
  for (let j = 0; j < count; j++) {
    const a = roll(size);
    const b = (a + 1 + roll(size - 1)) % size;
    const kind = roll(2) ? 'network' : 'power';
    // Power flows from an upstream stage to a downstream stage. Network has
    // no such direction; loops of several devices and parallel paths are valid.
    const from = kind === 'power' ? Math.min(a, b) : a;
    const to = kind === 'power' ? Math.max(a, b) : b;
    links.push({ id: `wire-${j}`, from, to, kind, swapped: !!roll(2) });
  }
  return { size, selected, alerts, links, remove: roll(Math.max(1, count)) };
}

function rowsFor(links: Link[], flip = false) {
  return links.map(({ id: wire, from, to, kind, swapped }) => {
    // Each port is physically occupied by at most one cable per fixture.
    const port = Number(wire.slice(5)) + 1;
    const a = kind === 'power' ? `Outlet ${port}` : `Port ${port}`;
    const b = kind === 'power' ? `Power Input ${port}` : `Port ${port}`;
    return swapped !== flip
      ? { id: wire, sourceDeviceId: id(to), targetDeviceId: id(from), sourcePort: b, targetPort: a }
      : { id: wire, sourceDeviceId: id(from), targetDeviceId: id(to), sourcePort: a, targetPort: b };
  });
}

// Independent oracle over typed links, not the production parser's strings
// or graph API. All-pairs relation closure replaces production queue walks.
function reachability(size: number, links: Link[], kind: LinkKind, blocked = -1) {
  const table = Array.from({ length: size }, (_, i) => Array.from({ length: size }, (_, j) => i === j && i !== blocked));
  for (const { from, to, kind: actual } of links) {
    if (kind !== actual || from === blocked || to === blocked) continue;
    table[from][to] = true;
    if (kind === 'network') table[to][from] = true;
  }
  for (let k = 0; k < size; k++) for (let i = 0; i < size; i++) {
    if (table[i][k]) for (let j = 0; j < size; j++) table[i][j] ||= table[k][j];
  }
  return table;
}

function expectedImpact(size: number, links: Link[], selected: number) {
  const devices = Array.from({ length: size }, (_, i) => i);
  const sources = devices.filter(i => !links.some(l => l.kind === 'power' && l.to === i));
  const allPower = reachability(size, links, 'power');
  const remainingPower = reachability(size, links, 'power', selected);
  const downstream = devices.filter(i => i !== selected && allPower[selected][i]);
  const surviving = (i: number) => sources.some(source => remainingPower[source][i]);
  const allNet = reachability(size, links, 'network');
  const remainingNet = reachability(size, links, 'network', selected);
  const neighbours = devices.filter(i => i !== selected && allNet[selected][i]);
  const groups = neighbours
    .filter(i => neighbours.every(j => j >= i || !remainingNet[i][j]))
    .map(i => neighbours.filter(j => remainingNet[i][j]).map(id));
  return { lost: downstream.filter(i => !surviving(i)).map(id),
    alternate: downstream.filter(surviving).map(id), segments: groups };
}

function expectedPeers(size: number, links: Link[], alerts: number[]) {
  const groups: string[] = [];
  for (let peer = 0; peer < size; peer++) {
    const feeds = alerts.filter(a => links.some(l => l.kind === 'power' && l.from === peer && l.to === a));
    const network = alerts.filter(a => links.some(l => l.kind === 'network'
      && ((l.from === peer && l.to === a) || (l.from === a && l.to === peer))));
    if (feeds.length >= 2) groups.push(JSON.stringify(['feed', id(peer), sort(feeds.map(id))]));
    if (network.length >= 2) groups.push(JSON.stringify(['network', id(peer), sort(network.map(id))]));
  }
  return sort(groups);
}

function normalized(plan: ReturnType<typeof impact>) {
  return { lost: sort([...plan.lost]), alternate: sort([...plan.alternate]),
    segments: sort(plan.segments.map(segment => JSON.stringify(sort([...segment])))) };
}

test('cable snapshots, operational impact and shared peers agree with an independent model in 10,000 replayable cases', () => {
  const seed = envInt('TWIN_TOPOLOGY_SEED', 20261217, 0xffffffff);
  const replay = envInt('TWIN_TOPOLOGY_CASE', 10_000, 9_999);
  const start = replay === 10_000 ? 0 : replay;
  const end = replay === 10_000 ? 10_000 : replay + 1;
  const coverage = { loss: 0, alternate: 0, split: 0, shared: 0, empty: 0 };

  for (let i = start; i < end; i++) {
    const state = fixture(seed, i);
    const { size, alerts, selected, links, remove } = state;
    const rows = rowsFor(links);
    const index = indexDeviceConnections(rows);
    try {
      const graph = index.getGraph();
      assert.strictEqual(index.getGraph(), graph, 'a snapshot should reuse its graph');
      assert.strictEqual([...graph.values()].reduce((n, edges) => n + edges.length, 0), 2 * rows.length,
        'each stored cable has two topology viewpoints');
      for (let j = 0; j < size; j++) {
        const device = id(j);
        const view = index.forDevice(device);
        assert.deepEqual(view.incident, rows.filter(r => r.sourceDeviceId === device || r.targetDeviceId === device));
        assert.deepEqual(view.outbound, rows.filter(r => r.sourceDeviceId === device));
        assert.deepEqual(view.inbound, rows.filter(r => r.targetDeviceId === device));
        const expectedEdges = links.flatMap((link, k) => {
          if (link.from !== j && link.to !== j) return [];
          const row = rows[k];
          const outward = row.sourceDeviceId === device;
          return [{
            id: id(link.from === j ? link.to : link.from),
            kind: link.kind === 'network' ? 'network' : link.from === j ? 'load' : 'feed',
            local: outward ? row.sourcePort : row.targetPort,
            peer: outward ? row.targetPort : row.sourcePort,
          }];
        });
        assert.deepEqual(graph.get(device) ?? [], expectedEdges, 'direction, parallel wires and endpoint ports');
      }
      for (const row of rows) assert.strictEqual(index.byId(row.id), row);
      const expected = expectedImpact(size, links, selected);
      const peers = expectedPeers(size, links, alerts);
      const actual = impact(graph, id(selected));
      assert.deepEqual(normalized(actual), normalized(expected), 'network split or power reachability');
      const groups = sharedPeers(graph, new Set(alerts.map(id)));
      assert.deepEqual(sort(groups.map(g => JSON.stringify([g.kind, g.id, sort([...g.devices])]))), peers,
        'direct alert peers are deduplicated, not transitive');
      const reordered = indexDeviceConnections(rowsFor([...links].reverse(), true)).getGraph();
      assert.deepEqual(normalized(impact(reordered, id(selected))), normalized(expected),
        'physical impact should not depend on row order or endpoint storage direction');
      const next = indexDeviceConnections(rows.filter((_, j) => j !== remove));
      const removed = rows[remove];
      if (removed) {
        assert.strictEqual(next.byId(removed.id), undefined, 'deleted cable must not reappear in fresh snapshot');
        assert.strictEqual(index.byId(removed.id), removed, 'snapshot update must not mutate the old index');
      }
      assert.deepEqual(normalized(impact(next.getGraph(), id(selected))),
        normalized(expectedImpact(size, links.filter((_, j) => j !== remove), selected)),
        'impact must reflect a cable deletion without leaking stale adjacency');
      coverage.loss += Number(expected.lost.length > 0);
      coverage.alternate += Number(expected.alternate.length > 0);
      coverage.split += Number(expected.segments.length > 1);
      coverage.shared += Number(peers.length > 0);
      coverage.empty += Number(!links.length);
    } catch (cause) {
      throw new Error(`Topology seed ${seed}, case ${i}. Replay: TWIN_TOPOLOGY_SEED=${seed} TWIN_TOPOLOGY_CASE=${i} npm test --prefix frontend -- src/lib/connectionGraph.properties.test.ts\nFixture: ${JSON.stringify(state)}`, { cause });
    }
  }
  if (replay === 10_000) for (const [scenario, hits] of Object.entries(coverage)) assert(hits > 0, `seed omitted ${scenario}`);
  console.info(`Topology model: ${end - start} cases passed, seed ${seed}; coverage ${JSON.stringify(coverage)}`);
}, 30_000);
