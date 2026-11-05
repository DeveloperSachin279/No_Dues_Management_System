import React, { useState } from 'react';
import { z } from 'zod';
import { useAuth } from '../../context/AuthContext';
import { ApiError } from '../../api/client';

const credentialsSchema = z.object({
  identifier: z.string().trim().min(1, 'Enter your username or email'),
  password: z.string().min(1, 'Enter your password'),
});

const changeSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: z.string().min(8, 'Use at least 8 characters'),
    confirm: z.string().min(8, 'Confirm the new password'),
  })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });

export const LoginPage: React.FC = () => {
  const { login, changePassword, user } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const forcedChange = user?.mustChangePassword === true;

  const submitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = credentialsSchema.safeParse({ identifier, password });
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    setBusy(true);
    try {
      await login(parsed.data.identifier, parsed.data.password);
      // If forced rotation triggers a dedicated gate, AuthContext will reflect it.
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Login failed. Please try again.';
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const submitChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = changeSchema.safeParse(form);
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    setBusy(true);
    try {
      await changePassword(parsed.data.currentPassword, parsed.data.newPassword);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Password change failed.';
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="w-14 h-14 bg-blue-600 rounded-xl mx-auto mb-4 flex items-center justify-center">
            <svg className="w-8 h-8 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12c0 4.97-3.79 9-8.5 9S4 16.97 4 12 7.79 3 12.5 3 21 7.03 21 12z" />
            </svg>
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight">No Dues Management System</h1>
          <p className="text-slate-400 text-sm mt-1">Academic clearance platform</p>
        </div>

        <div className="bg-slate-800 border border-slate-700 rounded-xl shadow-lg p-6">
          {forcedChange && (
            <div className="bg-amber-500/10 border border-amber-500/40 rounded-lg p-3 mb-5 text-amber-200 text-xs">
              Your account uses a default password. Set a new password to continue.
            </div>
          )}

          {!forcedChange ? (
            <form onSubmit={submitLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Username or Email</label>
                <input
                  autoFocus
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  placeholder="e.g. hod or faculty id"
                  disabled={busy}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  disabled={busy}
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-medium rounded-lg py-2.5 text-sm transition-colors"
              >
                {busy ? 'Verifying…' : 'Sign In'}
              </button>
              {error && <p className="text-red-400 text-xs bg-red-500/10 border border-red-500/40 rounded-lg p-2.5">{error}</p>}
            </form>
          ) : (
            <form onSubmit={submitChange} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Current Password</label>
                <input
                  type="password"
                  value={form.currentPassword}
                  onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
                  disabled={busy}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">New Password</label>
                <input
                  type="password"
                  value={form.newPassword}
                  onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
                  disabled={busy}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Confirm New Password</label>
                <input
                  type="password"
                  value={form.confirm}
                  onChange={(e) => setForm({ ...form, confirm: e.target.value })}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
                  disabled={busy}
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-medium rounded-lg py-2.5 text-sm transition-colors"
              >
                {busy ? 'Saving…' : 'Set New Password'}
              </button>
              {error && <p className="text-red-400 text-xs bg-red-500/10 border border-red-500/40 rounded-lg p-2.5">{error}</p>}
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
