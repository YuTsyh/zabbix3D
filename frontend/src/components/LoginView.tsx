import { commonText } from '../i18n/common';
import { PendantLamp } from './PendantLamp';
import { useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import styles from './LoginView.module.css';

export default function LoginView() {
  const { login, error, clearError } = useAuth();
  const { language, setLanguage } = useLanguage();
  const zh = language === 'zh';
  const usernameField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const attempt = useRef(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [invalid, setInvalid] = useState<'username' | 'password' | null>(null);
  const message = invalid === 'username' ? (commonText(zh, 'loginView.enterYourUsername'))
    : invalid === 'password' ? (commonText(zh, 'loginView.enterYourPassword')) : error;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (attempt.current) return;
    clearError();
    const missing = !username.trim() ? 'username' : !password ? 'password' : null;
    setInvalid(missing);
    if (missing) {
      (missing === 'username' ? usernameField : passwordField).current?.focus();
      return;
    }

    attempt.current = true;
    setSubmitting(true);
    try {
      await login(username.trim(), password);
    } catch {
      // AuthContext owns the safe, localized error presented below.
    } finally {
      attempt.current = false;
      setSubmitting(false);
    }
  };

  return (
    <main className={styles.loginContainer}>
      <PendantLamp login />
      <div className={`glass-panel ${styles.loginCard}`}>
        <div className={styles.cornerTopLeft} />
        <div className={styles.cornerBottomRight} />

        <button type="button" className={styles.languageButton} lang={zh ? 'en' : 'zh-Hant'}
          aria-label={commonText(zh, 'loginView.switchLanguage')}
          onClick={() => setLanguage(zh ? 'en' : 'zh')}>
          {commonText(zh, 'loginView.languageCode')}
        </button>

        <div className={styles.loginHeader}>
          <h1 className={`glow-text-neon ${styles.loginTitle}`}>
            {import.meta.env.VITE_APP_TITLE?.trim() || 'Zabbix 3D Twin'}
          </h1>
          <p className={styles.loginSubtitle}>
            {commonText(zh, 'loginView.datacenterOperationsPortal')}
          </p>
        </div>

        <form onSubmit={handleSubmit} className={styles.loginForm} noValidate aria-busy={submitting}>
          <div className="glass-input-group">
            <label htmlFor="username" className="glass-label">
              {commonText(zh, 'loginView.username')}
            </label>
            <input ref={usernameField} id="username" name="username"
              type="text" autoComplete="username" required
              className="glass-input"
              value={username} readOnly={submitting}
              aria-invalid={invalid === 'username' || undefined}
              aria-describedby={invalid === 'username' ? 'login-error' : undefined}
              onChange={(e) => { setUsername(e.target.value); if (invalid === 'username') setInvalid(null); }}
            />
          </div>

          <div className={`glass-input-group ${styles.passwordGroup}`}>
            <label htmlFor="password" className="glass-label">
              {commonText(zh, 'loginView.password')}
            </label>
            <input ref={passwordField} id="password" name="password"
              type="password" autoComplete="current-password" required
              className="glass-input"
              value={password} readOnly={submitting}
              aria-invalid={invalid === 'password' || undefined}
              aria-describedby={invalid === 'password' ? 'login-error' : undefined}
              onChange={(e) => { setPassword(e.target.value); if (invalid === 'password') setInvalid(null); }}
            />
          </div>

          {message && <div id="login-error" role="alert" className={styles.errorMessage}>{message}</div>}

          <button type="submit" className={`btn-cyber ${styles.submitButton}`} aria-disabled={submitting}>
            {submitting ? (commonText(zh, 'loginView.signingIn')) : (commonText(zh, 'loginView.signIn'))}
          </button>
        </form>
      </div>
    </main>
  );
}
