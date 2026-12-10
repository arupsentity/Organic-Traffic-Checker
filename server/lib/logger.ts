import type { DB } from '../db.js';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
type Level = keyof typeof LEVELS;

let minLevel: Level = 'info';
let logDb: DB | null = null;

export function configureLogger(level: Level, db?: DB): void {
  minLevel = level;
  if (db) logDb = db;
}

function write(level: Level, source: string, message: string, detail?: unknown): void {
  if (LEVELS[level] < LEVELS[minLevel]) return;
  const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [${source}] ${message}`;
  if (level === 'error' || level === 'warn') console.error(line, detail instanceof Error ? detail.stack : detail ?? '');
  else console.log(line);
  if (logDb && (level === 'error' || level === 'warn')) {
    try {
      const d = detail instanceof Error ? detail.stack ?? detail.message : detail === undefined ? null : JSON.stringify(detail);
      logDb.prepare('INSERT INTO error_log (level, source, message, detail) VALUES (?,?,?,?)').run(level, source, message.slice(0, 2000), d ? String(d).slice(0, 8000) : null);
      logDb.prepare('DELETE FROM error_log WHERE id < (SELECT MAX(id) - 5000 FROM error_log)').run();
    } catch {
      /* never let logging crash the app */
    }
  }
}

export const log = {
  debug: (s: string, m: string, d?: unknown) => write('debug', s, m, d),
  info: (s: string, m: string, d?: unknown) => write('info', s, m, d),
  warn: (s: string, m: string, d?: unknown) => write('warn', s, m, d),
  error: (s: string, m: string, d?: unknown) => write('error', s, m, d),
};
