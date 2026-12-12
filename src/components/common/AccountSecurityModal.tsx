import React, { useEffect, useMemo, useState } from 'react';
import {
  Check, Copy, Eye, EyeOff, KeyRound, Lock, RefreshCw, ShieldCheck, UserCog, X,
} from 'lucide-react';
import { ApiError, useAuth } from '../../context/AuthContext';

interface AccountSecurityModalProps {
  open: boolean;
  onClose: () => void;
}

type ModalTab = 'password' | 'username';

const PASSWORD_RULES = [
  { id: 'len', label: 'At least 8 characters', test: (p: string) => p.length >= 8 },
  { id: 'upper', label: '1 uppercase letter (A-Z)', test: (p: string) => /[A-Z]/.test(p) },
  { id: 'lower', label: '1 lowercase letter (a-z)', test: (p: string) => /[a-z]/.test(p) },
  { id: 'num', label: '1 number (0-9)', test: (p: string) => /\d/.test(p) },
  { id: 'spec', label: '1 special symbol (!@#$%^&*)', test: (p: string) => /[^A-Za-z0-9]/.test(p) },
] as const;

function generateCryptographicPassword(length = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*';
  const all = upper + lower + digits + symbols;

  const pick = (charset: string) => {
    const arr = new Uint32Array(1);
    window.crypto.getRandomValues(arr);
    return charset[arr[0] % charset.length];
  };

  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < length) chars.push(pick(all));

  // Fisher-Yates shuffle with CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const arr = new Uint32Array(1);
    window.crypto.getRandomValues(arr);
    const j = arr[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export const AccountSecurityModal: React.FC<AccountSecurityModalProps> = ({ open, onClose }) => {
  const { user, changePassword, changeUsername } = useAuth();
  const isStaff = !!user?.roles.some((r) => r === 'HOD' || r === 'FACULTY' || r === 'TG');

  const [tab, setTab] = useState<ModalTab>('password');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [copied, setCopied] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const activeTab: ModalTab = isStaff ? tab : 'password';

  useEffect(() => {
    if (!isStaff && tab !== 'password') setTab('password');
  }, [isStaff, tab]);

  const ruleStatus = useMemo(
    () => PASSWORD_RULES.map((r) => ({ ...r, ok: r.test(newPassword) })),
    [newPassword]
  );
  const allPasswordRulesOk = ruleStatus.every((r) => r.ok);

  if (!open || !user) return null;

  const resetForm = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setNewUsername('');
    setShowCurrent(false);
    setShowNew(false);
    setCopied(false);
    setError(null);
  };

  const handleClose = () => {
    resetForm();
    setTab('password');
    setSuccess(null);
    onClose();
  };

  const handleGenerate = () => {
    const pwd = generateCryptographicPassword(14);
    setNewPassword(pwd);
    setConfirmPassword(pwd);
    setShowNew(true);
    setCopied(false);
    setError(null);
  };

  const handleCopy = async () => {
    if (!newPassword) return;
    try {
      await navigator.clipboard.writeText(newPassword);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API may be blocked without HTTPS/focus
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!currentPassword) {
      setError('Enter your current password to verify identity.');
      return;
    }
    if (!allPasswordRulesOk) {
      setError('New password must satisfy all 5 security requirements.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    if (currentPassword === newPassword) {
      setError('Choose a password different from your current password.');
      return;
    }

    setSubmitting(true);
    try {
      await changePassword(currentPassword, newPassword);
      resetForm();
      setSuccess('Password updated & encrypted securely. All older sessions were signed out.');
    } catch (err: any) {
      setError(err instanceof ApiError ? err.message : 'Unable to update password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUsernameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const normalized = newUsername.trim().toLowerCase();
    if (!/^[a-z0-9._-]{4,40}$/.test(normalized)) {
      setError('Login ID must be 4–40 chars using lowercase letters, digits, dot, underscore, or hyphen.');
      return;
    }
    if (!currentPassword) {
      setError('Enter your current password to confirm Login ID change.');
      return;
    }

    setSubmitting(true);
    try {
      const updated = await changeUsername(currentPassword, normalized);
      resetForm();
      setSuccess(`Login ID updated securely to "${updated}". All older sessions were signed out.`);
    } catch (err: any) {
      setError(err instanceof ApiError ? err.message : 'Unable to update Login ID.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-blue-600/20 border border-blue-400/30 flex items-center justify-center text-blue-300">
              <ShieldCheck size={18} />
            </div>
            <div>
              <h2 className="text-sm font-semibold">
                {isStaff ? 'Account & Password Security' : 'Change Password'}
              </h2>
              <p className="text-[11px] text-slate-400">
                {user.fullName} · {isStaff ? 'ID' : 'Enrollment ID'}:{' '}
                <span className="font-mono text-slate-200">{user.username}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg transition-colors"
            aria-label="Close security settings"
          >
            <X size={18} />
          </button>
        </div>

        {/* Mode Tabs */}
        {isStaff && (
          <div className="px-6 pt-4 flex gap-2 border-b border-slate-100 pb-3 bg-slate-50/70">
            <button
              type="button"
              onClick={() => { setTab('password'); setError(null); setSuccess(null); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'password'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              <KeyRound size={13} /> Change Password
            </button>
            <button
              type="button"
              onClick={() => { setTab('username'); setError(null); setSuccess(null); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'username'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              <UserCog size={13} /> Update Login ID
            </button>
          </div>
        )}

        <div className="p-6 space-y-4">
          {error && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700 font-medium">
              {error}
            </div>
          )}
          {success && (
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-700 font-medium">
              {success}
            </div>
          )}

          {activeTab === 'password' ? (
            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              {!isStaff && (
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2 text-[11px] text-slate-600 flex items-center justify-between gap-2">
                  <span>
                    Login ID (Enrollment No.):{' '}
                    <strong className="font-mono text-slate-900">{user.username.toUpperCase()}</strong>
                  </span>
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Fixed</span>
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Current Password</label>
                <div className="relative">
                  <input
                    type={showCurrent ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Enter current password"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 pr-9 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrent((v) => !v)}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-700"
                    tabIndex={-1}
                  >
                    {showCurrent ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-700">New Strong Password</label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleGenerate}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700"
                    >
                      <RefreshCw size={11} /> Generate Strong
                    </button>
                    {newPassword && (
                      <button
                        type="button"
                        onClick={handleCopy}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900"
                      >
                        {copied ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                        {copied ? 'Copied' : 'Copy'}
                      </button>
                    )}
                  </div>
                </div>
                <div className="relative">
                  <input
                    type={showNew ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Create a strong new password"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 pr-9 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowNew((v) => !v)}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-700"
                    tabIndex={-1}
                  >
                    {showNew ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Confirm New Password</label>
                <input
                  type={showNew ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 bg-slate-50 border border-slate-200 rounded-lg p-3">
                {ruleStatus.map((r) => (
                  <div key={r.id} className={`flex items-center gap-1.5 text-[11px] ${r.ok ? 'text-emerald-700 font-semibold' : 'text-slate-500'}`}>
                    <span className={`w-3.5 h-3.5 rounded-full flex items-center justify-center text-[9px] ${r.ok ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-500'}`}>
                      ✓
                    </span>
                    {r.label}
                  </div>
                ))}
              </div>

              <div className="flex items-start gap-2 text-[11px] text-slate-500 bg-blue-50/70 border border-blue-100 rounded-lg px-3 py-2">
                <Lock size={13} className="text-blue-600 shrink-0 mt-0.5" />
                <span>
                  Encrypted with <strong>bcrypt (cost 12)</strong> &amp; protected inside HttpOnly sessions. Previous sessions are invalidated automatically.
                </span>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60"
                >
                  {submitting ? 'Encrypting & Saving…' : 'Save New Password'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleUsernameSubmit} className="space-y-4">
              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-600">
                Current Login ID: <strong className="font-mono text-slate-900">{user.username}</strong>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">New Login ID (Username)</label>
                <input
                  type="text"
                  autoComplete="username"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="e.g. dr.vasima_hod or fac.ruchi_2026"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                  required
                />
                <p className="text-[11px] text-slate-500 mt-1">4–40 lowercase characters: letters, numbers, dot (.), underscore (_), hyphen (-).</p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Confirm Current Password</label>
                <div className="relative">
                  <input
                    type={showCurrent ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Enter current password to confirm"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 pr-9 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrent((v) => !v)}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-700"
                    tabIndex={-1}
                  >
                    {showCurrent ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60"
                >
                  {submitting ? 'Updating Login ID…' : 'Update Login ID'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

