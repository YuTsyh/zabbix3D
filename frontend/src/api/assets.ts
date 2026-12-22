import type { HistoryAction } from '../hooks/useLayoutHistory';
import { requestJson } from './client';

export type AssetKind = 'room' | 'rack' | 'device';
type Refresh = () => void;
const path = (kind: AssetKind, id: string) => '/api/' + kind + 's/' + encodeURIComponent(id);

export function updateCommand(kind: AssetKind, id: string, before: object, after: object, refresh: Refresh,
  onApplied?: (direction: 'undo' | 'redo') => void): HistoryAction {
  const patch = async (body: object, direction: 'undo' | 'redo') => {
    await requestJson(path(kind, id), { method: 'PATCH', body: JSON.stringify(body) });
    onApplied?.(direction);
    refresh();
  };
  return { label: 'update-' + kind, undo: () => patch(before, 'undo'), redo: () => patch(after, 'redo') };
}

// Creation and deletion use the same reversible operation. The original IDs
// remain valid for older commands and cross-room connections.
export function assetCommand(kind: AssetKind, id: string, refresh: Refresh, token?: string): HistoryAction {
  const created = !token;
  async function remove() {
    token = await deleteAsset(kind, id);
    refresh();
  }
  async function restore() {
    if (!token) throw new Error('Undo unavailable');
    await requestJson('/api/assets/restore', { method: 'POST', body: JSON.stringify({ token }) });
    token = undefined;
    refresh();
  }
  return { label: (created ? 'create-' : 'delete-') + kind,
    undo: created ? remove : restore, redo: created ? restore : remove };
}

export async function deleteAsset(kind: AssetKind, id: string) {
  const data = await requestJson<{ undoToken?: string }>(path(kind, id), {
    method: 'DELETE', headers: { 'X-Asset-History': 'capture' },
  });
  if (!data.undoToken) throw new Error('Undo unavailable');
  return data.undoToken;
}
