import React, { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Award,
  BookOpen,
  Check,
  Clock,
  Database,
  Eye,
  EyeOff,
  FileCheck2,
  GraduationCap,
  Lock,
  Menu,
  ShieldCheck,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError } from '../../api/client';

const credentialsSchema = z.object({
  identifier: z.string().trim().min(1, 'Enter your username or email'),
  password: z.string().min(1, 'Enter your password'),
});

const changeSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: z
      .string()
      .regex(
        /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,128}$/,
        'Use 8+ chars with uppercase, lowercase, number, and special symbol'
      ),
    confirm: z.string().min(8, 'Confirm the new password'),
  })
  .refine((v) => v.newPassword === v.confirm, {
    path: ['confirm'],
    message: 'Passwords do not match',
  });

type DemoRole = 'HOD' | 'FACULTY' | 'STUDENT';

const NAV_LINKS = [
  { num: '01', href: '#pipeline', label: 'Clearance Workflow' },
  { num: '02', href: '#criteria', label: 'Academic Criteria' },
  { num: '03', href: '#portals', label: 'Role Portals' },
] as const;

const SYSTEM_METRICS = [
  {
    value: '144',
    label: 'Enrolled Students (A & B)',
    code: 'COHORT',
    icon: Users,
  },
  {
    value: '06',
    label: 'Core AI & Data Science Subjects',
    code: 'CURRICULUM',
    icon: BookOpen,
  },
  {
    value: '100%',
    label: 'Paperless & Audit Logged',
    code: 'INTEGRITY',
    icon: ShieldCheck,
  },
  {
    value: '5:00 PM',
    label: 'Daily Auto-Sync from Sheets',
    code: 'SCHEDULE',
    icon: Clock,
  },
] as const;

const CLEARANCE_STAGES = [
  {
    index: '01',
    tag: 'STAGE 01 · SUBJECT LEVEL',
    title: 'Subject Faculty Clearances',
    description:
      'Individual faculties verify MST 1 & MST 2 marks (≥ 7/20), attendance register (≥ 75%), 5 assignments (A1–A5), and all 10 experiment labs.',
    specs: [
      { label: 'Mid-Sem Tests (MST 1 & 2)', value: '≥ 7 / 20' },
      { label: 'Subject Attendance Register', value: '≥ 75%' },
      { label: 'Assignments & Lab Record', value: '5 + 10 Labs' },
    ],
    outcome: 'All 4 core subjects required',
    icon: BookOpen,
  },
  {
    index: '02',
    tag: 'STAGE 02 · GUARDIAN REVIEW',
    title: 'Teacher Guardian (TG) Gate',
    description:
      'Unlocks only when all subjects are verified. TG inspects Minor Project submissions, PUA status, ERP attendance, and zero dues (₹0).',
    specs: [
      { label: 'Minor Project & PUA Status', value: 'Verified' },
      { label: 'Institutional ERP Attendance', value: '≥ 75%' },
      { label: 'Outstanding Fee & Lab Dues', value: '₹0 Dues' },
    ],
    outcome: 'Enables "Forward Form to HOD"',
    icon: ShieldCheck,
  },
  {
    index: '03',
    tag: 'STAGE 03 · EXECUTIVE SIGN-OFF',
    title: 'HOD Final Approval & Grant',
    description:
      'Head of Department conducts executive review of forwarded cases, issues digital approval, and generates verifiable No-Dues clearance certificates.',
    specs: [
      { label: 'Executive Case Review', value: 'Forwarded' },
      { label: 'Institutional Sign-Off', value: 'Digital' },
      { label: 'Clearance Record', value: 'Verifiable' },
    ],
    outcome: 'Final No-Dues Certificate Granted',
    icon: Award,
  },
] as const;

const CRITERIA_ROWS = [
  {
    index: 'CR—01',
    title: 'MST 1 & MST 2 Evaluation',
    metric: '≥ 7 / 20',
    scope: 'Subject Faculty',
    detail: 'Minimum qualifying marks required in Mid-Semester Test 1 and Mid-Semester Test 2 across enrolled subjects.',
    icon: FileCheck2,
  },
  {
    index: 'CR—02',
    title: 'Register & ERP Attendance',
    metric: '≥ 75%',
    scope: 'Faculty & TG',
    detail: 'Mandatory attendance threshold cross-verified between subject registers and the central institutional ERP.',
    icon: Users,
  },
  {
    index: 'CR—03',
    title: 'Coursework & Practical Labs',
    metric: '5 + 10',
    scope: '4 Core Subjects',
    detail: 'Completion of 5 graded assignments (A1–A5) and all 10 experiment labs across the 6 AI & Data Science subjects.',
    icon: BookOpen,
  },
  {
    index: 'CR—04',
    title: 'TG Compliance & Zero Dues',
    metric: '₹0 Dues',
    scope: 'Gate 02 Unlock',
    detail: 'Verified Minor Project submission, PUA status clearance, and zero outstanding dues before forwarding to HOD.',
    icon: ShieldCheck,
  },
] as const;

const ROLE_PORTALS = [
  {
    index: '01',
    title: 'Student Portal',
    scope: 'INDIVIDUAL RECORD',
    description:
      'Inspect 1:1 MST marks breakdown, 10 lab records, assignments, and real-time 3-stage clearance progress.',
    cta: 'Student Sign In',
    role: 'STUDENT' as DemoRole,
    icon: GraduationCap,
  },
  {
    index: '02',
    title: 'Faculty Portal',
    scope: 'SUBJECT ROSTER',
    description:
      'Subject rosters, student criteria computation, individual clearance verification, and correction feedback.',
    cta: 'Faculty Sign In',
    role: 'FACULTY' as DemoRole,
    icon: BookOpen,
  },
  {
    index: '03',
    title: 'Teacher Guardian',
    scope: 'COHORT OVERSIGHT',
    description:
      'Assigned student oversight, project & PUA checklist, ERP attendance verify, and HOD forwarding.',
    cta: 'TG Sign In',
    role: 'FACULTY' as DemoRole,
    icon: ShieldCheck,
  },
  {
    index: '04',
    title: 'HOD Executive',
    scope: 'DEPARTMENT CONTROL',
    description:
      'Live department analytics charts, section-wise backlog comparisons, audit trail, and bulk clearance sign-off.',
    cta: 'HOD Sign In',
    role: 'HOD' as DemoRole,
    icon: Award,
  },
] as const;

export const LoginPage: React.FC = () => {
  const { login, changePassword, user } = useAuth();
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const forcedChange = user?.mustChangePassword === true;
  const modalOpen = isLoginModalOpen || forcedChange;

  const [shouldRenderModal, setShouldRenderModal] = useState(modalOpen);
  const [modalVisible, setModalVisible] = useState(modalOpen);

  useEffect(() => {
    if (modalOpen) {
      setShouldRenderModal(true);
      const rafId = requestAnimationFrame(() => {
        setModalVisible(true);
      });
      return () => cancelAnimationFrame(rafId);
    }
    setModalVisible(false);
    const timeoutId = window.setTimeout(() => {
      setShouldRenderModal(false);
    }, 200);
    return () => window.clearTimeout(timeoutId);
  }, [modalOpen]);

  const closeModal = useCallback(() => {
    if (forcedChange || busy) return;
    setIsLoginModalOpen(false);
    setError(null);
  }, [forcedChange, busy]);

  useEffect(() => {
    if (!modalOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [modalOpen, closeModal]);

  const openLoginModal = () => {
    setError(null);
    setShowPassword(false);
    setIsMobileMenuOpen(false);
    setIsLoginModalOpen(true);
  };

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
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Login failed. Please check your credentials.';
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
    <div className="min-h-screen bg-[#FAFAF8] text-[#111317] flex flex-col overflow-x-clip selection:bg-[#1640D6] selection:text-white">
      {/* -------------------- 1. ARCHITECTURAL HEADER -------------------- */}
      <header className="sticky top-0 z-40 bg-[#FAFAF8]/[0.92] backdrop-blur-md border-b border-[#E4E2DC]">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          {/* Institutional Monogram & Title */}
          <a href="#" className="flex items-center gap-3.5 min-w-0 group">
            <div className="w-9 h-9 shrink-0 rounded-sm bg-[#111317] text-[#FAFAF8] flex items-center justify-center font-mono-tech font-semibold text-xs tracking-widest transition-colors group-hover:bg-[#1640D6]">
              SIS
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <span className="font-semibold text-sm tracking-tight text-[#111317] truncate">
                  SISTec No-Dues Portal
                </span>
                <span className="hidden sm:inline-block font-mono-tech text-[10px] tracking-wider uppercase px-1.5 py-0.5 border border-[#D6D3CB] text-[#57534E] bg-[#F2F1EC]">
                  CSE—AIDS
                </span>
              </div>
              <p className="text-[11px] text-[#78716C] hidden lg:block truncate">
                Sagar Institute of Science & Technology · Gandhi Nagar, Bhopal
              </p>
            </div>
          </a>

          {/* Navigation & Sign-In */}
          <div className="flex items-center gap-3 sm:gap-6 shrink-0">
            <nav aria-label="Primary" className="hidden md:flex items-center gap-6">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  className="group inline-flex items-baseline gap-1.5 text-xs font-medium text-[#57534E] hover:text-[#111317] transition-colors"
                >
                  <span className="font-mono-tech text-[10px] text-[#A8A29E] group-hover:text-[#1640D6] transition-colors">
                    {link.num}
                  </span>
                  <span>{link.label}</span>
                </a>
              ))}
            </nav>

            <button
              type="button"
              onClick={openLoginModal}
              className="group inline-flex items-center gap-2 min-h-[38px] px-4 py-2 rounded-sm text-xs font-semibold text-[#FAFAF8] bg-[#111317] hover:bg-[#1640D6] active:translate-y-px transition-all cursor-pointer"
            >
              <Lock size={12} />
              <span>Portal Sign In</span>
              <ArrowUpRight size={13} className="transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </button>

            <button
              type="button"
              onClick={() => setIsMobileMenuOpen((prev) => !prev)}
              aria-label={isMobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={isMobileMenuOpen}
              className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-sm border border-[#E4E2DC] text-[#111317] hover:bg-[#F2F1EC] transition-colors cursor-pointer"
            >
              {isMobileMenuOpen ? <X size={16} /> : <Menu size={16} />}
            </button>
          </div>
        </div>

        {/* Mobile Hairline Drawer */}
        {isMobileMenuOpen && (
          <nav
            aria-label="Mobile"
            className="md:hidden border-t border-[#E4E2DC] bg-[#FAFAF8] px-5 py-3 divide-y divide-[#E4E2DC]"
          >
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setIsMobileMenuOpen(false)}
                className="flex items-center justify-between py-3 text-sm font-medium text-[#111317] hover:text-[#1640D6]"
              >
                <span className="flex items-center gap-3">
                  <span className="font-mono-tech text-[11px] text-[#78716C]">{link.num}</span>
                  <span>{link.label}</span>
                </span>
                <ArrowRight size={14} className="text-[#78716C]" />
              </a>
            ))}
          </nav>
        )}
      </header>

      {/* -------------------- 2. EDITORIAL HERO COMPOSITION -------------------- */}
      <section className="relative border-b border-[#E4E2DC] swiss-subtle-grid">
        {/* Institutional Metadata Strip */}
        <div className="border-b border-[#E4E2DC] bg-[#FAFAF8]/80">
          <div className="max-w-7xl mx-auto px-5 sm:px-8 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tech uppercase tracking-wider text-[#57534E]">
            <span>Department of CSE · Artificial Intelligence & Data Science</span>
            <span className="inline-flex items-center gap-2 text-[#111317]">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
              Academic Session 2026–27 · Central Clearance ERP
            </span>
          </div>
        </div>

        {/* Asymmetric 12-Column Swiss Split */}
        <div className="max-w-7xl mx-auto px-5 sm:px-8 py-12 sm:py-16 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
            {/* Left Column (7 cols): Editorial Statement & Actions */}
            <div className="lg:col-span-7 space-y-8 reveal-up">
              <div className="space-y-5">
                <p className="font-mono-tech text-xs uppercase tracking-[0.16em] text-[#1640D6] font-medium">
                  Digital Academic Sign-Off
                </p>

                <h1 className="text-[2.35rem] sm:text-5xl lg:text-[3.75rem] font-semibold tracking-[-0.03em] leading-[1.04] text-[#111317]">
                  Centralized Academic Clearance &{' '}
                  <span className="font-serif-editorial italic font-normal text-[1.08em] text-[#1640D6]">
                    No-Dues Management
                  </span>{' '}
                  System.
                </h1>

                <p className="text-base sm:text-[17px] text-[#57534E] max-w-2xl leading-relaxed">
                  Automated criteria verification, transparent academic records, and multi-tier institutional approval.
                  Connecting Students, Subject Faculties, Teacher Guardians, and HOD for 100% paperless clearance.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={openLoginModal}
                  className="group min-h-[48px] px-6 py-3 rounded-sm text-sm font-semibold text-[#FAFAF8] bg-[#111317] hover:bg-[#1640D6] active:translate-y-px transition-all inline-flex items-center justify-center gap-3 cursor-pointer"
                >
                  <span>Sign In to Portal</span>
                  <ArrowRight size={16} className="transition-transform duration-200 group-hover:translate-x-1" />
                </button>

                <a
                  href="#pipeline"
                  className="min-h-[48px] px-6 py-3 rounded-sm text-sm font-medium text-[#111317] bg-[#FAFAF8] border border-[#D6D3CB] hover:border-[#111317] hover:bg-[#F2F1EC] transition-all inline-flex items-center justify-center gap-2"
                >
                  <span>Explore Clearance Flow</span>
                </a>
              </div>
            </div>

            {/* Right Column (5 cols): Architectural Clearance Protocol Dossier & 2x2 Ledger */}
            <div className="lg:col-span-5 reveal-up-delay-1">
              <div className="bg-[#FFFFFF] border border-[#DCD9D0] shadow-[0_18px_50px_-24px_rgba(17,19,23,0.14)]">
                {/* Dossier Header */}
                <div className="px-5 py-3.5 border-b border-[#E4E2DC] bg-[#F2F1EC]/70 flex items-center justify-between">
                  <span className="font-mono-tech text-[11px] uppercase tracking-wider text-[#57534E] font-medium">
                    Clearance Protocol · 03 Gates
                  </span>
                  <span className="font-mono-tech text-[10px] uppercase tracking-wider px-2 py-0.5 bg-emerald-50 text-emerald-800 border border-emerald-200">
                    Audit Active
                  </span>
                </div>

                {/* Sequential Gate Summary Rows */}
                <div className="divide-y divide-[#E4E2DC]">
                  <div className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono-tech text-xs text-[#1640D6] font-semibold">01</span>
                      <span className="text-sm font-medium text-[#111317] truncate">Subject Faculty Verification</span>
                    </div>
                    <span className="font-mono-tech text-[11px] text-[#57534E] shrink-0">4 Core Subjects</span>
                  </div>
                  <div className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono-tech text-xs text-[#1640D6] font-semibold">02</span>
                      <span className="text-sm font-medium text-[#111317] truncate">Teacher Guardian (TG) Gate</span>
                    </div>
                    <span className="font-mono-tech text-[11px] text-[#57534E] shrink-0">PUA · ₹0 Dues</span>
                  </div>
                  <div className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono-tech text-xs text-[#1640D6] font-semibold">03</span>
                      <span className="text-sm font-medium text-[#111317] truncate">HOD Final Certificate Grant</span>
                    </div>
                    <span className="font-mono-tech text-[11px] text-emerald-700 shrink-0">Digital Sign-Off</span>
                  </div>
                </div>

                {/* 2x2 Swiss Metric Ledger */}
                <div className="grid grid-cols-2 border-t border-[#DCD9D0] bg-[#FAFAF8]">
                  {SYSTEM_METRICS.map((metric, idx) => {
                    const Icon = metric.icon;
                    const borderClasses = `${idx % 2 === 0 ? 'border-r border-[#E4E2DC]' : ''} ${
                      idx < 2 ? 'border-b border-[#E4E2DC]' : ''
                    }`;
                    return (
                      <div key={metric.code} className={`p-4 sm:p-5 ${borderClasses}`}>
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className="font-mono-tech text-[10px] tracking-wider text-[#78716C]">
                            {metric.code}
                          </span>
                          <Icon size={14} className="text-[#57534E]" />
                        </div>
                        <div className="text-xl sm:text-2xl font-semibold tracking-tight tabular-nums text-[#111317]">
                          {metric.value}
                        </div>
                        <div className="text-[11px] text-[#57534E] mt-0.5 leading-snug">{metric.label}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* -------------------- 3. 3-STAGE CLEARANCE PIPELINE (WARM STONE BAND) -------------------- */}
      <section id="pipeline" className="bg-[#F2F1EC] border-b border-[#E4E2DC] py-16 sm:py-24">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 space-y-12">
          {/* Editorial Section Header */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-end">
            <div className="lg:col-span-7 space-y-2.5">
              <p className="font-mono-tech text-xs uppercase tracking-[0.16em] text-[#1640D6]">
                01 / End-to-End Progression
              </p>
              <h2 className="text-2xl sm:text-4xl font-semibold tracking-tight text-[#111317]">
                The 3-Tier Academic{' '}
                <span className="font-serif-editorial italic font-normal text-[1.06em]">Clearance Gate</span>
              </h2>
            </div>
            <p className="lg:col-span-5 text-sm text-[#57534E] leading-relaxed">
              Every student progresses sequentially through subject verification, institutional criteria review, and executive sign-off.
            </p>
          </div>

          {/* 3-Column Ruled Swiss Table */}
          <div className="grid grid-cols-1 lg:grid-cols-3 border border-[#D6D3CB] bg-[#FAFAF8] divide-y lg:divide-y-0 lg:divide-x divide-[#D6D3CB]">
            {CLEARANCE_STAGES.map((stage) => {
              const Icon = stage.icon;
              return (
                <article
                  key={stage.index}
                  className="p-6 sm:p-8 flex flex-col justify-between gap-7 transition-colors hover:bg-[#FFFFFF]"
                >
                  <div className="space-y-6">
                    {/* Index & Icon Row */}
                    <div className="flex items-start justify-between gap-4">
                      <span className="font-serif-editorial italic text-5xl leading-none text-[#1640D6]/85">
                        {stage.index}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tech text-[10px] uppercase tracking-wider text-[#78716C]">
                          {stage.tag}
                        </span>
                        <span className="w-8 h-8 border border-[#E4E2DC] bg-[#F2F1EC] flex items-center justify-center text-[#111317]">
                          <Icon size={15} />
                        </span>
                      </div>
                    </div>

                    {/* Title & Description */}
                    <div className="space-y-2.5">
                      <h3 className="text-lg font-semibold tracking-tight text-[#111317]">{stage.title}</h3>
                      <p className="text-[13px] text-[#57534E] leading-relaxed">{stage.description}</p>
                    </div>

                    {/* Structured Key/Value Spec Rows */}
                    <dl className="border-t border-[#E4E2DC] divide-y divide-[#E4E2DC]">
                      {stage.specs.map((spec) => (
                        <div key={spec.label} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                          <dt className="text-[#57534E]">{spec.label}</dt>
                          <dd className="font-mono-tech font-medium text-[#111317] tabular-nums">{spec.value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>

                  {/* Stage Outcome */}
                  <div className="pt-4 border-t border-[#E4E2DC] flex items-center gap-2.5 text-xs font-medium text-[#111317]">
                    <span className="w-5 h-5 bg-emerald-700 text-white flex items-center justify-center shrink-0">
                      <Check size={12} />
                    </span>
                    <span>{stage.outcome}</span>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* -------------------- 4. ACADEMIC CRITERIA LEDGER (ASYMMETRIC 2-COLUMN) -------------------- */}
      <section id="criteria" className="bg-[#FAFAF8] border-b border-[#E4E2DC] py-16 sm:py-24">
        <div className="max-w-7xl mx-auto px-5 sm:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
            {/* Sticky Editorial Left Column */}
            <div className="lg:col-span-4 lg:sticky lg:top-24 space-y-6">
              <div className="space-y-3">
                <p className="font-mono-tech text-xs uppercase tracking-[0.16em] text-[#1640D6]">
                  02 / Eligibility Benchmarks
                </p>
                <h2 className="text-2xl sm:text-4xl font-semibold tracking-tight text-[#111317]">
                  Academic{' '}
                  <span className="font-serif-editorial italic font-normal text-[1.06em]">Clearance Criteria</span>
                </h2>
                <p className="text-sm text-[#57534E] leading-relaxed">
                  Transparent departmental thresholds checked prior to Teacher Guardian forwarding and final HOD certification.
                </p>
              </div>

              {/* Infrastructure / Auto-Sync Note */}
              <div className="border border-[#E4E2DC] bg-[#F2F1EC]/70 p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#111317]">
                  <Database size={14} className="text-[#1640D6]" />
                  <span>PostgreSQL & Cloud Synced</span>
                </div>
                <p className="text-xs text-[#57534E] leading-relaxed">
                  Academic records auto-sync daily at <span className="font-mono-tech text-[#111317]">5:00 PM</span> from institutional Google Sheets with full audit logging.
                </p>
              </div>
            </div>

            {/* Right Ruled Specification List */}
            <div className="lg:col-span-8 border-t border-[#DCD9D0] divide-y divide-[#DCD9D0]">
              {CRITERIA_ROWS.map((row) => {
                const Icon = row.icon;
                return (
                  <div
                    key={row.index}
                    className="py-6 sm:py-7 grid grid-cols-1 sm:grid-cols-12 gap-4 sm:gap-6 items-start transition-colors hover:bg-[#F2F1EC]/45 px-2 sm:px-4"
                  >
                    <div className="sm:col-span-3 flex sm:flex-col items-center sm:items-start justify-between gap-2">
                      <span className="font-mono-tech text-[11px] tracking-wider text-[#78716C]">
                        {row.index}
                      </span>
                      <span className="text-2xl sm:text-[1.75rem] font-semibold tracking-tight tabular-nums text-[#111317]">
                        {row.metric}
                      </span>
                    </div>

                    <div className="sm:col-span-7 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <Icon size={15} className="text-[#1640D6] shrink-0" />
                        <h3 className="text-base font-semibold text-[#111317]">{row.title}</h3>
                      </div>
                      <p className="text-xs sm:text-[13px] text-[#57534E] leading-relaxed">{row.detail}</p>
                    </div>

                    <div className="sm:col-span-2 sm:text-right">
                      <span className="inline-block font-mono-tech text-[10px] uppercase tracking-wider px-2 py-1 border border-[#D6D3CB] bg-[#FAFAF8] text-[#57534E]">
                        {row.scope}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* -------------------- 5. DEDICATED ROLE WORKSPACES (OBSIDIAN CONTRAST BAND) -------------------- */}
      <section id="portals" className="bg-[#111317] text-[#FAFAF8] py-16 sm:py-24">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 space-y-12">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-end">
            <div className="lg:col-span-7 space-y-2.5">
              <p className="font-mono-tech text-xs uppercase tracking-[0.16em] text-[#93C5FD]">
                03 / Portal Ecosystem
              </p>
              <h2 className="text-2xl sm:text-4xl font-semibold tracking-tight text-white">
                Dedicated Workspaces for{' '}
                <span className="font-serif-editorial italic font-normal text-[1.06em] text-[#93C5FD]">
                  Every Role
                </span>
              </h2>
            </div>
            <p className="lg:col-span-5 text-sm text-[#A1A1AA] leading-relaxed">
              Role-scoped security ensuring students, faculties, TGs, and administrators only access relevant data.
            </p>
          </div>

          {/* 4-Column Architectural Hairline Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-white/15 divide-y sm:divide-y-0 sm:divide-x divide-white/15">
            {ROLE_PORTALS.map((portal) => {
              const Icon = portal.icon;
              return (
                <div
                  key={portal.title}
                  className="group p-6 sm:p-7 flex flex-col justify-between gap-8 bg-[#111317] hover:bg-white/[0.04] transition-colors sm:border-b lg:border-b-0 border-white/15 last:border-b-0"
                >
                  <div className="space-y-5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono-tech text-[11px] text-[#71717A]">
                        {portal.index} · {portal.scope}
                      </span>
                      <Icon size={18} className="text-[#93C5FD]" />
                    </div>

                    <div className="space-y-2">
                      <h3 className="text-lg font-semibold tracking-tight text-white">{portal.title}</h3>
                      <p className="text-xs sm:text-[13px] text-[#A1A1AA] leading-relaxed">{portal.description}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={openLoginModal}
                    className="inline-flex items-center justify-between w-full pt-4 border-t border-white/10 text-xs font-semibold text-white group-hover:text-[#93C5FD] transition-colors cursor-pointer"
                  >
                    <span>{portal.cta}</span>
                    <ArrowRight size={14} className="transition-transform duration-200 group-hover:translate-x-1" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* -------------------- 6. ARCHITECTURAL FOOTER -------------------- */}
      <footer className="mt-auto bg-[#111317] border-t border-white/10 text-[#A1A1AA] text-xs">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 py-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="text-center sm:text-left space-y-1">
            <p className="font-medium text-[#FAFAF8]">
              Sagar Institute of Science & Technology (SISTec) · Gandhi Nagar, Bhopal
            </p>
            <p className="text-[11px] text-[#71717A]">
              Department of Computer Science & Engineering (Artificial Intelligence & Data Science)
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 font-mono-tech text-[11px]">
            <span>Session 2026-27</span>
            <span className="text-white/20">/</span>
            <span>PostgreSQL & Cloud Synced</span>
            <span className="text-white/20">/</span>
            <button
              type="button"
              onClick={openLoginModal}
              className="text-[#93C5FD] hover:text-white underline underline-offset-4 transition-colors cursor-pointer"
            >
              Open Login Dialog
            </button>
          </div>
        </div>
      </footer>

      {/* -------------------- 7. REDESIGNED SPLIT-PANE LOGIN EXPERIENCE -------------------- */}
      {shouldRenderModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-modal-title"
          onClick={closeModal}
          className={`fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-[#111317]/60 backdrop-blur-sm transition-opacity duration-200 ${
            modalVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-3xl max-h-[calc(100vh-2rem)] overflow-y-auto bg-[#FAFAF8] border border-[#DCD9D0] shadow-[0_32px_90px_-16px_rgba(0,0,0,0.45)] grid grid-cols-1 md:grid-cols-12 relative transition-all duration-200 ease-out ${
              modalVisible ? 'opacity-100 scale-100 translate-y-0' : 'opacity-0 scale-[0.98] translate-y-3'
            }`}
          >
            {/* Left Institutional Dossier Pane (Desktop) */}
            <aside className="hidden md:flex md:col-span-5 bg-[#111317] text-[#FAFAF8] p-7 flex-col justify-between border-r border-white/10">
              <div className="space-y-6">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 bg-[#1640D6] text-white flex items-center justify-center font-mono-tech font-semibold text-xs">
                    SIS
                  </div>
                  <div className="font-mono-tech text-[10px] uppercase tracking-widest text-[#A1A1AA]">
                    CSE—AIDS · 2026–27
                  </div>
                </div>

                <div className="space-y-2">
                  <h3 className="text-xl font-semibold tracking-tight text-white leading-snug">
                    Institutional Access{' '}
                    <span className="font-serif-editorial italic font-normal text-[#93C5FD]">
                      Verification
                    </span>
                  </h3>
                  <p className="text-xs text-[#A1A1AA] leading-relaxed">
                    Sign in with your enrollment ID or faculty credentials to inspect clearances, verify criteria, or grant approvals.
                  </p>
                </div>
              </div>

              {!forcedChange && (
                <div className="space-y-3 pt-6 border-t border-white/10 text-[11px] text-[#A1A1AA]">
                  <p className="font-mono-tech text-[10px] uppercase tracking-wider text-[#71717A]">
                    Access Security
                  </p>
                  <div className="flex items-center gap-2 text-[#D4D4D8]">
                    <ShieldCheck size={14} className="text-[#93C5FD] shrink-0" />
                    <span>Role-scoped Student, Faculty, TG &amp; HOD portals</span>
                  </div>
                  <div className="flex items-center gap-2 text-[#D4D4D8]">
                    <Lock size={14} className="text-[#93C5FD] shrink-0" />
                    <span>Encrypted credentials &amp; audited approval sessions</span>
                  </div>
                </div>
              )}
            </aside>

            {/* Right Credential Form Pane */}
            <div className="md:col-span-7 p-6 sm:p-8 relative flex flex-col justify-center">
              {!forcedChange && (
                <button
                  type="button"
                  onClick={closeModal}
                  aria-label="Close sign in dialog"
                  className="absolute top-4 right-4 w-9 h-9 border border-[#E4E2DC] text-[#57534E] hover:text-[#111317] hover:bg-[#F2F1EC] flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X size={16} />
                </button>
              )}

              <div className="mb-6 pr-10">
                <p className="font-mono-tech text-[10px] uppercase tracking-[0.16em] text-[#1640D6] mb-1.5">
                  {forcedChange ? 'Password Rotation' : 'Central Clearance ERP'}
                </p>
                <h2 id="auth-modal-title" className="text-2xl font-semibold tracking-tight text-[#111317]">
                  {forcedChange ? 'Update Default Password' : 'Sign In to Portal'}
                </h2>
                <p className="text-xs text-[#57534E] mt-1">
                  {forcedChange
                    ? 'Security requirement: Set a new password to proceed'
                    : 'Enter your institutional username or enrollment ID'}
                </p>
              </div>

              {!forcedChange ? (
                <form onSubmit={submitLogin} className="space-y-4">
                  <div>
                    <label htmlFor="login-identifier" className="block text-xs font-medium text-[#111317] mb-1.5">
                      Username or Enrollment No.
                    </label>
                    <div className="relative">
                      <User size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#78716C] pointer-events-none" />
                      <input
                        id="login-identifier"
                        autoFocus
                        autoComplete="username"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        className="w-full min-h-[44px] bg-white border border-[#D6D3CB] rounded-sm pl-10 pr-3.5 py-2.5 text-sm text-[#111317] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1640D6] focus:ring-2 focus:ring-[#1640D6]/15 transition-all"
                        placeholder="e.g. 0187as241001 or staff ID"
                        disabled={busy}
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="login-password" className="block text-xs font-medium text-[#111317] mb-1.5">
                      Password
                    </label>
                    <div className="relative">
                      <Lock size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#78716C] pointer-events-none" />
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full min-h-[44px] bg-white border border-[#D6D3CB] rounded-sm pl-10 pr-11 py-2.5 text-sm text-[#111317] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1640D6] focus:ring-2 focus:ring-[#1640D6]/15 transition-all"
                        placeholder="••••••••••••"
                        disabled={busy}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 text-[#78716C] hover:text-[#111317] flex items-center justify-center transition-colors cursor-pointer"
                      >
                        {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    </div>
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2"
                    >
                      <AlertCircle size={15} className="mt-0.5 shrink-0 text-rose-600" />
                      <span>{error}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="group w-full min-h-[46px] py-2.5 rounded-sm font-semibold text-sm text-[#FAFAF8] bg-[#111317] hover:bg-[#1640D6] active:translate-y-px transition-all disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {busy ? (
                      <>
                        <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        <span>Verifying Credentials…</span>
                      </>
                    ) : (
                      <>
                        <span>Sign In to Workspace</span>
                        <ArrowRight size={15} className="transition-transform duration-200 group-hover:translate-x-0.5" />
                      </>
                    )}
                  </button>
                </form>
              ) : (
                <form onSubmit={submitChange} className="space-y-4">
                  <div className="bg-amber-50 border border-amber-200 p-3 text-amber-900 text-xs leading-relaxed">
                    Your account uses a default password. Set a strong password (minimum 8 characters) to continue.
                  </div>

                  <div>
                    <label htmlFor="current-password" className="block text-xs font-medium text-[#111317] mb-1.5">
                      Current Password
                    </label>
                    <input
                      id="current-password"
                      type="password"
                      autoComplete="current-password"
                      value={form.currentPassword}
                      onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
                      className="w-full min-h-[44px] bg-white border border-[#D6D3CB] rounded-sm px-3.5 py-2.5 text-sm text-[#111317] focus:outline-none focus:border-[#1640D6] focus:ring-2 focus:ring-[#1640D6]/15 transition-all"
                      disabled={busy}
                    />
                  </div>

                  <div>
                    <label htmlFor="new-password" className="block text-xs font-medium text-[#111317] mb-1.5">
                      New Password
                    </label>
                    <input
                      id="new-password"
                      type="password"
                      autoComplete="new-password"
                      value={form.newPassword}
                      onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
                      className="w-full min-h-[44px] bg-white border border-[#D6D3CB] rounded-sm px-3.5 py-2.5 text-sm text-[#111317] focus:outline-none focus:border-[#1640D6] focus:ring-2 focus:ring-[#1640D6]/15 transition-all"
                      disabled={busy}
                    />
                  </div>

                  <div>
                    <label htmlFor="confirm-password" className="block text-xs font-medium text-[#111317] mb-1.5">
                      Confirm New Password
                    </label>
                    <input
                      id="confirm-password"
                      type="password"
                      autoComplete="new-password"
                      value={form.confirm}
                      onChange={(e) => setForm({ ...form, confirm: e.target.value })}
                      className="w-full min-h-[44px] bg-white border border-[#D6D3CB] rounded-sm px-3.5 py-2.5 text-sm text-[#111317] focus:outline-none focus:border-[#1640D6] focus:ring-2 focus:ring-[#1640D6]/15 transition-all"
                      disabled={busy}
                    />
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2"
                    >
                      <AlertCircle size={15} className="mt-0.5 shrink-0 text-rose-600" />
                      <span>{error}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[46px] py-2.5 rounded-sm font-semibold text-sm text-[#FAFAF8] bg-[#111317] hover:bg-[#1640D6] disabled:opacity-60 transition-all cursor-pointer"
                  >
                    {busy ? 'Updating Password…' : 'Save & Continue'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default LoginPage;
