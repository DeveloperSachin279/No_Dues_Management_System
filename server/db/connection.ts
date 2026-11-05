import initSqlJs, { Database as SqlJsDatabase } from 'sql.js';
import fs from 'fs';
import path from 'path';

const dbDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const dbPath = path.join(dbDir, 'nodues.db');

export class SqliteWrapper {
  private rawDb!: SqlJsDatabase;
  private isInitialized = false;
  private saveDebounceTimer: NodeJS.Timeout | null = null;

  async init() {
    if (this.isInitialized) return;
    const SQL = await initSqlJs();
    if (fs.existsSync(dbPath)) {
      const fileBuffer = fs.readFileSync(dbPath);
      this.rawDb = new SQL.Database(fileBuffer);
    } else {
      this.rawDb = new SQL.Database();
      this.saveSync();
    }
    // Enable Foreign Keys
    this.rawDb.exec('PRAGMA foreign_keys = ON;');
    this.isInitialized = true;
  }

  saveSync() {
    if (!this.rawDb) return;
    const data = this.rawDb.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(dbPath, buffer);
  }

  save() {
    if (this.saveDebounceTimer) {
      clearTimeout(this.saveDebounceTimer);
    }
    this.saveDebounceTimer = setTimeout(() => {
      this.saveSync();
      this.saveDebounceTimer = null;
    }, 100);
    this.saveDebounceTimer.unref?.();
  }

  exec(sql: string) {
    this.ensureInit();
    const res = this.rawDb.exec(sql);
    this.save();
    return res;
  }

  pragma(sql: string) {
    this.ensureInit();
    return this.rawDb.exec(`PRAGMA ${sql};`);
  }

  prepare(sql: string) {
    this.ensureInit();
    return new StatementWrapper(this.rawDb, sql, () => this.save());
  }

  transaction<T extends (...args: any[]) => any>(fn: T): T {
    return ((...args: any[]) => {
      this.ensureInit();
      this.rawDb.exec('BEGIN TRANSACTION;');
      try {
        const result = fn(...args);
        this.rawDb.exec('COMMIT;');
        this.saveSync();
        return result;
      } catch (err) {
        try {
          this.rawDb.exec('ROLLBACK;');
        } catch (_) {}
        throw err;
      }
    }) as T;
  }

  private ensureInit() {
    if (!this.isInitialized || !this.rawDb) {
      throw new Error('Database not initialized. Please call await db.init() first.');
    }
  }
}

class StatementWrapper {
  constructor(
    private rawDb: SqlJsDatabase,
    private sql: string,
    private onMutate: () => void
  ) {}

  all(...params: any[]): any[] {
    const flatParams = this.normalizeParams(params);
    const stmt = this.rawDb.prepare(this.sql);
    if (flatParams.length > 0) {
      stmt.bind(flatParams);
    }
    const results: any[] = [];
    while (stmt.step()) {
      results.push(stmt.getAsObject());
    }
    stmt.free();
    return results;
  }

  get(...params: any[]): any | undefined {
    const rows = this.all(...params);
    return rows.length > 0 ? rows[0] : undefined;
  }

  run(...params: any[]): { lastInsertRowid: number; changes: number } {
    const flatParams = this.normalizeParams(params);
    const stmt = this.rawDb.prepare(this.sql);
    if (flatParams.length > 0) {
      stmt.bind(flatParams);
    }
    stmt.step();
    stmt.free();

    const lastIdRes = this.rawDb.exec('SELECT last_insert_rowid() as id, changes() as changes;');
    const lastInsertRowid = Number(lastIdRes[0]?.values[0]?.[0] || 0);
    const changes = Number(lastIdRes[0]?.values[0]?.[1] || 0);

    this.onMutate();
    return { lastInsertRowid, changes };
  }

  private normalizeParams(params: any[]): any[] {
    if (params.length === 1 && Array.isArray(params[0])) {
      return params[0];
    }
    return params;
  }
}

export const db = new SqliteWrapper();
export default db;
