/** Entry point for the background job worker (forked by the API server). */
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { configureLogger, log } from './lib/logger.js';
import { startWorkerLoop } from './jobs/worker.js';

const config = loadConfig();
const db = openDb(config.dbPath);
configureLogger(config.logLevel, db);
const worker = startWorkerLoop(db, config);
log.info('worker', `Worker process ${process.pid} started`);

process.on('message', (m) => {
  if (m === 'kick') worker.kick();
});
const shutdown = async () => {
  await worker.stop();
  db.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
process.on('disconnect', shutdown);
process.on('uncaughtException', (e) => log.error('worker', 'Uncaught exception', e));
process.on('unhandledRejection', (e) => log.error('worker', 'Unhandled rejection', e));
