import type { AppConfig } from '../config.js';
import type { DB } from '../db.js';
import { log } from '../lib/logger.js';
import { runJob } from './handlers.js';
import { claimNextJob, completeJob, failJob, isCancelled, recoverJobs } from './queue.js';

/** Errors that will not succeed on retry. */
function isPermanent(e: Error): boolean {
  return /not reachable|private or reserved|could not be resolved|not found|Cancelled|cancelled|Only standard|must belong/i.test(e.message);
}

export function startWorkerLoop(db: DB, config: AppConfig, opts: { idleMs?: number } = {}): { stop: () => Promise<void>; kick: () => void } {
  let stopping = false;
  let running: Promise<void> | null = null;
  let timer: NodeJS.Timeout | null = null;
  const idle = opts.idleMs ?? 500;
  const recovered = recoverJobs(db, { all: true });
  if (recovered) log.info('worker', `Recovered ${recovered} interrupted job(s)`);

  const tick = async () => {
    timer = null;
    if (stopping) return;
    let job;
    try {
      job = claimNextJob(db);
    } catch (e) {
      log.error('worker', 'Failed to claim job', e);
    }
    if (job) {
      log.info('worker', `Running job #${job.id} (${job.type})`);
      running = (async () => {
        const heartbeat = setInterval(() => {
          try {
            db.prepare("UPDATE jobs SET heartbeat_at = datetime('now') WHERE id = ? AND status = 'running'").run(job.id);
          } catch {
            /* ignore */
          }
        }, 10000);
        try {
          const result = await runJob(db, config, job);
          if (!isCancelled(db, job.id)) completeJob(db, job.id, result);
          log.info('worker', `Job #${job.id} complete`);
        } catch (e) {
          const err = e as Error;
          if (isCancelled(db, job.id)) log.info('worker', `Job #${job.id} cancelled`);
          else {
            log.error('worker', `Job #${job.id} (${job.type}) failed: ${err.message}`, err);
            failJob(db, job.id, err.message, !isPermanent(err));
            if (job.type === 'campaign_run' && job.campaign_id) db.prepare("UPDATE campaigns SET run_status = 'failed' WHERE id = ?").run(job.campaign_id);
          }
        } finally {
          clearInterval(heartbeat);
        }
      })();
      await running;
      running = null;
      if (!stopping) timer = setTimeout(tick, 10);
      return;
    }
    if (!stopping) timer = setTimeout(tick, idle);
  };
  timer = setTimeout(tick, 10);
  return {
    stop: async () => {
      stopping = true;
      if (timer) clearTimeout(timer);
      if (running) await running;
    },
    kick: () => {
      if (timer && !running) {
        clearTimeout(timer);
        timer = setTimeout(tick, 0);
      }
    },
  };
}
