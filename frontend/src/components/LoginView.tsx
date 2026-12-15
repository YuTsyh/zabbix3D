import { ThemeToggle } from '../context/ThemeContext';
import { useState, FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import styles from './LoginView.module.css';

export default function LoginView() {
  const { login, error, clearError } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearError();
    if (!username.trim() || !password.trim()) {
      setLocalError('All credentials must be supplied');
      return;
    }

    setSubmitting(true);
    try {
      await login(username, password);
    } catch (err: any) {
      setLocalError(err.message || 'Login failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={styles.loginContainer}>
      <div className="login-theme"><ThemeToggle /></div>
      <div className={`glass-panel ${styles.loginCard}`}>
        {/* Futuristic Corner Accents */}
        <div className={styles.cornerTopLeft} />
        <div className={styles.cornerBottomRight} />

        <div className={styles.loginHeader}>
          <h1 className={`glow-text-neon ${styles.loginTitle}`}>
            {import.meta.env.VITE_APP_TITLE?.trim() || 'Zabbix 3D Twin'}
          </h1>
          <p className={styles.loginSubtitle}>
            Datacenter Operations Portal
          </p>
        </div>

        <form onSubmit={handleSubmit} className={styles.loginForm}>
          <div className="glass-input-group">
            <label htmlFor="username" className="glass-label">
              Username
            </label>
            <input
              id="username"
              type="text" autoComplete="username"
              className="glass-input"
              placeholder="Enter system username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={submitting}
            />
          </div>

          <div className={`glass-input-group ${styles.passwordGroup}`}>
            <label htmlFor="password" className="glass-label">
              Password
            </label>
            <input
              id="password"
              type="password" autoComplete="current-password"
              className="glass-input"
              placeholder="Enter secure key"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
            />
          </div>

          {(localError || error) && (
            <div role="alert" className={styles.errorMessage}>
              {localError || error}
            </div>
          )}

          <button
            type="submit"
            className={`btn-cyber ${styles.submitButton}`}
            disabled={submitting}
          >
            {submitting ? 'VALIDATING...' : 'SIGN IN'}
          </button>
        </form>
      </div>
    </div>
  );
}
