/**
 * Automated Cron Scheduling Service.
 *
 * Runs scheduled synchronization from the Google Spreadsheet:
 * - Daily auto-sync at 5:00 PM IST (17:00 Indian Standard Time).
 * - Timezone: Asia/Kolkata.
 * - Authenticated via Google Service Account OAuth2 credentials.
 */
import cron, { ScheduledTask } from 'node-cron';
import { syncFromGoogleSheet, DEFAULT_GOOGLE_SHEET_URL, DEFAULT_SEM7_GOOGLE_SHEET_URL } from './googleSheetsSync.js';
import db from '../db/db.js';
import { log } from './log.js';

let cronTask: ScheduledTask | null = null;
let lastScheduledRun: string | null = null;
let lastRunOutcome: any = null;

// Default: 5:00 PM IST every day (0 17 * * *)
const DEFAULT_CRON_SCHEDULE = process.env.GOOGLE_SYNC_CRON || '0 17 * * *';
const TIMEZONE = process.env.GOOGLE_SYNC_TIMEZONE || 'Asia/Kolkata';

export function initCronJobs(): void {
  if (cronTask) {
    cronTask.stop();
    cronTask = null;
  }

  log.info('cron-scheduler', 'initializing', {
    schedule: DEFAULT_CRON_SCHEDULE,
    timezone: TIMEZONE,
    description: 'Daily automated Google Sheets sync at 5:00 PM IST',
  });

  cronTask = cron.schedule(
    DEFAULT_CRON_SCHEDULE,
    async () => {
      const startTime = new Date().toISOString();
      log.info('cron-scheduler', 'triggered_daily_5pm_sync', { startTime });

      try {
        const { rows } = await db.query(`SELECT value FROM system_settings WHERE key = 'google_sheet_sync_state'`);
        const cfg = (rows[0]?.value && typeof rows[0].value === 'object') ? rows[0].value : {};
        const sem5Url = cfg.url || DEFAULT_GOOGLE_SHEET_URL;
        const sem7Url = cfg.sem7Url || DEFAULT_SEM7_GOOGLE_SHEET_URL;

        const out5 = await syncFromGoogleSheet(sem5Url, undefined, 'SYSTEM');
        const out7 = await syncFromGoogleSheet(sem7Url, undefined, 'SYSTEM');
        lastScheduledRun = startTime;
        lastRunOutcome = { sem5: out5, sem7: out7 };
        log.info('cron-scheduler', 'daily_sync_success', {
          sem5Students: out5.studentsUpdated,
          sem7Students: out7.studentsUpdated,
          sem7TgRecords: out7.tgRecordsUpdated,
        });
      } catch (err: any) {
        lastScheduledRun = startTime;
        lastRunOutcome = { success: false, error: err?.message };
        log.error('cron-scheduler', 'daily_sync_error', { err: String(err) });
      }
    },
    {
      timezone: TIMEZONE,
    }
  );

  log.info('cron-scheduler', 'active', {
    nextRun: 'Every day at 5:00 PM IST',
  });
}

export function stopCronJobs(): void {
  if (cronTask) {
    cronTask.stop();
    cronTask = null;
    log.info('cron-scheduler', 'stopped', {});
  }
}

export function getSchedulerStatus() {
  return {
    isActive: cronTask !== null,
    schedule: DEFAULT_CRON_SCHEDULE,
    timezone: TIMEZONE,
    lastScheduledRun,
    lastRunOutcome,
  };
}
