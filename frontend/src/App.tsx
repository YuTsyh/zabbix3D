import { ThemeProvider } from './context/ThemeContext';
import { lazy, Suspense } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LanguageProvider } from './context/LanguageContext';
import LoginView from './components/LoginView';
import SystemLog from './components/SystemLog';

/** Lazy-load dashboard (pulls three.js / r3f) so login bundle stays small */
const DashboardView = lazy(() => import('./components/DashboardView'));

function MainAppContent() {
  const { user, isLoggedIn, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="loading-screen">
        <div className="loading-text">
          INITIALIZING SECURE LINK...
        </div>
      </div>
    );
  }

  return (
    <div className="app-container">
      {!isLoggedIn ? (
        <LoginView />
      ) : (
        <Suspense
          fallback={(
            <div className="loading-screen">
              <div className="loading-text">LOADING DASHBOARD...</div>
            </div>
          )}
        >
          <DashboardView user={user!} />
          {user?.role === 'ADMIN' && <SystemLog />}
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <LanguageProvider>
        <ThemeProvider><MainAppContent /></ThemeProvider>
      </LanguageProvider>
    </AuthProvider>
  );
}
