import { usePanelDialog } from './usePanelDialog';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import {
  DEFAULT_GUIDE_FEATURES,
  fetchGuideOverrides,
  GuideFeature,
  GuideFeatureId,
  GuideMode,
  GuideOverride,
  mergeGuideFeatures,
  putGuideOverrides,
  type GuideOverridesMap,
} from '../data/userGuideContent';
import { hasSpotlightTour, tourNeedsAdmin } from './guide/spotlightTypes';
import { CloseIcon, EditIcon } from './Icons';
import { releaseNotes } from '../data/releaseNotes';
import styles from './UserGuide.module.css';

type TopTab = GuideMode | 'bugs' | 'updates';

interface BugReport {
  id: string;
  title: string;
  description: string;
  status: string;
  area: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

interface UserGuideProps {
  open: boolean;
  onClose: () => void;
  /** When true, show “edit guide” tools (ADMIN). */
  canEdit?: boolean;
  cableNotice?: string | null;
  retryCables?: () => void;
  /** Start in-app spotlight tour for a guide page (parent closes modal + opens UI). */
  onStartSpotlightTour?: (tourId: string, replay?: boolean) => void;
}

const STATUS_LABELS: Record<string, { zh: string; en: string }> = {
  open: { zh: '待處理', en: 'Open' },
  in_progress: { zh: '處理中', en: 'In progress' },
  resolved: { zh: '已解決', en: 'Resolved' },
  closed: { zh: '已關閉', en: 'Closed' },
};

const AREA_LABELS: Record<string, { zh: string; en: string }> = {
  general: { zh: '一般', en: 'General' },
  view: { zh: '一般模式', en: 'View mode' },
  edit: { zh: '編輯模式', en: 'Edit mode' },
  '3d': { zh: '3D 場景', en: '3D scene' },
  zabbix: { zh: 'Zabbix', en: 'Zabbix' },
  other: { zh: '其他', en: 'Other' },
};

export default function UserGuide({
  open,
  onClose,
  canEdit = false,
  cableNotice,
  retryCables,
  onStartSpotlightTour,
}: UserGuideProps) {
  const { language } = useLanguage();
  const [topTab, setTopTab] = useState<TopTab>('view');
  const [featureId, setFeatureId] = useState<GuideFeatureId>('overview');
  const [overrides, setOverrides] = useState<GuideOverridesMap>({});
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<GuideOverride>({});
  const [loading, setLoading] = useState(true);
  const [guideError, setGuideError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [bugsError, setBugsError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Bugs
  const [bugs, setBugs] = useState<BugReport[]>([]);
  const [bugsLoading, setBugsLoading] = useState(false);
  const [bugTitle, setBugTitle] = useState('');
  const [bugDesc, setBugDesc] = useState('');
  const [bugArea, setBugArea] = useState('general');
  const [selectedBugId, setSelectedBugId] = useState<string | null>(null);

  const loadBugs = useCallback(async () => {
    setBugsLoading(true);
    try {
      const res = await fetch('/api/guide/bugs', { credentials: 'include' });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      if (!Array.isArray(data?.bugs)) throw new Error('Invalid reports');
      setBugs(data.bugs);
      setBugsError(false);
    } catch {
      setBugsError(true);
    } finally {
      setBugsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setEditing(false);
    setStatusMsg(null);
    (async () => {
      const data = await fetchGuideOverrides();
      if (!cancelled) {
        setGuideError(data === null);
        if (data) setOverrides(data);
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open, retry]);

  useEffect(() => {
    if (open && topTab === 'bugs') {
      void loadBugs();
    }
  }, [open, topTab, loadBugs]);

  const isGuide = topTab === 'view' || topTab === 'edit';
  const guideMode: GuideMode = isGuide ? topTab : 'view';

  const features = useMemo(
    () => mergeGuideFeatures(DEFAULT_GUIDE_FEATURES, overrides).filter((f) => f.mode === guideMode && (!f.adminOnly || canEdit)),
    [guideMode, overrides, canEdit]
  );

  const active: GuideFeature | undefined =
    features.find((f) => f.id === featureId) || features[0];

  useEffect(() => {
    if (!isGuide) return;
    if (!features.some((f) => f.id === featureId) && features[0]) {
      setFeatureId(features[0].id);
    }
  }, [features, featureId, isGuide]);

  const startEdit = () => {
    if (!active || !canEdit || loading || guideError) return;
    setDraft({
      titleZh: active.titleZh,
      titleEn: active.titleEn,
      controlZh: active.controlZh,
      controlEn: active.controlEn,
      pointsZh: [...active.pointsZh],
      pointsEn: [...active.pointsEn],
    });
    setEditing(true);
    setStatusMsg(null);
  };

  const cancelEdit = () => {
    setEditing(false);
    setDraft({});
  };

  const saveEdit = async () => {
    if (!active || !canEdit || loading || guideError) return;
    const next: GuideOverridesMap = {
      ...overrides,
      [active.id]: {
        titleZh: draft.titleZh?.trim() || active.titleZh,
        titleEn: draft.titleEn?.trim() || active.titleEn,
        controlZh: draft.controlZh?.trim() || active.controlZh,
        controlEn: draft.controlEn?.trim() || active.controlEn,
        pointsZh: (draft.pointsZh || []).map((p) => p.trim()).filter(Boolean),
        pointsEn: (draft.pointsEn || []).map((p) => p.trim()).filter(Boolean),
      },
    };
    setSaving(true);
    const result = await putGuideOverrides(next);
    setSaving(false);
    if (!result.ok) {
      setStatusMsg(result.error);
      return;
    }
    setOverrides(next);
    setEditing(false);
    setStatusMsg(language === 'zh' ? '已寫入資料庫' : 'Saved to database');
  };

  const submitBug = async () => {
    const title = bugTitle.trim();
    if (!title) {
      setStatusMsg(language === 'zh' ? '請填寫標題' : 'Title is required');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/guide/bugs', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          description: bugDesc.trim(),
          area: bugArea,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setStatusMsg(data.error || (language === 'zh' ? '送出失敗' : 'Submit failed'));
        setSaving(false);
        return;
      }
      setBugTitle('');
      setBugDesc('');
      setBugArea('general');
      setStatusMsg(language === 'zh' ? 'Bug 已記錄' : 'Bug recorded');
      await loadBugs();
    } catch (e: any) {
      setStatusMsg(e?.message || 'Network error');
    } finally {
      setSaving(false);
    }
  };

  const updateBugStatus = async (id: string, status: string) => {
    if (!canEdit) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/guide/bugs/${id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setStatusMsg(data.error || 'Update failed');
      } else {
        setStatusMsg(language === 'zh' ? '狀態已更新' : 'Status updated');
        await loadBugs();
      }
    } catch (e: any) {
      setStatusMsg(e?.message || 'Network error');
    } finally {
      setSaving(false);
    }
  };

  const deleteBug = async (id: string) => {
    if (!canEdit) return;
    if (!window.confirm(language === 'zh' ? '確定刪除這筆問題回報？' : 'Delete this bug report?')) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/guide/bugs/${id}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setStatusMsg(data.error || 'Delete failed');
      } else {
        if (selectedBugId === id) setSelectedBugId(null);
        setStatusMsg(language === 'zh' ? '已刪除' : 'Deleted');
        await loadBugs();
      }
    } catch (e: any) {
      setStatusMsg(e?.message || 'Network error');
    } finally {
      setSaving(false);
    }
  };

  const { dialog, dismiss, onCancel } = usePanelDialog(onClose, open);

  if (!open) return null;

  const title = language === 'zh' ? active?.titleZh : active?.titleEn;
  const control = language === 'zh' ? active?.controlZh : active?.controlEn;
  const points = language === 'zh' ? active?.pointsZh : active?.pointsEn;
  const selectedBug = bugs.find((b) => b.id === selectedBugId) || null;

  const statusLabel = (s: string) =>
    (STATUS_LABELS[s] || { zh: s, en: s })[language === 'zh' ? 'zh' : 'en'];
  const areaLabel = (a: string) =>
    (AREA_LABELS[a] || { zh: a, en: a })[language === 'zh' ? 'zh' : 'en'];

  return (
    <dialog data-fullscreen="" ref={dialog} className={styles.overlay} aria-label={language === 'zh' ? '使用說明' : 'Help guide'}
      onCancel={onCancel}>
      <div data-panel-sheet="" className={styles.modal}>
        <header className={styles.header}>
          <div>
            <h2 className={styles.title}>
              {language === 'zh' ? '使用說明' : 'Help guide'}
            </h2>
            {isGuide && loading && <p className={styles.subtitle}>{language === 'zh' ? '載入中…' : 'Loading…'}</p>}
          </div>
          <div className={styles.headerActions}>
            {canEdit && isGuide && !editing && (
              <button type="button" className={styles.secondaryBtn} onClick={startEdit} disabled={saving || loading || guideError}>
                <EditIcon size={12} /> {language === 'zh' ? '編輯此頁' : 'Edit page'}
              </button>
            )}
            {canEdit && isGuide && editing && (
              <>
                <button type="button" className={styles.primaryBtn} onClick={() => void saveEdit()} disabled={saving}>
                  {saving
                    ? (language === 'zh' ? '儲存中…' : 'Saving…')
                    : (language === 'zh' ? '儲存給所有人' : 'Save for everyone')}
                </button>
                <button type="button" className={styles.secondaryBtn} onClick={cancelEdit} disabled={saving}>
                  {language === 'zh' ? '取消' : 'Cancel'}
                </button>
              </>
            )}
            <button type="button" className={styles.closeBtn} onClick={dismiss} aria-label={language === 'zh' ? '關閉說明' : 'Close guide'}>
              <CloseIcon size={16} />
            </button>
          </div>
        </header>

        {guideError && isGuide && (
          <div role="alert" className={styles.headerActions}>
            {language === 'zh' ? '無法讀取最新說明，暫停編輯。' : 'Could not load the latest guide. Editing paused.'}
            <button type="button" className={styles.secondaryBtn} disabled={loading} onClick={() => setRetry(n => n + 1)}>
              {language === 'zh' ? '重試' : 'Retry'}
            </button>
          </div>
        )}
        <div className={styles.modeTabs}>
          {([
            ['view', '一般模式', 'View mode'],
            ['edit', '編輯模式（管理）', 'Edit mode (Admin)'],
            ['updates', '更新紀錄', 'Release notes'],
            ['bugs', '問題回報', 'Bug reports'],
          ] as const).map(([tab, zh, en]) => (
            <button type="button" key={tab} data-guide-tab={tab} aria-pressed={topTab === tab}
              className={`${styles.modeTab} ${topTab === tab ? styles.modeTabActive : ''}`}
              onClick={() => {
                setTopTab(tab);
                if (tab === 'view') setFeatureId('overview');
                if (tab === 'edit') setFeatureId('adminEnter');
                setEditing(false);
                setStatusMsg(null);
              }}>
              {language === 'zh' ? zh : en}
            </button>
          ))}
        </div>

        {topTab === 'updates' ? (
          <section className={styles.updates} aria-label={language === 'zh' ? '更新紀錄' : 'Release notes'} tabIndex={0}>
            {releaseNotes.map(({ date, guide, ...copy }, index) => (
              <article key={date + copy.en.title}>
                <div className={styles.when}>
                  <time dateTime={date}>{date.slice(5).replace('-', '/')}</time>
                  {index === 0 && <strong>{language === 'zh' ? '最新' : 'Latest'}</strong>}
                </div>
                <div>
                  <h3>{copy[language].title}</h3>
                  {copy[language].changes.length > 0 && <ul>{copy[language].changes.map(item => <li key={item}>{item}</li>)}</ul>}
                  {guide && <button className={styles.readGuide} type="button" onClick={() => {
                    setFeatureId(guide);
                    setTopTab('view');
                  }}>{language === 'zh' ? '查看操作說明 →' : 'Read the guide →'}</button>}
                </div>
              </article>
            ))}
          </section>
        ) : isGuide ? (
          <div className={styles.body}>
            <nav className={styles.featureNav}>
              {features.map((f) => (
                <button
                  key={f.id} data-guide-feature={f.id}
                  type="button"
                  className={`${styles.featureBtn} ${active?.id === f.id ? styles.featureBtnActive : ''}`}
                  onClick={() => {
                    setFeatureId(f.id);
                    setEditing(false);
                  }}
                >
                  <span className={styles.featureIcon} aria-hidden>{f.glyph}</span>
                  <span>{language === 'zh' ? f.titleZh : f.titleEn}</span>
                </button>
              ))}
            </nav>

            {active && (
              <article className={styles.featureDetail}>
                {!editing ? (
                  <>
                    <div className={styles.detailIconLarge} aria-hidden>{active.glyph}</div>
                    <h3 className={styles.detailTitle}>{title}</h3>
                    <div className={styles.controlChip}>
                      {language === 'zh' ? '操作位置' : 'Where'}: {control}
                    </div>
                    <ul className={styles.pointsList}>
                      {(points || []).map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                    {canEdit && active.id === 'systemLog' && (
                      <button type="button" className={styles.primaryBtn}
                        onClick={() => window.dispatchEvent(new Event('guide:open-system-log'))}>
                        {language === 'zh' ? '開啟日誌導覽' : 'Open log walkthrough'}
                      </button>
                    )}
                    {onStartSpotlightTour && active.id === 'overview' && <button type="button" data-tour="tour-replay"
                      className={styles.primaryBtn} onClick={() => onStartSpotlightTour('overview', true)}>
                      {language === 'zh' ? '重播入門教學' : 'Replay introduction'}
                    </button>}
                    {onStartSpotlightTour && hasSpotlightTour(active.id) && (
                      <div style={{ marginTop: 14 }}>
                        <button
                          type="button"
                          className={styles.primaryBtn}
                          onClick={() => onStartSpotlightTour(active.id)}
                          disabled={(tourNeedsAdmin(active.id) && !canEdit) || (active.id === 'cable3d' && !!cableNotice)}
                          title={
                            tourNeedsAdmin(active.id) && !canEdit
                              ? (language === 'zh' ? '需管理員帳號' : 'Admin account required')
                              : undefined
                          }
                        >
                          {active.id === 'nav3d' ? (language === 'zh' ? '開始實際操作' : 'Practice in 3D') : language === 'zh' ? '在畫面中顯示' : 'Show on screen'}
                        </button>
                        <p style={{ margin: '8px 0 0', fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                          {active.id === 'nav3d' ? (language === 'zh' ? '在目前機房練習三種手勢，按 Esc 還原視角。' : 'Practice three gestures in this room. Esc restores your view.')
                            : active.id === 'cable3d'
                            ? cableNotice || (language === 'zh' ? '用一條實際接線示範如何選取孔位、辨識兩端與解除固定。'
                              : 'Use a real connection to locate a port, trace both ends and unpin the cable.')
                            : language === 'zh' ? '點亮框或「下一步」跟著示範，按 Esc 結束。導覽不會修改資料。' : 'Click the highlight or Next to follow along. Esc exits. No data is changed.'}
                          {active.id === 'cable3d' && retryCables && <button type="button" className={styles.secondaryBtn}
                            onClick={retryCables}>{language === 'zh' ? '重新載入接線' : 'Retry connections'}</button>}
                          {tourNeedsAdmin(active.id)
                            ? (language === 'zh' ? '（需 admin）' : ' (admin)')
                            : ''}
                        </p>
                      </div>
                    )}
                  </>
                ) : (
                  <div className={styles.editForm}>
                    <label className={styles.editLabel}>
                      {language === 'zh' ? '標題（中）' : 'Title (zh)'}
                      <input
                        className={styles.editInput}
                        value={draft.titleZh || ''}
                        onChange={(e) => setDraft({ ...draft, titleZh: e.target.value })}
                      />
                    </label>
                    <label className={styles.editLabel}>
                      {language === 'zh' ? '標題（英）' : 'Title (en)'}
                      <input
                        className={styles.editInput}
                        value={draft.titleEn || ''}
                        onChange={(e) => setDraft({ ...draft, titleEn: e.target.value })}
                      />
                    </label>
                    <label className={styles.editLabel}>
                      {language === 'zh' ? '操作位置（中）' : 'Where (zh)'}
                      <input
                        className={styles.editInput}
                        value={draft.controlZh || ''}
                        onChange={(e) => setDraft({ ...draft, controlZh: e.target.value })}
                      />
                    </label>
                    <label className={styles.editLabel}>
                      {language === 'zh' ? '操作位置（英）' : 'Where (en)'}
                      <input
                        className={styles.editInput}
                        value={draft.controlEn || ''}
                        onChange={(e) => setDraft({ ...draft, controlEn: e.target.value })}
                      />
                    </label>
                    <label className={styles.editLabel}>
                      {language === 'zh' ? '分點說明（中，一行一點）' : 'Bullets (zh, one per line)'}
                      <textarea
                        className={styles.editTextarea}
                        rows={10}
                        value={(draft.pointsZh || []).join('\n')}
                        onChange={(e) =>
                          setDraft({ ...draft, pointsZh: e.target.value.split('\n') })
                        }
                      />
                    </label>
                    <label className={styles.editLabel}>
                      {language === 'zh' ? '分點說明（英，一行一點）' : 'Bullets (en, one per line)'}
                      <textarea
                        className={styles.editTextarea}
                        rows={10}
                        value={(draft.pointsEn || []).join('\n')}
                        onChange={(e) =>
                          setDraft({ ...draft, pointsEn: e.target.value.split('\n') })
                        }
                      />
                    </label>
                  </div>
                )}
              </article>
            )}
          </div>
        ) : (
          <div className={styles.body}>
            <div className={styles.bugListPane}>
              <div className={styles.bugListHeader}>
                <span>
                  {language === 'zh' ? '紀錄列表' : 'Reports'}
                  {bugsLoading ? '…' : bugsError ? '' : ` (${bugs.length})`}
                </span>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => void loadBugs()}
                  disabled={bugsLoading}
                >
                  {language === 'zh' ? '重新整理' : 'Refresh'}
                </button>
              </div>
              <div className={styles.bugListScroll}>
                {bugsError && !bugsLoading && (
                  <div role="alert" className={styles.bugEmpty}>
                    {language === 'zh' ? '無法更新回報，請重新整理。' : 'Could not update reports. Try Refresh.'}
                  </div>
                )}
                {bugs.length === 0 && !bugsLoading && !bugsError && (
                  <div className={styles.bugEmpty}>
                    {language === 'zh' ? '尚無回報' : 'No bug reports yet'}
                  </div>
                )}
                {bugs.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className={`${styles.bugListItem} ${selectedBugId === b.id ? styles.bugListItemActive : ''}`}
                    onClick={() => setSelectedBugId(b.id)}
                  >
                    <span className={styles.bugListTitle}>{b.title}</span>
                    <span className={styles.bugListMeta}>
                      <span className={`${styles.bugStatus} ${styles[`bugStatus_${b.status}`] || ''}`}>
                        {statusLabel(b.status)}
                      </span>
                      <span>{areaLabel(b.area)}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.bugDetailPane}>
              <section className={styles.bugFormSection}>
                <h3 className={styles.detailTitle}>
                  {language === 'zh' ? '新增 Bug' : 'New bug'}
                </h3>
                <label className={styles.editLabel}>
                  {language === 'zh' ? '標題' : 'Title'}
                  <input
                    className={styles.editInput}
                    value={bugTitle}
                    onChange={(e) => setBugTitle(e.target.value)}
                    placeholder={language === 'zh' ? '簡短描述問題' : 'Short summary'}
                  />
                </label>
                <label className={styles.editLabel}>
                  {language === 'zh' ? '分類' : 'Area'}
                  <select
                    className={styles.editInput}
                    value={bugArea}
                    onChange={(e) => setBugArea(e.target.value)}
                  >
                    {Object.keys(AREA_LABELS).map((k) => (
                      <option key={k} value={k}>
                        {areaLabel(k)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={styles.editLabel}>
                  {language === 'zh' ? '詳細說明' : 'Description'}
                  <textarea
                    className={styles.editTextarea}
                    rows={4}
                    value={bugDesc}
                    onChange={(e) => setBugDesc(e.target.value)}
                    placeholder={
                      language === 'zh'
                        ? '重現步驟、預期結果、實際結果…'
                        : 'Steps to reproduce, expected vs actual…'
                    }
                  />
                </label>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={() => void submitBug()}
                  disabled={saving}
                  style={{ alignSelf: 'flex-start' }}
                >
                  {language === 'zh' ? '送出紀錄' : 'Submit'}
                </button>
              </section>

              {selectedBug && (
                <section className={styles.bugSelectedSection}>
                  <h3 className={styles.detailTitle}>{selectedBug.title}</h3>
                  <div className={styles.bugMetaGrid}>
                    <span>{language === 'zh' ? '狀態' : 'Status'}</span>
                    <span className={`${styles.bugStatus} ${styles[`bugStatus_${selectedBug.status}`] || ''}`}>
                      {statusLabel(selectedBug.status)}
                    </span>
                    <span>{language === 'zh' ? '分類' : 'Area'}</span>
                    <span>{areaLabel(selectedBug.area)}</span>
                    <span>{language === 'zh' ? '回報者' : 'By'}</span>
                    <span>{selectedBug.createdBy || '—'}</span>
                    <span>{language === 'zh' ? '時間' : 'When'}</span>
                    <span className={styles.bugTime}>
                      {new Date(selectedBug.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className={styles.bugDescription}>
                    {selectedBug.description || (language === 'zh' ? '（無詳細說明）' : '(No description)')}
                  </p>
                  {canEdit && (
                    <div className={styles.bugAdminActions}>
                      <label className={styles.editLabel} style={{ flex: 1, margin: 0 }}>
                        {language === 'zh' ? '變更狀態' : 'Set status'}
                        <select
                          className={styles.editInput}
                          value={selectedBug.status}
                          onChange={(e) => void updateBugStatus(selectedBug.id, e.target.value)}
                          disabled={saving}
                        >
                          {Object.keys(STATUS_LABELS).map((s) => (
                            <option key={s} value={s}>{statusLabel(s)}</option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        className={styles.dangerBtn}
                        onClick={() => void deleteBug(selectedBug.id)}
                        disabled={saving}
                      >
                        {language === 'zh' ? '刪除' : 'Delete'}
                      </button>
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>
        )}

        {topTab === 'updates' ? (
          <a className={styles.repository} href="https://github.com/YuTsyh/zabbix3D"
            target="_blank" rel="noopener noreferrer"
            aria-label={language === 'zh' ? 'GitHub 原始碼（另開分頁）' : 'GitHub source code (opens in a new tab)'}>
            GitHub <span aria-hidden="true">↗</span>
          </a>
        ) : <footer className={styles.footerBar}>
          <span role="status" className={styles.footerStatus}>{statusMsg || ''}</span>
          {canEdit && isGuide && (
            <span className={styles.footerHint}>
              {language === 'zh'
                ? '管理員：右上「編輯此頁」→ 改完按「儲存給所有人」'
                : 'Admin: “Edit page” (top-right) → “Save to DB”'}
            </span>
          )}
          {topTab === 'bugs' && (
            <span className={styles.footerHint}>
              {language === 'zh'
                ? canEdit
                  ? '所有登入者可新增；Admin 可改狀態／刪除'
                  : '登入後可新增問題回報'
                : canEdit
                  ? 'Anyone signed in can file; Admin can update status / delete'
                  : 'Sign in to file a bug report'}
            </span>
          )}
        </footer>}
      </div>
    </dialog>
  );
}
