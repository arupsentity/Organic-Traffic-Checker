import { fork, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, loadDotEnv } from './config.js';
import { openDb } from './db.js';
import { configureLogger, log } from './lib/logger.js';
import { createApp } from './app.js';
import { createBackup } from './lib/backup.js';
import { enqueueJob, recoverJobs } from './jobs/queue.js';
import { startWorkerLoop } from './jobs/worker.js';

loadDotEnv();
const config = loadConfig();
fs.mkdirSync(config.dataDir, { recursive: true });
const db = openDb(config.dbPath);
configureLogger(config.logLevel, db);

const here = path.dirname(fileURLToPath(import.meta.url));
let child: ChildProcess | null = null;
let inProcess: ReturnType<typeof startWorkerLoop> | null = null;
let shuttingDown = false;
let restarts = 0;

function startWorker() {
  if (!config.forkWorker) {
    inProcess = startWorkerLoop(db, config);
    return;
  }
  const entry = fs.existsSync(path.join(here, 'worker-process.js')) ? path.join(here, 'worker-process.js') : path.join(here, 'worker-process.ts');
  child = fork(entry, [], { stdio: 'inherit', env: process.env });
  child.on('exit', (code, signal) => {
    child = null;
    if (shuttingDown) return;
    restarts++;
    const delay = Math.min(30000, 1000 * restarts);
    log.warn('server', `Worker exited (code=${code}, signal=${signal}); restarting in ${delay}ms`);
    setTimeout(() => {
      recoverJobs(db, { all: true });
      startWorker();
    }, delay);
  });
}

const app = createApp({
  db,
  config,
  notifyWorker: () => {
    if (child?.connected) child.send('kick');
    inProcess?.kick();
  },
});

const server = app.listen(config.port, config.host, () => {
  log.info('server', `Organic Traffic Engine listening on http://${config.host}:${config.port} (public base URL ${config.publicBaseUrl})`);
  log.info('server', `Admin access: networks [${config.adminAllowedCidrs.join(', ') || 'none'}]${config.adminPassword ? ' or ADMIN_PASSWORD' : ''}`);
  if (!config.adminPassword && config.trustProxy > 0) log.warn('server', 'Running behind a proxy without ADMIN_PASSWORD: only ADMIN_ALLOWED_CIDRS can open the admin UI.');
  if (config.adminPassword && config.adminPassword.length < 12) log.warn('server', 'ADMIN_PASSWORD is short; use at least 12 random characters.');
  if (config.allowPrivateTargets) log.warn('server', 'ALLOW_PRIVATE_TARGETS is enabled: the crawler may reach private networks. Use only for local testing.');
});
startWorker();

// Periodic maintenance: backups, retention, stale-job recovery
const backupMs = Math.max(1, config.backupIntervalHours) * 3600_000;
const backupTimer = setInterval(() => {
  createBackup(db, config.dataDir, config.backupKeep)
    .then((b) => log.info('backup', `Backup created (${b.bytes} bytes)`))
    .catch((e) => log.error('backup', 'Backup failed', e));
  enqueueJob(db, { type: 'maintenance', dedupeKey: 'maintenance' });
}, backupMs);
const recoveryTimer = setInterval(() => {
  const n = recoverJobs(db, { staleSeconds: 180 });
  if (n) log.warn('server', `Re-queued ${n} stalled job(s)`);
}, 60_000);

async function shutdown(sig: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info('server', `${sig} received, shutting down`);
  clearInterval(backupTimer);
  clearInterval(recoveryTimer);
  server.close();
  if (child) child.kill('SIGTERM');
  if (inProcess) await inProcess.stop();
  setTimeout(() => {
    db.close();
    process.exit(0);
  }, 500);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (e) => log.error('server', 'Unhandled rejection', e));
