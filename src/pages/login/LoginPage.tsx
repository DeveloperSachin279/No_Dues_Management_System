import React, { useState } from 'react';
import { GraduationCap, Crown, UserCheck, User, Lock, Mail, ArrowRight, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { UserRole } from '../../types';

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const [selectedRole, setSelectedRole] = useState<UserRole>('HOD');
  const [identifier, setIdentifier] = useState('hod@college.edu');
  const [password, setPassword] = useState('hod123');
  const [rememberMe, setRememberMe] = useState(true);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleRoleSelect = (role: UserRole) => {
    setSelectedRole(role);
    setErrorMsg('');
    if (role === 'HOD') {
      setIdentifier('hod@college.edu');
      setPassword('hod123');
    } else if (role === 'PROFESSOR') {
      setIdentifier('neha@college.edu');
      setPassword('prof123');
    } else {
      setIdentifier('23aid001');
      setPassword('student123');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier || !password) {
      setErrorMsg('Please enter both User ID/Email and Password.');
      return;
    }
    setLoading(true);
    setErrorMsg('');

    try {
      await login({ identifier, password, role: selectedRole });
    } catch (err: any) {
      setErrorMsg(err.message || 'Login failed. Please check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex flex-col md:flex-row bg-slate-950 font-sans antialiased">
      
      {/* Left Campus Showcase */}
      <div className="md:w-1/2 bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 p-8 sm:p-14 flex flex-col justify-between relative overflow-hidden border-r border-slate-800">
        
        {/* Background Ambient Glow */}
        <div className="absolute top-1/4 -left-20 w-80 h-80 bg-blue-600/20 rounded-full blur-3xl pointer-events-none"></div>
        <div className="absolute bottom-10 right-0 w-80 h-80 bg-indigo-600/20 rounded-full blur-3xl pointer-events-none"></div>

        {/* Top Logo */}
        <div className="flex items-center gap-3 z-10">
          <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center shadow-lg shadow-blue-500/30">
            <GraduationCap className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-xl font-black text-white tracking-tight">No Dues ERP</h1>
            <p className="text-xs text-blue-400 font-medium">Academic Management System</p>
          </div>
        </div>

        {/* Center Presentation */}
        <div className="my-12 z-10 space-y-6 max-w-lg">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-400/20 text-blue-300 text-xs font-semibold">
            <ShieldCheck className="w-4 h-4 text-blue-400" />
            <span>Collegiate Clearance Engine v2.4</span>
          </div>

          <h2 className="text-3xl sm:text-5xl font-black text-white leading-tight tracking-tight">
            Streamlined Academic Clearance for Modern Universities.
          </h2>

          <p className="text-sm text-slate-300 leading-relaxed">
            Eliminate manual queues, paper approvals, and calculation discrepancies with real-time lecture attendance validation, mid-semester assessment evaluation, and tamper-proof No Dues certification.
          </p>

          <div className="pt-2 flex flex-wrap gap-4 text-xs text-slate-400">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
              <span>Centralized Eligibility Engine</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-blue-400"></span>
              <span>Role-Based Access Control</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-indigo-400"></span>
              <span>XLSX Bulk Ingestion</span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="text-xs text-slate-500 z-10">
          © 2026 Academic Affairs ERP Portal. All institutional data securely encrypted.
        </div>
      </div>

      {/* Right Login Card Container */}
      <div className="md:w-1/2 flex items-center justify-center p-6 sm:p-12 bg-slate-900/50">
        <div className="w-full max-w-md bg-white rounded-3xl p-8 sm:p-10 shadow-2xl border border-slate-100 animate-fade-in">
          
          <div className="text-center mb-6">
            <h2 className="text-2xl font-black text-slate-900 tracking-tight">Login to Continue</h2>
            <p className="text-xs text-slate-500 mt-1">Select your official portal role to authenticate</p>
          </div>

          {/* Role Switcher Tabs */}
          <div className="grid grid-cols-3 gap-2 p-1.5 bg-slate-100 rounded-2xl mb-6">
            <button
              type="button"
              onClick={() => handleRoleSelect('HOD')}
              className={`flex flex-col items-center py-2.5 rounded-xl font-bold text-xs transition-all ${
                selectedRole === 'HOD'
                  ? 'bg-white text-blue-600 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Crown className="w-4 h-4 mb-1" />
              <span>HOD</span>
            </button>

            <button
              type="button"
              onClick={() => handleRoleSelect('PROFESSOR')}
              className={`flex flex-col items-center py-2.5 rounded-xl font-bold text-xs transition-all ${
                selectedRole === 'PROFESSOR'
                  ? 'bg-white text-blue-600 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <UserCheck className="w-4 h-4 mb-1" />
              <span>Professor</span>
            </button>

            <button
              type="button"
              onClick={() => handleRoleSelect('STUDENT')}
              className={`flex flex-col items-center py-2.5 rounded-xl font-bold text-xs transition-all ${
                selectedRole === 'STUDENT'
                  ? 'bg-white text-blue-600 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <GraduationCap className="w-4 h-4 mb-1" />
              <span>Student</span>
            </button>
          </div>

          {errorMsg && (
            <div className="p-3 mb-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
              {errorMsg}
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                {selectedRole === 'STUDENT' ? 'Roll Number / Email' : 'User ID / Official Email'}
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={selectedRole === 'STUDENT' ? 'e.g. 23AID001' : 'e.g. name@college.edu'}
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 font-medium"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter secure password"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 font-medium"
                />
              </div>
            </div>

            <div className="flex items-center justify-between text-xs pt-1">
              <label className="flex items-center gap-2 cursor-pointer text-slate-600">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>Remember me</span>
              </label>
              <button
                type="button"
                onClick={() => alert('For password reset, please contact the HOD administration or use the 1-click test credentials.')}
                className="text-blue-600 font-semibold hover:underline"
              >
                Forgot Password?
              </button>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-md shadow-blue-500/20 flex items-center justify-center gap-2 transition-all mt-2"
            >
              {loading ? 'Authenticating...' : 'Sign In'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {/* Quick Demo Credentials Footer */}
          <div className="mt-8 pt-6 border-t border-slate-100">
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider text-center mb-3">
              1-Click Demo Accounts
            </p>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setSelectedRole('HOD');
                  setIdentifier('hod@college.edu');
                  setPassword('hod123');
                }}
                className="p-2 text-left rounded-lg border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-200 transition-colors"
              >
                <p className="font-bold text-slate-800">👑 HOD Account</p>
                <p className="text-slate-500 font-mono text-[10px]">hod@college.edu</p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedRole('PROFESSOR');
                  setIdentifier('neha@college.edu');
                  setPassword('prof123');
                }}
                className="p-2 text-left rounded-lg border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-200 transition-colors"
              >
                <p className="font-bold text-slate-800">👩‍🏫 Prof. Neha (DBMS)</p>
                <p className="text-slate-500 font-mono text-[10px]">neha@college.edu</p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedRole('STUDENT');
                  setIdentifier('23aid001');
                  setPassword('student123');
                }}
                className="p-2 text-left rounded-lg border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-200 transition-colors"
              >
                <p className="font-bold text-emerald-800">🎓 Aarav (Cleared)</p>
                <p className="text-slate-500 font-mono text-[10px]">23AID001</p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedRole('STUDENT');
                  setIdentifier('23aid002');
                  setPassword('student123');
                }}
                className="p-2 text-left rounded-lg border border-slate-200 bg-slate-50 hover:bg-rose-50 hover:border-rose-200 transition-colors"
              >
                <p className="font-bold text-rose-800">🎓 Riya (Pending/Att)</p>
                <p className="text-slate-500 font-mono text-[10px]">23AID002</p>
              </button>
            </div>
          </div>

        </div>
      </div>

    </div>
  );
};

export default LoginPage;
