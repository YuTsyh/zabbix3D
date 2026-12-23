import { commonText } from './i18n/common';
import { Component, lazy, Suspense, type ReactNode } from 'react';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import LoginView from './components/LoginView';
import LanguageSwitcher from './components/LanguageSwitcher';
import SystemLog from './components/SystemLog';

const DashboardView = lazy(() => import('./components/DashboardView'));

// A cached entry module may reference a dashboard chunk removed by a release.
// React.lazy caches its rejected import, so retry with fresh HTML, never in a loop.
class DashboardBoundary extends Component<{ children: ReactNode; fallback: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function MainAppContent() {
  const { user, isLoading, logout, error } = useAuth();
  const lang = useLanguage().language;

  if (isLoading) {
    return <div className="loading-screen" role="status">
      <div className="loading-text">{commonText(lang, 'app.checkingSession')}</div>
    </div>;
  }

  return (
    <div className="app-container">
      {!user ? <LoginView /> : (
        <DashboardBoundary fallback={
          <div className="loading-screen">
            <section role="alert">
              <p>{commonText(lang, 'app.couldNotDisplayTheDashboardPleaseReload')}</p>
              {error && <p>{error}</p>}
              <button className="btn-cyber" onClick={() => window.location.reload()}>{commonText(lang, 'app.reload')}</button>{' '}
              <button className="btn-cyber" onClick={logout}>{commonText(lang, 'app.signOut')}</button>
            </section>
          </div>
        }>
          <Suspense fallback={<div className="loading-screen" role="status">
            <div className="loading-text">{commonText(lang, 'app.loadingDashboard')}</div>
          </div>}>
            <DashboardView user={user} />
            {user.role === 'ADMIN' && <SystemLog />}
          </Suspense>
        </DashboardBoundary>
      )}
      <LanguageSwitcher />
    </div>
  );
}

export default function App() {
  return (
    <LanguageProvider>
      <AuthProvider>
        <ThemeProvider><MainAppContent /></ThemeProvider>
      </AuthProvider>
    </LanguageProvider>
  );
}
