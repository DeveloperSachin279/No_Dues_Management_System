/** Structured JSON-line logger (dev console transport; pluggable for Sentry later). */

type Level = 'debug' | 'info' | 'warn' | 'error';

function emit(level: Level, scope: string, message: string, meta?: unknown): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    scope,
    message,
    ...(meta !== undefined ? { meta } : {}),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') process.stderr.write(line + '\n');
  else process.stdout.write(line + '\n');
}

export const log = {
  debug: (scope: string, msg: string, meta?: unknown) =>
    (process.env.LOG_LEVEL === 'debug') && emit('debug', scope, msg, meta),
  info: (scope: string, msg: string, meta?: unknown) => emit('info', scope, msg, meta),
  warn: (scope: string, msg: string, meta?: unknown) => emit('warn', scope, msg, meta),
  error: (scope: string, msg: string, meta?: unknown) => emit('error', scope, msg, meta),
};
