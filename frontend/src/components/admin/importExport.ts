import { confirmAction, notify } from '../../lib/feedback';
import { restoreDiff } from './restoreDiff';
import styles from '../AdminEditor.module.css';

const downloadBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

function summary(data: any, zh: boolean) {
  const rooms = data.rooms;
  const racks = rooms.flatMap((r: any) => r.racks ?? []);
  const count = [...rooms, ...racks].reduce((n, r) => n + (r.devices?.length ?? 0), 0);
  const cables = (data.connections ?? data.cables ?? []).length;
  const bags = rooms.reduce((n: number, r: any) => n + (r.snacks?.length ?? 0), 0);
  const settings = data.settings?.length ?? 0;
  return zh
    ? `機房 ${rooms.length}、機櫃 ${racks.length}、設備 ${count}、型號 ${data.assetModels.length}、線路 ${cables}、乖乖 ${bags}、設定 ${settings}`
    : `${rooms.length} rooms, ${racks.length} racks, ${count} devices, ${data.assetModels.length} models, ${cables} cables, ${bags} bags, ${settings} settings`;
}

export async function exportLayoutJson({language, onError}: {
  language: string;
  onError: (msg: string) => void;
}): Promise<void> {
  const zh = language === 'zh';
  try {
    // Never combine historical UI state with the server's transactional snapshot.
    const res = await fetch('/api/export/json', {cache:'no-store'});
    if (!res.ok) throw new Error();
    const blob = await res.blob();
    const data = JSON.parse(await blob.text());
    if (data.version !== '3.0' || !data.checksum || !Array.isArray(data.settings)) throw new Error();
    downloadBlob(blob, 'datacenter-export.json');
    notify(zh ? '已匯出機房備份 v3.0' : 'Inventory backup v3.0 exported', summary(data, zh)
      + (zh ? '\n不含帳號、連線憑證、日誌或外部模型檔。' : '\nExcludes accounts, credentials, logs and external model files.'));
  } catch {
    onError(zh ? '匯出失敗，請確認管理權限、伺服器版本及備份大小。' : 'Export failed. Check admin access, server version and backup size.');
  }
}

function chooseMode(data: any, zh: boolean): Promise<string> {
  return new Promise(resolve => {
    const v3 = data.version === '3.0';
    const dialog = document.createElement('dialog');
    dialog.className = styles.restoreDialog;
    dialog.setAttribute('aria-labelledby','restore-heading');
    const title = document.createElement('h3');
    title.id = 'restore-heading';
    title.textContent = (zh ? '匯入機房備份' : 'Import inventory') + (data.version ? ' v' + data.version : '');
    const stats = document.createElement('p');
    stats.textContent = summary(data, zh);
    const scope = document.createElement('p');
    scope.textContent = v3
      ? (zh ? '還原會覆蓋全部機房、設備、型號、線路與非機密設定。保留本機帳號及連線憑證。合併只更新資產，保留現有設定。'
        : 'Restore replaces all inventory, models, cables and portable settings. Local accounts and credentials stay intact. Merge keeps local settings.')
      : (zh ? '舊版檔案沒有設定和校驗碼。還原會覆蓋機房、設備與線路，請先備份。' : 'Legacy file without settings or checksum. Restore replaces inventory and cables. Back up first.');
    const form = document.createElement('form');
    form.method = 'dialog';
    for (const [value, label, style] of [
      ['cancel', zh ? '取消' : 'Cancel', ''],
      ['merge', zh ? '合併資產' : 'Merge inventory', styles.btnPrimary],
      ['replace', zh ? '覆蓋還原' : 'Replace', styles.btnDanger],
    ]) {
      const btn = document.createElement('button');
      btn.className = styles.btnSmall + ' ' + style;
      btn.value = value;
      btn.textContent = label;
      form.append(btn);
    }
    dialog.append(title,stats,scope,form);
    dialog.onclose = () => { dialog.remove(); resolve(dialog.returnValue); };
    document.body.append(dialog);
    dialog.showModal();
  });
}

export function importLayoutJson(opts: {
  language: string;
  onError: (msg: string) => void;
  onSuccess: () => void;
  onRefreshModels: () => void;
}): void {
  const { language, onError, onSuccess, onRefreshModels } = opts;
  const zh = language === 'zh';
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await file.text());
      if (!Array.isArray(data?.rooms) || !Array.isArray(data?.assetModels)) throw new Error();
      if (data.version === '3.0' && (!Array.isArray(data.settings) || !data.checksum || !Array.isArray(data.connections))) throw new Error();
    } catch {
      onError(zh ? 'JSON 格式錯誤或備份不完整。' : 'Invalid or incomplete backup.');
      return;
    }
    try {
      const mode = await chooseMode(data, zh);
      if (mode !== 'replace' && mode !== 'merge') return;
      const replace = mode === 'replace';
      let expectedChecksum: string | undefined;
      let preview = '';
      if (replace && data.version === '3.0') {
        const res = await fetch('/api/export/json', {cache:'no-store'});
        if (!res.ok) throw new Error();
        const current = await res.json();
        if (!current.checksum) throw new Error();
        expectedChecksum = current.checksum;
        const {added,changed,removed} = restoreDiff(current,data);
        preview = (zh ? '含設定 · 新增 '+added+'、修改 '+changed+'、刪除 '+removed
          : 'Including settings · Add '+added+', change '+changed+', remove '+removed)+'\n\n';
      }
      if (replace && !await confirmAction(zh ? '覆蓋現有資料？' : 'Replace current inventory?',
        preview + (zh ? '還原前請先保留目前的備份。' : 'Keep a backup before proceeding.'),
        zh ? '覆蓋還原' : 'Replace inventory')) return;
      const fileConnections = data.connections ?? data.cables ?? [];
      const payload = { ...data, connections: fileConnections, mode, replace, expectedChecksum };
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
        if (imp.verified) {
          await confirmAction(zh ? '還原完成，已核對機房與設定' : 'Inventory and settings verified',
            cableMsg, zh ? '重新載入' : 'Reload', false);
          window.location.reload();
          return;
        }
        if (skip || skipDev || (inputN > 0 && !imp.connections)) {
          await confirmAction(zh ? '請核對匯入結果' : 'Review import results', cableMsg, zh ? '知道了' : 'Close', false);
        } else {
          notify(zh ? '匯入完成' : 'Import complete', cableMsg);
        }
        onSuccess();
        onRefreshModels();
      } else {
        if (res.status===409 && expectedChecksum) {
          onError(zh?'資料已異動，請重新預覽再還原。':'Inventory changed. Preview the restore again.'); return;
        }
        const err = await res.json().catch(() => ({}));
        onError(err.error || (language === 'zh' ? '匯入失敗' : 'Import failed'));
      }
    } catch {
      onError(zh ? '無法確認匯入結果，請重新整理後檢查。' : 'Could not confirm the result. Refresh and check the inventory.');
    }
  };
  input.click();
}
