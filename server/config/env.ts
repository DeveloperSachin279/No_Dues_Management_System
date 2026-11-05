import path from 'path';
import dotenv from 'dotenv';

/**
 * Server environment loader.
 * Locates server/.env regardless of process cwd (npm scripts, tsx watch, tests).
 * dotenv does NOT override already-set process.env values unless override=true.
 */
dotenv.config({ path: path.resolve(process.cwd(), 'server', '.env'), override: false });
dotenv.config({ path: path.resolve(process.cwd(), '.env'), override: false });

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v || v.startsWith('PENDING_')) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return v;
}
