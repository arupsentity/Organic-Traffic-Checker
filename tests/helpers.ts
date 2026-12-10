import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import { loadConfig, type AppConfig } from '../server/config.js';
import { openDb, type DB } from '../server/db.js';
import { createApp } from '../server/app.js';
import { startWorkerLoop } from '../server/jobs/worker.js';
import { configureLogger } from '../server/lib/logger.js';

export interface Harness {
  app: Express;
  db: DB;
  config: AppConfig;
  dir: string;
  worker: ReturnType<typeof startWorkerLoop> | null;
  startWorker: () => void;
  stopWorker: () => Promise<void>;
  close: () => Promise<void>;
}

export function makeHarness(env: Record<string, string> = {}, opts: { worker?: boolean; dir?: string } = {}): Harness {
  const dir = opts.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'ote-test-'));
  const config = loadConfig({
    DATA_DIR: dir,
    ALLOW_PRIVATE_TARGETS: 'true',
    CRAWL_DELAY_MS: '0',
    CRAWL_CONCURRENCY: '3',
    FORK_WORKER: 'false',
    PUBLIC_BASE_URL: 'http://ote.test',
    LOG_LEVEL: 'error',
    REQUEST_TIMEOUT_MS: '5000',
    ...env,
  });
  const db = openDb(config.dbPath);
  configureLogger('error', db);
  const h: Harness = {
    app: null as unknown as Express,
    db,
    config,
    dir,
    worker: null,
    startWorker: () => {
      h.worker = startWorkerLoop(db, config, { idleMs: 50 });
    },
    stopWorker: async () => {
      await h.worker?.stop();
      h.worker = null;
    },
    close: async () => {
      await h.worker?.stop();
      db.close();
    },
  };
  h.app = createApp({ db, config, notifyWorker: () => h.worker?.kick(), webDir: path.join(dir, 'no-web') });
  if (opts.worker !== false) h.startWorker();
  return h;
}

export async function waitFor<T>(fn: () => T | undefined | null | false, timeoutMs = 20000, intervalMs = 50): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

export function waitForJob(db: DB, id: number, timeoutMs = 30000) {
  return waitFor(() => {
    const j = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as { status: string; error: string | null } | undefined;
    return j && ['done', 'failed', 'cancelled'].includes(j.status) ? j : null;
  }, timeoutMs);
}

export const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
export const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
