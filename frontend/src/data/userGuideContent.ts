/** Default operator guide — points are the source of truth for detailed steps. */

export type GuideMode = 'view' | 'edit';

export type GuideFeatureId =
  | 'overview'
  | 'operations'
  | 'nav3d'
  | 'select'
  | 'hover'
  | 'labels'
  | 'search'
  | 'env'
  | 'statusBar'
  | 'sync'
  | 'lang'
  | 'font'
  | 'help'
  | 'panelBasic'
  | 'panelNotes'
  | 'panelTelemetry'
  | 'panelPinned'
  | 'panelAlerts'
  | 'panelKeys'
  | 'panelVm'
  | 'cabling'
  | 'topo'
  | 'cable3d'
  | 'systemLog'
  | 'adminEnter'
  | 'adminLayout'
  | 'rooms'
  | 'racks'
  | 'devices'
  | 'models'
  | 'zabbixAdmin'
  | 'importExport'
  | 'undo'
  | 'drag3d'
  | 'context'
  | 'elevation';

export interface GuideFeature {
  id: GuideFeatureId;
  mode: GuideMode;
  adminOnly?: boolean;
  /** Emoji / short glyph for the nav chip */
  glyph: string;
  titleZh: string;
  titleEn: string;
  controlZh: string;
  controlEn: string;
  /** Detailed bullet points */
  pointsZh: string[];
  pointsEn: string[];
}

export { DEFAULT_GUIDE_FEATURES } from './userGuideFeatures';

export type GuideOverride = Partial<
  Pick<
    GuideFeature,
    'titleZh' | 'titleEn' | 'controlZh' | 'controlEn' | 'pointsZh' | 'pointsEn'
  >
>;

export type GuideOverridesMap = Partial<Record<GuideFeatureId, GuideOverride>>;

export type GuideApiResult = { ok: true; overrides?: GuideOverridesMap } | { ok: false; status: number; error: string };

export async function fetchGuideOverrides(): Promise<GuideOverridesMap | null> {
  try {
    const res = await fetch('/api/guide/overrides', { credentials: 'include' });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.overrides && typeof data.overrides === 'object' && !Array.isArray(data.overrides) ? data.overrides : null;
  } catch {
    return null;
  }
}

export async function putGuideOverrides(map: GuideOverridesMap): Promise<GuideApiResult> {
  try {
    const res = await fetch('/api/guide/overrides', {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ overrides: map }),
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      return { ok: true, overrides: data.overrides };
    }
    const data = await res.json().catch(() => ({}));
    let error = data.error || res.statusText || 'Save failed';
    if (res.status === 404) {
      error = 'API 不存在 (404)：請重新建置並重啟 backend（需含 /api/guide）';
    } else if (res.status === 401) {
      error = '未登入或工作階段過期，請重新登入';
    } else if (res.status === 403) {
      error = '需要 ADMIN 角色';
    }
    return { ok: false, status: res.status, error };
  } catch (e: any) {
    return { ok: false, status: 0, error: e?.message || 'Network error' };
  }
}

export function mergeGuideFeatures(
  defaults: GuideFeature[],
  overrides: GuideOverridesMap
): GuideFeature[] {
  return defaults.map((f) => {
    const o = overrides[f.id];
    if (!o) return f;
    return {
      ...f,
      titleZh: o.titleZh ?? f.titleZh,
      titleEn: o.titleEn ?? f.titleEn,
      controlZh: o.controlZh ?? f.controlZh,
      controlEn: o.controlEn ?? f.controlEn,
      pointsZh: o.pointsZh ?? f.pointsZh,
      pointsEn: o.pointsEn ?? f.pointsEn,
    };
  });
}
