import fs from 'fs';
import path from 'path';

/**
 * Production environment validation (Phase 13).
 *
 * Called once at server startup when NODE_ENV=production. Fails fast on missing
 * or unsafe configuration instead of serving a half-working deployment. Warnings
 * are logged but do not block startup.
 *
 * `validateProductionEnv` accepts overrides so the deployment smoke test can
 * prove both the accept and reject paths without touching the real environment.
 */

export type EnvSeverity = 'error' | 'warning';

export interface EnvIssue {
  variable: string;
  message: string;
  severity: EnvSeverity;
}

// Common placeholder prefixes that must never be used as a signing secret.
const PLACEHOLDER_JWT = /^(change[-_ ]?me|your[-_ ]|example|pending_|test[-_ ]|dev[-_ ]?secret)/i;

export function staticServingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.SERVE_STATIC !== undefined && env.SERVE_STATIC !== '') {
    return env.SERVE_STATIC === '1';
  }
  return env.NODE_ENV === 'production';
}

export function validateProductionEnv(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd()
): EnvIssue[] {
  const issues: EnvIssue[] = [];
  const value = (name: string): string => String(env[name] ?? '').trim();
  const error = (variable: string, message: string): void => {
    issues.push({ variable, message, severity: 'error' });
  };
  const warning = (variable: string, message: string): void => {
    issues.push({ variable, message, severity: 'warning' });
  };

  const jwt = value('JWT_SECRET');
  if (!jwt) {
    error('JWT_SECRET', 'is required.');
  } else if (jwt.length < 32) {
    error('JWT_SECRET', 'must be at least 32 characters. Generate one with "openssl rand -hex 32".');
  } else if (PLACEHOLDER_JWT.test(jwt)) {
    error('JWT_SECRET', 'looks like a placeholder; use a randomly generated secret.');
  }

  const databaseUrl = value('DATABASE_URL');
  const supabaseUrl = value('SUPABASE_URL');
  const dbPassword = value('SUPABASE_DB_PASSWORD');
  if (!databaseUrl && !(supabaseUrl && dbPassword)) {
    error('DATABASE_URL', 'is required (or provide SUPABASE_URL + SUPABASE_DB_PASSWORD).');
  }

  if (!supabaseUrl) {
    error('SUPABASE_URL', 'is required for Excel workbook storage.');
  } else {
    try {
      const parsed = new URL(supabaseUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('protocol');
    } catch {
      error('SUPABASE_URL', 'must be a valid http(s) URL.');
    }
  }

  const serviceKey = value('SUPABASE_SERVICE_ROLE_KEY');
  if (!serviceKey) {
    error('SUPABASE_SERVICE_ROLE_KEY', 'is required for Excel workbook storage.');
  } else if (serviceKey.length < 40) {
    error('SUPABASE_SERVICE_ROLE_KEY', 'is too short to be a Supabase service-role key.');
  }

  const portRaw = value('PORT') || '5000';
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    error('PORT', 'must be an integer between 1 and 65535.');
  }

  const trustProxyRaw = value('TRUST_PROXY') || '1';
  const trustProxy = Number(trustProxyRaw);
  if (!Number.isInteger(trustProxy) || trustProxy < 0 || trustProxy > 10) {
    error('TRUST_PROXY', 'must be an integer between 0 and 10.');
  }

  const origins = value('CLIENT_ORIGIN');
  if (origins) {
    for (const origin of origins.split(',').map((item) => item.trim()).filter(Boolean)) {
      if (origin === '*') {
        error('CLIENT_ORIGIN', 'must not contain "*"; token-bearing API responses require explicit origins.');
        continue;
      }
      try {
        new URL(origin);
      } catch {
        error('CLIENT_ORIGIN', `contains an invalid origin: ${origin}`);
      }
    }
  }

  if (staticServingEnabled(env)) {
    const indexHtml = path.resolve(cwd, 'dist', 'index.html');
    if (!fs.existsSync(indexHtml)) {
      error('SERVE_STATIC', `dist/index.html is missing (${indexHtml}); run "npm run build" or set SERVE_STATIC=0.`);
    }
  }

  if (value('RETURN_RESET_TOKEN_IN_DEV') === 'true') {
    warning('RETURN_RESET_TOKEN_IN_DEV', 'is ignored in production; unset it.');
  }
  if (value('LOG_LEVEL') === 'debug') {
    warning('LOG_LEVEL', 'is set to debug; production logs include request metadata.');
  }

  return issues;
}

export function assertProductionEnv(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd()
): void {
  const errors = validateProductionEnv(env, cwd).filter((issue) => issue.severity === 'error');
  if (errors.length === 0) return;

  throw new Error(
    'Invalid production configuration:\n' +
    errors.map((issue) => ` - ${issue.variable}: ${issue.message}`).join('\n')
  );
}
