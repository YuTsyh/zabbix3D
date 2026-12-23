import { useEffect, useState, type ComponentType } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import styles from '../DashboardView.module.css';

// Only warm code and CSS. Mounting a panel (and reading any data) requires an action.
function deferredPanel<P extends object>(load: () => Promise<ComponentType<P>>) {
  let resolved: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  const request = () => pending ??= load().then(component => resolved = component)
    .catch(error => { pending = undefined; throw error; });
  function warm() { if (!resolved) void request().catch(() => {}); }

  function Panel(props: P & { cancelLoading: () => void }) {
    const { t } = useLanguage();
    const [View, setView] = useState(() => resolved);
    const [failed, setFailed] = useState(false);
    const {cancelLoading, ...rest} = props;
    useEffect(() => {
      if (View || failed) return;
      let alive = true;
      void request().then(component => {
        if (alive) setView(() => component);
      }, () => { if (alive) setFailed(true); });
      return () => { alive = false; };
    }, [View, failed]);
    useEffect(() => {
      if (View) return;
      const escape = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && !e.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          cancelLoading();
        }
      };
      document.addEventListener('keydown', escape, true);
      return () => document.removeEventListener('keydown', escape, true);
    }, [View, cancelLoading]);
    if (View) return <View {...rest as P} />;
    return <div className={styles.panelPending} role="status">
      {failed ? <button type="button" onClick={() => setFailed(false)}>{t('app.reload')}</button> : t('loading')}
      <button type="button" onClick={cancelLoading}>{t('cancel')}</button>
    </div>;
  }
  return Object.assign(Panel, {warm});
}

export const UserGuide = deferredPanel(() => import('../UserGuide').then(m => m.default));
export const Accounts = deferredPanel(() => import('../Accounts').then(m => m.Accounts));

export function useHeaderWarmup() {
  useEffect(() => {
    const connection = (navigator as Navigator & {connection?: {saveData?:boolean}}).connection;
    if (connection?.saveData) return;
    let idle: number | undefined;
    const warm = () => {
      if (document.hidden) return;
      Accounts.warm();
      UserGuide.warm();
    };
    const timer = window.setTimeout(() => {
      if (window.requestIdleCallback) idle = window.requestIdleCallback(warm, {timeout: 2500});
      else warm();
    }, 900);
    return () => {
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    };
  }, []);
}
