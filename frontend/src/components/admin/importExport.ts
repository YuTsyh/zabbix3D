import { adminShellText } from '../../i18n/adminShell';
import { commonText } from '../../i18n/common';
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
  return adminShellText(zh, 'importExport.backupSummary', { rooms: rooms.length, racks: racks.length, amount: count, assetModels: data.assetModels.length, cables, bags, settings });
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
    notify(adminShellText(zh, 'importExport.inventoryBackupV30Exported'), summary(data, zh)
      + (adminShellText(zh, 'importExport.excludesAccountsCredentialsLogsAndExternalModel')));
  } catch {
    onError(adminShellText(zh, 'importExport.exportFailedCheckAdminAccessServerVersion'));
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
    title.textContent = (adminShellText(zh, 'importExport.importInventory')) + (data.version ? ' v' + data.version : '');
    const stats = document.createElement('p');
    stats.textContent = summary(data, zh);
    const scope = document.createElement('p');
    scope.textContent = v3
      ? (adminShellText(zh, 'importExport.restoreReplacesAllInventoryModelsCablesAnd'))
      : (adminShellText(zh, 'importExport.legacyFileWithoutSettingsOrChecksumRestore'));
    const form = document.createElement('form');
    form.method = 'dialog';
    for (const [value, label, style] of [
      ['cancel', commonText(zh, 'cancel'), ''],
      ['merge', adminShellText(zh, 'importExport.mergeInventory'), styles.btnPrimary],
      ['replace', adminShellText(zh, 'importExport.replace'), styles.btnDanger],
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
      onError(adminShellText(zh, 'importExport.invalidOrIncompleteBackup'));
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
        preview = (adminShellText(zh, 'importExport.settingsDiff', { added, changed, removed }))+'\n\n';
      }
      if (replace && !await confirmAction(adminShellText(zh, 'importExport.replaceCurrentInventory'),
        preview + (adminShellText(zh, 'importExport.keepABackupBeforeProceeding')),
        adminShellText(zh, 'importExport.replaceInventory'))) return;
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
        const example = (samples: unknown, key: 'backup.deviceExample' | 'backup.example') =>
          Array.isArray(samples) && samples[0] ? '\n' + adminShellText(zh, key, { sample: JSON.stringify(samples[0]) }) : '';
        const totalRooms = imp.roomsTotal ?? imp.rooms ?? 0;
        const totalRacks = imp.racksTotal ?? imp.racks ?? 0;
        const totalDevs = imp.devicesTotal ?? imp.devices ?? 0;
        const totalCables = imp.connectionsTotal ?? imp.connections ?? 0;
        const cableMsg = [
          adminShellText(zh, 'backup.totals', { mode: imp.mode || (replace ? 'replace' : 'merge'), totalRooms, totalRacks, totalDevs, totalCables }),
          imp.notesUpdated != null && adminShellText(zh, 'backup.notes', { notes: imp.notesUpdated }),
          skip > 0 && adminShellText(zh, 'backup.skippedCables', { skip, inputN }),
          skipDev > 0 && adminShellText(zh, 'backup.skippedDevices', { skipDev }) + example(imp.skipDeviceSamples, 'backup.deviceExample'),
          inputN > 0 && (imp.connections ?? 0) === 0 && '\n' + adminShellText(zh, 'backup.noCables', { inputN }) + example(imp.skipSamples, 'backup.example'),
        ].filter(Boolean).join('\n');
        if (imp.verified) {
          await confirmAction(adminShellText(zh, 'importExport.inventoryAndSettingsVerified'),
            cableMsg, commonText(zh, 'app.reload'), false);
          window.location.reload();
          return;
        }
        if (skip || skipDev || (inputN > 0 && !imp.connections)) {
          await confirmAction(adminShellText(zh, 'importExport.reviewImportResults'), cableMsg, adminShellText(zh, 'importExport.close'), false);
        } else {
          notify(adminShellText(zh, 'importExport.importComplete'), cableMsg);
        }
        onSuccess();
        onRefreshModels();
      } else {
        if (res.status===409 && expectedChecksum) {
          onError(adminShellText(zh, 'importExport.inventoryChangedPreviewTheRestoreAgain')); return;
        }
        const err = await res.json().catch(() => ({}));
        onError(err.error || (adminShellText(language, 'importExport.importFailed')));
      }
    } catch {
      onError(adminShellText(zh, 'importExport.couldNotConfirmTheResultRefreshAnd'));
    }
  };
  input.click();
}
