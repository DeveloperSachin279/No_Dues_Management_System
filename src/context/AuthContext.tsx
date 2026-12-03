import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, ApiError, MeResponse, clearLegacyToken, LoginResponse } from '../api/client';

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
  changeUsername: (currentPassword: string, newUsername: string) => Promise<string>;
  logout: () => void;
  hasRole: (...roles: RoleName[]) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

function hydrateUser(me: MeResponse): SessionUser {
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
    clearLegacyToken();
    (async () => {
      try {
        const me = await api.get<MeResponse>('/api/auth/me');
        if (!cancelled) {
          setUser(hydrateUser(me));
          setProfile(me.profile);
        }
      } catch {
        // Not authenticated (or forced password rotation)
      }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, []);

  const login = useCallback(async (identifier: string, password: string) => {
    clearLegacyToken();
    const res = await api.post<LoginResponse>('/api/auth/login', { identifier, password });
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
      setUser(hydrateUser(me));
    }
  }, []);

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    await api.post<{ ok: boolean }>('/api/auth/change-password', { currentPassword, newPassword });
    // Refresh identity now that session cookie is rotated & gate is cleared
    const me = await api.get<MeResponse>('/api/auth/me');
    setProfile(me.profile);
    setUser(hydrateUser(me));
  }, []);

  const changeUsername = useCallback(async (currentPassword: string, newUsername: string): Promise<string> => {
    const res = await api.post<{ ok: boolean; username: string }>('/api/auth/change-username', {
      currentPassword,
      newUsername,
    });
    const me = await api.get<MeResponse>('/api/auth/me');
    setProfile(me.profile);
    setUser(hydrateUser(me));
    return res.username;
  }, []);

  const logout = useCallback(() => {
    api.post('/api/auth/logout').catch(() => undefined); // clears HttpOnly cookie + audit
    clearLegacyToken();
    setUser(null);
    setProfile(null);
  }, []);

  const hasRole = useCallback((...roles: RoleName[]) => {
    return !!user && user.roles.some((r) => roles.includes(r));
  }, [user]);

  const value = useMemo(
    () => ({ user, profile, loading, login, changePassword, changeUsername, logout, hasRole }),
    [user, profile, loading, login, changePassword, changeUsername, logout, hasRole]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export { ApiError };
