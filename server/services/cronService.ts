/**
 * Automated Cron Scheduling & Smart Change-Watcher Service.
 *
 * Keeps PostgreSQL synchronized automatically with Google Sheets:
 * 1. Daily full sync at 5:00 PM IST (`0 17 * * *`, timezone `Asia/Kolkata`) + missed-5PM catch-up.
 * 2. Fast 2-minute change watcher via Google Sheets `values:batchGet` SHA-256 fingerprints (~500ms,
 *    zero DB writes if sheets are unchanged).
 * 3. Audit trail (`GOOGLE_SYNC_CRON` / `GOOGLE_SYNC_AUTO`) and persistent state tracking.
 */
import cron, { ScheduledTask } from 'node-cron';
import {
  syncFromGoogleSheet,
  syncIfSheetChanged,
  patchGoogleSyncState,
  DEFAULT_GOOGLE_SHEET_URL,
  DEFAULT_SEM7_GOOGLE_SHEET_URL,
  SmartSyncResult,
} from './googleSheetsSync.js';
import db, { initDb } from '../db/db.js';
import { log } from './log.js';

let cronTask: ScheduledTask | null = null;
let watcherTimer: NodeJS.Timeout | null = null;
let startupTimer: NodeJS.Timeout | null = null;

let lastScheduledRun: string | null = null;
let lastRunOutcome: any = null;
let lastWatcherRunAt: string | null = null;
let lastWatcherOutcome: { sem7?: SmartSyncResult; sem5?: SmartSyncResult; error?: string } | null = null;

let inFlight5pm: Promise<void> | null = null;
let inFlightWatcher: Promise<void> | null = null;

// Default: 5:00 PM IST every day (0 17 * * *)
const DEFAULT_CRON_SCHEDULE = process.env.GOOGLE_SYNC_CRON || '0 17 * * *';
const TIMEZONE = process.env.GOOGLE_SYNC_TIMEZONE || 'Asia/Kolkata';
const WATCHER_INTERVAL_MS = Math.max(60_000, Number(process.env.GOOGLE_SYNC_WATCH_MS || 120_000));

function getTimezoneClock(timeZone: string = TIMEZONE): { dateStr: string; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());

  const byType = new Map(parts.map((p) => [p.type, p.value]));
  const year = byType.get('year') ?? '1970';
  const month = byType.get('month') ?? '01';
  const day = byType.get('day') ?? '01';
  const hour = Number(byType.get('hour') ?? '0') % 24;
  const minute = Number(byType.get('minute') ?? '0');

  return { dateStr: `${year}-${month}-${day}`, hour, minute };
}

export async function runDaily5pmSync(trigger: 'cron' | 'missed_catchup' = 'cron'): Promise<void> {
  if (inFlight5pm) return inFlight5pm;

  inFlight5pm = (async () => {
    const startTime = new Date().toISOString();
    const clock = getTimezoneClock(TIMEZONE);
    log.info('cron-scheduler', 'triggered_daily_5pm_sync', { trigger, startTime, istDate: clock.dateStr });

    try {
      await initDb();
      const { rows } = await db.query(`SELECT value FROM system_settings WHERE key = 'google_sheet_sync_state'`);
      const cfg = (rows[0]?.value && typeof rows[0].value === 'object') ? rows[0].value : {};
      const sem5Url = cfg.url || DEFAULT_GOOGLE_SHEET_URL;
      const sem7Url = cfg.sem7Url || DEFAULT_SEM7_GOOGLE_SHEET_URL;

      let out7: any = null;
      let out5: any = null;
      let err7: string | null = null;
      let err5: string | null = null;

      // Sync Sem 7 first cleanly, then Sem 5 sequentially (protects Render Free Tier 512MB RAM)
      try {
        out7 = await syncFromGoogleSheet(sem7Url, undefined, 'CRON_5PM', { forceFreshAfterInFlight: true });
      } catch (e: any) {
        err7 = e?.message || String(e);
        log.error('cron-scheduler', 'daily_sync_sem7_error', { err: err7 });
      }

      try {
        out5 = await syncFromGoogleSheet(sem5Url, undefined, 'CRON_5PM', { forceFreshAfterInFlight: true });
      } catch (e: any) {
        err5 = e?.message || String(e);
        log.error('cron-scheduler', 'daily_sync_sem5_error', { err: err5 });
      }

      const endTime = new Date().toISOString();
      const status = (!err7 && !err5) ? 'ok' : (out7 || out5 ? 'partial_error' : 'failed');

      await patchGoogleSyncState({
        lastCron5pmDate: clock.dateStr,
        lastCron5pmAt: endTime,
        lastCron5pmStatus: status,
        lastCron5pmTrigger: trigger,
      });

      lastScheduledRun = startTime;
      lastRunOutcome = { trigger, status, sem5: out5, sem7: out7, errors: { sem5: err5, sem7: err7 } };
      log.info('cron-scheduler', 'daily_sync_completed', {
        trigger,
        status,
        sem5Students: out5?.studentsUpdated ?? 0,
        sem7Students: out7?.studentsUpdated ?? 0,
        sem7TgRecords: out7?.tgRecordsUpdated ?? 0,
      });
    } catch (err: any) {
      lastScheduledRun = startTime;
      lastRunOutcome = { trigger, success: false, error: err?.message };
      log.error('cron-scheduler', 'daily_sync_error', { trigger, err: String(err) });
    } finally {
      inFlight5pm = null;
    }
  })();

  return inFlight5pm;
}

export async function runWatcherCycle(source: 'startup' | 'interval' = 'interval'): Promise<void> {
  if (inFlightWatcher || inFlight5pm) return;

  inFlightWatcher = (async () => {
    const startTime = new Date().toISOString();
    try {
      await initDb();
      const clock = getTimezoneClock(TIMEZONE);

      // Check if daily 5:00 PM IST run was missed (e.g. Render server woke up / restarted after 17:00 IST)
      if (clock.hour >= 17 && !(clock.hour === 17 && clock.minute === 0)) {
        const { rows } = await db.query(`SELECT value FROM system_settings WHERE key = 'google_sheet_sync_state'`);
        const cfg = (rows[0]?.value && typeof rows[0].value === 'object') ? rows[0].value : {};
        if (cfg.lastCron5pmDate !== clock.dateStr) {
          log.info('cron-scheduler', 'missed_5pm_catchup_detected', {
            istDate: clock.dateStr,
            previousDate: cfg.lastCron5pmDate ?? null,
            source,
          });
          await runDaily5pmSync('missed_catchup');
          lastWatcherRunAt = new Date().toISOString();
          return;
        }
      }

      // Sequential fast fingerprint checks (~500ms-1.5s total if unchanged, zero DB writes when identical)
      const cooldownMs = source === 'startup' ? 0 : Math.floor(WATCHER_INTERVAL_MS * 0.75);
      const sem7 = await syncIfSheetChanged(7, { cooldownMs, reason: `watcher_${source}` });
      const sem5 = await syncIfSheetChanged(5, { cooldownMs, reason: `watcher_${source}` });

      lastWatcherRunAt = startTime;
      lastWatcherOutcome = { sem7, sem5 };
    } catch (err: any) {
      lastWatcherRunAt = startTime;
      lastWatcherOutcome = { error: err?.message || String(err) };
      log.warn('cron-scheduler', 'watcher_cycle_error', { source, err: String(err) });
    } finally {
      inFlightWatcher = null;
    }
  })();

  return inFlightWatcher;
}

export function initCronJobs(): void {
  stopCronJobs();

  log.info('cron-scheduler', 'initializing', {
    schedule: DEFAULT_CRON_SCHEDULE,
    timezone: TIMEZONE,
    watcherIntervalMs: WATCHER_INTERVAL_MS,
    description: 'Daily 5:00 PM IST Google Sheets sync + 2-minute live change watcher',
  });

  cronTask = cron.schedule(
    DEFAULT_CRON_SCHEDULE,
    async () => {
      await runDaily5pmSync('cron');
    },
    {
      timezone: TIMEZONE,
    }
  );

  // Startup warmup check (12s after listen) + recurring 2-minute change watcher
  startupTimer = setTimeout(() => {
    void runWatcherCycle('startup');
  }, 12_000);
  startupTimer.unref();

  watcherTimer = setInterval(() => {
    void runWatcherCycle('interval');
  }, WATCHER_INTERVAL_MS);
  watcherTimer.unref();

  log.info('cron-scheduler', 'active', {
    nextRun: 'Daily 5:00 PM IST + every 2 min change check',
  });
}

export function stopCronJobs(): void {
  if (cronTask) {
    cronTask.stop();
    cronTask = null;
  }
  if (watcherTimer) {
    clearInterval(watcherTimer);
    watcherTimer = null;
  }
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  log.info('cron-scheduler', 'stopped', {});
}

export function getSchedulerStatus() {
  return {
    isActive: cronTask !== null,
    watcherActive: watcherTimer !== null,
    schedule: DEFAULT_CRON_SCHEDULE,
    timezone: TIMEZONE,
    watcherIntervalMs: WATCHER_INTERVAL_MS,
    lastScheduledRun,
    lastRunOutcome,
    lastWatcherRunAt,
    lastWatcherOutcome,
    inProgress: Boolean(inFlight5pm || inFlightWatcher),
  };
}
