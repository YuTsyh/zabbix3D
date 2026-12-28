import { randomUUID } from 'node:crypto';
import { lstat, readFile, rename, unlink, writeFile } from 'node:fs/promises';

export const replayInterval = 300_000;
const retention = 86_400_000;
const limit = 8 * 1024 * 1024;
const format = 'twin-replay-v1';
const slot = (at: number) => Math.floor(at / replayInterval);

type Frame = { at: number; states: string };
type Segment = { roomIds: string[]; deviceIds: string[]; frames: Frame[] };
export type Snapshot = Omit<Segment, 'frames'> & Frame;

function valid(segments: Segment[]) {
  let previous = -1;
  let count = 0;
  return Array.isArray(segments) && segments.every(segment => {
    if (!segment || Object.keys(segment).length !== 3) return false;
    const { roomIds, deviceIds, frames } = segment;
    if (!Array.isArray(deviceIds) || !Array.isArray(roomIds) || roomIds.length !== deviceIds.length ||
        !deviceIds.every(id => typeof id === 'string') || !roomIds.every(id => typeof id === 'string') ||
        new Set(deviceIds).size !== deviceIds.length || !Array.isArray(frames) || !frames.length) return false;
    return frames.every(frame => {
      if (!frame || Object.keys(frame).length !== 2 || !Number.isSafeInteger(frame.at) ||
          slot(frame.at) <= previous || typeof frame.states !== 'string' ||
          frame.states.length !== deviceIds.length || /[^OWCU]/.test(frame.states)) return false;
      previous = slot(frame.at);
      return ++count <= 1 + retention / replayInterval;
    });
  });
}

async function read(path: string): Promise<Segment[]> {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.size > limit) throw Error('Unexpected replay file');
    const data = JSON.parse(await readFile(path, 'utf8'));
    if (data?.format !== format || Object.keys(data).length !== 2 || !valid(data.segments)) {
      throw Error('Invalid replay archive');
    }
    return data.segments;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export async function saveReplay(path: string, { deviceIds, roomIds, at, states }: Snapshot) {
  const segments = await read(path);
  const last = segments.at(-1)?.frames.at(-1);
  if (last && slot(last.at) >= slot(at)) return;
  for (const segment of segments) {
    segment.frames = segment.frames.filter(frame => frame.at > at - retention);
  }
  while (segments.length && !segments[0].frames.length) segments.shift();
  const tail = segments.at(-1);
  if (tail && tail.deviceIds.length === deviceIds.length &&
      deviceIds.every((id, i) => id === tail.deviceIds[i] && roomIds[i] === tail.roomIds[i])) {
    tail.frames.push({ at, states });
  } else {
    segments.push({ deviceIds, roomIds, frames: [{ at, states }] });
  }
  const data = JSON.stringify({ format, segments });
  if (Buffer.byteLength(data) > limit) throw Error('Replay archive too large');
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, data, { mode: 0o600, flag: 'wx' });
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

export async function roomHistory(path: string, roomId: string, deviceIds: string[], now: number) {
  const frames: Frame[] = [];
  for (const segment of await read(path)) {
    const positions = new Map<string, number>();
    segment.roomIds.forEach((room, i) => {
      if (room === roomId) positions.set(segment.deviceIds[i], i);
    });
    if (!positions.size) continue;
    const indices = deviceIds.map(id => positions.get(id));
    for (const { at, states } of segment.frames) {
      if (at > now - retention && at < now) {
        frames.push({ at, states: indices.map(i => i === undefined ? '-' : states[i]).join('') });
      }
    }
  }
  return frames;
}
