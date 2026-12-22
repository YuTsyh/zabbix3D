import { commonText } from '../i18n/common';
import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

import { useLanguage } from './LanguageContext';
import { withDeadline } from '../lib/request';

const errors = {
  invalid: commonText.message('authContext.invalidUsernameOrPassword'),
  offline: commonText.message('authContext.signInServiceUnavailablePleaseTryAgain'),
  expired: commonText.message('authContext.sessionExpiredPleaseSignInAgain'),
  logout: commonText.message('authContext.couldNotLogOutPleaseTryAgain'),
};

async function session(response: Response): Promise<User | null> {
  if (response.status === 401) return null;
  if (!response.ok) throw new Error('Session unavailable');
  const data = await response.json();
  if (typeof data?.username !== 'string' || !data.username.trim() ||
      (data.role !== 'ADMIN' && data.role !== 'VIEWER')) throw new Error('Invalid session');
  return { username: data.username, role: data.role };
}

export interface User {
  username: string;
  role: string;
}

export interface AuthContextType {
  user: User | null;
  isLoggedIn: boolean;
  isLoading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  expireSession: () => void;
  error: string | null;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const { language } = useLanguage();
  const [failure, setFailure] = useState<keyof typeof errors | null>(null);
  const error = failure && errors[failure](language);

  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    void withDeadline(async signal => session(await fetch('/api/auth/me', {
      signal, cache: 'no-store',
    })), controller).then(
      result => { if (current) setUser(result); },
      () => { if (current) setFailure('offline'); },
    ).finally(() => { if (current) setIsLoading(false); });
    return () => { current = false; controller.abort(); };
  }, []);

  const login = async (username: string, password: string) => {
    setFailure(null);
    let result: User | null;
    try {
      result = await withDeadline(async signal => session(await fetch('/api/auth/login', {
        signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      })));
    } catch {
      setFailure('offline');
      throw new Error(errors.offline(language));
    }
    if (!result) {
      setFailure('invalid');
      throw new Error(errors.invalid(language));
    }
    setUser(result);
  };

  const expireSession = useCallback(() => {
    setUser(null);
    setFailure('expired');
  }, []);

  const logout = async () => {
    setFailure(null);
    try {
      await withDeadline(async signal => {
        const response = await fetch('/api/auth/logout', { method: 'POST', signal });
        if (response.status === 401) return;
        if (!response.ok || (await response.json())?.status !== 'ok') throw new Error('Logout not confirmed');
      });
      setUser(null);
    } catch {
      setFailure('logout');
    }
  };

  const clearError = () => setFailure(null);

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoggedIn: !!user,
        isLoading,
        login,
        logout,
        expireSession,
        error,
        clearError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
