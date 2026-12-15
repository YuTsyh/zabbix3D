const downloadBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

export async function exportLayoutJson(opts: {
  rooms: any[];
  language: string;
  onError: (msg: string) => void;
}): Promise<void> {
  const { rooms, language, onError } = opts;
  try {
    // Backend snapshot is source of truth (v2: room/rack/device ids + cables).
    // Live cable list is only a safety net when export.connections is empty.
    const [res, liveRes] = await Promise.all([
      fetch('/api/export/json'),
      fetch('/api/device-connections'),
    ]);
    if (!res.ok) {
      onError(language === 'zh' ? '匯出失敗' : 'Export failed');
      return;
    }
    const data = await res.json();
    let liveConns: any[] = [];
    if (liveRes.ok) {
      const raw = await liveRes.json();
      liveConns = Array.isArray(raw) ? raw : [];
    }

    const hasNotes = (n: unknown) =>
      typeof n === 'string' && n.trim().length > 0;

    const countNotesInRooms = (roomsList: any[] | undefined) => {
      let n = 0;
      for (const room of roomsList || []) {
        for (const d of room.devices || []) if (hasNotes(d?.notes)) n++;
        for (const rack of room.racks || []) {
          for (const d of rack.devices || []) if (hasNotes(d?.notes)) n++;
        }
      }
      return n;
    };

    // Build device location index from live UI (for cable name fill)
    const byId = new Map<string, { room: string; rack: string | null; device: string }>();
    for (const room of rooms || []) {
      for (const d of room.devices || []) {
        if (d?.id) byId.set(d.id, { room: room.name, rack: null, device: d.name });
      }
      for (const rack of room.racks || []) {
        for (const d of rack.devices || []) {
          if (d?.id) byId.set(d.id, { room: room.name, rack: rack.name || null, device: d.name });
        }
      }
    }

    // Safety net: if backend returned zero cables but live UI has some
    const exportedN = Array.isArray(data.connections) ? data.connections.length : 0;
    if (exportedN === 0 && liveConns.length > 0) {
      data.connections = liveConns.map((c: any) => {
        const src = byId.get(c.sourceDeviceId) || {
          room: null as string | null,
          rack: null as string | null,
          device: c.sourceDevice?.name || null,
        };
        const tgt = byId.get(c.targetDeviceId) || {
          room: null as string | null,
          rack: null as string | null,
          device: c.targetDevice?.name || null,
        };
        return {
          sourceDeviceId: c.sourceDeviceId,
          targetDeviceId: c.targetDeviceId,
          source: src,
          target: tgt,
          sourcePort: c.sourcePort ?? '',
          targetPort: c.targetPort ?? '',
          portLabel: c.portLabel ?? null,
        };
      });
      data.connectionCount = data.connections.length;
    }

    // Always enrich connection source/target names when missing (helps legacy restore)
    if (Array.isArray(data.connections)) {
      data.connections = data.connections.map((c: any) => {
        const srcFromLive = c.sourceDeviceId ? byId.get(c.sourceDeviceId) : undefined;
        const tgtFromLive = c.targetDeviceId ? byId.get(c.targetDeviceId) : undefined;
        const src = c.source && typeof c.source === 'object' ? { ...c.source } : {};
        const tgt = c.target && typeof c.target === 'object' ? { ...c.target } : {};
        if (!src.device && srcFromLive) Object.assign(src, srcFromLive);
        if (!tgt.device && tgtFromLive) Object.assign(tgt, tgtFromLive);
        if (!src.device && c.sourceDevice?.name) src.device = c.sourceDevice.name;
        if (!tgt.device && c.targetDevice?.name) tgt.device = c.targetDevice.name;
        return { ...c, source: src, target: tgt };
      });
    }

    // Quiet fill: patch missing notes from live UI by device id
    const liveNotesById = new Map<string, string>();
    for (const room of rooms || []) {
      for (const d of room.devices || []) {
        if (d?.id && hasNotes(d.notes)) liveNotesById.set(d.id, String(d.notes));
      }
      for (const rack of room.racks || []) {
        for (const d of rack.devices || []) {
          if (d?.id && hasNotes(d.notes)) liveNotesById.set(d.id, String(d.notes));
        }
      }
    }
    if (liveNotesById.size > 0) {
      for (const room of data.rooms || []) {
        for (const d of room.devices || []) {
          if (d?.id && !hasNotes(d.notes) && liveNotesById.has(d.id)) {
            d.notes = liveNotesById.get(d.id);
          }
        }
        for (const rack of room.racks || []) {
          for (const d of rack.devices || []) {
            if (d?.id && !hasNotes(d.notes) && liveNotesById.has(d.id)) {
              d.notes = liveNotesById.get(d.id);
            }
          }
        }
      }
    }

    const cableN = Array.isArray(data.connections) ? data.connections.length : (data.connectionCount ?? 0);
    let notesN = countNotesInRooms(data.rooms);
    if (notesN === 0 && typeof data.notesDeviceCount === 'number') {
      notesN = data.notesDeviceCount;
    }
    if (notesN === 0 && liveNotesById.size > 0) {
      notesN = liveNotesById.size;
    }

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    downloadBlob(blob, 'datacenter-export.json');

    window.alert(
      language === 'zh'
        ? `已匯出 JSON (v${data.version || '?'})\n機房 ${(data.rooms || []).length}、型號 ${(data.assetModels || []).length}、線路 ${cableN}、有備註設備 ${notesN}`
        : `Exported JSON (v${data.version || '?'})\nrooms ${(data.rooms || []).length}, models ${(data.assetModels || []).length}, cables ${cableN}, devices with notes ${notesN}`
    );
  } catch {
    onError(language === 'zh' ? '匯出失敗' : 'Export failed');
  }
}

export function importLayoutJson(opts: {
  language: string;
  onError: (msg: string) => void;
  onSuccess: () => void;
  onRefreshModels: () => void;
}): void {
  const { language, onError, onSuccess, onRefreshModels } = opts;
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';
  input.onchange = async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const text = await file.text();
    try {
      const data = JSON.parse(text);
      let fileConnections: any[] = [];
      if (Array.isArray(data.connections)) fileConnections = data.connections;
      else if (Array.isArray(data.cables)) fileConnections = data.cables;

      if (fileConnections.length === 0) {
        const cont = window.confirm(
          language === 'zh'
            ? '此 JSON 的 connections 為空（沒有線路資料）。\n若選「完整還原」會清掉現有線路且無法還原。\n\n仍要繼續匯入嗎？'
            : 'This JSON has no connections.\nFull restore will wipe existing cables with nothing to restore.\n\nContinue anyway?'
        );
        if (!cont) return;
      }

      const replace = window.confirm(
        language === 'zh'
          ? '要以「完整還原」覆蓋目前所有機房／機櫃／設備／線路嗎？\n\n確定 = 完整還原（建議用於備份還原，不會多出幽靈機房）\n取消 = 合併匯入（同名機房會更新、不新建）'
          : 'Full restore (replace all rooms/racks/devices/cables)?\n\nOK = Replace (recommended for backup restore)\nCancel = Merge (same-name room updates, no ghost rooms)'
      );
      const payload = {
        version: data.version || '2.0',
        assetModels: data.assetModels,
        rooms: data.rooms,
        connections: fileConnections,
        mode: replace ? 'replace' : 'merge',
        replace: !!replace,
      };
      const res = await fetch('/api/import/json', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const result = await res.json().catch(() => ({}));
        const imp = result.imported || {};
        const skip = imp.skippedConnections ?? 0;
        const skipDev = imp.skippedDevices ?? 0;
        const inputN = imp.connectionsInput ?? fileConnections.length;
        const sample = Array.isArray(imp.skipSamples) && imp.skipSamples[0]
          ? `\n例: ${JSON.stringify(imp.skipSamples[0])}`
          : '';
        const devSample = Array.isArray(imp.skipDeviceSamples) && imp.skipDeviceSamples[0]
          ? `\n設備例: ${JSON.stringify(imp.skipDeviceSamples[0])}`
          : '';
        const totalRooms = imp.roomsTotal ?? imp.rooms ?? 0;
        const totalRacks = imp.racksTotal ?? imp.racks ?? 0;
        const totalDevs = imp.devicesTotal ?? imp.devices ?? 0;
        const totalCables = imp.connectionsTotal ?? imp.connections ?? 0;
        const cableMsg = language === 'zh'
          ? `已匯入（${imp.mode || (replace ? 'replace' : 'merge')}）\n`
            + `目前總計：機房 ${totalRooms}、機櫃 ${totalRacks}、設備 ${totalDevs}、線路 ${totalCables}`
            + (imp.notesUpdated != null ? `\n備註寫入 ${imp.notesUpdated}` : '')
            + (skip > 0 ? `\n略過線路 ${skip}/${inputN}` : '')
            + (skipDev > 0 ? `\n略過設備 ${skipDev}（型號對不到等）${devSample}` : '')
            + (inputN > 0 && (imp.connections ?? 0) === 0
              ? `\n\n警告：檔案有 ${inputN} 條線路，寫入 0。設備對應失敗。${sample}`
              : '')
          : `Imported (${imp.mode || (replace ? 'replace' : 'merge')})\n`
            + `Totals: rooms ${totalRooms}, racks ${totalRacks}, devices ${totalDevs}, cables ${totalCables}`
            + (imp.notesUpdated != null ? `\nnotes ${imp.notesUpdated}` : '')
            + (skip > 0 ? `\nskipped cables ${skip}/${inputN}` : '')
            + (skipDev > 0 ? `\nskipped devices ${skipDev}${devSample}` : '')
            + (inputN > 0 && (imp.connections ?? 0) === 0
              ? `\n\nWarning: file had ${inputN} cables, 0 restored.${sample}`
              : '');
        window.alert(cableMsg);
        onSuccess();
        onRefreshModels();
      } else {
        const err = await res.json().catch(() => ({}));
        onError(err.error || (language === 'zh' ? '匯入失敗' : 'Import failed'));
      }
    } catch {
      onError(language === 'zh' ? 'JSON 格式錯誤' : 'Invalid JSON');
    }
  };
  input.click();
}
