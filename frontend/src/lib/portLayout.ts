/**
 * Shared helpers for device lookup, port layout, and cable routing.
 */

export type PortFace = 'front' | 'rear' | 'left' | 'right';

export interface PortGroupLayout {
  face: PortFace;
  /** Number of horizontal bands (e.g. 2 for a 2×6 panel) */
  rows: number;
  /**
   * Optional: ports per row. When set, grid is rows × cols (e.g. cols=6, rows=2 → 2×6).
   * When omitted, cols = ceil(count / rows).
   */
  cols?: number;
}

export interface PortLayoutConfig {
  powerInputs: PortGroupLayout;
  powerOutlets: PortGroupLayout;
  networkPorts: PortGroupLayout;
}

export const DEFAULT_PORT_LAYOUT: PortLayoutConfig = {
  powerInputs: { face: 'rear', rows: 1 },
  powerOutlets: { face: 'rear', rows: 2 },
  networkPorts: { face: 'front', rows: 2 },
};

const VALID_FACES: PortFace[] = ['front', 'rear', 'left', 'right'];

function normalizeGroup(
  value: Partial<PortGroupLayout> | undefined,
  fallback: PortGroupLayout
): PortGroupLayout {
  const face = value?.face && VALID_FACES.includes(value.face as PortFace)
    ? (value.face as PortFace)
    : fallback.face;
  const rowsRaw = Number(value?.rows);
  // Allow tall vertical strips (e.g. PDU with 12–24 outlets in one column)
  const rows = Number.isFinite(rowsRaw) ? Math.min(48, Math.max(1, Math.round(rowsRaw))) : fallback.rows;
  const colsRaw = Number(value?.cols);
  const cols = Number.isFinite(colsRaw) && colsRaw > 0
    ? Math.min(48, Math.max(1, Math.round(colsRaw)))
    : (fallback.cols && fallback.cols > 0 ? fallback.cols : undefined);
  return cols != null ? { face, rows, cols } : { face, rows };
}

/** Parse AssetModel.portLayout JSON string (or object) into a safe config. */
export function parsePortLayout(raw: unknown): PortLayoutConfig {
  let parsed: any = raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {
        powerInputs: { ...DEFAULT_PORT_LAYOUT.powerInputs },
        powerOutlets: { ...DEFAULT_PORT_LAYOUT.powerOutlets },
        networkPorts: { ...DEFAULT_PORT_LAYOUT.networkPorts },
      };
    }
  }
  if (!parsed || typeof parsed !== 'object') {
    return {
      powerInputs: { ...DEFAULT_PORT_LAYOUT.powerInputs },
      powerOutlets: { ...DEFAULT_PORT_LAYOUT.powerOutlets },
      networkPorts: { ...DEFAULT_PORT_LAYOUT.networkPorts },
    };
  }
  return {
    powerInputs: normalizeGroup(parsed.powerInputs, DEFAULT_PORT_LAYOUT.powerInputs),
    powerOutlets: normalizeGroup(parsed.powerOutlets, DEFAULT_PORT_LAYOUT.powerOutlets),
    networkPorts: normalizeGroup(parsed.networkPorts, DEFAULT_PORT_LAYOUT.networkPorts),
  };
}

export function serializePortLayout(layout: PortLayoutConfig): string {
  return JSON.stringify({
    powerInputs: normalizeGroup(layout.powerInputs, DEFAULT_PORT_LAYOUT.powerInputs),
    powerOutlets: normalizeGroup(layout.powerOutlets, DEFAULT_PORT_LAYOUT.powerOutlets),
    networkPorts: normalizeGroup(layout.networkPorts, DEFAULT_PORT_LAYOUT.networkPorts),
  });
}

/** Resolve grid dimensions for a port group given total port count. */
function resolvePortGrid(rows: number, count: number, colsHint?: number): { rows: number; cols: number } {
  const safeCount = Math.max(1, count);
  const r = Math.max(1, Math.min(rows || 1, safeCount));
  if (colsHint && colsHint > 0) {
    const c = Math.max(1, Math.min(48, Math.round(colsHint)));
    // Prefer explicit cols; recompute rows if needed so all ports fit
    const neededRows = Math.ceil(safeCount / c);
    return { rows: Math.max(r, neededRows), cols: c };
  }
  return { rows: r, cols: Math.ceil(safeCount / r) };
}

export type PortKind = 'input' | 'outlet' | 'net';

export const PORT_KIND_COLOR: Record<PortKind, string> = {
  input: '#ffb800',  // amber — power inputs
  outlet: '#ffa600', // orange — power outlets
  net: '#00f0ff',    // cyan — network
};

export interface PortCounts {
  powerInputs: number;
  powerOutlets: number;
  networkPorts: number;
}

function classifyPort(portName: string): { kind: PortKind; index: number; name: string } | null {
  const clean = portName || '';
  if (clean.startsWith('Power Input')) {
    const m = clean.match(/\d+/);
    return { kind: 'input', index: m ? parseInt(m[0], 10) : 1, name: clean };
  }
  if (clean.startsWith('Outlet')) {
    const m = clean.match(/\d+/);
    return { kind: 'outlet', index: m ? parseInt(m[0], 10) : 1, name: clean };
  }
  if (clean.startsWith('Port')) {
    const m = clean.match(/\d+/);
    return { kind: 'net', index: m ? parseInt(m[0], 10) : 1, name: clean };
  }
  return null;
}

/**
 * Ports sharing a face are packed together (type order: input → outlet → net).
 * Each type keeps its own contiguous band so same-kind ports stay grouped and
 * different kinds never occupy the same slot.
 */
function faceLocalPosition(
  face: PortFace,
  alongFrac: number,
  crossFrac: number,
  dims: { width: number; height: number; depth: number }
): { x: number; y: number; z: number } {
  const { width, height, depth } = dims;
  // crossFrac -0.5..0.5 within the allocated band; midY baseline
  const y = height * (0.5 - crossFrac * 0.75);
  switch (face) {
    case 'front':
      return { x: alongFrac * width * 0.82, y, z: depth / 2 + 0.008 };
    case 'rear':
      return { x: alongFrac * width * 0.82, y, z: -depth / 2 - 0.008 };
    case 'left':
      return { x: -width / 2 - 0.008, y, z: alongFrac * depth * 0.82 };
    case 'right':
      return { x: width / 2 + 0.008, y, z: alongFrac * depth * 0.82 };
  }
}

/**
 * Local port offset on a device chassis (origin at box center; y from bottom).
 * When multiple port kinds share a face they are summed, ordered by kind, and
 * laid out without overlap. Color is returned for markers.
 */
export function computePortLocalOffsetWithTotal(
  portName: string,
  dims: { width: number; height: number; depth: number },
  layout: PortLayoutConfig,
  totalOrCounts: number | PortCounts,
  _modelType?: string
): { x: number; y: number; z: number; color: string; kind: PortKind; face: PortFace } {
  const classified = classifyPort(portName);
  const kind: PortKind = classified?.kind || 'net';
  const color = PORT_KIND_COLOR[kind];
  const index = classified?.index || 1;

  const counts: PortCounts =
    typeof totalOrCounts === 'number'
      ? {
          powerInputs: kind === 'input' ? totalOrCounts : 0,
          powerOutlets: kind === 'outlet' ? totalOrCounts : 0,
          networkPorts: kind === 'net' ? totalOrCounts : 0,
        }
      : {
          powerInputs: Math.max(0, totalOrCounts.powerInputs || 0),
          powerOutlets: Math.max(0, totalOrCounts.powerOutlets || 0),
          networkPorts: Math.max(0, totalOrCounts.networkPorts || 0),
        };

  // Build ordered bands on the target face: kinds that share this face
  const myFace =
    kind === 'input' ? layout.powerInputs.face
      : kind === 'outlet' ? layout.powerOutlets.face
        : layout.networkPorts.face;

  type Band = { kind: PortKind; count: number; rows: number; cols?: number };
  const bands: Band[] = [];
  if (counts.powerInputs > 0 && layout.powerInputs.face === myFace) {
    bands.push({
      kind: 'input',
      count: counts.powerInputs,
      rows: layout.powerInputs.rows,
      cols: layout.powerInputs.cols,
    });
  }
  if (counts.powerOutlets > 0 && layout.powerOutlets.face === myFace) {
    bands.push({
      kind: 'outlet',
      count: counts.powerOutlets,
      rows: layout.powerOutlets.rows,
      cols: layout.powerOutlets.cols,
    });
  }
  if (counts.networkPorts > 0 && layout.networkPorts.face === myFace) {
    bands.push({
      kind: 'net',
      count: counts.networkPorts,
      rows: layout.networkPorts.rows,
      cols: layout.networkPorts.cols,
    });
  }

  // Fallback: single band for this kind only
  if (bands.length === 0) {
    const g = kind === 'input' ? layout.powerInputs
      : kind === 'outlet' ? layout.powerOutlets
        : layout.networkPorts;
    const count = kind === 'input' ? Math.max(1, counts.powerInputs)
      : kind === 'outlet' ? Math.max(1, counts.powerOutlets)
        : Math.max(1, counts.networkPorts);
    bands.push({ kind, count, rows: g.rows, cols: g.cols });
  }

  const bandIndex = Math.max(0, bands.findIndex(b => b.kind === kind));
  const band = bands[bandIndex];
  const bandCount = bands.length;

  // Cross-face split: each kind gets an equal vertical band (top → bottom)
  const bandSpan = 1 / bandCount;
  const bandCenter = -0.5 + bandSpan * (bandIndex + 0.5);

  const safeTotal = Math.max(1, band.count);
  const safeIndex = Math.min(Math.max(1, index), safeTotal);
  const grid = resolvePortGrid(band.rows || 1, safeTotal, band.cols);
  const { rows, cols } = grid;

  // Vertical column mode: one column of all ports in this band
  if (cols === 1) {
    const t = safeTotal > 1 ? (safeIndex - 1) / (safeTotal - 1) : 0.5;
    const crossFrac = bandCenter + (t - 0.5) * bandSpan * 0.9;
    const pos = faceLocalPosition(myFace, 0, crossFrac, dims);
    if (myFace === 'front' || myFace === 'rear') {
      if (bandCount > 1) {
        const y0 = dims.height * (0.12 + (bandIndex / bandCount) * 0.76);
        const y1 = dims.height * (0.12 + ((bandIndex + 1) / bandCount) * 0.76);
        pos.y = y0 + t * (y1 - y0);
      } else {
        pos.y = dims.height * (0.12 + t * 0.76);
      }
      pos.x = 0;
    }
    return { ...pos, color, kind, face: myFace };
  }

  // Row-major: fill left→right, then next row down (2×6 → two rows of six)
  const colIndex = (safeIndex - 1) % cols;
  const rowIndex = Math.floor((safeIndex - 1) / cols);
  const colFraction = cols > 1 ? colIndex / (cols - 1) - 0.5 : 0;
  const rowFraction = rows > 1 ? rowIndex / (rows - 1) - 0.5 : 0;

  const crossFrac = bandCenter + rowFraction * bandSpan * 0.75;
  const pos = faceLocalPosition(myFace, colFraction, crossFrac, dims);
  return { ...pos, color, kind, face: myFace };
}

/** Local face normal (device space) → used for cable exit direction. */
export function portFaceLocalNormal(face: PortFace): { x: number; y: number; z: number } {
  switch (face) {
    case 'front': return { x: 0, y: 0, z: 1 };
    case 'rear': return { x: 0, y: 0, z: -1 };
    case 'left': return { x: -1, y: 0, z: 0 };
    case 'right': return { x: 1, y: 0, z: 0 };
  }
}

/** Stable lane index for a connection so routing stays consistent. */
