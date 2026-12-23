import { article } from '../i18n/packs';
import type { Message } from '../i18n/runtime';
import { localTimestamp } from '../i18n/format';
import { commonText } from '../i18n/common';
import { guideText } from '../i18n/guide';
import { confirmAction } from '../lib/feedback';
import { usePanelDialog } from './usePanelDialog';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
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
import styles from './UserGuide.module.css';

type TopTab = GuideMode | 'bugs';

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

const STATUS_LABELS: Record<string, Message> = {
  open: guideText.message('userGuide.open'),
  in_progress: guideText.message('userGuide.inProgress'),
  resolved: guideText.message('userGuide.resolved'),
  closed: guideText.message('userGuide.closed'),
};

const AREA_LABELS: Record<string, Message> = {
  general: guideText.message('userGuide.general'),
  view: guideText.message('userGuide.viewMode'),
  edit: guideText.message('userGuide.editMode'),
  '3d': guideText.message('userGuide.3dScene'),
  zabbix: () => 'Zabbix',
  other: guideText.message('userGuide.other'),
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
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const nav = useRef<HTMLElement>(null);
  const detail = useRef<HTMLElement>(null);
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

  const matches = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/);
    if (!query.trim()) return features;
    return features.filter(f => {
      const translated = article(language,f.id);
      const text = [f.titleZh,f.titleEn,f.controlZh,f.controlEn,...f.pointsZh,...f.pointsEn,
        translated?.title, translated?.control, ...(translated?.points ?? [])].join(' ').toLowerCase();
      return words.every(word => text.includes(word));
    });
  },[features,query,language]);
  const active: GuideFeature | undefined = matches.find(f=>f.id===featureId) ?? matches[0];

  useLayoutEffect(()=>{
    if (!open || !isGuide) return;
    if (detail.current) detail.current.scrollTop = 0;
    nav.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView?.({block:'nearest', inline:'nearest'});
  },[open,isGuide,active?.id,editing]);

  function navigate(e:KeyboardEvent<HTMLDialogElement>) {
    if (!isGuide || editing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing || e.keyCode===229) return;
    const el=e.target as HTMLElement;
    const typing=el.closest('input,select,textarea,[contenteditable=true]');
    if (typing && el!==search.current) return;
    if (e.key==='/' && !typing) {
      e.preventDefault();e.stopPropagation();
      search.current?.focus();search.current?.select();
      return;
    }
    if (e.key==='Escape' && query) {
      e.preventDefault();e.stopPropagation();setQuery('');
      return;
    }
    const fromSearch=el===search.current;
    if (!matches.length || !['ArrowUp','ArrowDown','Home','End','Enter'].includes(e.key)) return;
    if ((e.key==='Enter' && !fromSearch) || (fromSearch && (e.key==='Home'||e.key==='End'))) return;
    e.preventDefault();e.stopPropagation();
    const current=active ? matches.indexOf(active) : 0;
    const index=e.key==='Home'?0:e.key==='End'?matches.length-1:
      fromSearch ? (e.key==='ArrowUp'?matches.length-1:current)
      : Math.min(matches.length-1,Math.max(0,current+(e.key==='ArrowUp'?-1:1)));
    setFeatureId(matches[index].id);
    nav.current?.querySelectorAll<HTMLButtonElement>('[data-guide-feature]')[index]?.focus({preventScroll:true});
  }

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
    const result = await putGuideOverrides(next, language);
    setSaving(false);
    if (!result.ok) {
      setStatusMsg(result.error);
      return;
    }
    setOverrides(next);
    setEditing(false);
    setStatusMsg(guideText(language, 'userGuide.savedToDatabase'));
  };

  const submitBug = async () => {
    const title = bugTitle.trim();
    if (!title) {
      setStatusMsg(guideText(language, 'userGuide.titleIsRequired'));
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
        setStatusMsg(data.error || (guideText(language, 'userGuide.submitFailed')));
        setSaving(false);
        return;
      }
      setBugTitle('');
      setBugDesc('');
      setBugArea('general');
      setStatusMsg(guideText(language, 'userGuide.bugRecorded'));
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
        setStatusMsg(guideText(language, 'userGuide.statusUpdated'));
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

    if (!await confirmAction(guideText(language, 'userGuide.deleteThisBugReport'),
      selectedBug?.title ?? '', guideText(language, 'userGuide.deleteReport'))) return;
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
        setStatusMsg(guideText(language, 'userGuide.deleted'));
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

  // Stored overrides retain their original zh/en format. A missing article
  // falls back to the English article including administrator edits.
  const translated = active && article(language, active.id);
  const title = translated?.title ?? (language === 'zh' ? active?.titleZh : active?.titleEn);
  const control = translated?.control ?? (language === 'zh' ? active?.controlZh : active?.controlEn);
  const points = translated?.points ?? (language === 'zh' ? active?.pointsZh : active?.pointsEn);
  const selectedBug = bugs.find((b) => b.id === selectedBugId) || null;

  const statusLabel = (s: string) =>
    STATUS_LABELS[s]?.(language) ?? s;
  const areaLabel = (a: string) =>
    AREA_LABELS[a]?.(language) ?? a;

  return (
    <dialog data-fullscreen="" ref={dialog} onKeyDown={navigate} className={styles.overlay} aria-label={guideText(language, 'userGuide.helpGuide')}
      onCancel={onCancel}>
      <div data-panel-sheet="" className={styles.modal}>
        <header className={styles.header}>
          <div>
            <h2 className={styles.title}>
              {guideText(language, 'userGuide.helpGuide')}
            </h2>
            {isGuide && loading && <p className={styles.subtitle}>{guideText(language, 'userGuide.loading')}</p>}
          </div>
          <div className={styles.headerActions}>
            {canEdit && isGuide && !editing && (
              <button type="button" className={styles.secondaryBtn} onClick={startEdit} disabled={saving || loading || guideError || !active}>
                <EditIcon size={12} /> {guideText(language, 'userGuide.editPage')}
              </button>
            )}
            {canEdit && isGuide && editing && (
              <>
                <button type="button" className={styles.primaryBtn} onClick={() => void saveEdit()} disabled={saving}>
                  {saving
                    ? (guideText(language, 'userGuide.saving'))
                    : (guideText(language, 'userGuide.saveForEveryone'))}
                </button>
                <button type="button" className={styles.secondaryBtn} onClick={cancelEdit} disabled={saving}>
                  {commonText(language, 'cancel')}
                </button>
              </>
            )}
            <a className={styles.repository} href="https://github.com/YuTsyh/zabbix3D"
              target="_blank" rel="noopener noreferrer"
              aria-label={guideText(language, 'userGuide.githubSourceCodeOpensInANew')}>
              <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 .5a11.8 11.8 0 0 0-3.73 23c.6.11.81-.25.81-.57v-2.2c-3.29.72-3.99-1.4-3.99-1.4-.53-1.37-1.31-1.73-1.31-1.73-1.07-.74.08-.72.08-.72 1.18.08 1.8 1.22 1.8 1.22 1.05 1.81 2.75 1.29 3.43.99.11-.76.41-1.28.75-1.57-2.62-.3-5.38-1.31-5.38-5.84 0-1.29.46-2.35 1.22-3.17-.12-.3-.53-1.5.12-3.13 0 0 .99-.32 3.25 1.21a11.3 11.3 0 0 1 5.91 0c2.26-1.53 3.25-1.21 3.25-1.21.65 1.63.24 2.83.12 3.13.76.82 1.22 1.88 1.22 3.17 0 4.54-2.76 5.54-5.39 5.83.42.37.8 1.09.8 2.2v3.22c0 .32.21.69.82.57A11.8 11.8 0 0 0 12 .5Z" />
              </svg>
            </a>
            <button type="button" className={styles.closeBtn} onClick={dismiss} aria-label={guideText(language, 'userGuide.closeGuide')}>
              <CloseIcon size={16} />
            </button>
          </div>
        </header>

        {guideError && isGuide && (
          <div role="alert" className={styles.headerActions}>
            {guideText(language, 'userGuide.couldNotLoadTheLatestGuideEditing')}
            <button type="button" className={styles.secondaryBtn} disabled={loading} onClick={() => setRetry(n => n + 1)}>
              {guideText(language, 'userGuide.retry')}
            </button>
          </div>
        )}
        <div className={styles.modeTabs}>
          {([
            ['view', guideText(language, 'userGuide.viewMode')],
            ['edit', guideText(language, 'userGuide.editModeAdmin')],
            ['bugs', guideText(language, 'userGuide.bugReports')],
          ] as const).map(([tab, label]) => (
            <button type="button" key={tab} data-guide-tab={tab} aria-pressed={topTab === tab}
              className={`${styles.modeTab} ${topTab === tab ? styles.modeTabActive : ''}`}
              onClick={() => {
                setTopTab(tab);
                setQuery('');
                if (tab === 'view') setFeatureId('overview');
                if (tab === 'edit') setFeatureId('adminEnter');
                setEditing(false);
                setStatusMsg(null);
              }}>
              {label}
            </button>
          ))}
        </div>

        {isGuide ? (
          <div className={styles.body}>
            <div className={styles.directory}>
              <label className={styles.lookup}>
                <svg width="16" height="16" aria-hidden="true" viewBox="0 0 20 20" stroke="currentColor" fill="none" strokeWidth="1.7">
                  <circle cx="8" cy="8" r="5.6"/><path d="m12 12 5 5"/>
                </svg>
                <input type="search" value={query} ref={search} disabled={editing} onChange={e=>setQuery(e.target.value)}
                  aria-label={guideText(language,'userGuide.searchTopics')} aria-keyshortcuts="/"
                  placeholder={guideText(language,'userGuide.searchTopics')}/>
                {!query && <kbd aria-hidden="true">/</kbd>}
              </label>
            <nav ref={nav} className={styles.featureNav} aria-label={guideText(language,'userGuide.helpGuide')}>
              {matches.map((f) => (
                <button
                  key={f.id} data-guide-feature={f.id} aria-current={active?.id===f.id?'page':undefined}
                  tabIndex={active?.id===f.id?0:-1} aria-keyshortcuts="ArrowUp ArrowDown Home End"
                  type="button"
                  className={`${styles.featureBtn} ${active?.id === f.id ? styles.featureBtnActive : ''}`}
                  onClick={() => {
                    setFeatureId(f.id);
                    setEditing(false);
                  }}
                >
                  <span className={styles.featureIcon} aria-hidden>{f.glyph}</span>
                  <span>{article(language, f.id)?.title ?? (language === 'zh' ? f.titleZh : f.titleEn)}</span>
                </button>
              ))}
            </nav>
            {matches.length>0 && <span className={styles.navHelp}><kbd>↑</kbd> <kbd>↓</kbd> {guideText(language,'userGuide.navigate')}</span>}
            </div>

            {!active && <p className={styles.noMatch} role="status">{guideText(language,'userGuide.noMatch')}</p>}
            {active && (
              <article className={styles.featureDetail} ref={detail} tabIndex={0} aria-label={title}>
                {!editing ? (
                  <>
                    <div className={styles.topicHeading}>
                      <span className={styles.detailIconLarge} aria-hidden>{active.glyph}</span>
                      <h3 className={styles.detailTitle} aria-live="polite">{title}</h3>
                    </div>
                    <div className={styles.controlChip}>
                      {guideText(language, 'userGuide.where')}: {control}
                    </div>
                    <ul className={styles.pointsList}>
                      {(points || []).map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                    {canEdit && active.id === 'systemLog' && (
                      <button type="button" className={styles.primaryBtn}
                        onClick={() => window.dispatchEvent(new Event('guide:open-system-log'))}>
                        {guideText(language, 'userGuide.openLogWalkthrough')}
                      </button>
                    )}
                    {onStartSpotlightTour && active.id === 'overview' && <button type="button" data-tour="tour-replay"
                      className={styles.primaryBtn} onClick={() => onStartSpotlightTour('overview', true)}>
                      {guideText(language, 'userGuide.replayIntroduction')}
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
                              ? (guideText(language, 'userGuide.adminAccountRequired'))
                              : undefined
                          }
                        >
                          {active.id === 'nav3d' ? (guideText(language, 'userGuide.practiceIn3d')) : guideText(language, 'userGuide.showOnScreen')}
                        </button>
                        <p style={{ margin: '8px 0 0', fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                          {active.id === 'nav3d' ? (guideText(language, 'userGuide.practiceThreeGesturesInThisRoomEsc'))
                            : active.id === 'cable3d'
                            ? cableNotice || (guideText(language, 'userGuide.useARealConnectionToLocateA'))
                            : guideText(language, 'userGuide.clickTheHighlightOrNextToFollow')}
                          {active.id === 'cable3d' && retryCables && <button type="button" className={styles.secondaryBtn}
                            onClick={retryCables}>{guideText(language, 'userGuide.retryConnections')}</button>}
                          {tourNeedsAdmin(active.id)
                            ? (guideText(language, 'userGuide.admin'))
                            : ''}
                        </p>
                      </div>
                    )}
                  </>
                ) : (
                  <div className={styles.editForm}>
                    <label className={styles.editLabel}>
                      {guideText(language, 'userGuide.titleZh')}
                      <input
                        className={styles.editInput}
                        value={draft.titleZh || ''}
                        onChange={(e) => setDraft({ ...draft, titleZh: e.target.value })}
                      />
                    </label>
                    <label className={styles.editLabel}>
                      {guideText(language, 'userGuide.titleEn')}
                      <input
                        className={styles.editInput}
                        value={draft.titleEn || ''}
                        onChange={(e) => setDraft({ ...draft, titleEn: e.target.value })}
                      />
                    </label>
                    <label className={styles.editLabel}>
                      {guideText(language, 'userGuide.whereZh')}
                      <input
                        className={styles.editInput}
                        value={draft.controlZh || ''}
                        onChange={(e) => setDraft({ ...draft, controlZh: e.target.value })}
                      />
                    </label>
                    <label className={styles.editLabel}>
                      {guideText(language, 'userGuide.whereEn')}
                      <input
                        className={styles.editInput}
                        value={draft.controlEn || ''}
                        onChange={(e) => setDraft({ ...draft, controlEn: e.target.value })}
                      />
                    </label>
                    <label className={styles.editLabel}>
                      {guideText(language, 'userGuide.bulletsZhOnePerLine')}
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
                      {guideText(language, 'userGuide.bulletsEnOnePerLine')}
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
                  {guideText(language, 'userGuide.reports')}
                  {bugsLoading ? '…' : bugsError ? '' : ` (${bugs.length})`}
                </span>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => void loadBugs()}
                  disabled={bugsLoading}
                >
                  {guideText(language, 'userGuide.refresh')}
                </button>
              </div>
              <div className={styles.bugListScroll}>
                {bugsError && !bugsLoading && (
                  <div role="alert" className={styles.bugEmpty}>
                    {guideText(language, 'userGuide.couldNotUpdateReportsTryRefresh')}
                  </div>
                )}
                {bugs.length === 0 && !bugsLoading && !bugsError && (
                  <div className={styles.bugEmpty}>
                    {guideText(language, 'userGuide.noBugReportsYet')}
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
                  {guideText(language, 'userGuide.newBug')}
                </h3>
                <label className={styles.editLabel}>
                  {guideText(language, 'userGuide.title')}
                  <input
                    className={styles.editInput}
                    value={bugTitle}
                    onChange={(e) => setBugTitle(e.target.value)}
                    placeholder={guideText(language, 'userGuide.shortSummary')}
                  />
                </label>
                <label className={styles.editLabel}>
                  {guideText(language, 'userGuide.area')}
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
                  {guideText(language, 'userGuide.description')}
                  <textarea
                    className={styles.editTextarea}
                    rows={4}
                    value={bugDesc}
                    onChange={(e) => setBugDesc(e.target.value)}
                    placeholder={
                      guideText(language, 'userGuide.stepsToReproduceExpectedVsActual')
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
                  {guideText(language, 'userGuide.submit')}
                </button>
              </section>

              {selectedBug && (
                <section className={styles.bugSelectedSection}>
                  <h3 className={styles.detailTitle}>{selectedBug.title}</h3>
                  <div className={styles.bugMetaGrid}>
                    <span>{guideText(language, 'userGuide.status')}</span>
                    <span className={`${styles.bugStatus} ${styles[`bugStatus_${selectedBug.status}`] || ''}`}>
                      {statusLabel(selectedBug.status)}
                    </span>
                    <span>{guideText(language, 'userGuide.area')}</span>
                    <span>{areaLabel(selectedBug.area)}</span>
                    <span>{guideText(language, 'userGuide.by')}</span>
                    <span>{selectedBug.createdBy || '—'}</span>
                    <span>{guideText(language, 'userGuide.when')}</span>
                    <span className={styles.bugTime}>
                      {localTimestamp(language, selectedBug.createdAt, true)}
                    </span>
                  </div>
                  <p className={styles.bugDescription}>
                    {selectedBug.description || (guideText(language, 'userGuide.noDescription'))}
                  </p>
                  {canEdit && (
                    <div className={styles.bugAdminActions}>
                      <label className={styles.editLabel} style={{ flex: 1, margin: 0 }}>
                        {guideText(language, 'userGuide.setStatus')}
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
                        {guideText(language, 'userGuide.delete')}
                      </button>
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>
        )}

        <footer className={styles.footerBar}>
          <span role="status" className={styles.footerStatus}>{statusMsg || ''}</span>
          {canEdit && isGuide && (
            <span className={styles.footerHint}>
              {guideText(language, 'userGuide.adminEditPageTopRightSaveTo')}
            </span>
          )}
          {topTab === 'bugs' && (
            <span className={styles.footerHint}>
              {canEdit ? guideText(language, 'userGuide.anyoneSignedInCanFileAdminCan') : guideText(language, 'userGuide.signInToFileABugReport')}
            </span>
          )}
        </footer>
      </div>
    </dialog>
  );
}
