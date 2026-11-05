import React, { createContext, useContext, useState, useEffect } from 'react';
import { User, UserRole } from '../types';
import api from '../api/client';

interface AuthContextType {
  user: User | null;
  token: string | null;
  loading: boolean;
  login: (credentials: { identifier: string; password: string; role?: UserRole }) => Promise<void>;
  logout: () => void;
  switchDemoRole: (role: UserRole, username?: string) => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(() => {
    const saved = localStorage.getItem('erp_user');
    return saved ? JSON.parse(saved) : null;
  });
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('erp_token'));
  const [loading, setLoading] = useState<boolean>(true);

  const refreshUser = async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const data = await api.auth.me();
      setUser(data.user);
      localStorage.setItem('erp_user', JSON.stringify(data.user));
    } catch (err) {
      console.error('Failed to verify session:', err);
      logout();
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshUser();
  }, [token]);

  const login = async (credentials: { identifier: string; password: string; role?: UserRole }) => {
    setLoading(true);
    try {
      const res = await api.auth.login(credentials);
      localStorage.setItem('erp_token', res.token);
      localStorage.setItem('erp_user', JSON.stringify(res.user));
      setToken(res.token);
      setUser(res.user);
    } finally {
      setLoading(false);
    }
  };

  const switchDemoRole = async (role: UserRole, customUser?: string) => {
    let identifier = '';
    let password = '';

    if (role === 'HOD') {
      identifier = 'hod@college.edu';
      password = 'hod123';
    } else if (role === 'PROFESSOR') {
      identifier = customUser || 'neha@college.edu';
      password = 'prof123';
    } else if (role === 'STUDENT') {
      identifier = customUser || '23aid001';
      password = 'student123';
    }

    await login({ identifier, password, role });
  };

  const logout = () => {
    api.auth.logout();
    setUser(null);
    setToken(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        login,
        logout,
        switchDemoRole,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export default AuthContext;
