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

function summary(data: any, lang: string) {
  const rooms = data.rooms;
  const racks = rooms.flatMap((r: any) => r.racks ?? []);
  const count = [...rooms, ...racks].reduce((n, r) => n + (r.devices?.length ?? 0), 0);
  const cables = (data.connections ?? data.cables ?? []).length;
  const bags = rooms.reduce((n: number, r: any) => n + (r.snacks?.length ?? 0), 0);
  const settings = data.settings?.length ?? 0;
  return adminShellText(lang, 'importExport.backupSummary', { rooms: rooms.length, racks: racks.length, amount: count, assetModels: data.assetModels.length, cables, bags, settings });
}

export async function exportLayoutJson({language, onError}: {
  language: string;
  onError: (msg: string) => void;
}): Promise<void> {
  const lang = language;
  try {
    // Never combine historical UI state with the server's transactional snapshot.
    const res = await fetch('/api/export/json', {cache:'no-store'});
    if (!res.ok) throw new Error();
    const blob = await res.blob();
    const data = JSON.parse(await blob.text());
    if (data.version !== '3.0' || !data.checksum || !Array.isArray(data.settings)) throw new Error();
    downloadBlob(blob, 'datacenter-export.json');
    notify(adminShellText(lang, 'importExport.inventoryBackupV30Exported'), summary(data, lang)
      + (adminShellText(lang, 'importExport.excludesAccountsCredentialsLogsAndExternalModel')));
  } catch {
    onError(adminShellText(lang, 'importExport.exportFailedCheckAdminAccessServerVersion'));
  }
}

function chooseMode(data: any, lang: string): Promise<string> {
  return new Promise(resolve => {
    const v3 = data.version === '3.0';
    const dialog = document.createElement('dialog');
    dialog.className = styles.restoreDialog;
    dialog.setAttribute('aria-labelledby','restore-heading');
    const title = document.createElement('h3');
    title.id = 'restore-heading';
    title.textContent = (adminShellText(lang, 'importExport.importInventory')) + (data.version ? ' v' + data.version : '');
    const stats = document.createElement('p');
    stats.textContent = summary(data, lang);
    const scope = document.createElement('p');
    scope.textContent = v3
      ? (adminShellText(lang, 'importExport.restoreReplacesAllInventoryModelsCablesAnd'))
      : (adminShellText(lang, 'importExport.legacyFileWithoutSettingsOrChecksumRestore'));
    const form = document.createElement('form');
    form.method = 'dialog';
    for (const [value, label, style] of [
      ['cancel', commonText(lang, 'cancel'), ''],
      ['merge', adminShellText(lang, 'importExport.mergeInventory'), styles.btnPrimary],
      ['replace', adminShellText(lang, 'importExport.replace'), styles.btnDanger],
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
  const lang = language;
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
      onError(adminShellText(lang, 'importExport.invalidOrIncompleteBackup'));
      return;
    }
    try {
      const mode = await chooseMode(data, lang);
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
        preview = (adminShellText(lang, 'importExport.settingsDiff', { added, changed, removed }))+'\n\n';
      }
      if (replace && !await confirmAction(adminShellText(lang, 'importExport.replaceCurrentInventory'),
        preview + (adminShellText(lang, 'importExport.keepABackupBeforeProceeding')),
        adminShellText(lang, 'importExport.replaceInventory'))) return;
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
          Array.isArray(samples) && samples[0] ? '\n' + adminShellText(lang, key, { sample: JSON.stringify(samples[0]) }) : '';
        const totalRooms = imp.roomsTotal ?? imp.rooms ?? 0;
        const totalRacks = imp.racksTotal ?? imp.racks ?? 0;
        const totalDevs = imp.devicesTotal ?? imp.devices ?? 0;
        const totalCables = imp.connectionsTotal ?? imp.connections ?? 0;
        const cableMsg = [
          adminShellText(lang, 'backup.totals', { mode: imp.mode || (replace ? 'replace' : 'merge'), totalRooms, totalRacks, totalDevs, totalCables }),
          imp.notesUpdated != null && adminShellText(lang, 'backup.notes', { notes: imp.notesUpdated }),
          skip > 0 && adminShellText(lang, 'backup.skippedCables', { skip, inputN }),
          skipDev > 0 && adminShellText(lang, 'backup.skippedDevices', { skipDev }) + example(imp.skipDeviceSamples, 'backup.deviceExample'),
          inputN > 0 && (imp.connections ?? 0) === 0 && '\n' + adminShellText(lang, 'backup.noCables', { inputN }) + example(imp.skipSamples, 'backup.example'),
        ].filter(Boolean).join('\n');
        if (imp.verified) {
          await confirmAction(adminShellText(lang, 'importExport.inventoryAndSettingsVerified'),
            cableMsg, commonText(lang, 'app.reload'), false);
          window.location.reload();
          return;
        }
        if (skip || skipDev || (inputN > 0 && !imp.connections)) {
          await confirmAction(adminShellText(lang, 'importExport.reviewImportResults'), cableMsg, adminShellText(lang, 'importExport.close'), false);
        } else {
          notify(adminShellText(lang, 'importExport.importComplete'), cableMsg);
        }
        onSuccess();
        onRefreshModels();
      } else {
        if (res.status===409 && expectedChecksum) {
          onError(adminShellText(lang, 'importExport.inventoryChangedPreviewTheRestoreAgain')); return;
        }
        const err = await res.json().catch(() => ({}));
        onError(err.error || (adminShellText(language, 'importExport.importFailed')));
      }
    } catch {
      onError(adminShellText(lang, 'importExport.couldNotConfirmTheResultRefreshAnd'));
    }
  };
  input.click();
}
