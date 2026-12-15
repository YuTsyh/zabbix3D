// A run is ordered by physical position along the connector face. The ID
// only breaks ties, so a different API order cannot reshuffle the lanes.
export function orderCableLanes<T extends { id: string; start: Vec3 & { outward: XZ }; end: Vec3 }>(runs: T[]) {
  const groups = new Map<string, T[]>();
  const lateral = (p: Vec3, n: XZ) => p.x * n.z - p.z * n.x;
  for (const run of runs) {
    const { start, end } = run;
    const n = start.outward;
    const direction = lateral(end, n) >= lateral(start, n) ? 1 : -1;
    const key = [n.x, n.z, direction].join('/');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(run);
  }
  return Array.from(groups.values()).flatMap(group => {
    const n = group[0].start.outward;
    const sign = lateral(group[0].end, n) >= lateral(group[0].start, n) ? -1 : 1;
    group.sort((a, b) => sign * (lateral(a.start, n) - lateral(b.start, n))
      || a.start.y - b.start.y || a.id.localeCompare(b.id));
    return group.map((run, lane) => ({ ...run, lane, count: group.length }));
  });
}

const POWER_CABLE_PALETTE = ['#ffb554', '#ed9540', '#f8ca74'];
const NET_CABLE_PALETTE = ['#62d9ee', '#5bbbf0', '#42c5c3'];

export function cableDisplayColor(isPower: boolean, lane: number, light = false): string {
  const palette = isPower
    ? light ? ['#ad5912', '#964416', '#ba6809'] : POWER_CABLE_PALETTE
    : light ? ['#007b92', '#2269a8', '#007779'] : NET_CABLE_PALETTE;
  return palette[Math.abs(lane) % palette.length];
}

export type PairPortType = 'INPUT' | 'OUTLET' | 'NET';

/** Compatible free-port type needed on the peer device. */
function pairingNeededType(sourceType: PairPortType): PairPortType {
  if (sourceType === 'INPUT') return 'OUTLET';
  if (sourceType === 'OUTLET') return 'INPUT';
  return 'NET';
}

/** Port names occupied on a device (as source or target). */
function occupiedPortsForDevice(deviceId: string, connections: any[]): Set<string> {
  const used = new Set<string>();
  for (const c of connections || []) {
    if (c.sourceDeviceId === deviceId && c.sourcePort) used.add(c.sourcePort);
    if (c.targetDeviceId === deviceId && c.targetPort) used.add(c.targetPort);
  }
  return used;
}

/**
 * Whether device has at least one free port compatible with pairingSource type.
 * Requires device.assetModel with powerInputs / powerOutlets / networkPorts.
 */
export function deviceHasFreeCompatiblePort(
  device: any,
  pairingType: PairPortType,
  connections: any[]
): boolean {
  if (!device?.id || !device.assetModel) return false;
  const needed = pairingNeededType(pairingType);
  const used = occupiedPortsForDevice(device.id, connections);
  const model = device.assetModel;

  const asCount = (raw: unknown) => {
    const n = typeof raw === 'number' ? raw : parseInt(String(raw ?? '0'), 10);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };
  if (needed === 'INPUT') {
    const n = asCount(model.powerInputs);
    for (let i = 1; i <= n; i++) {
      if (!used.has(`Power Input ${i}`)) return true;
    }
    return false;
  }
  if (needed === 'OUTLET') {
    const n = asCount(model.powerOutlets);
    for (let i = 1; i <= n; i++) {
      if (!used.has(`Outlet ${i}`)) return true;
    }
    return false;
  }
  const n = asCount(model.networkPorts);
  for (let i = 1; i <= n; i++) {
    if (!used.has(`Port ${i}`)) return true;
  }
  return false;
}

export type Vec3 = { x: number; y: number; z: number };

/** Axis-aligned obstacle on the floor plane (XZ). Used for cable avoidance. */
export type CableObstacleXZ = {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
};

export type BuildCableOptions = {
  exitDistance?: number;
  /** Optional lateral offset after leaving a duplex socket, in face-local metres. */
  sourceBend?: number;
  targetBend?: number;
  /** Floor obstacles to route around (racks / freestanding devices). */
  obstacles?: CableObstacleXZ[];
  /** Padding added around each obstacle (metres). */
  clearance?: number;
};

const normalizeXZ = (vx: number, vz: number) => {
  const l = Math.hypot(vx, vz) || 1;
  return { x: vx / l, z: vz / l };
};

function expandObstacle(o: CableObstacleXZ, pad: number): CableObstacleXZ {
  return {
    minX: o.minX - pad,
    maxX: o.maxX + pad,
    minZ: o.minZ - pad,
    maxZ: o.maxZ + pad,
  };
}

function pointInObstacle(x: number, z: number, o: CableObstacleXZ): boolean {
  return x >= o.minX && x <= o.maxX && z >= o.minZ && z <= o.maxZ;
}

/** Segment vs AABB intersection on XZ (inclusive edges). */
function segmentHitsObstacle(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  o: CableObstacleXZ
): boolean {
  // Quick reject: both endpoints outside same half-plane
  if ((ax < o.minX && bx < o.minX) || (ax > o.maxX && bx > o.maxX)) return false;
  if ((az < o.minZ && bz < o.minZ) || (az > o.maxZ && bz > o.maxZ)) return false;
  if (pointInObstacle(ax, az, o) || pointInObstacle(bx, bz, o)) return true;

  const dx = bx - ax;
  const dz = bz - az;
  // Parametric clip against 4 edges
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number) => {
    if (Math.abs(p) < 1e-12) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (!clip(-dx, ax - o.minX)) return false;
  if (!clip(dx, o.maxX - ax)) return false;
  if (!clip(-dz, az - o.minZ)) return false;
  if (!clip(dz, o.maxZ - az)) return false;
  return t0 <= t1;
}

function pathHitsAny(
  points: Array<{ x: number; z: number }>,
  obstacles: CableObstacleXZ[]
): boolean {
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    for (const o of obstacles) {
      if (segmentHitsObstacle(a.x, a.z, b.x, b.z, o)) return true;
    }
  }
  return false;
}

type XZ = { x: number; z: number };

/** Line-of-sight string-pull: drop intermediate points when segment is clear. */
function smoothPathLos(points: XZ[], obstacles: CableObstacleXZ[]): XZ[] {
  if (points.length <= 2) return points;
  const out: XZ[] = [points[0]];
  let i = 0;
  while (i < points.length - 1) {
    let best = i + 1;
    for (let j = points.length - 1; j > i + 1; j--) {
      let blocked = false;
      for (const o of obstacles) {
        if (segmentHitsObstacle(points[i].x, points[i].z, points[j].x, points[j].z, o)) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        best = j;
        break;
      }
    }
    out.push(points[best]);
    i = best;
  }
  return out;
}

/**
 * Bidirectional grid A* (map-navigation style).
 * Searches from both start and end; meets in the middle; then LOS-smooths.
 * Returns world XZ waypoints or null if no path within bounds.
 */
export function findBidirectionalFloorPath(
  start: XZ,
  end: XZ,
  obstacles: CableObstacleXZ[],
  options?: { cellSize?: number; margin?: number; maxCells?: number }
): XZ[] | null {
  const cell = options?.cellSize ?? 0.28;
  const margin = options?.margin ?? 1.2;
  const maxCells = options?.maxCells ?? 4200;

  let minX = Math.min(start.x, end.x) - margin;
  let maxX = Math.max(start.x, end.x) + margin;
  let minZ = Math.min(start.z, end.z) - margin;
  let maxZ = Math.max(start.z, end.z) + margin;

  // Expand bounds so we can route around nearby obstacles
  for (const o of obstacles) {
    if (o.maxX < minX - 0.5 || o.minX > maxX + 0.5 || o.maxZ < minZ - 0.5 || o.minZ > maxZ + 0.5) continue;
    minX = Math.min(minX, o.minX - cell);
    maxX = Math.max(maxX, o.maxX + cell);
    minZ = Math.min(minZ, o.minZ - cell);
    maxZ = Math.max(maxZ, o.maxZ + cell);
  }

  const cols = Math.max(2, Math.ceil((maxX - minX) / cell) + 1);
  const rows = Math.max(2, Math.ceil((maxZ - minZ) / cell) + 1);
  if (cols * rows > maxCells) {
    // Too large — caller should fall back
    return null;
  }

  const key = (c: number, r: number) => c + r * cols;
  const toWorld = (c: number, r: number): XZ => ({
    x: minX + c * cell,
    z: minZ + r * cell,
  });
  const toCell = (p: XZ): { c: number; r: number } => ({
    c: Math.max(0, Math.min(cols - 1, Math.round((p.x - minX) / cell))),
    r: Math.max(0, Math.min(rows - 1, Math.round((p.z - minZ) / cell))),
  });

  const blocked = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const w = toWorld(c, r);
      let hit = false;
      for (const o of obstacles) {
        if (pointInObstacle(w.x, w.z, o)) {
          hit = true;
          break;
        }
      }
      blocked[key(c, r)] = hit ? 1 : 0;
    }
  }

  const startCell = toCell(start);
  const endCell = toCell(end);
  // Ensure endpoints walkable (nudge to nearest free cell)
  const nearestFree = (c0: number, r0: number): { c: number; r: number } | null => {
    if (!blocked[key(c0, r0)]) return { c: c0, r: r0 };
    for (let rad = 1; rad <= 6; rad++) {
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          if (Math.max(Math.abs(dc), Math.abs(dr)) !== rad) continue;
          const c = c0 + dc;
          const r = r0 + dr;
          if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
          if (!blocked[key(c, r)]) return { c, r };
        }
      }
    }
    return null;
  };
  const sCell = nearestFree(startCell.c, startCell.r);
  const eCell = nearestFree(endCell.c, endCell.r);
  if (!sCell || !eCell) return null;
  if (sCell.c === eCell.c && sCell.r === eCell.r) {
    return [start, end];
  }

  type Node = { c: number; r: number };
  const neighbors = (n: Node): Node[] => {
    const out: Node[] = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dc === 0 && dr === 0) continue;
        const c = n.c + dc;
        const r = n.r + dr;
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
        if (blocked[key(c, r)]) continue;
        // Prevent diagonal corner-cutting through blocked cells
        if (dc !== 0 && dr !== 0) {
          if (blocked[key(n.c + dc, n.r)] || blocked[key(n.c, n.r + dr)]) continue;
        }
        out.push({ c, r });
      }
    }
    return out;
  };

  // Bidirectional Dijkstra (uniform cost) — meet when frontiers touch
  const INF = 1e12;
  const gF = new Float64Array(cols * rows).fill(INF);
  const gB = new Float64Array(cols * rows).fill(INF);
  const parentF = new Int32Array(cols * rows).fill(-1);
  const parentB = new Int32Array(cols * rows).fill(-1);
  const openF: Array<{ k: number; g: number }> = [];
  const openB: Array<{ k: number; g: number }> = [];

  const sk = key(sCell.c, sCell.r);
  const ek = key(eCell.c, eCell.r);
  gF[sk] = 0;
  gB[ek] = 0;
  openF.push({ k: sk, g: 0 });
  openB.push({ k: ek, g: 0 });

  let meet = -1;
  let meetCost = INF;
  let steps = 0;
  const stepLimit = cols * rows * 4;

  const expand = (
    open: Array<{ k: number; g: number }>,
    gSelf: Float64Array,
    gOther: Float64Array,
    parent: Int32Array
  ) => {
    open.sort((a, b) => a.g - b.g);
    const cur = open.shift();
    if (!cur) return;
    if (cur.g > gSelf[cur.k] + 1e-9) return;
    const c = cur.k % cols;
    const r = (cur.k / cols) | 0;
    if (gOther[cur.k] < INF) {
      const total = gSelf[cur.k] + gOther[cur.k];
      if (total < meetCost) {
        meetCost = total;
        meet = cur.k;
      }
    }
    for (const nb of neighbors({ c, r })) {
      const nk = key(nb.c, nb.r);
      const step = (nb.c !== c && nb.r !== r) ? Math.SQRT2 : 1;
      const ng = gSelf[cur.k] + step;
      if (ng + 1e-9 < gSelf[nk]) {
        gSelf[nk] = ng;
        parent[nk] = cur.k;
        open.push({ k: nk, g: ng });
      }
    }
  };

  while ((openF.length || openB.length) && steps < stepLimit) {
    steps++;
    if (openF.length) expand(openF, gF, gB, parentF);
    if (openB.length) expand(openB, gB, gF, parentB);
    if (meet >= 0 && openF.length && openB.length) {
      // Early exit when both fronts are past meet cost
      const bestF = openF[0]?.g ?? INF;
      const bestB = openB[0]?.g ?? INF;
      if (bestF + bestB >= meetCost) break;
    }
  }

  if (meet < 0) {
    // Try if either search reached the other end
    if (gF[ek] < INF) meet = ek;
    else if (gB[sk] < INF) meet = sk;
    else return null;
  }

  // Reconstruct: start → meet → end
  const cells: Node[] = [];
  {
    const chain: number[] = [];
    let k = meet;
    while (k >= 0) {
      chain.push(k);
      k = parentF[k];
    }
    chain.reverse();
    for (const ck of chain) {
      cells.push({ c: ck % cols, r: (ck / cols) | 0 });
    }
    k = parentB[meet];
    while (k >= 0) {
      cells.push({ c: k % cols, r: (k / cols) | 0 });
      k = parentB[k];
    }
  }

  const world: XZ[] = [start];
  for (const cellNode of cells) {
    const w = toWorld(cellNode.c, cellNode.r);
    const prev = world[world.length - 1];
    if (Math.hypot(w.x - prev.x, w.z - prev.z) > cell * 0.35) world.push(w);
  }
  const last = world[world.length - 1];
  if (Math.hypot(end.x - last.x, end.z - last.z) > 1e-4) world.push(end);

  return smoothPathLos(world, obstacles);
}

/**
 * Collect floor obstacles (racks + freestanding devices) for cable routing.
 * Endpoint devices/racks can be excluded so drop stubs may sit near the chassis.
 */
export function collectCableObstacles(
  room: {
    racks?: Array<{
      x: number;
      y: number;
      width?: number;
      depth?: number;
      rotation?: number;
      id?: string;
      devices?: Array<{ id?: string }>;
    }>;
    devices?: Array<{
      id?: string;
      x?: number | null;
      y?: number | null;
      width?: number | null;
      depth?: number | null;
      rotation?: number | null;
      assetModel?: { width?: number; depth?: number } | null;
    }>;
  },
  excludeDeviceIds: string[] = []
): CableObstacleXZ[] {
  const exclude = new Set(excludeDeviceIds.filter(Boolean));
  const obstacles: CableObstacleXZ[] = [];

  for (const rack of room.racks || []) {
    const hasExcluded = (rack.devices || []).some((d) => d.id && exclude.has(d.id));
    if (hasExcluded) continue;
    if (rack.id && exclude.has(rack.id)) continue;
    const w = rack.width || 0.6;
    const d = rack.depth || 1.0;
    // Rotation: use axis-aligned bounding circle-ish box (conservative)
    const rot = ((rack.rotation || 0) * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rot));
    const sin = Math.abs(Math.sin(rot));
    const halfW = (w * cos + d * sin) / 2;
    const halfD = (w * sin + d * cos) / 2;
    obstacles.push({
      minX: rack.x - halfW,
      maxX: rack.x + halfW,
      minZ: rack.y - halfD,
      maxZ: rack.y + halfD,
    });
  }

  for (const dev of room.devices || []) {
    if (dev.id && exclude.has(dev.id)) continue;
    const w = dev.width || dev.assetModel?.width || 0.6;
    const d = dev.depth || dev.assetModel?.depth || 0.8;
    const cx = dev.x || 0;
    const cz = dev.y || 0;
    const rot = ((dev.rotation || 0) * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rot));
    const sin = Math.abs(Math.sin(rot));
    const halfW = (w * cos + d * sin) / 2;
    const halfD = (w * sin + d * cos) / 2;
    obstacles.push({
      minX: cx - halfW,
      maxX: cx + halfW,
      minZ: cz - halfD,
      maxZ: cz + halfD,
    });
  }

  return obstacles;
}

// Fillet the bends locally. Quadratic curves stay inside their three control
// points, so a corner never dips through the floor or loops back into a plug.
export function roundCableCorners(path: Vec3[], radius = .1): Vec3[] {
  const distance = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  const mix = (a: Vec3, b: Vec3, t: number) => ({
    x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t,
  });
  const points = path.filter((p, i) => !i || distance(p, path[i - 1]) > 1e-6);
  if (points.length < 3) return points;
  const result = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    const before = distance(a, b), after = distance(b, c);
    const cut = Math.min(radius, before * .47, after * .47);
    const left = mix(b, a, cut / before), right = mix(b, c, cut / after);
    for (let j = 0; j <= 6; j++) {
      const t = j / 6;
      result.push(mix(mix(left, b, t), mix(b, right, t), t));
    }
  }
  result.push(points[points.length - 1]);
  return result;
}

// Lay parallel runs in the aisle using the selected device's local axes.
// Keep both ends fixed when a rack forces a detour.
function floorRun(a: XZ, b: XZ, normal: XZ, peer: XZ, offset: number, obstacles: CableObstacleXZ[]) {
  const along = (b.x - a.x) * normal.x + (b.z - a.z) * normal.z;
  const across = (b.x - a.x) * normal.z - (b.z - a.z) * normal.x;
  const facing = normal.x * peer.x + normal.z * peer.z;
  const at = (u: number, v: number) => ({
    x: a.x + u * normal.z + v * normal.x, z: a.z - u * normal.x + v * normal.z,
  });
  const candidates: XZ[][] = [];
  if (facing < -.95 && along > .06) {
    const aisle = along / 2 + Math.max(-along * .42, Math.min(along * .42, offset));
    if (Math.abs(across) < .055) candidates.push([a, b]);
    candidates.push([a, at(0, aisle), at(across, aisle), b]);
  } else if (facing > .95) {
    const aisle = Math.max(0, along) + .17 + offset;
    if (Math.abs(across) > .06) candidates.push([a, at(0, aisle), at(across, aisle), b]);
  } else if (facing < -.95) {
    // Outward faces point away from one another. Turn sideways before
    // returning along the aisle, even for two perfectly aligned ports.
    for (const side of [1, -1]) {
      const u = (side > 0 ? Math.max(0, across) : Math.min(0, across)) + side * (.22 + offset);
      candidates.push([a, at(u, 0), at(u, along), b]);
    }
  }
  if (Math.abs(facing) < .95) candidates.push([a, at(0, along), b]);
  candidates.push([a, b], [a, at(across, 0), b]);
  for (const route of candidates) if (!pathHitsAny(route, obstacles)) return route;
  return findBidirectionalFloorPath(a, b, obstacles, { cellSize: .16, margin: 1.4 }) ?? [a, b];
}

export function buildCableControlPoints(
  source: Vec3,
  target: Vec3,
  lane: number,
  totalLanes: number,
  sourceOutward?: XZ | null,
  targetOutward?: XZ | null,
  options?: BuildCableOptions
): Vec3[] {
  const dx = target.x - source.x, dz = target.z - source.z;
  const axis = (n: XZ | null | undefined, sign: number) => {
    if (n && Math.hypot(n.x, n.z) > 1e-6) return normalizeXZ(n.x, n.z);
    return dx || dz ? normalizeXZ(dx * sign, dz * sign) : { x: 0, z: sign };
  };
  const src = axis(sourceOutward, 1), tgt = axis(targetOutward, -1);
  const count = Math.max(1, totalLanes);
  const offset = (lane - (count - 1) / 2) * Math.min(.045, .28 / Math.max(1, count - 1));
  const base = Math.max(.055, Math.min(.16, options?.exitDistance ?? .095));
  const floorY = .018;
  function lead(p: Vec3, n: XZ, bend = 0) {
    const step = (out: number, side: number, y: number): Vec3 => ({
      x: p.x + n.x * out + n.z * side, y, z: p.z + n.z * out - n.x * side,
    });
    const exit = base + offset * .12;
    return [
      { x: p.x, y: p.y, z: p.z },
      ...(bend ? [step(.037, 0, p.y)] : []),
      step(exit, bend, p.y),
      step(exit + .075, bend + (bend ? 0 : offset * .16), floorY),
    ];
  }
  const start = lead(source, src, options?.sourceBend);
  const end = lead(target, tgt, options?.targetBend);
  const a = start[start.length - 1], b = end[end.length - 1];
  const obstacles = (options?.obstacles ?? [])
    .map(o => expandObstacle(o, options?.clearance ?? .09))
    .filter(o => !pointInObstacle(a.x, a.z, o) && !pointInObstacle(b.x, b.z, o));
  const route = floorRun(a, b, src, tgt, offset, obstacles);
  const middle = route.slice(1, -1).map(({ x, z }) => ({ x, y: floorY, z }));
  return [...start, ...middle, ...end.reverse()];
}

export function isPowerInputPort(port?: string | null): boolean {
  return !!port && port.startsWith('Power Input');
}
export function isPowerOutletPort(port?: string | null): boolean {
  return !!port && port.startsWith('Outlet');
}
export function isNetworkPort(port?: string | null): boolean {
  return !!port && port.startsWith('Port');
}

