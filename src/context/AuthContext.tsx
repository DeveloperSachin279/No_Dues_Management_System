import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, ApiError, MeResponse, setToken, getToken, LoginResponse } from '../api/client';

export type RoleName = 'HOD' | 'FACULTY' | 'TG' | 'STUDENT';

export interface SessionUser {
  id: string;
  username: string;
  email: string;
  fullName: string;
  roles: RoleName[];
  mustChangePassword: boolean;
  facultyProfileId?: string;
  studentId?: string;
}

interface AuthState {
  user: SessionUser | null;
  profile: Record<string, any> | null;
  loading: boolean;
  login: (identifier: string, password: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => void;
  hasRole: (...roles: RoleName[]) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

function hydrateUser(me: MeResponse, fallback: LoginResponse['user'] | null): SessionUser {
  return {
    id: me.user.id,
    username: me.user.username,
    email: me.user.email,
    fullName: me.user.fullName,
    roles: me.user.roles,
    mustChangePassword: me.user.mustChangePassword,
    facultyProfileId: me.user.facultyProfileId,
    studentId: me.user.studentId,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [profile, setProfile] = useState<Record<string, any> | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (getToken()) {
        try {
          const me = await api.get<MeResponse>('/api/auth/me');
          if (!cancelled) {
            setUser(hydrateUser(me, null));
            setProfile(me.profile);
          }
        } catch {
          setToken(null);
        }
      }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, []);

  const login = useCallback(async (identifier: string, password: string) => {
    const res = await api.post<LoginResponse>('/api/auth/login', { identifier, password });
    setToken(res.token);
    setUser({
      id: res.user.id,
      username: res.user.username,
      email: res.user.email,
      fullName: res.user.fullName,
      roles: res.user.roles,
      mustChangePassword: res.user.mustChangePassword,
    });
    if (!res.user.mustChangePassword) {
      const me = await api.get<MeResponse>('/api/auth/me');
      setProfile(me.profile);
      setUser(hydrateUser(me, res.user));
    }
  }, []);

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    const res = await api.post<{ ok: boolean; token?: string }>('/api/auth/change-password', { currentPassword, newPassword });
    if (res?.token) setToken(res.token);
    // Refresh identity now that rotation gate is cleared
    const me = await api.get<MeResponse>('/api/auth/me');
    setProfile(me.profile);
    setUser(hydrateUser(me, null));
  }, []);

  const logout = useCallback(() => {
    api.post('/api/auth/logout').catch(() => undefined); // audit best-effort
    setToken(null);
    setUser(null);
    setProfile(null);
  }, []);

  const hasRole = useCallback((...roles: RoleName[]) => {
    return !!user && user.roles.some((r) => roles.includes(r));
  }, [user]);

  const value = useMemo(
    () => ({ user, profile, loading, login, changePassword, logout, hasRole }),
    [user, profile, loading, login, changePassword, logout, hasRole]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export { ApiError };
