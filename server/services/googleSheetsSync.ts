/**
 * Google Sheets Live Sync Service (Multi-Semester High Performance Batch Engine).
 *
 * Connects directly to Google Sheets (Service Account OAuth2 / link share),
 * downloads the live .xlsx buffer in-memory, auto-detects semester subject tabs
 * (Sem 5: AD_501..AD_508, Sem 7: AD_701..AD_706) plus 7th Sem interconnected TG
 * tabs (Sheet15, Attendance , RGPV Assessment Test Marks), upserts records in
 * PostgreSQL via set-based UNNEST batches, and recalculates eligibility snapshots.
 */
import XLSX from 'xlsx';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';
import db, { initDb } from '../db/db.js';
import { calculateStudentSubjectEligibility, parseRemainingFeeAmount } from './eligibilityEngine.js';
import { writeAudit } from './auditService.js';
import { log } from './log.js';

const cachedGoogleTokens = new Map<string, { token: string; expiresAt: number }>();

const DEFAULT_READ_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.readonly';
const WRITE_SHEET_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  maxAttempts: number = 3,
  timeoutMs: number = 15_000
): Promise<globalThis.Response> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: init.signal ?? controller.signal });
      if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, attempt * 1000));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        log.warn('google-sync', 'google_fetch_retry', { attempt, err: String(err) });
        await new Promise((r) => setTimeout(r, attempt * 1200));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

/**
 * Generates or returns a cached OAuth2 access token for the Google Service Account.
 * Signs an RS256 JWT assertion and exchanges it at https://oauth2.googleapis.com/token.
 */
export async function getGoogleServiceAccountAccessToken(scope: string = DEFAULT_READ_SCOPE): Promise<string | null> {
  const cached = cachedGoogleTokens.get(scope);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.token;
  }

  let email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  let key = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;

  if (!email || !key) {
    const credPath = path.resolve(process.cwd(), 'server', 'config', 'google-service-account.json');
    if (fs.existsSync(credPath)) {
      try {
        const data = JSON.parse(fs.readFileSync(credPath, 'utf8'));
        email = data.client_email;
        key = data.private_key;
      } catch (e) {
        log.warn('google-sync', 'failed_to_read_service_account_file', { err: String(e) });
      }
    }
  }

  if (!email || !key) {
    return null;
  }

  try {
    const formattedKey = key.replace(/\\n/g, '\n');
    const now = Math.floor(Date.now() / 1000);
    const payload = {
      iss: email,
      scope,
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    };

    const assertion = jwt.sign(payload, formattedKey, { algorithm: 'RS256' });

    const res = await fetchWithRetry('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      log.warn('google-sync', 'google_oauth_token_failed', { status: res.status, errText });
      return null;
    }

    const tokenData: any = await res.json();
    const token = tokenData.access_token;
    const expiresIn = Number(tokenData.expires_in) || 3600;
    cachedGoogleTokens.set(scope, {
      token,
      expiresAt: Date.now() + Math.max(60, expiresIn - 300) * 1000,
    });
    log.info('google-sync', 'oauth_token_acquired', { email });
    return token;
  } catch (err) {
    log.warn('google-sync', 'service_account_auth_exception', { err: String(err) });
    return null;
  }
}

export const DEFAULT_GOOGLE_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/1caRN5XFDOUKmhOmimzwxs2Ig62Q9mMlBTKporKit0Ys/edit?gid=1267330574#gid=1267330574';

export const DEFAULT_SEM7_GOOGLE_SHEET_URL =
  process.env.SEM7_GOOGLE_SHEET_URL ||
  'https://docs.google.com/spreadsheets/d/1hmxyvHtqzxV8yT4nKv72Jdr0YkMpy_2LBHUaM7p3OFU/edit?gid=1267330574#gid=1267330574';

export interface SyncOutcome {
  success: boolean;
  semesterNumber: number;
  sheetId: string;
  sourceUrl: string;
  timestamp: string;
  sheetsProcessed: number;
  studentsUpdated: number;
  tgRecordsUpdated?: number;
  subjectSummaries: Array<{
    code: string;
    sheetName: string;
    studentsFound: number;
    eligibleCount: number;
    notEligibleCount: number;
    avgAttendance: number | null;
  }>;
  errors?: string[];
}

export function extractGoogleSheetId(rawUrl: string): string | null {
  const match = /\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/.exec(rawUrl);
  return match ? match[1] : null;
}

function normalize(raw: unknown): string {
  return String(raw ?? '')
    .replace(/\u00a0/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9% ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(String(value).replace(/[,\s%]+/g, ''));
  return Number.isFinite(n) ? n : null;
}

function findEnrollmentInRow(row: any[]): string | null {
  for (const cell of row) {
    const val = String(cell ?? '').trim().toUpperCase();
    const match = val.match(/0187[A-Z]{2}[A-Z0-9]{6}/);
    if (match) return match[0];
  }
  return null;
}

function parseFeeValue(raw: unknown): { cleared: boolean | null; rawText: string; amount: number } {
  const txt = String(raw ?? '').trim();
  if (!txt) return { cleared: null, rawText: '', amount: 0 };
  const low = txt.toLowerCase();
  if (low === 'nil' || low === 'nill' || low === '0' || low === 'clear' || low === 'cleared' || low === 'paid' || low === 'yes' || low === 'no dues') {
    return { cleared: true, rawText: txt, amount: 0 };
  }
  const amount = parseRemainingFeeAmount(txt);
  if (amount > 0) {
    return { cleared: false, rawText: txt, amount };
  }
  if (low.includes('pending') || low.includes('due') || low === 'no') {
    return { cleared: false, rawText: txt, amount: 0 };
  }
  return { cleared: null, rawText: txt, amount: 0 };
}

function parseYesNoCleared(raw: unknown): { value: boolean | null; rawText: string } {
  const txt = String(raw ?? '').trim();
  if (!txt) return { value: null, rawText: '' };
  const low = txt.toLowerCase();
  if (low === 'cleared' || low === 'clear' || low === 'yes' || low === 'y' || low === 'submit' || low === 'submitted' || low === 'pass' || low === 'done') {
    return { value: true, rawText: txt };
  }
  if (low === 'not cleared' || low === 'not clear' || low === 'no' || low === 'n' || low === 'pending' || low === 'fail') {
    return { value: false, rawText: txt };
  }
  return { value: null, rawText: txt };
}

export async function fetchGoogleSheetBuffer(url: string): Promise<Buffer> {
  const sheetId = extractGoogleSheetId(url);
  if (!sheetId) {
    throw new Error('Invalid Google Sheets URL. Could not extract spreadsheet ID.');
  }

  const exportUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=xlsx`;
  const token = await getGoogleServiceAccountAccessToken();

  const headers: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
    log.info('google-sync', 'fetching_sheet_authenticated', { sheetId, exportUrl });
  } else {
    log.info('google-sync', 'fetching_sheet_public_fallback', { sheetId, exportUrl });
  }

  let res = await fetchWithRetry(
    exportUrl,
    {
      redirect: 'follow',
      headers,
    },
    2,
    25_000
  );

  if (!res.ok && token) {
    log.warn('google-sync', 'authenticated_fetch_failed_falling_back_to_public', { status: res.status });
    res = await fetchWithRetry(
      exportUrl,
      {
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
      },
      2,
      25_000
    );
  }

  if (!res.ok) {
    throw new Error(
      `Failed to download Google Sheet (${res.status} ${res.statusText}). Ensure sheet is shared with "${process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || 'no-dues-erp-reader-736@no-dues-erp.iam.gserviceaccount.com'}" or set to "Anyone with the link can view".`
    );
  }

  const arrayBuf = await res.arrayBuffer();
  return Buffer.from(arrayBuf);
}

/**
 * Syncs interconnected 7th Sem TG tabs (Sheet15, Attendance , RGPV Assessment Test Marks)
 * plus any Major Project Final Submit status from AD_706 into tg_student_records.
 */
async function syncSem7TgWorkbookData(
  wb: XLSX.WorkBook,
  activeSessionId: string,
  studentMap: Map<string, { id: string; sectionId: string }>,
  majorProjectSubmitByEnroll: Map<string, string>,
  actorId?: string
): Promise<number> {
  // 1. Parse Attendance tab (e.g. "Attendance " with Total=115 classes)
  const attSheetName = wb.SheetNames.find((n) => normalize(n) === 'attendance');
  const attByEnroll = new Map<string, { application: number | null; syllabus: number | null; total: number | null; maxTotal: number }>();
  if (attSheetName) {
    const rows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[attSheetName], { header: 1, defval: null, raw: true });
    const headerRow = rows[0] || [];
    let maxTotal = 115;
    for (const cell of headerRow) {
      const m = /total\s*=\s*(\d+)/i.exec(String(cell ?? ''));
      if (m) { maxTotal = Number(m[1]); break; }
    }
    const appCol = headerRow.findIndex((h) => normalize(h).includes('application'));
    const sylCol = headerRow.findIndex((h) => normalize(h).includes('rgpv syllabus') || normalize(h).includes('classes attendance'));
    const totCol = headerRow.findIndex((h) => normalize(h) === 'total');

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const enr = findEnrollmentInRow(row);
      if (!enr) continue;
      attByEnroll.set(enr, {
        application: appCol !== -1 ? toNumber(row[appCol]) : null,
        syllabus: sylCol !== -1 ? toNumber(row[sylCol]) : null,
        total: totCol !== -1 ? toNumber(row[totCol]) : null,
        maxTotal,
      });
    }
  }

  // 2. Parse RGPV Assessment Test Marks tab
  const rgpvSheetName = wb.SheetNames.find((n) => normalize(n).includes('rgpv assessment'));
  const rgpvByEnroll = new Map<string, { ad701: number | null; ad702: number | null; ad703: number | null; status: string }>();
  if (rgpvSheetName) {
    const rows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[rgpvSheetName], { header: 1, defval: null, raw: true });
    let hIdx = rows.findIndex((r) => (r || []).some((c) => normalize(c).includes('ad 701') || normalize(c).includes('status')));
    if (hIdx === -1) hIdx = 2;
    const hdr = rows[hIdx] || [];
    const c701 = hdr.findIndex((h) => normalize(h).includes('701'));
    const c702 = hdr.findIndex((h) => normalize(h).includes('702'));
    const c703 = hdr.findIndex((h) => normalize(h).includes('703'));
    const cStat = hdr.findIndex((h) => normalize(h).includes('status'));

    for (let r = hIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const enr = findEnrollmentInRow(row);
      if (!enr) continue;
      rgpvByEnroll.set(enr, {
        ad701: c701 !== -1 ? toNumber(row[c701]) : null,
        ad702: c702 !== -1 ? toNumber(row[c702]) : null,
        ad703: c703 !== -1 ? toNumber(row[c703]) : null,
        status: cStat !== -1 ? String(row[cStat] ?? '').trim() : '',
      });
    }
  }

  // 2b. Parse 7th Sem Internship / Intership tab (e.g. "Intership")
  const internSheetName = wb.SheetNames.find((n) => /inter\s*n?ship/i.test(normalize(n)));
  const internshipByEnroll = new Map<string, string>();
  if (internSheetName) {
    const rows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[internSheetName], { header: 1, defval: null, raw: true });
    let hIdx = rows.slice(0, 6).findIndex((r) => (r || []).some((c) => normalize(c).includes('enroll') || normalize(c).includes('submit')));
    if (hIdx === -1) hIdx = 0;
    const hdr = rows[hIdx] || [];
    let statusCol = hdr.findIndex((h) => /submit|status|intern|intership/i.test(normalize(h)) && !normalize(h).includes('student'));
    if (statusCol === -1) statusCol = 3;
    for (let r = hIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const enr = findEnrollmentInRow(row);
      if (!enr) continue;
      const val = String(row[statusCol] ?? '').trim();
      if (val) internshipByEnroll.set(enr, val);
    }
  }

  // 3. Parse TG Master tab (Hod Maam sheet, Sheet15, or any tab having Fee + Pre University Assessment)
  const tgSheetName = wb.SheetNames.find((n) => {
    const norm = normalize(n);
    if (norm === 'sheet15' || norm.includes('hod ma')) return true;
    const rows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: null, raw: true });
    return rows.slice(0, 5).some((r) => {
      const joined = (r || []).map((c) => normalize(c)).join(' ');
      return joined.includes('fee') && joined.includes('pre university assessment');
    });
  });

  if (!tgSheetName && attByEnroll.size === 0 && rgpvByEnroll.size === 0) {
    return 0;
  }

  const tgMasterByEnroll = new Map<string, {
    feeRaw: string;
    feesCleared: boolean | null;
    attendedTotal: number | null;
    puaRaw: string;
    puaCleared: boolean | null;
    formRaw: string;
    formSubmitted: boolean | null;
    hodApprovalsRaw: string;
  }>();

  if (tgSheetName) {
    const rows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[tgSheetName], { header: 1, defval: null, raw: true });
    let hIdx = rows.slice(0, 6).findIndex((r) => (r || []).some((c) => normalize(c) === 'fee' || normalize(c).includes('pre university')));
    if (hIdx === -1) hIdx = 1;
    const hdr = rows[hIdx] || [];
    const feeCol = hdr.findIndex((h) => normalize(h) === 'fee' || normalize(h).includes('fee'));
    const attCol = hdr.findIndex((h) => normalize(h) === 'attendance' || normalize(h).includes('attendance'));
    const puaCol = hdr.findIndex((h) => normalize(h).includes('pre university'));
    const formCol = hdr.findIndex((h) => normalize(h).includes('no dues form'));
    const hodCol = hdr.findIndex((h) => normalize(h).includes('hod approval'));

    for (let r = hIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const enr = findEnrollmentInRow(row);
      if (!enr) continue;
      const feeParsed = parseFeeValue(feeCol !== -1 ? row[feeCol] : '');
      const puaParsed = parseYesNoCleared(puaCol !== -1 ? row[puaCol] : '');
      const formParsed = parseYesNoCleared(formCol !== -1 ? row[formCol] : '');
      const attVal = attCol !== -1 ? toNumber(row[attCol]) : null;
      const hodApprovalsRaw = hodCol !== -1 ? String(row[hodCol] ?? '').trim() : '';
      tgMasterByEnroll.set(enr, {
        feeRaw: feeParsed.rawText,
        feesCleared: feeParsed.cleared,
        attendedTotal: attVal,
        puaRaw: puaParsed.rawText,
        puaCleared: puaParsed.value,
        formRaw: formParsed.rawText,
        formSubmitted: formParsed.value,
        hodApprovalsRaw,
      });
    }
  }

  let updated = 0;
  const stIds: string[] = [];
  const sesIds: string[] = [];
  const attTotals: number[] = [];
  const attPresents: (number | null)[] = [];
  const attPcts: (number | null)[] = [];
  const feesArr: (boolean | null)[] = [];
  const libArr: number[] = [];
  const hosArr: number[] = [];
  const trnArr: number[] = [];
  const othArr: number[] = [];
  const puaArr: (boolean | null)[] = [];
  const formArr: (boolean | null)[] = [];
  const projArr: (boolean | null)[] = [];
  const dataArr: string[] = [];

  for (const [enr, st] of studentMap.entries()) {
    const master = tgMasterByEnroll.get(enr);
    const att = attByEnroll.get(enr);
    const rgpv = rgpvByEnroll.get(enr);
    const projSubmitRaw = majorProjectSubmitByEnroll.get(enr) ?? '';
    const internshipText = internshipByEnroll.get(enr) ?? '';

    if (!master && !att && !rgpv && !internshipText) continue;

    const maxClasses = att?.maxTotal || 115;
    const presentClasses = master?.attendedTotal ?? att?.total ?? null;
    const pct = presentClasses !== null && maxClasses > 0
      ? Math.round((presentClasses / maxClasses) * 10000) / 100
      : null;

    // Fallback PUA status from RGPV assessment tab if blank in Sheet15
    const rgpvStatusParsed = parseYesNoCleared(rgpv?.status ?? '');
    const puaCleared = master?.puaCleared ?? rgpvStatusParsed.value ?? null;
    const puaRaw = master?.puaRaw || rgpv?.status || '';

    const projParsed = parseYesNoCleared(projSubmitRaw);
    const parsedNumFee = parseRemainingFeeAmount(master?.feeRaw);
    const libHosTrnVal = 0;
    const othDuesVal = master?.feesCleared === true ? 0 : (master?.feesCleared === false && parsedNumFee > 0 ? parsedNumFee : 0);

    const sheetDataPayload = {
      source: '7th_sem_tg_sheet',
      tab_name: tgSheetName || 'Hod Maam sheet',
      fee_raw: master?.feeRaw ?? '',
      total_attendance: presentClasses,
      max_attendance: maxClasses,
      application_attendance: att?.application ?? null,
      syllabus_attendance: att?.syllabus ?? null,
      attendance_pct: pct,
      pua_raw: puaRaw,
      form_submitted_raw: master?.formRaw ?? '',
      hod_approvals_raw: master?.hodApprovalsRaw || null,
      major_project_final_submit: projSubmitRaw || null,
      internship_status: internshipText || null,
      rgpv_assessment: rgpv ?? null,
    };

    stIds.push(st.id);
    sesIds.push(activeSessionId);
    attTotals.push(maxClasses);
    attPresents.push(presentClasses);
    attPcts.push(pct);
    feesArr.push(master?.feesCleared ?? null);
    libArr.push(libHosTrnVal);
    hosArr.push(libHosTrnVal);
    trnArr.push(libHosTrnVal);
    othArr.push(othDuesVal);
    puaArr.push(puaCleared);
    formArr.push(master?.formSubmitted ?? null);
    projArr.push(projParsed.value);
    dataArr.push(JSON.stringify(sheetDataPayload));
    updated++;
  }

  if (stIds.length > 0) {
    const actorUuid = actorId && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(actorId) ? actorId : null;
    await db.query(
      `INSERT INTO tg_student_records (
         id, student_id, session_id,
         erp_attendance_total, erp_attendance_present, erp_attendance_pct,
         fees_cleared, library_dues, hostel_dues, transport_dues, other_dues,
         pua_cleared, form_submitted, project_verified, sheet_data,
         updated_by, updated_at
       )
       SELECT gen_random_uuid(), s, ses, att_tot, att_pres, att_pct,
              fees, lib, hos, trn, oth,
              pua, frm, proj, sdata::jsonb,
              $15::uuid, now()
       FROM UNNEST(
         $1::uuid[], $2::uuid[], $3::int[], $4::int[], $5::numeric[],
         $6::boolean[], $7::numeric[], $8::numeric[], $9::numeric[], $10::numeric[],
         $11::boolean[], $12::boolean[], $13::boolean[], $14::text[]
       ) AS t(s, ses, att_tot, att_pres, att_pct, fees, lib, hos, trn, oth, pua, frm, proj, sdata)
       ON CONFLICT (student_id, session_id) DO UPDATE SET
         erp_attendance_total = COALESCE(EXCLUDED.erp_attendance_total, tg_student_records.erp_attendance_total),
         erp_attendance_present = COALESCE(EXCLUDED.erp_attendance_present, tg_student_records.erp_attendance_present),
         erp_attendance_pct = COALESCE(EXCLUDED.erp_attendance_pct, tg_student_records.erp_attendance_pct),
         fees_cleared = EXCLUDED.fees_cleared,
         other_dues = EXCLUDED.other_dues,
         pua_cleared = EXCLUDED.pua_cleared,
         form_submitted = EXCLUDED.form_submitted,
         project_verified = EXCLUDED.project_verified,
         sheet_data = EXCLUDED.sheet_data,
         updated_by = COALESCE(EXCLUDED.updated_by, tg_student_records.updated_by),
         updated_at = now()`,
      [
        stIds, sesIds, attTotals, attPresents, attPcts,
        feesArr, libArr, hosArr, trnArr, othArr,
        puaArr, formArr, projArr, dataArr, actorUuid,
      ]
    );
  }

  return updated;
}

/**
 * Syncs interconnected 5th Sem TG & PUA tabs:
 * - Faculty-owned: "Pre University Assessment Test" (AD-501..504 marks & Status)
 * - TG-owned: "Application Data", "Attendance", and "final" (TG Name, Fee, Attendance %, PUA, No Dues Form Submitted)
 * - Plus Project Submission status from AD_508 ("Final Submit")
 */
async function syncSem5TgAndPuaWorkbookData(
  wb: XLSX.WorkBook,
  activeSessionId: string,
  studentMap: Map<string, { id: string; sectionId: string }>,
  majorProjectSubmitByEnroll: Map<string, string>,
  actorId?: string
): Promise<number> {
  // 1. Parse Faculty-owned "Pre University Assessment Test" tab
  const puaSheetName = wb.SheetNames.find((n) => normalize(n).includes('pre university assessment'));
  const puaByEnroll = new Map<string, {
    ad501: number | null;
    ad502: number | null;
    ad503: number | null;
    ad504: number | null;
    status: string;
  }>();
  if (puaSheetName) {
    const rows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[puaSheetName], { header: 1, defval: null, raw: true });
    let hIdx = rows.slice(0, 8).findIndex((r) => (r || []).some((c) => normalize(c).includes('ad 501') || normalize(c).includes('status')));
    if (hIdx === -1) hIdx = 2;
    const hdr = rows[hIdx] || [];
    const c501 = hdr.findIndex((h) => normalize(h).includes('501'));
    const c502 = hdr.findIndex((h) => normalize(h).includes('502'));
    const c503 = hdr.findIndex((h) => normalize(h).includes('503'));
    const c504 = hdr.findIndex((h) => normalize(h).includes('504'));
    const cStat = hdr.findIndex((h) => normalize(h).includes('status'));

    for (let r = hIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const enr = findEnrollmentInRow(row);
      if (!enr) continue;
      puaByEnroll.set(enr, {
        ad501: c501 !== -1 ? toNumber(row[c501]) : null,
        ad502: c502 !== -1 ? toNumber(row[c502]) : null,
        ad503: c503 !== -1 ? toNumber(row[c503]) : null,
        ad504: c504 !== -1 ? toNumber(row[c504]) : null,
        status: cStat !== -1 ? String(row[cStat] ?? '').trim() : '',
      });
    }
  }

  // 2. Parse TG-owned "Application Data" tab
  const appSheetName = wb.SheetNames.find((n) => normalize(n).includes('application data'));
  const appByEnroll = new Map<string, { purpose: string; days: number | null; totalLectures: number | null }>();
  if (appSheetName) {
    const rows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[appSheetName], { header: 1, defval: null, raw: true });
    let hIdx = rows.slice(0, 8).findIndex((r) => (r || []).some((c) => normalize(c) === 'purpose' || normalize(c).includes('total lectures')));
    if (hIdx === -1) hIdx = 1;
    const hdr = rows[hIdx] || [];
    const cPurpose = hdr.findIndex((h) => normalize(h) === 'purpose');
    const cDays = hdr.findIndex((h) => normalize(h) === 'days');
    const cLec = hdr.findIndex((h) => normalize(h).includes('total lectures'));

    for (let r = hIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const enr = findEnrollmentInRow(row);
      if (!enr) continue;
      appByEnroll.set(enr, {
        purpose: cPurpose !== -1 ? String(row[cPurpose] ?? '').trim() : '',
        days: cDays !== -1 ? toNumber(row[cDays]) : null,
        totalLectures: cLec !== -1 ? toNumber(row[cLec]) : null,
      });
    }
  }

  // 3. Parse TG-owned "Attendance" tab
  const attSheetName = wb.SheetNames.find((n) => normalize(n) === 'attendance');
  let sharedTotalClassesHeld: number | null = null;
  const attByEnroll = new Map<string, {
    syllabusAttended: number | null;
    doubleAtt: number | null;
    appAtt: number | null;
    super50Att: number | null;
    internshipText: string;
    overallPct: number | null;
  }>();
  if (attSheetName) {
    const rows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[attSheetName], { header: 1, defval: null, raw: true });
    let hIdx = rows.slice(0, 6).findIndex((r) => (r || []).some((c) => normalize(c).includes('rgpv syllabus') || normalize(c).includes('attendance overall')));
    if (hIdx === -1) hIdx = 0;
    const hdr = rows[hIdx] || [];
    const cSyl = hdr.findIndex((h) => normalize(h).includes('rgpv syllabus'));
    const cDouble = hdr.findIndex((h) => normalize(h).includes('double attendance'));
    const cApp = hdr.findIndex((h) => normalize(h) === 'application data');
    const cSuper50 = hdr.findIndex((h) => normalize(h).includes('super 50'));
    const cIntern = hdr.findIndex((h) => normalize(h).includes('approved internship'));
    const cPct = hdr.findIndex((h) => normalize(h).includes('attendance overall'));
    const cTotalHeld = hdr.findIndex((h) => normalize(h).includes('total classes held'));

    if (cTotalHeld !== -1) {
      sharedTotalClassesHeld = toNumber(rows[hIdx + 1]?.[cTotalHeld]);
    }

    for (let r = hIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const enr = findEnrollmentInRow(row);
      if (!enr) continue;
      attByEnroll.set(enr, {
        syllabusAttended: cSyl !== -1 ? toNumber(row[cSyl]) : null,
        doubleAtt: cDouble !== -1 ? toNumber(row[cDouble]) : null,
        appAtt: cApp !== -1 ? toNumber(row[cApp]) : null,
        super50Att: cSuper50 !== -1 ? toNumber(row[cSuper50]) : null,
        internshipText: cIntern !== -1 ? String(row[cIntern] ?? '').trim() : '',
        overallPct: cPct !== -1 ? toNumber(row[cPct]) : null,
      });
    }
  }

  // 4. Parse TG-owned "final" tab (Form Forwarding Master)
  const finalSheetName = wb.SheetNames.find((n) => {
    if (normalize(n) === 'final') return true;
    const rows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: null, raw: true });
    return rows.slice(0, 6).some((r) => {
      const joined = (r || []).map((c) => normalize(c)).join(' ');
      return joined.includes('tg name') && joined.includes('fee') && joined.includes('pre university assessment');
    });
  });

  const finalByEnroll = new Map<string, {
    tgName: string;
    feeRaw: string;
    feesCleared: boolean | null;
    attPct: number | null;
    puaRaw: string;
    puaCleared: boolean | null;
    formRaw: string;
    formSubmitted: boolean | null;
    hodApprovalsRaw: string;
  }>();

  if (finalSheetName) {
    const rows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[finalSheetName], { header: 1, defval: null, raw: true });
    let hIdx = rows.slice(0, 6).findIndex((r) => (r || []).some((c) => normalize(c) === 'tg name' || normalize(c) === 'fee'));
    if (hIdx === -1) hIdx = 1;
    const hdr = rows[hIdx] || [];
    const cTg = hdr.findIndex((h) => normalize(h) === 'tg name');
    const cFee = hdr.findIndex((h) => normalize(h) === 'fee' || normalize(h).includes('fee'));
    const cAtt = hdr.findIndex((h) => normalize(h).includes('attendance'));
    const cPua = hdr.findIndex((h) => normalize(h).includes('pre university'));
    const cForm = hdr.findIndex((h) => normalize(h).includes('no dues form'));
    const cHod = hdr.findIndex((h) => normalize(h).includes('hod approval'));

    for (let r = hIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const enr = findEnrollmentInRow(row);
      if (!enr) continue;
      const feeParsed = parseFeeValue(cFee !== -1 ? row[cFee] : '');
      const puaParsed = parseYesNoCleared(cPua !== -1 ? row[cPua] : '');
      const formParsed = parseYesNoCleared(cForm !== -1 ? row[cForm] : '');
      finalByEnroll.set(enr, {
        tgName: cTg !== -1 ? String(row[cTg] ?? '').trim() : '',
        feeRaw: feeParsed.rawText,
        feesCleared: feeParsed.cleared,
        attPct: cAtt !== -1 ? toNumber(row[cAtt]) : null,
        puaRaw: puaParsed.rawText,
        puaCleared: puaParsed.value,
        formRaw: formParsed.rawText,
        formSubmitted: formParsed.value,
        hodApprovalsRaw: cHod !== -1 ? String(row[cHod] ?? '').trim() : '',
      });
    }
  }

  if (puaByEnroll.size === 0 && appByEnroll.size === 0 && attByEnroll.size === 0 && finalByEnroll.size === 0) {
    return 0;
  }

  let updated = 0;
  const stIds: string[] = [];
  const sesIds: string[] = [];
  const attTotals: (number | null)[] = [];
  const attPresents: (number | null)[] = [];
  const attPcts: (number | null)[] = [];
  const feesArr: (boolean | null)[] = [];
  const libArr: (number | null)[] = [];
  const hosArr: (number | null)[] = [];
  const trnArr: (number | null)[] = [];
  const othArr: (number | null)[] = [];
  const puaArr: (boolean | null)[] = [];
  const formArr: (boolean | null)[] = [];
  const projArr: (boolean | null)[] = [];
  const dataArr: string[] = [];

  for (const [enr, st] of studentMap.entries()) {
    const fin = finalByEnroll.get(enr);
    const att = attByEnroll.get(enr);
    const app = appByEnroll.get(enr);
    const pua = puaByEnroll.get(enr);
    const projSubmitRaw = majorProjectSubmitByEnroll.get(enr) ?? '';

    if (!fin && !att && !app && !pua) continue;

    // Attendance calculation mirrors Excel formula CEILING((SUM(E:G)/$L$2)*100, 1) cleanly without fabricating empty cells
    const syllabusAtt = att?.syllabusAttended ?? null;
    const doubleAtt = att?.doubleAtt ?? null;
    const appLectures = att?.appAtt ?? app?.totalLectures ?? null;
    const attendedSum = syllabusAtt !== null
      ? Math.round(syllabusAtt + (doubleAtt ?? 0) + (appLectures ?? 0))
      : null;

    const totalHeld = sharedTotalClassesHeld !== null ? Math.round(sharedTotalClassesHeld) : null;
    const computedPct = attendedSum !== null && totalHeld !== null && totalHeld > 0
      ? Math.min(100, Math.ceil((attendedSum / totalHeld) * 100))
      : null;
    const effectiveAttPct = fin?.attPct ?? att?.overallPct ?? computedPct;

    const puaStatusText = fin?.puaRaw || pua?.status || '';
    const puaParsed = fin?.puaCleared ?? parseYesNoCleared(puaStatusText).value ?? null;
    const projParsed = parseYesNoCleared(projSubmitRaw);

    const feesCleared = fin?.feesCleared ?? null;
    const parsedNumFee = fin?.feeRaw ? toNumber(fin.feeRaw) : null;
    const libDues = feesCleared === true ? 0 : null;
    const hosDues = feesCleared === true ? 0 : null;
    const trnDues = feesCleared === true ? 0 : null;
    const othDues = feesCleared === true
      ? 0
      : (feesCleared === false && parsedNumFee !== null && parsedNumFee > 0 ? parsedNumFee : null);

    const sheetDataPayload = {
      source: '5th_sem_tg_sheet',
      tab_name: finalSheetName || 'final',
      tg_name: fin?.tgName || null,
      fee_raw: fin?.feeRaw ?? '',
      total_attendance: attendedSum,
      max_attendance: totalHeld,
      syllabus_attendance: syllabusAtt,
      double_attendance: doubleAtt,
      application_attendance: appLectures,
      super50_attendance: att?.super50Att ?? null,
      approved_internship: att?.internshipText || null,
      attendance_pct: effectiveAttPct,
      application_data: app && (app.purpose || app.days !== null || app.totalLectures !== null)
        ? { purpose: app.purpose || null, days: app.days, total_lectures: app.totalLectures }
        : null,
      pua_raw: puaStatusText,
      form_submitted_raw: fin?.formRaw ?? '',
      hod_approvals_raw: fin?.hodApprovalsRaw || null,
      major_project_final_submit: projSubmitRaw || null,
      rgpv_assessment: pua
        ? {
            ad501: pua.ad501,
            ad502: pua.ad502,
            ad503: pua.ad503,
            ad504: pua.ad504,
            status: puaStatusText,
          }
        : null,
    };

    stIds.push(st.id);
    sesIds.push(activeSessionId);
    attTotals.push(totalHeld);
    attPresents.push(attendedSum);
    attPcts.push(effectiveAttPct);
    feesArr.push(feesCleared);
    libArr.push(libDues);
    hosArr.push(hosDues);
    trnArr.push(trnDues);
    othArr.push(othDues);
    puaArr.push(puaParsed);
    formArr.push(fin?.formSubmitted ?? null);
    projArr.push(projParsed.value);
    dataArr.push(JSON.stringify(sheetDataPayload));
    updated++;
  }

  if (stIds.length > 0) {
    const actorUuid = actorId && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(actorId) ? actorId : null;
    await db.query(
      `INSERT INTO tg_student_records (
         id, student_id, session_id,
         erp_attendance_total, erp_attendance_present, erp_attendance_pct,
         fees_cleared, library_dues, hostel_dues, transport_dues, other_dues,
         pua_cleared, form_submitted, project_verified, sheet_data,
         updated_by, updated_at
       )
       SELECT gen_random_uuid(), s, ses, att_tot, att_pres, att_pct,
              fees, lib, hos, trn, oth,
              pua, frm, proj, sdata::jsonb,
              $15::uuid, now()
       FROM UNNEST(
         $1::uuid[], $2::uuid[], $3::int[], $4::int[], $5::numeric[],
         $6::boolean[], $7::numeric[], $8::numeric[], $9::numeric[], $10::numeric[],
         $11::boolean[], $12::boolean[], $13::boolean[], $14::text[]
       ) AS t(s, ses, att_tot, att_pres, att_pct, fees, lib, hos, trn, oth, pua, frm, proj, sdata)
       ON CONFLICT (student_id, session_id) DO UPDATE SET
         erp_attendance_total = EXCLUDED.erp_attendance_total,
         erp_attendance_present = EXCLUDED.erp_attendance_present,
         erp_attendance_pct = EXCLUDED.erp_attendance_pct,
         fees_cleared = EXCLUDED.fees_cleared,
         library_dues = EXCLUDED.library_dues,
         hostel_dues = EXCLUDED.hostel_dues,
         transport_dues = EXCLUDED.transport_dues,
         other_dues = EXCLUDED.other_dues,
         pua_cleared = EXCLUDED.pua_cleared,
         form_submitted = EXCLUDED.form_submitted,
         project_verified = COALESCE(EXCLUDED.project_verified, tg_student_records.project_verified),
         sheet_data = EXCLUDED.sheet_data,
         updated_by = COALESCE(EXCLUDED.updated_by, tg_student_records.updated_by),
         updated_at = now()`,
      [
        stIds, sesIds, attTotals, attPresents, attPcts,
        feesArr, libArr, hosArr, trnArr, othArr,
        puaArr, formArr, projArr, dataArr, actorUuid,
      ]
    );
  }

  return updated;
}

export interface SyncOptions {
  precomputedHash?: string | null;
  forceFreshAfterInFlight?: boolean;
}

export interface SmartSyncResult {
  semesterNumber: number;
  checked: boolean;
  changed: boolean;
  synced: boolean;
  skippedReason?: 'cooldown' | 'no_sheet_id' | 'no_token' | 'fingerprint_unavailable' | 'unchanged' | 'in_flight_coalesced';
  hash?: string | null;
  durationMs: number;
  outcome?: SyncOutcome;
}

interface SheetTabMeta {
  title: string;
  rowCount: number;
  colCount: number;
}

const TAB_META_CACHE_TTL_MS = 120_000;
const tabMetaCache = new Map<string, { tabs: SheetTabMeta[]; expiresAt: number }>();
const inFlightSyncBySheetId = new Map<string, Promise<SyncOutcome>>();
const inFlightCheckBySem = new Map<number, Promise<SmartSyncResult>>();
const lastCheckBySem = new Map<number, { checkedAt: number; hash: string | null }>();
const lastWarnAtByKey = new Map<string, number>();

let stateWriteQueue: Promise<void> = Promise.resolve();

function warnThrottled(key: string, event: string, data: Record<string, unknown>, intervalMs = 300_000): void {
  const now = Date.now();
  const prev = lastWarnAtByKey.get(key) ?? 0;
  if (now - prev >= intervalMs) {
    lastWarnAtByKey.set(key, now);
    log.warn('google-sync', event, data);
  }
}

export async function patchGoogleSyncState(
  patch: Record<string, unknown>,
  actorUuid?: string | null
): Promise<void> {
  const run = stateWriteQueue.then(async () => {
    await initDb();
    const { rows: existingSetting } = await db.query(
      `SELECT value FROM system_settings WHERE key = 'google_sheet_sync_state'`
    );
    const prevState = (existingSetting[0]?.value && typeof existingSetting[0].value === 'object')
      ? existingSetting[0].value
      : {};

    const nextState = {
      url: prevState.url || DEFAULT_GOOGLE_SHEET_URL,
      sem7Url: prevState.sem7Url || DEFAULT_SEM7_GOOGLE_SHEET_URL,
      ...prevState,
      ...patch,
    };

    const validActor = actorUuid && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(actorUuid) ? actorUuid : null;
    await db.query(
      `INSERT INTO system_settings (key, value, updated_by, updated_at)
       VALUES ('google_sheet_sync_state', $1, $2, now())
       ON CONFLICT (key) DO UPDATE SET
         value = EXCLUDED.value,
         updated_by = COALESCE(EXCLUDED.updated_by, system_settings.updated_by),
         updated_at = now()`,
      [JSON.stringify(nextState), validActor]
    );
  });
  stateWriteQueue = run.catch(() => {});
  return run;
}

function isTabRelevantForSemester(title: string, semesterNumber: number): boolean {
  const compact = title.replace(/\s+/g, '');
  const m = /^AD[_-]?(\d)\d\d/i.exec(compact);
  if (m && Number(m[1]) !== semesterNumber) {
    return false;
  }
  return true;
}

/**
 * Computes a fast deterministic SHA-256 fingerprint of all active tabs for a semester
 * via Google Sheets API `values:batchGet` (~450-1600ms, zero .xlsx binary download).
 */
export async function getLiveSheetFingerprint(
  sheetId: string,
  semesterNumber: number
): Promise<string | null> {
  const token = await getGoogleServiceAccountAccessToken();
  if (!token) return null;

  let tabs: SheetTabMeta[] | null = null;
  const cachedMeta = tabMetaCache.get(sheetId);

  if (cachedMeta && cachedMeta.expiresAt > Date.now()) {
    tabs = cachedMeta.tabs;
  } else {
    const metaRes = await fetchWithRetry(
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties(title,gridProperties(rowCount,columnCount))`,
      { headers: { Authorization: `Bearer ${token}` } },
      2,
      8_000
    );

    if (!metaRes.ok) {
      const errText = await metaRes.text().catch(() => '');
      if (metaRes.status === 400 && /office file|failed_precondition/i.test(errText)) {
        // Fallback for non-native .xlsx files stored on Google Drive
        const driveRes = await fetchWithRetry(
          `https://www.googleapis.com/drive/v3/files/${sheetId}?fields=modifiedTime,version`,
          { headers: { Authorization: `Bearer ${token}` } },
          2,
          8_000
        );
        if (driveRes.ok) {
          const driveJson: any = await driveRes.json();
          return crypto.createHash('sha256').update(JSON.stringify(driveJson)).digest('hex');
        }
      }
      warnThrottled(`meta_${sheetId}`, 'fingerprint_metadata_failed', {
        sheetId,
        semesterNumber,
        status: metaRes.status,
      });
      return null;
    }

    const metaJson: any = await metaRes.json();
    const parsedTabs: SheetTabMeta[] = (metaJson.sheets ?? [])
      .map((s: any) => ({
        title: String(s?.properties?.title ?? ''),
        rowCount: Math.max(1, Math.min(Number(s?.properties?.gridProperties?.rowCount) || 250, 350)),
        colCount: Math.max(1, Math.min(Number(s?.properties?.gridProperties?.columnCount) || 61, 78)),
      }))
      .filter((t: SheetTabMeta) => t.title.length > 0);

    tabs = parsedTabs;
    tabMetaCache.set(sheetId, { tabs: parsedTabs, expiresAt: Date.now() + TAB_META_CACHE_TTL_MS });
  }

  const activeTabs = (tabs ?? []).filter((t) => isTabRelevantForSemester(t.title, semesterNumber));
  if (activeTabs.length === 0) return null;

  const query = new URLSearchParams({
    majorDimension: 'ROWS',
    valueRenderOption: 'UNFORMATTED_VALUE',
    dateTimeRenderOption: 'SERIAL_NUMBER',
  });
  for (const tab of activeTabs) {
    const endCol = colIndexToA1(tab.colCount - 1);
    const escapedTitle = tab.title.replace(/'/g, "''");
    query.append('ranges', `'${escapedTitle}'!A1:${endCol}${tab.rowCount}`);
  }

  const batchRes = await fetchWithRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values:batchGet?${query.toString()}`,
    { headers: { Authorization: `Bearer ${token}` } },
    2,
    12_000
  );

  if (!batchRes.ok) {
    warnThrottled(`batch_${sheetId}`, 'fingerprint_batchget_failed', {
      sheetId,
      semesterNumber,
      status: batchRes.status,
    });
    return null;
  }

  const batchJson: any = await batchRes.json();
  const payload = (batchJson.valueRanges ?? []).map((vr: any) => ({
    range: vr.range ?? '',
    values: vr.values ?? [],
  }));

  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export async function syncFromGoogleSheet(
  sheetUrl: string = DEFAULT_GOOGLE_SHEET_URL,
  actorId?: string,
  actorRole: string = 'HOD',
  options?: SyncOptions
): Promise<SyncOutcome> {
  await initDb();
  const sheetId = extractGoogleSheetId(sheetUrl);
  if (!sheetId) throw new Error('Invalid Google Sheets URL');

  const existing = inFlightSyncBySheetId.get(sheetId);
  if (existing) {
    if (!options?.forceFreshAfterInFlight) {
      return existing;
    }
    await existing.catch(() => undefined);
  }

  const runPromise = runSyncFromGoogleSheet(sheetUrl, sheetId, actorId, actorRole, options);
  inFlightSyncBySheetId.set(sheetId, runPromise);
  try {
    return await runPromise;
  } finally {
    if (inFlightSyncBySheetId.get(sheetId) === runPromise) {
      inFlightSyncBySheetId.delete(sheetId);
    }
  }
}

async function runSyncFromGoogleSheet(
  sheetUrl: string,
  sheetId: string,
  actorId?: string,
  actorRole: string = 'HOD',
  options?: SyncOptions
): Promise<SyncOutcome> {
  const buffer = await fetchGoogleSheetBuffer(sheetUrl);
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: false });

  // Detect semester cleanly from sheet tabs (Sem 7 AD_7xx vs Sem 5 AD_5xx)
  const sem7Sheets = wb.SheetNames.filter((name) => /^AD[_-]?7\d\d/i.test(name.replace(/\s+/g, '')));
  const sem5Sheets = wb.SheetNames.filter((name) => /^AD[_-]?5\d\d/i.test(name.replace(/\s+/g, '')));

  const isSem7 = sem7Sheets.length > 0;
  const semesterNumber = isSem7 ? 7 : 5;
  const candidateSheetNames = isSem7 ? sem7Sheets : sem5Sheets;

  if (candidateSheetNames.length === 0) {
    throw new Error('No 5th or 7th semester subject sheets (AD_5xx / AD_7xx) found in the Google Sheet.');
  }

  // 1. Fetch active session, target semester, subjects, and scoped student roster from DB
  const { rows: sessionRows } = await db.query(
    `SELECT id, session_name FROM academic_sessions WHERE is_active = TRUE LIMIT 1`
  );
  const activeSessionId = sessionRows[0]?.id;
  if (!activeSessionId) throw new Error('No active academic session found in database');

  const { rows: semRows } = await db.query(
    `SELECT id FROM semesters WHERE semester_number = $1 LIMIT 1`,
    [semesterNumber]
  );
  const targetSemesterId = semRows[0]?.id;
  if (!targetSemesterId) throw new Error(`Semester ${semesterNumber} not found in database`);

  const { rows: deptRows } = await db.query(`SELECT id FROM departments LIMIT 1`);
  const deptId = deptRows[0]?.id ?? null;

  const { rows: dbSubjects } = await db.query(
    `SELECT id, code, name FROM subjects WHERE session_id = $1 AND semester_id = $2`,
    [activeSessionId, targetSemesterId]
  );
  const subjectMap = new Map<string, { id: string; code: string; name: string }>();
  for (const s of dbSubjects) {
    subjectMap.set(s.code.toUpperCase(), s);
  }

  const { rows: dbStudents } = await db.query(
    `SELECT id, enrollment_number, section_id FROM students WHERE session_id = $1 AND semester_id = $2 AND status = 'ACTIVE'`,
    [activeSessionId, targetSemesterId]
  );
  const studentMap = new Map<string, { id: string; sectionId: string }>();
  for (const st of dbStudents) {
    studentMap.set(st.enrollment_number.toUpperCase().trim(), { id: st.id, sectionId: st.section_id });
  }

  const touchedStudents = new Set<string>();
  const subjectSummaries: SyncOutcome['subjectSummaries'] = [];
  const majorProjectSubmitByEnroll = new Map<string, string>();

  for (const sheetName of candidateSheetNames) {
    const sheet = wb.Sheets[sheetName];
    const rows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true });

    // Derive normalized subject code (e.g. AD_503AD_505 -> AD503, AD_702704 -> AD702, AD_703AD_705 -> AD703)
    let cleanCode = sheetName.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (cleanCode.startsWith('AD503')) cleanCode = 'AD503';
    else if (cleanCode.startsWith('AD702')) cleanCode = 'AD702';
    else if (cleanCode.startsWith('AD703')) cleanCode = 'AD703';
    if (!cleanCode.startsWith('AD')) cleanCode = 'AD' + cleanCode;

    // Ensure subject exists in DB for this session & semester
    const foundSubject = subjectMap.get(cleanCode);
    let resolvedSubject: { id: string; code: string; name: string };
    if (foundSubject) {
      resolvedSubject = foundSubject;
    } else {
      log.info('google-sync', 'creating_dynamic_subject', { cleanCode, sheetName, semesterNumber });
      const newSubId = crypto.randomUUID();
      const subTitle = (rows[0] && rows[0][0] && typeof rows[0][0] === 'string' && rows[0][0].length > 3)
        ? rows[0][0].replace(/^Subject Name with code\s*[-:]?\s*/i, '').trim()
        : `${cleanCode} Subject`;

      const { rows: insertedSub } = await db.query(
        `INSERT INTO subjects (id, code, name, department_id, session_id, semester_id, credits)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (code, session_id) DO UPDATE SET name = EXCLUDED.name
         RETURNING id, code, name`,
        [newSubId, cleanCode, subTitle, deptId, activeSessionId, targetSemesterId, cleanCode === 'AD506' ? 2 : 4]
      );
      const created = insertedSub[0];
      if (!created) throw new Error(`Failed to upsert subject ${cleanCode}`);
      resolvedSubject = created;
      subjectMap.set(cleanCode, resolvedSubject);
    }
    const subject = resolvedSubject;

    // Locate header row containing 'Enrollment No'
    let headerRowIndex = -1;
    for (let r = 0; r < Math.min(rows.length, 15); r++) {
      if ((rows[r] || []).some((cell) => normalize(cell).startsWith('enrollment'))) {
        headerRowIndex = r;
        break;
      }
    }
    if (headerRowIndex === -1) continue;

    const header = rows[headerRowIndex] || [];
    const prevHeader = rows[headerRowIndex - 1] || [];

    const enrollmentCol = header.findIndex((h) => normalize(h).startsWith('enrollment'));
    if (enrollmentCol === -1) continue;

    const sNoCol = header.findIndex((h) => normalize(h) === 's no');
    const sectionCol = header.findIndex((h) => normalize(h).includes('online') || normalize(h).includes('offline'));
    const finalSubmitCol = header.findIndex((h) => normalize(h).includes('final submit'));

    // MST Columns
    const mst1StatusCol = header.findIndex((h, idx) => idx < 6 && normalize(h).includes('present'));
    const co1Col = header.findIndex((h) => normalize(h) === 'co1');
    const co2Col = header.findIndex((h) => normalize(h) === 'co2');
    const total28Col = header.findIndex((h) => normalize(h) === 'total 28');

    const mst2StatusCol = header.findIndex((h, idx) => idx > 7 && idx < 10 && normalize(h).includes('present'));
    const co3Col = header.findIndex((h) => normalize(h) === 'co3');
    const co4Col = header.findIndex((h) => normalize(h) === 'co4');
    const co5Col = header.findIndex((h) => normalize(h) === 'co5');
    const total42Col = header.findIndex((h) => normalize(h) === 'total 42');

    const total70Col = header.findIndex((h) => normalize(h) === 'total 70');
    const scaled20Col = header.findIndex((h) => normalize(h) === '20');

    // Attendance Columns
    const attThCol = prevHeader.findIndex((h) => normalize(h).includes('att % th'));
    const attPrCol = prevHeader.findIndex((h) => normalize(h).includes('att % pr'));
    let attCombCol = prevHeader.findIndex((h) => normalize(h) === 'att %');
    if (attCombCol === -1) attCombCol = attPrCol;
    const attMarksCol = prevHeader.findIndex((h) => normalize(h).includes('attendance mark'));

    // Ignore all POD sections (POD Assignment Record, POD Lab Record)
    const podAsgStartCol = prevHeader.findIndex((h) => normalize(h).includes('pod assignment'));
    const podLabStartCol = prevHeader.findIndex((h) => normalize(h).includes('pod lab'));

    // Assignment Columns: A1(20)..A5(20) — stop strictly before POD Assignment Record
    const assignmentCols: number[] = [];
    const asgLimit = podAsgStartCol !== -1 ? podAsgStartCol : header.length;
    for (let c = 0; c < asgLimit; c++) {
      const normH = normalize(header[c]);
      const m = /^a(\d+)(?:\s*(?:20|10|\b))/i.exec(normH) || /^assignment\s*(\d+)/i.exec(normH);
      if (m && Number(m[1]) >= 1 && Number(m[1]) <= 5 && assignmentCols[Number(m[1]) - 1] === undefined) {
        assignmentCols[Number(m[1]) - 1] = c;
      }
    }
    const hasAssignments = assignmentCols.some((c) => c !== undefined);
    const asgTotalCol = hasAssignments && assignmentCols[4] !== undefined ? assignmentCols[4] + 1 : -1;

    // Lab Columns: Regular Lab_1(10)..Lab_10(10) — stop strictly before POD Lab Record
    const labCols: number[] = [];
    const labLimit = podLabStartCol !== -1 ? podLabStartCol : header.length;
    for (let c = 0; c < labLimit; c++) {
      const m = /^lab (\d+) 10/i.exec(normalize(header[c]));
      if (m && Number(m[1]) <= 10 && labCols[Number(m[1]) - 1] === undefined) {
        labCols[Number(m[1]) - 1] = c;
      }
    }
    const hasLabs = labCols.some((c) => c !== undefined);
    const labTotalCol = hasLabs && labCols[9] !== undefined ? labCols[9] + 1 : -1;

    // Internal Viva (10)
    let internalVivaCol = -1;
    for (let r = 0; r <= headerRowIndex; r++) {
      const idx = (rows[r] || []).findIndex((cell: any) => normalize(cell).includes('internal viva'));
      if (idx !== -1) { internalVivaCol = idx; break; }
    }
    const hasViva = internalVivaCol !== -1;

    // Additional Assessment: UNIT1(10)..UNIT5(10)
    const unitCols: number[] = [];
    for (let c = 0; c < header.length; c++) {
      const m = /^unit\s*(\d+)/i.exec(normalize(header[c]));
      if (m && Number(m[1]) <= 5) {
        unitCols[Number(m[1]) - 1] = c;
      }
    }
    const hasUnits = unitCols.some((c) => c !== undefined);
    const unitTotalCol = hasUnits && unitCols[unitCols.length - 1] !== undefined ? unitCols[unitCols.length - 1] + 1 : -1;

    const hasMst = co1Col !== -1 || scaled20Col !== -1;
    const hasTheoryAtt = attThCol !== -1;
    const hasPracticalAtt = attPrCol !== -1;
    const isCompactProjectSheet = finalSubmitCol !== -1 && co1Col === -1 && scaled20Col === -1;

    const ssrBatch = {
      st: [] as string[],
      sub: [] as string[],
      att: [] as (number | null)[],
      mst: [] as (number | null)[],
      data: [] as string[],
    };
    const mstBatch = {
      st: [] as string[],
      sub: [] as string[],
      ex: [] as string[],
      marks: [] as number[],
      max: [] as number[],
    };
    const asgBatch = {
      st: [] as string[],
      sub: [] as string[],
      name: [] as string[],
      marks: [] as number[],
      stat: [] as string[],
    };
    const sheetStudentIds: string[] = [];
    const attValues: number[] = [];

    for (let r = headerRowIndex + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const rawCell = String(row[enrollmentCol] ?? '').trim().toUpperCase();
      const rawEnrollMatch = rawCell.match(/0187[A-Z]{2}[A-Z0-9]{6}/);
      const rawEnroll = rawEnrollMatch ? rawEnrollMatch[0] : '';
      if (!rawEnroll) continue;

      const student = studentMap.get(rawEnroll);
      if (!student) continue;

      sheetStudentIds.push(student.id);
      touchedStudents.add(student.id);

      if (isCompactProjectSheet) {
        const attPaRaw = sectionCol !== -1 ? String(row[sectionCol] ?? '').trim().toUpperCase() : '';
        const attPaVal = attPaRaw === 'P' || attPaRaw === 'A' ? attPaRaw : (attPaRaw || null);
        const finalSubmitVal = finalSubmitCol !== -1 ? String(row[finalSubmitCol] ?? '').trim() : '';
        if (finalSubmitVal) majorProjectSubmitByEnroll.set(rawEnroll, finalSubmitVal);
        const projSheetData = {
          s_no: sNoCol !== -1 ? toNumber(row[sNoCol]) : null,
          section: attPaVal,
          attendance_pa: attPaVal,
          is_major_project: true,
          final_submit: finalSubmitVal || null,
        };
        ssrBatch.st.push(student.id);
        ssrBatch.sub.push(subject.id);
        ssrBatch.att.push(null);
        ssrBatch.mst.push(null);
        ssrBatch.data.push(JSON.stringify(projSheetData));
        continue;
      }

      const co1Val = co1Col !== -1 ? toNumber(row[co1Col]) : null;
      const co2Val = co2Col !== -1 ? toNumber(row[co2Col]) : null;
      const co3Val = co3Col !== -1 ? toNumber(row[co3Col]) : null;
      const co4Val = co4Col !== -1 ? toNumber(row[co4Col]) : null;
      const co5Val = co5Col !== -1 ? toNumber(row[co5Col]) : null;
      let rawTot28 = hasMst && total28Col !== -1 ? toNumber(row[total28Col]) : null;
      if (hasMst && rawTot28 === null && (co1Val !== null || co2Val !== null)) {
        rawTot28 = Math.round(((co1Val ?? 0) + (co2Val ?? 0)) * 100) / 100;
      }
      let rawTot42 = hasMst && total42Col !== -1 ? toNumber(row[total42Col]) : null;
      if (hasMst && rawTot42 === null && (co3Val !== null || co4Val !== null || co5Val !== null)) {
        rawTot42 = Math.round(((co3Val ?? 0) + (co4Val ?? 0) + (co5Val ?? 0)) * 100) / 100;
      }
      const rawTot70 = hasMst && total70Col !== -1 ? toNumber(row[total70Col]) : null;
      let rawScaled20 = hasMst && scaled20Col !== -1 ? toNumber(row[scaled20Col]) : null;

      if (hasMst && rawScaled20 === null && rawTot70 !== null) {
        rawScaled20 = Math.round((rawTot70 / 70) * 20 * 100) / 100;
      }

      const attTh = hasTheoryAtt && attThCol !== -1 ? toNumber(row[attThCol]) : null;
      const attPr = hasPracticalAtt && attPrCol !== -1 ? toNumber(row[attPrCol]) : null;
      const attComb = hasTheoryAtt ? (attCombCol !== -1 ? toNumber(row[attCombCol]) : null) : attPr;
      const attMarks = attMarksCol !== -1 ? toNumber(row[attMarksCol]) : null;
      const effectiveAtt = attComb ?? attPr ?? attTh;
      if (effectiveAtt !== null) attValues.push(effectiveAtt);

      const studentAsgs: Array<{ name: string; marks: number | null; max: number }> = [];
      let completedAsgs = 0;
      if (hasAssignments) {
        for (let a = 0; a < 5; a++) {
          const asgCol = assignmentCols[a];
          const asgScore = asgCol !== undefined && row[asgCol] !== null && row[asgCol] !== undefined
            ? toNumber(row[asgCol])
            : null;
          if (asgScore !== null && asgScore > 0) completedAsgs++;
          studentAsgs.push({ name: `A${a + 1}`, marks: asgScore, max: 20 });

          asgBatch.st.push(student.id);
          asgBatch.sub.push(subject.id);
          asgBatch.name.push(`Assignment ${a + 1}`);
          asgBatch.marks.push(asgScore ?? 0);
          asgBatch.stat.push((asgScore !== null && asgScore > 0) ? 'COMPLETED' : 'PENDING');
        }
      }
      const rawAsgTotal = hasAssignments && asgTotalCol !== -1 ? toNumber(row[asgTotalCol]) : null;

      const studentLabs: Array<{ name: string; marks: number | null; max: number }> = [];
      let completedLabs = 0;
      if (hasLabs) {
        for (let l = 0; l < 10; l++) {
          const lCol = labCols[l];
          const lScore = lCol !== undefined && row[lCol] !== null && row[lCol] !== undefined
            ? toNumber(row[lCol])
            : null;
          if (lScore !== null && lScore > 0) completedLabs++;
          studentLabs.push({ name: `Lab_${l + 1}`, marks: lScore, max: 10 });
        }
      }
      const rawLabTotal = hasLabs && labTotalCol !== -1 ? toNumber(row[labTotalCol]) : null;

      const rawInternalViva = hasViva && internalVivaCol !== -1 ? toNumber(row[internalVivaCol]) : null;

      const studentUnits: Array<{ name: string; marks: number | null; max: number }> = [];
      if (hasUnits) {
        for (let u = 0; u < 5; u++) {
          const uCol = unitCols[u];
          const uScore = uCol !== undefined && row[uCol] !== null && row[uCol] !== undefined
            ? toNumber(row[uCol])
            : null;
          studentUnits.push({ name: `UNIT ${u + 1}`, marks: uScore, max: 10 });
        }
      }
      const rawUnitTotal = hasUnits && unitTotalCol !== -1 ? toNumber(row[unitTotalCol]) : null;

      const mst1Present = mst1StatusCol !== -1 ? String(row[mst1StatusCol] ?? '').trim() : '';
      const mst2Present = mst2StatusCol !== -1 ? String(row[mst2StatusCol] ?? '').trim() : '';
      const mst1HasMarks = hasMst && (
        co1Val !== null || co2Val !== null || (rawTot28 !== null && rawTot28 > 0) || Boolean(mst1Present)
      );
      const mst2HasMarks = hasMst && (
        co3Val !== null || co4Val !== null || co5Val !== null || (rawTot42 !== null && rawTot42 > 0) || Boolean(mst2Present)
      );

      const sheetData = {
        s_no: sNoCol !== -1 ? toNumber(row[sNoCol]) : null,
        section: sectionCol !== -1 ? String(row[sectionCol] ?? '').trim() : null,
        has_mst: hasMst,
        has_theory_att: hasTheoryAtt,
        has_practical_att: hasPracticalAtt,
        has_assignments: hasAssignments,
        has_labs: hasLabs,
        has_viva: hasViva,
        has_units: hasUnits,
        mst_1: hasMst
          ? {
              present: mst1Present,
              co1: co1Col !== -1 ? toNumber(row[co1Col]) : null,
              co2: co2Col !== -1 ? toNumber(row[co2Col]) : null,
              total_28: rawTot28,
              has_marks: mst1HasMarks,
              max: 28,
            }
          : null,
        mst_2: hasMst
          ? {
              present: mst2Present,
              co3: co3Col !== -1 ? toNumber(row[co3Col]) : null,
              co4: co4Col !== -1 ? toNumber(row[co4Col]) : null,
              co5: co5Col !== -1 ? toNumber(row[co5Col]) : null,
              total_42: rawTot42,
              has_marks: mst2HasMarks,
              max: 42,
            }
          : null,
        mst_total_70: rawTot70,
        mst_scaled_20: rawScaled20,
        attendance: {
          th_pct: attTh,
          pr_pct: attPr,
          combined_pct: attComb,
          marks_10: attMarks,
        },
        assignments: studentAsgs,
        assignments_completed: hasAssignments ? completedAsgs : null,
        assignments_total: rawAsgTotal,
        lab_records: studentLabs,
        lab_completed: hasLabs ? completedLabs : null,
        lab_total: rawLabTotal,
        internal_viva: rawInternalViva,
        additional_assessment: hasUnits
          ? {
              units: studentUnits,
              total: rawUnitTotal,
            }
          : null,
      };

      ssrBatch.st.push(student.id);
      ssrBatch.sub.push(subject.id);
      ssrBatch.att.push(effectiveAtt);
      ssrBatch.mst.push(rawScaled20);
      ssrBatch.data.push(JSON.stringify(sheetData));

      if (rawTot28 !== null && (!isSem7 || rawTot28 > 0 || mst1HasMarks)) {
        mstBatch.st.push(student.id);
        mstBatch.sub.push(subject.id);
        mstBatch.ex.push('MST 1');
        mstBatch.marks.push(rawTot28);
        mstBatch.max.push(28);
      }
      if (rawTot42 !== null && (rawTot42 > 0 || (isSem7 && mst2HasMarks))) {
        mstBatch.st.push(student.id);
        mstBatch.sub.push(subject.id);
        mstBatch.ex.push('MST 2');
        mstBatch.marks.push(rawTot42);
        mstBatch.max.push(42);
      }
      if (rawScaled20 !== null) {
        mstBatch.st.push(student.id);
        mstBatch.sub.push(subject.id);
        mstBatch.ex.push('MST (Scaled)');
        mstBatch.marks.push(rawScaled20);
        mstBatch.max.push(20);
      }
    }

    if (ssrBatch.st.length > 0) {
      await db.query(
        `INSERT INTO student_subject_records (id, student_id, subject_id, attendance_pct, mst_best_marks, sheet_data, attendance_total, attendance_present, updated_at)
         SELECT gen_random_uuid(), s, sub, att, mst, data::jsonb, NULL, NULL, now()
         FROM UNNEST($1::uuid[], $2::uuid[], $3::numeric[], $4::numeric[], $5::text[]) AS t(s, sub, att, mst, data)
         ON CONFLICT (student_id, subject_id) DO UPDATE SET
           attendance_pct = EXCLUDED.attendance_pct,
           mst_best_marks = EXCLUDED.mst_best_marks,
           sheet_data = EXCLUDED.sheet_data,
           attendance_total = NULL,
           attendance_present = NULL,
           updated_at = now()`,
        [ssrBatch.st, ssrBatch.sub, ssrBatch.att, ssrBatch.mst, ssrBatch.data]
      );
    }

    if (!hasMst) {
      await db.query(`DELETE FROM mst_records WHERE subject_id = $1`, [subject.id]);
    } else {
      // Sem 7: clear stale MST records (e.g. unheld MST 2) before inserting exact sheet values
      if (isSem7 && sheetStudentIds.length > 0) {
        await db.query(
          `DELETE FROM mst_records WHERE subject_id = $1 AND student_id = ANY($2::uuid[])`,
          [subject.id, sheetStudentIds]
        );
      }
      if (mstBatch.st.length > 0) {
        await db.query(
          `INSERT INTO mst_records (id, student_id, subject_id, exam_name, marks_obtained, max_marks)
           SELECT gen_random_uuid(), s, sub, ex, m, mx
           FROM UNNEST($1::uuid[], $2::uuid[], $3::text[], $4::numeric[], $5::numeric[]) AS t(s, sub, ex, m, mx)
           ON CONFLICT (student_id, subject_id, exam_name) DO UPDATE SET
             marks_obtained = EXCLUDED.marks_obtained`,
          [mstBatch.st, mstBatch.sub, mstBatch.ex, mstBatch.marks, mstBatch.max]
        );
      }
    }

    if (!hasAssignments) {
      await db.query(`DELETE FROM assignment_records WHERE subject_id = $1`, [subject.id]);
    } else if (asgBatch.st.length > 0) {
      await db.query(
        `INSERT INTO assignment_records (id, student_id, subject_id, assignment_name, marks_obtained, status)
         SELECT gen_random_uuid(), s, sub, nm, m, stat
         FROM UNNEST($1::uuid[], $2::uuid[], $3::text[], $4::numeric[], $5::text[]) AS t(s, sub, nm, m, stat)
         ON CONFLICT (student_id, subject_id, assignment_name) DO UPDATE SET
           marks_obtained = EXCLUDED.marks_obtained,
           status = EXCLUDED.status`,
        [asgBatch.st, asgBatch.sub, asgBatch.name, asgBatch.marks, asgBatch.stat]
      );
    }

    const CHUNK_SIZE = 6;
    for (let i = 0; i < sheetStudentIds.length; i += CHUNK_SIZE) {
      const chunk = sheetStudentIds.slice(i, i + CHUNK_SIZE);
      await Promise.all(chunk.map((sid) => calculateStudentSubjectEligibility(sid, subject.id)));
    }

    const { rows: eligCounts } = await db.query(
      `SELECT status, count(*)::int as count
       FROM eligibility_results
       WHERE subject_id = $1
       GROUP BY status`,
      [subject.id]
    );

    let eligibleCount = 0;
    let notEligibleCount = 0;
    for (const ec of eligCounts) {
      if (ec.status === 'ELIGIBLE') eligibleCount = ec.count;
      else if (ec.status === 'NOT_ELIGIBLE') notEligibleCount = ec.count;
    }

    const avgAttendance = attValues.length > 0
      ? Math.round((attValues.reduce((a, b) => a + b, 0) / attValues.length) * 10) / 10
      : null;

    subjectSummaries.push({
      code: cleanCode,
      sheetName,
      studentsFound: sheetStudentIds.length,
      eligibleCount,
      notEligibleCount,
      avgAttendance,
    });
  }

  // Sync interconnected TG & PUA tabs from the workbook (Sem 7 vs Sem 5)
  let tgRecordsUpdated = 0;
  if (isSem7) {
    tgRecordsUpdated = await syncSem7TgWorkbookData(wb, activeSessionId, studentMap, majorProjectSubmitByEnroll, actorId);
  } else {
    tgRecordsUpdated = await syncSem5TgAndPuaWorkbookData(wb, activeSessionId, studentMap, majorProjectSubmitByEnroll, actorId);
  }

  // Reconcile any HOD-approved students whose sheet "HOD Approvals" cell is still empty (Sem 5 only; Sem 7 writes live on HOD Approve)
  if (semesterNumber !== 7) try {
    const { rows: missingApprovalRows } = await db.query(
      `SELECT st.enrollment_number
         FROM hod_approvals ha
         JOIN students st ON st.id = ha.student_id AND st.session_id = ha.session_id
         JOIN semesters sem ON sem.id = st.semester_id
         LEFT JOIN tg_student_records tg ON tg.student_id = st.id AND tg.session_id = ha.session_id
        WHERE ha.session_id = $1
          AND sem.semester_number = $2
          AND ha.hod_stage IN ('APPROVED', 'FORM_FORWARDED', 'CERTIFICATE_ISSUED')
          AND COALESCE(NULLIF(trim(tg.sheet_data->>'hod_approvals_raw'), ''), '') = ''`,
      [activeSessionId, semesterNumber]
    );
    if (missingApprovalRows.length > 0) {
      await writeBulkHodApprovalsToGoogleSheet(
        missingApprovalRows.map((r: any) => ({ enrollmentNumber: String(r.enrollment_number), semesterNumber })),
        'Approved'
      );
    }
  } catch (reconcileErr) {
    log.warn('google-sync', 'hod_backfill_non_blocking_error', { err: String(reconcileErr) });
  }

  // Ensure write-back caches reflect latest synced tabs/rows
  invalidateWriteBackCaches();

  // Compute deterministic sheet fingerprint using exact grid bounds so subsequent Refresh / 2m watcher stays accurate
  const existingMeta = tabMetaCache.get(sheetId);
  if (existingMeta && existingMeta.tabs.length !== wb.SheetNames.length) {
    tabMetaCache.delete(sheetId);
  }

  const sheetHash = options?.precomputedHash !== undefined
    ? options.precomputedHash
    : await getLiveSheetFingerprint(sheetId, semesterNumber).catch(() => null);

  // 3. Record Audit Log & Save Sync State atomically in system_settings (preserving other semester's fields)
  const nowIso = new Date().toISOString();
  const patch: Record<string, unknown> = isSem7
    ? {
        sem7Url: sheetUrl,
        sem7LastSyncedAt: nowIso,
        sem7SheetsCount: candidateSheetNames.length,
        sem7StudentsCount: touchedStudents.size,
        sem7TgRecordsUpdated: tgRecordsUpdated,
        sem7Subjects: subjectSummaries.map((s) => s.code),
        lastSyncedAt: nowIso,
        ...(sheetHash ? { sem7SheetHash: sheetHash } : {}),
        ...(actorRole === 'AUTO_SYNC' ? { lastAutoSyncAt: nowIso } : {}),
      }
    : {
        url: sheetUrl,
        sem5LastSyncedAt: nowIso,
        lastSyncedAt: nowIso,
        sheetsCount: candidateSheetNames.length,
        studentsCount: touchedStudents.size,
        subjects: subjectSummaries.map((s) => s.code),
        ...(sheetHash ? { sem5SheetHash: sheetHash } : {}),
        ...(actorRole === 'AUTO_SYNC' ? { lastAutoSyncAt: nowIso } : {}),
      };

  await patchGoogleSyncState(patch, actorId);
  lastCheckBySem.set(semesterNumber, { checkedAt: Date.now(), hash: sheetHash ?? null });

  const validActorId = actorId && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(actorId) ? actorId : null;
  if (validActorId || actorRole === 'CRON_5PM' || actorRole === 'AUTO_SYNC' || actorRole === 'SYSTEM') {
    const auditAction =
      actorRole === 'CRON_5PM'
        ? 'GOOGLE_SYNC_CRON'
        : actorRole === 'AUTO_SYNC'
          ? 'GOOGLE_SYNC_AUTO'
          : 'EXCEL_SYNC';

    await writeAudit({
      actorId: validActorId,
      actorRole,
      action: auditAction,
      entityType: 'google_sheets_live_sync',
      entityId: sheetId,
      newValue: {
        semesterNumber,
        url: sheetUrl,
        sheets: candidateSheetNames,
        students: touchedStudents.size,
        tgRecordsUpdated,
        sheetHash: sheetHash ? sheetHash.slice(0, 12) : null,
      },
    });
  }

  invalidateWriteBackCaches();

  log.info('google-sync', 'sync_completed', {
    semesterNumber,
    actorRole,
    sheetsCount: candidateSheetNames.length,
    studentsCount: touchedStudents.size,
    tgRecordsUpdated,
  });

  return {
    success: true,
    semesterNumber,
    sheetId,
    sourceUrl: sheetUrl,
    timestamp: nowIso,
    sheetsProcessed: candidateSheetNames.length,
    studentsUpdated: touchedStudents.size,
    tgRecordsUpdated,
    subjectSummaries,
  };
}

/**
 * Fast, coalesced change detector + conditional sync for dashboards & 2-min auto watcher.
 * Checks Google Sheets `values:batchGet` SHA-256 fingerprint (~500ms); skips DB writes if unchanged.
 */
export async function syncIfSheetChanged(
  semesterNumber: number,
  opts?: { cooldownMs?: number; reason?: string; forceHashCheck?: boolean }
): Promise<SmartSyncResult> {
  const t0 = Date.now();
  const inFlight = inFlightCheckBySem.get(semesterNumber);
  if (inFlight) {
    const res = await inFlight;
    return { ...res, durationMs: Date.now() - t0 };
  }

  const runPromise = (async (): Promise<SmartSyncResult> => {
    try {
      const cooldownMs = opts?.cooldownMs ?? 30_000;
      const mem = lastCheckBySem.get(semesterNumber);
      if (!opts?.forceHashCheck && mem && Date.now() - mem.checkedAt < cooldownMs) {
        return {
          semesterNumber,
          checked: false,
          changed: false,
          synced: false,
          skippedReason: 'cooldown',
          hash: mem.hash,
          durationMs: Date.now() - t0,
        };
      }

      await initDb();
      const { rows } = await db.query(`SELECT value FROM system_settings WHERE key = 'google_sheet_sync_state'`);
      const cfg = (rows[0]?.value && typeof rows[0].value === 'object') ? rows[0].value : {};

      const sheetUrl = semesterNumber === 7
        ? String(cfg.sem7Url || DEFAULT_SEM7_GOOGLE_SHEET_URL)
        : String(cfg.url || DEFAULT_GOOGLE_SHEET_URL);
      const sheetId = extractGoogleSheetId(sheetUrl);
      if (!sheetId) {
        return {
          semesterNumber,
          checked: false,
          changed: false,
          synced: false,
          skippedReason: 'no_sheet_id',
          durationMs: Date.now() - t0,
        };
      }

      const existingSync = inFlightSyncBySheetId.get(sheetId);
      if (existingSync) {
        const outcome = await existingSync;
        return {
          semesterNumber,
          checked: true,
          changed: true,
          synced: true,
          skippedReason: 'in_flight_coalesced',
          hash: lastCheckBySem.get(semesterNumber)?.hash ?? null,
          outcome,
          durationMs: Date.now() - t0,
        };
      }

      const storedHash = semesterNumber === 7
        ? (cfg.sem7SheetHash ? String(cfg.sem7SheetHash) : null)
        : (cfg.sem5SheetHash ? String(cfg.sem5SheetHash) : null);

      const liveHash = await getLiveSheetFingerprint(sheetId, semesterNumber);
      lastCheckBySem.set(semesterNumber, { checkedAt: Date.now(), hash: liveHash ?? storedHash });

      if (!liveHash) {
        return {
          semesterNumber,
          checked: true,
          changed: false,
          synced: false,
          skippedReason: 'fingerprint_unavailable',
          hash: storedHash,
          durationMs: Date.now() - t0,
        };
      }

      if (storedHash && liveHash === storedHash) {
        return {
          semesterNumber,
          checked: true,
          changed: false,
          synced: false,
          skippedReason: 'unchanged',
          hash: liveHash,
          durationMs: Date.now() - t0,
        };
      }

      log.info('google-sync', 'sheet_change_detected_auto_sync', {
        semesterNumber,
        reason: opts?.reason ?? 'auto',
        hadPreviousHash: Boolean(storedHash),
      });

      const outcome = await syncFromGoogleSheet(sheetUrl, undefined, 'AUTO_SYNC', {
        precomputedHash: liveHash,
      });

      return {
        semesterNumber,
        checked: true,
        changed: true,
        synced: true,
        hash: liveHash,
        outcome,
        durationMs: Date.now() - t0,
      };
    } catch (err) {
      warnThrottled(`smart_sync_${semesterNumber}`, 'smart_sync_error', {
        semesterNumber,
        err: String(err),
      });
      return {
        semesterNumber,
        checked: false,
        changed: false,
        synced: false,
        skippedReason: 'fingerprint_unavailable',
        durationMs: Date.now() - t0,
      };
    }
  })();

  inFlightCheckBySem.set(semesterNumber, runPromise);
  try {
    return await runPromise;
  } finally {
    if (inFlightCheckBySem.get(semesterNumber) === runPromise) {
      inFlightCheckBySem.delete(semesterNumber);
    }
  }
}

/**
 * Keeps dashboard reads fast (<200ms) using Stale-While-Revalidate:
 * - Normal page loads trigger a non-blocking background change check (45s cooldown) and return Postgres data immediately.
 * - Explicit Refresh clicks (`?refresh=1`) await the live change check before responding.
 */
export async function syncSemestersOnRead(
  semesters: number[],
  isExplicitRefresh: boolean,
  reasonPrefix: string
): Promise<void> {
  const uniqueSems = Array.from(new Set(semesters.filter((s) => s === 5 || s === 7)));
  if (uniqueSems.length === 0) return;

  if (!isExplicitRefresh) {
    void (async () => {
      for (const semNum of uniqueSems) {
        try {
          await syncIfSheetChanged(semNum, { cooldownMs: 45_000, reason: `${reasonPrefix}_bg` });
        } catch {
          // Never break background sync on transient Google outage
        }
      }
    })();
    return;
  }

  for (const semNum of uniqueSems) {
    try {
      await syncIfSheetChanged(semNum, { cooldownMs: 5_000, reason: `${reasonPrefix}_refresh` });
    } catch {
      // Never break a dashboard read if Google Sheets API has a transient outage
    }
  }
}

function colIndexToA1(idx: number): string {
  let n = idx;
  let col = '';
  while (n >= 0) {
    col = String.fromCharCode((n % 26) + 65) + col;
    n = Math.floor(n / 26) - 1;
  }
  return col;
}

export interface HodSheetWriteOutcome {
  ok: boolean;
  reason?: string;
  message: string;
  sheetId?: string;
  tabName?: string;
  cell?: string;
}

const CONFIG_CACHE_TTL_MS = 30_000;
const WRITE_LAYOUT_CACHE_TTL_MS = 180_000;
const MAX_WRITE_LAYOUT_CACHE_ENTRIES = 20;

interface SyncConfigCacheEntry {
  url: string;
  sem7Url: string;
  expiresAt: number;
}

interface SheetWriteLayoutCacheEntry {
  tabName: string;
  headersByRow: string[][];
  enrollRows: Map<string, number>;
  expiresAt: number;
}

let syncConfigCache: SyncConfigCacheEntry | null = null;
const sheetWriteLayoutCache = new Map<string, SheetWriteLayoutCacheEntry>();

function invalidateWriteBackCaches(): void {
  syncConfigCache = null;
  sheetWriteLayoutCache.clear();
}

function setWriteLayoutCache(key: string, entry: SheetWriteLayoutCacheEntry): void {
  if (sheetWriteLayoutCache.size >= MAX_WRITE_LAYOUT_CACHE_ENTRIES && !sheetWriteLayoutCache.has(key)) {
    const oldestKey = sheetWriteLayoutCache.keys().next().value;
    if (oldestKey) sheetWriteLayoutCache.delete(oldestKey);
  }
  sheetWriteLayoutCache.set(key, entry);
}

async function getTargetSheetUrlCached(semesterNumber: number): Promise<string> {
  const now = Date.now();
  if (!syncConfigCache || syncConfigCache.expiresAt <= now) {
    await initDb();
    const { rows } = await db.query(
      `SELECT value FROM system_settings WHERE key = 'google_sheet_sync_state'`
    );
    const cfg = (rows[0]?.value && typeof rows[0].value === 'object') ? rows[0].value : {};
    syncConfigCache = {
      url: String(cfg.url || DEFAULT_GOOGLE_SHEET_URL),
      sem7Url: String(cfg.sem7Url || DEFAULT_SEM7_GOOGLE_SHEET_URL),
      expiresAt: now + CONFIG_CACHE_TTL_MS,
    };
  }
  return semesterNumber === 7 ? syncConfigCache.sem7Url : syncConfigCache.url;
}

function resolveColumnFromHeaders(
  headersByRow: string[][],
  columnMatcher: (normHeader: string) => boolean
): { headerIdx: number; targetColIdx: number } {
  for (let r = 0; r < headersByRow.length; r++) {
    const row = headersByRow[r] || [];
    const col = row.findIndex((normCell) => columnMatcher(normCell));
    if (col !== -1) {
      return { headerIdx: r, targetColIdx: col };
    }
  }
  return { headerIdx: -1, targetColIdx: -1 };
}

async function loadSheetWriteLayout(
  sheetId: string,
  semesterNumber: number,
  token: string,
  columnMatcher: (normHeader: string) => boolean
): Promise<
  | { ok: true; layout: SheetWriteLayoutCacheEntry }
  | { ok: false; outcome: HodSheetWriteOutcome }
> {
  // 1. Discover exact tab name via Google Sheets API v4
  const metaRes = await fetchWithRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties.title`,
    { headers: { Authorization: `Bearer ${token}` } }
  );

  if (!metaRes.ok) {
    const errText = await metaRes.text();
    if (metaRes.status === 400 && /office file|failed_precondition/i.test(errText)) {
      log.warn('google-sync', 'writeback_office_xlsx_blocked', { sheetId, semesterNumber });
      return {
        ok: false,
        outcome: {
          ok: false,
          reason: 'OFFICE_XLSX_NOT_NATIVE_GOOGLE_SHEET',
          sheetId,
          message: 'Google Sheet is still in .XLSX format. In Google Sheets use "File -> Save as Google Sheets" and grant Editor access to enable live write-back.',
        },
      };
    }
    if (metaRes.status === 403) {
      log.warn('google-sync', 'writeback_permission_denied', { sheetId, semesterNumber });
      return {
        ok: false,
        outcome: {
          ok: false,
          reason: 'PERMISSION_DENIED',
          sheetId,
          message: 'Service account needs Editor access on the Google Sheet for live write-back.',
        },
      };
    }
    log.warn('google-sync', 'writeback_meta_failed', { status: metaRes.status, errText });
    return {
      ok: false,
      outcome: {
        ok: false,
        reason: 'SHEETS_API_ERROR',
        sheetId,
        message: `Google Sheets API error (${metaRes.status}).`,
      },
    };
  }

  const metaJson: any = await metaRes.json();
  const titles: string[] = (metaJson.sheets ?? [])
    .map((s: any) => String(s?.properties?.title ?? ''))
    .filter(Boolean);

  let tabName = titles.find((t) => {
    const n = normalize(t);
    if (semesterNumber === 7) return n.includes('hod ma') || n === 'sheet15';
    return n === 'final' || n.includes('hod ma');
  });

  // Fallback for newly shared original sheets whose master tab uses a custom title
  if (!tabName && titles.length > 0) {
    const probeTabs = titles.slice(0, 15);
    const rangesQuery = probeTabs
      .map((t) => `ranges=${encodeURIComponent(`'${t.replace(/'/g, "''")}'!A1:Z8`)}`)
      .join('&');
    const batchRes = await fetchWithRetry(
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values:batchGet?${rangesQuery}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (batchRes.ok) {
      const batchJson: any = await batchRes.json();
      const valueRanges: any[] = batchJson.valueRanges ?? [];
      for (let i = 0; i < valueRanges.length; i++) {
        const rows: any[][] = valueRanges[i]?.values ?? [];
        const normRows = rows.map((r) => (r || []).map((c) => normalize(c)));
        const hasTargetCol = resolveColumnFromHeaders(normRows, columnMatcher).targetColIdx !== -1;
        const hasEnrollCol = resolveColumnFromHeaders(normRows, (h) => h.includes('enroll') || h.includes('roll')).targetColIdx !== -1;
        if (hasTargetCol && hasEnrollCol) {
          tabName = probeTabs[i];
          break;
        }
      }
    }
  }

  if (!tabName) {
    return {
      ok: false,
      outcome: {
        ok: false,
        reason: 'TAB_NOT_FOUND',
        sheetId,
        message: `Could not locate target master tab in Sem ${semesterNumber} spreadsheet.`,
      },
    };
  }

  // 2. Read tab values (up to 600 rows for large original sheets)
  const readRange = `'${tabName.replace(/'/g, "''")}'!A1:Z600`;
  const valRes = await fetchWithRetry(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(readRange)}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!valRes.ok) {
    const errText = await valRes.text();
    log.warn('google-sync', 'writeback_read_failed', { status: valRes.status, errText });
    return {
      ok: false,
      outcome: { ok: false, reason: 'READ_FAILED', sheetId, tabName, message: `Could not read ${tabName}.` },
    };
  }

  const valJson: any = await valRes.json();
  const values: any[][] = valJson.values ?? [];

  const headerLimit = Math.min(8, values.length);
  const headersByRow: string[][] = [];
  for (let r = 0; r < headerLimit; r++) {
    headersByRow.push((values[r] || []).map((cell) => normalize(cell)));
  }

  const enrollRows = new Map<string, number>();
  for (let r = 0; r < values.length; r++) {
    const enr = findEnrollmentInRow(values[r] || []);
    if (enr && !enrollRows.has(enr)) {
      enrollRows.set(enr, r + 1);
    }
  }

  const layout: SheetWriteLayoutCacheEntry = {
    tabName,
    headersByRow,
    enrollRows,
    expiresAt: Date.now() + WRITE_LAYOUT_CACHE_TTL_MS,
  };
  setWriteLayoutCache(`${sheetId}::${semesterNumber}`, layout);
  return { ok: true, layout };
}

/**
 * Generalized helper to write a student's cell value into a target column
 * on the semester's TG/HOD master tab (Sem 5: "final", Sem 7: "Hod Ma'am sheet" / "Sheet15").
 * Uses a bounded short-TTL layout cache so consecutive clicks perform a single HTTP PUT.
 * Non-blocking: never throws or breaks DB transactions on transient network/permission errors.
 */
async function writeStudentCellToGoogleSheet(opts: {
  enrollmentNumber: string;
  semesterNumber: number;
  columnMatcher: (normHeader: string) => boolean;
  columnLabel: string;
  value: string;
  logTag: string;
}): Promise<HodSheetWriteOutcome> {
  const targetEnroll = String(opts.enrollmentNumber || '').trim().toUpperCase();
  if (!targetEnroll) {
    return { ok: false, reason: 'INVALID_ENROLLMENT', message: 'Enrollment number missing.' };
  }

  try {
    const targetUrl = await getTargetSheetUrlCached(opts.semesterNumber);
    const sheetId = extractGoogleSheetId(targetUrl);
    if (!sheetId) {
      return { ok: false, reason: 'INVALID_URL', message: 'Connected Google Sheet URL is invalid.' };
    }

    const token = await getGoogleServiceAccountAccessToken(WRITE_SHEET_SCOPE);
    if (!token) {
      return {
        ok: false,
        reason: 'NO_CREDENTIALS',
        sheetId,
        message: 'Service account credentials unavailable for sheet write-back.',
      };
    }

    const cacheKey = `${sheetId}::${opts.semesterNumber}`;
    let layout = sheetWriteLayoutCache.get(cacheKey);
    const usedCachedLayout = Boolean(layout && layout.expiresAt > Date.now());
    if (!usedCachedLayout) {
      const loaded = await loadSheetWriteLayout(sheetId, opts.semesterNumber, token, opts.columnMatcher);
      if (!loaded.ok) return loaded.outcome;
      layout = loaded.layout;
    }

    let { targetColIdx } = resolveColumnFromHeaders(layout!.headersByRow, opts.columnMatcher);
    let studentRow1Based = layout!.enrollRows.get(targetEnroll) ?? -1;

    // If a cached layout didn't have the student row or column, refresh once before failing
    if (usedCachedLayout && (targetColIdx === -1 || studentRow1Based === -1)) {
      sheetWriteLayoutCache.delete(cacheKey);
      const reloaded = await loadSheetWriteLayout(sheetId, opts.semesterNumber, token, opts.columnMatcher);
      if (!reloaded.ok) return reloaded.outcome;
      layout = reloaded.layout;
      targetColIdx = resolveColumnFromHeaders(layout.headersByRow, opts.columnMatcher).targetColIdx;
      studentRow1Based = layout.enrollRows.get(targetEnroll) ?? -1;
    }

    const tabName = layout!.tabName;

    if (targetColIdx === -1) {
      return {
        ok: false,
        reason: 'COLUMN_NOT_FOUND',
        sheetId,
        tabName,
        message: `"${opts.columnLabel}" column not found on "${tabName}".`,
      };
    }

    if (studentRow1Based === -1) {
      return {
        ok: false,
        reason: 'STUDENT_NOT_IN_SHEET',
        sheetId,
        tabName,
        message: `Enrollment ${targetEnroll} not found on "${tabName}".`,
      };
    }

    // 3. Write cell value cleanly to exact A1 cell
    const colLetter = colIndexToA1(targetColIdx);
    const cellRef = `${colLetter}${studentRow1Based}`;
    const updateRange = `'${tabName.replace(/'/g, "''")}'!${cellRef}`;
    const putRes = await fetchWithRetry(
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(updateRange)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          range: updateRange,
          majorDimension: 'ROWS',
          values: [[opts.value]],
        }),
      }
    );

    if (!putRes.ok) {
      if (putRes.status === 400 || putRes.status === 404) {
        sheetWriteLayoutCache.delete(cacheKey);
      }
      const errText = await putRes.text();
      log.warn('google-sync', `${opts.logTag}_put_failed`, { status: putRes.status, errText, cellRef, tabName });
      return {
        ok: false,
        reason: putRes.status === 403 ? 'PERMISSION_DENIED' : 'WRITE_FAILED',
        sheetId,
        tabName,
        cell: cellRef,
        message: putRes.status === 403
          ? 'Service account lacks Editor permission to update the sheet.'
          : `Failed writing to ${tabName}!${cellRef} (${putRes.status}).`,
      };
    }

    log.info('google-sync', `${opts.logTag}_success`, {
      enrollment: targetEnroll,
      semesterNumber: opts.semesterNumber,
      sheetId,
      tabName,
      cell: cellRef,
      value: opts.value,
      cachedLayout: usedCachedLayout,
    });

    return {
      ok: true,
      sheetId,
      tabName,
      cell: cellRef,
      message: `Updated ${tabName}!${cellRef} = "${opts.value}"`,
    };
  } catch (err: any) {
    log.warn('google-sync', `${opts.logTag}_exception`, { enrollment: targetEnroll, err: String(err) });
    return {
      ok: false,
      reason: 'EXCEPTION',
      message: err?.message || 'Unexpected error during Google Sheet write-back.',
    };
  }
}

const HOD_APPROVAL_MATCHER = (n: string) =>
  n.includes('hod approval') || n.includes('hod sign') || n === 'hod';

/**
 * Writes HOD final approval ("Approved") directly into the live Google Sheet's
 * "HOD Approvals" column (Sem 5: "final" tab, Sem 7: "Hod Ma'am sheet" / "Sheet15").
 */
export async function writeHodApprovalToGoogleSheet(
  enrollmentNumber: string,
  semesterNumber: number,
  approvalText: string = 'Approved'
): Promise<HodSheetWriteOutcome> {
  return writeStudentCellToGoogleSheet({
    enrollmentNumber,
    semesterNumber,
    columnMatcher: HOD_APPROVAL_MATCHER,
    columnLabel: 'HOD Approvals',
    value: approvalText,
    logTag: 'hod_writeback',
  });
}

export interface BulkHodSheetWriteOutcome {
  ok: boolean;
  updatedCells: number;
  message: string;
  outcomes: Array<{
    semesterNumber: number;
    ok: boolean;
    tabName?: string;
    updatedCells: number;
    skippedEnrollments?: string[];
    reason?: string;
    message: string;
  }>;
}

/**
 * Batch-writes HOD "Approved" status for many students in a single Google Sheets
 * `values:batchUpdate` request per semester to avoid quota/timeout limits.
 */
export async function writeBulkHodApprovalsToGoogleSheet(
  entries: Array<{ enrollmentNumber: string; semesterNumber: number }>,
  approvalText: string = 'Approved'
): Promise<BulkHodSheetWriteOutcome> {
  if (!entries.length) {
    return { ok: true, updatedCells: 0, message: 'No sheet updates requested.', outcomes: [] };
  }

  const bySemester = new Map<number, string[]>();
  const seen = new Set<string>();
  for (const e of entries) {
    const enroll = String(e.enrollmentNumber || '').trim().toUpperCase();
    const sem = Number(e.semesterNumber || 5);
    if (!enroll) continue;
    const key = `${sem}::${enroll}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!bySemester.has(sem)) bySemester.set(sem, []);
    bySemester.get(sem)!.push(enroll);
  }

  const token = await getGoogleServiceAccountAccessToken(WRITE_SHEET_SCOPE);
  if (!token) {
    return {
      ok: false,
      updatedCells: 0,
      message: 'Service account credentials unavailable for sheet write-back.',
      outcomes: [],
    };
  }

  const outcomes: BulkHodSheetWriteOutcome['outcomes'] = [];
  let totalUpdatedCells = 0;

  for (const [semNum, enrollments] of bySemester.entries()) {
    try {
      const targetUrl = await getTargetSheetUrlCached(semNum);
      const sheetId = extractGoogleSheetId(targetUrl);
      if (!sheetId) {
        outcomes.push({
          semesterNumber: semNum,
          ok: false,
          updatedCells: 0,
          reason: 'INVALID_URL',
          message: `Connected Sem ${semNum} Google Sheet URL is invalid.`,
        });
        continue;
      }

      const cacheKey = `${sheetId}::${semNum}`;
      let layout = sheetWriteLayoutCache.get(cacheKey);
      const usedCache = Boolean(layout && layout.expiresAt > Date.now());
      if (!usedCache) {
        const loaded = await loadSheetWriteLayout(sheetId, semNum, token, HOD_APPROVAL_MATCHER);
        if (!loaded.ok) {
          outcomes.push({
            semesterNumber: semNum,
            ok: false,
            updatedCells: 0,
            reason: loaded.outcome.reason,
            message: loaded.outcome.message,
          });
          continue;
        }
        layout = loaded.layout;
      }

      let { targetColIdx } = resolveColumnFromHeaders(layout!.headersByRow, HOD_APPROVAL_MATCHER);
      const missingEnroll = enrollments.some((enr) => !layout!.enrollRows.has(enr));
      if (usedCache && (targetColIdx === -1 || missingEnroll)) {
        sheetWriteLayoutCache.delete(cacheKey);
        const reloaded = await loadSheetWriteLayout(sheetId, semNum, token, HOD_APPROVAL_MATCHER);
        if (!reloaded.ok) {
          outcomes.push({
            semesterNumber: semNum,
            ok: false,
            updatedCells: 0,
            reason: reloaded.outcome.reason,
            message: reloaded.outcome.message,
          });
          continue;
        }
        layout = reloaded.layout;
        targetColIdx = resolveColumnFromHeaders(layout.headersByRow, HOD_APPROVAL_MATCHER).targetColIdx;
      }

      const tabName = layout!.tabName;
      if (targetColIdx === -1) {
        outcomes.push({
          semesterNumber: semNum,
          ok: false,
          tabName,
          updatedCells: 0,
          reason: 'COLUMN_NOT_FOUND',
          message: `"HOD Approvals" column not found on "${tabName}".`,
        });
        continue;
      }

      const colLetter = colIndexToA1(targetColIdx);
      const escapedTab = tabName.replace(/'/g, "''");
      const data: Array<{ range: string; majorDimension: 'ROWS'; values: string[][] }> = [];
      const skippedEnrollments: string[] = [];

      for (const enroll of enrollments) {
        const row1 = layout!.enrollRows.get(enroll);
        if (!row1) {
          skippedEnrollments.push(enroll);
          continue;
        }
        data.push({
          range: `'${escapedTab}'!${colLetter}${row1}`,
          majorDimension: 'ROWS',
          values: [[approvalText]],
        });
      }

      if (data.length === 0) {
        outcomes.push({
          semesterNumber: semNum,
          ok: false,
          tabName,
          updatedCells: 0,
          skippedEnrollments,
          reason: 'STUDENT_NOT_IN_SHEET',
          message: `None of the ${enrollments.length} Sem ${semNum} enrollments matched rows on "${tabName}".`,
        });
        continue;
      }

      const batchRes = await fetchWithRetry(
        `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values:batchUpdate`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            valueInputOption: 'USER_ENTERED',
            data,
          }),
        }
      );

      if (!batchRes.ok) {
        if (batchRes.status === 400 || batchRes.status === 404) {
          sheetWriteLayoutCache.delete(cacheKey);
        }
        const errText = await batchRes.text();
        log.warn('google-sync', 'hod_bulk_writeback_failed', { status: batchRes.status, errText, tabName, semNum });
        outcomes.push({
          semesterNumber: semNum,
          ok: false,
          tabName,
          updatedCells: 0,
          reason: batchRes.status === 403 ? 'PERMISSION_DENIED' : 'WRITE_FAILED',
          message:
            batchRes.status === 403
              ? 'Service account lacks Editor permission to update the sheet.'
              : `Batch write failed on "${tabName}" (${batchRes.status}).`,
        });
        continue;
      }

      totalUpdatedCells += data.length;
      log.info('google-sync', 'hod_bulk_writeback_success', {
        semesterNumber: semNum,
        tabName,
        updatedCells: data.length,
        skippedCount: skippedEnrollments.length,
      });
      outcomes.push({
        semesterNumber: semNum,
        ok: true,
        tabName,
        updatedCells: data.length,
        ...(skippedEnrollments.length ? { skippedEnrollments } : {}),
        message: `Updated ${data.length} cell(s) in "${tabName}" (col ${colLetter}) = "${approvalText}"`,
      });
    } catch (err: any) {
      log.warn('google-sync', 'hod_bulk_writeback_exception', { semNum, err: String(err) });
      outcomes.push({
        semesterNumber: semNum,
        ok: false,
        updatedCells: 0,
        reason: 'EXCEPTION',
        message: err?.message || `Unexpected error writing Sem ${semNum} approvals.`,
      });
    }
  }

  const allOk = outcomes.length > 0 && outcomes.every((o) => o.ok);
  const summaryMsg = outcomes.map((o) => o.message).join(' | ') || 'No sheet updates processed.';
  return {
    ok: allOk,
    updatedCells: totalUpdatedCells,
    message: summaryMsg,
    outcomes,
  };
}

/**
 * Writes TG No-Dues Form Submitted ("Yes" / "No") directly into the live Google Sheet's
 * "No Dues Form Submitted (Yes/No)" column (both Sem 5 "final" tab and Sem 7 "Hod Ma'am sheet").
 */
export async function writeFormSubmittedToGoogleSheet(
  enrollmentNumber: string,
  semesterNumber: number,
  submitted: boolean
): Promise<HodSheetWriteOutcome> {
  return writeStudentCellToGoogleSheet({
    enrollmentNumber,
    semesterNumber,
    columnMatcher: (n) => n.includes('no dues form') || n.includes('form submitted') || n.includes('dues form'),
    columnLabel: 'No Dues Form Submitted (Yes/No)',
    value: submitted ? 'Yes' : 'No',
    logTag: 'form_writeback',
  });
}
