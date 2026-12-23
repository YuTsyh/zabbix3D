import { useState } from 'react';
import { Accounts, UserGuide, useHeaderWarmup } from './headerPanels';
import LanguageSwitcher from '../LanguageSwitcher';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { applyFontScale, readFontScale } from '../../lib/preferences';
import { dashboardText } from '../../i18n/dashboard';
import { PendantLamp } from '../PendantLamp';
import { AccountsIcon, AdminIcon, BookIcon, FontScaleIcon, LogoutIcon } from '../Icons';
import accountCss from '../Accounts.module.css';
import styles from '../DashboardView.module.css';

type Props = {
  room?: React.ReactNode;
  sync?: React.ReactNode;
  username: string;
  isAdmin: boolean;
  showAdmin: boolean;
  hasSamples: boolean;
  isFallback: boolean;
  stale: boolean;
  toggleAdmin: () => void;
  openGuide: () => void;
};

export function DashboardHeader({ room, sync, username, isAdmin, showAdmin, hasSamples, isFallback, stale, toggleAdmin, openGuide }: Props) {
  useHeaderWarmup();
  const { logout } = useAuth();
  const { t, language } = useLanguage();
  const [accounts, setAccounts] = useState<'manage' | 'personal' | null>(null);
  const [fontScale, setFontScale] = useState<1 | 2 | 3>(() => readFontScale());
  const brand = <div className={styles.identity}>
          <LanguageSwitcher header />
          <div className={styles.brandRow}>
            <h2 className={`glow-text-neon ${styles.headerTitle}`}>
              {import.meta.env.VITE_APP_TITLE?.trim() || (dashboardText(language, 'dashboardView.datacenter3dMonitor'))}
            </h2>
          </div>
          <span className={styles.headerSubtitle}>
            <span>{hasSamples ? (dashboardText(language, 'dashboardView.includesDemoData'))
              : isFallback ? (dashboardText(language, 'dashboardView.demo2'))
              : stale ? (dashboardText(language, 'dashboardView.staleData'))
              : (dashboardText(language, 'dashboardView.connected'))}</span><button type="button" className={accountCss.username}
                onPointerEnter={Accounts.warm} onPointerDown={Accounts.warm} onFocus={Accounts.warm}
                aria-label={username} title={dashboardText(language, 'dashboardView.changePassword')} onClick={() => setAccounts('personal')}>{username}</button>
          </span>
        </div>;
  return <>
      <header className={styles.dashboardHeader} data-tour="header" data-inline={!!room}>
        {room ? <div className={styles.roomGroup}>{brand}{room}</div> : brand}
        <PendantLamp />
        <div className={styles.headerRight} role="group" aria-label={dashboardText(language, 'dashboardView.toolbar')}>
          {sync}
          <button
            type="button"
            data-tour="header-help"
            aria-label={dashboardText(language, 'dashboardView.help')}
            onPointerEnter={UserGuide.warm} onPointerDown={UserGuide.warm} onFocus={UserGuide.warm}
            onClick={openGuide}
            className="btn-cyber"
          >
            <BookIcon size={16} />
            <span>{dashboardText(language, 'dashboardView.help')}</span>
          </button>
          <button
            type="button"
            data-tour="header-font"
            aria-label={t('fontSize')}
            onClick={() => {
              const next = (fontScale === 1 ? 2 : fontScale === 2 ? 3 : 1) as 1 | 2 | 3;
              setFontScale(next);
              applyFontScale(next);
            }}
            className="btn-cyber"
          >
            <FontScaleIcon size={18} active={fontScale} />
          </button>
          {isAdmin && showAdmin && <button type="button" className="btn-cyber" data-tour="header-accounts"
            aria-label={dashboardText(language, 'dashboardView.accounts')}
            onPointerEnter={Accounts.warm} onPointerDown={Accounts.warm} onFocus={Accounts.warm}
            onClick={() => setAccounts('manage')}>
            <AccountsIcon />
            <span>{dashboardText(language, 'dashboardView.accounts')}</span>
          </button>}
          {isAdmin && (
            <button
              type="button"
              data-tour="admin-toggle"
              onClick={toggleAdmin}
              aria-expanded={showAdmin}
              className="btn-cyber"
              aria-label={showAdmin ? t('exitAdmin') : t('adminControl')}
            >
              <AdminIcon size={16} />
              <span>{showAdmin ? t('exitAdmin') : t('adminControl')}</span>
            </button>
          )}
          <button type="button" onClick={logout} className="btn-cyber" data-tour="header-logout"
            aria-label={dashboardText(language, 'dashboardView.logOut')}>
            <LogoutIcon />
            <span>{dashboardText(language, 'dashboardView.logOut')}</span>
          </button>
        </div>
      </header>
      {accounts && (isAdmin || accounts === 'personal') && (
        <Accounts cancelLoading={() => setAccounts(null)} lang={language} username={username}
            personal={accounts === 'personal'} close={() => setAccounts(null)} />
      )}
  </>;
}
