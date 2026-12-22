import { adminShellText } from '../../i18n/adminShell';
import { confirmAction } from '../../lib/feedback';
import type { Dispatch, SetStateAction } from 'react';
import type { HistoryAction } from '../../hooks/useLayoutHistory';
import {
  parsePortLayout,
  serializePortLayout,
} from '../../utils';
import type { ModelFormState } from './adminTypes';
import { exportLayoutJson, importLayoutJson } from './importExport';

export type ModelHandlerDeps = {
  assetModels: {id: string; name: string}[];
  language: 'en' | 'zh';
  rooms: any[];
  modelForm: ModelFormState;
  setModelForm: Dispatch<SetStateAction<ModelFormState>>;
  editingModelId: string | null;
  setEditingModelId: Dispatch<SetStateAction<string | null>>;
  setFormError: Dispatch<SetStateAction<string | null>>;
  setAssetModels: Dispatch<SetStateAction<any[]>>;
  onRefresh: () => void;
  pushHistory?: (action: HistoryAction) => void;
  fetchAssetModels: () => Promise<void>;
};

export function createModelHandlers(deps: ModelHandlerDeps) {
  const {
    assetModels,
    language,
    modelForm,
    setModelForm,
    editingModelId,
    setEditingModelId,
    setFormError,
    onRefresh,
    pushHistory,
    fetchAssetModels,
  } = deps;

  const handleStartEditModel = (model: any) => {
    setFormError(null);
    setEditingModelId(model.id);
    setModelForm({
      name: model.name || '',
      type: model.type || 'SERVER',
      heightU: String(model.heightU || '1'),
      width: String(model.width || '0.6'),
      depth: String(model.depth || '0.8'),
      height: String(model.height || '1.8'),
      powerInputs: String(model.powerInputs || '1'),
      powerOutlets: String(model.powerOutlets || '0'),
      networkPorts: String(model.networkPorts || '0'),
      portLayout: parsePortLayout(model.portLayout)
    });
  };

  const handleCreateModel = async () => {
    try {
      if (!modelForm.name.trim()) {
        setFormError('Model Name is required');
        return;
      }
      const isEdit = !!editingModelId;
      const body = {
        name: modelForm.name,
        type: modelForm.type,
        heightU: parseInt(modelForm.heightU || '1'),
        width: parseFloat(modelForm.width || '0.6'),
        depth: parseFloat(modelForm.depth || '0.8'),
        height: parseFloat(modelForm.height || '1.8'),
        powerInputs: parseInt(modelForm.powerInputs || '1'),
        powerOutlets: parseInt(modelForm.powerOutlets || '0'),
        networkPorts: parseInt(modelForm.networkPorts || '0'),
        portLayout: serializePortLayout(modelForm.portLayout)
      };
      const url = isEdit ? `/api/asset-models/${editingModelId}` : '/api/asset-models';
      const method = isEdit ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (res.ok) {
        const saved = await res.json().catch(() => null);
        if (saved && saved.id) {
          setEditingModelId(saved.id);
          setModelForm({
            name: saved.name || modelForm.name,
            type: saved.type || modelForm.type,
            heightU: String(saved.heightU ?? modelForm.heightU),
            width: String(saved.width ?? modelForm.width),
            depth: String(saved.depth ?? modelForm.depth),
            height: String(saved.height ?? modelForm.height),
            powerInputs: String(saved.powerInputs ?? modelForm.powerInputs),
            powerOutlets: String(saved.powerOutlets ?? modelForm.powerOutlets),
            networkPorts: String(saved.networkPorts ?? modelForm.networkPorts),
            portLayout: parsePortLayout(saved.portLayout ?? serializePortLayout(modelForm.portLayout))
          });
          if (!isEdit && pushHistory) {
            pushHistory({
              label: 'create-model',
              undo: async () => {
                await fetch(`/api/asset-models/${saved.id}`, { method: 'DELETE' });
                await fetchAssetModels();
                onRefresh();
              },
              redo: async () => {
                await fetch('/api/asset-models', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(body)
                });
                await fetchAssetModels();
                onRefresh();
              }
            });
          }
        }
        setFormError(null);
        await fetchAssetModels();
        onRefresh();
      } else {
        const data = await res.json().catch(() => ({}));
        const msg = data.error || data.message || (adminShellText(language, 'modelHandlers.failedToSaveAssetModel'));
        setFormError(typeof msg === 'string' ? msg : JSON.stringify(msg));
      }
    } catch (err: any) {
      setFormError(err.message || 'Network error');
    }
  };

  const handleDeleteModel = async (id: string) => {
    const zh = language === 'zh';
    if (!await confirmAction(adminShellText(zh, 'modelHandlers.deleteModel'),
      assetModels.find(model => model.id === id)?.name ?? '', adminShellText(zh, 'modelHandlers.deleteModel2'))) return;
    try {
      const res = await fetch(`/api/asset-models/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setFormError(null);
        fetchAssetModels();
      } else {
        const data = await res.json().catch(() => ({}));
        setFormError(data.error || 'Failed to delete asset model');
      }
    } catch (err: any) {
      console.error(err);
      setFormError(err.message || 'Network error');
    }
  };

  const handleSyncZabbix = async () => {
    try {
      await fetch('/api/sync/zabbix', { method: 'POST' });
      onRefresh();
    } catch { /* ignore */ }
  };

  const handleExportJSON = () => {
    void exportLayoutJson({ language, onError: setFormError });
  };

  const handleImportJSON = () => {
    importLayoutJson({
      language,
      onError: setFormError,
      onSuccess: onRefresh,
      onRefreshModels: fetchAssetModels,
    });
  };

  return {
    handleStartEditModel,
    handleCreateModel,
    handleDeleteModel,
    handleSyncZabbix,
    handleExportJSON,
    handleImportJSON,
  };
}
