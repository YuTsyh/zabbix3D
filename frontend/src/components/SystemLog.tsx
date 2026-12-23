import { lazy, Suspense, useEffect, useState } from 'react';
import styles from './DashboardView.module.css';
import { useLanguage } from '../context/LanguageContext';

const LogWindow = lazy(() => import('./LogWindow'));

export default function SystemLog() {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [guided, setGuided] = useState(false);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey || event.key !== 'F8' || event.repeat) return;
      event.preventDefault();
      const active = document.getElementById('system-log');
      if (active) {
        active.dispatchEvent(new Event('cancel', { cancelable: true }));
        return;
      }
      setGuided(false);
      setOpen(true);
    };
    const guide = () => { setGuided(true); setOpen(true); };
    window.addEventListener('guide:open-system-log', guide);
    window.addEventListener('keydown', shortcut);
    return () => { window.removeEventListener('keydown', shortcut); window.removeEventListener('guide:open-system-log', guide); };
  }, []);
  return open ? (
    <Suspense fallback={<span role="status" className={styles.panelPending}>{t('loading')}</span>}>
      <LogWindow guided={guided} close={() => setOpen(false)} />
    </Suspense>
  ) : null;
}
