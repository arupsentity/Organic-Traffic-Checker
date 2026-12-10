import type { DB } from '../db.js';

export type JobType = 'crawl' | 'campaign_run' | 'fetch_pages' | 'maintenance';

export interface JobRow {
  id: number;
  type: JobType;
  website_id: number | null;
  campaign_id: number | null;
  payload: string;
  dedupe_key: string | null;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  progress: number;
  message: string | null;
  attempts: number;
  error: string | null;
  result: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  heartbeat_at: string | null;
}

export const MAX_ATTEMPTS = 3;

/** Enqueue a job. If an active job with the same dedupe key exists, it is returned instead (no duplicate work). */
export function enqueueJob(
  db: DB,
  job: { type: JobType; websiteId?: number | null; campaignId?: number | null; payload?: unknown; dedupeKey?: string | null },
): { job: JobRow; created: boolean } {
  const key = job.dedupeKey ?? null;
  return db.transaction(() => {
    if (key) {
      const existing = db.prepare("SELECT * FROM jobs WHERE dedupe_key = ? AND status IN ('queued','running')").get(key) as JobRow | undefined;
      if (existing) return { job: existing, created: false };
    }
    const info = db
      .prepare('INSERT INTO jobs (type, website_id, campaign_id, payload, dedupe_key, message) VALUES (?,?,?,?,?,?)')
      .run(job.type, job.websiteId ?? null, job.campaignId ?? null, JSON.stringify(job.payload ?? {}), key, 'Queued');
    return { job: db.prepare('SELECT * FROM jobs WHERE id = ?').get(info.lastInsertRowid) as JobRow, created: true };
  })();
}

export function claimNextJob(db: DB): JobRow | null {
  return db.transaction(() => {
    const job = db.prepare("SELECT * FROM jobs WHERE status = 'queued' ORDER BY id LIMIT 1").get() as JobRow | undefined;
    if (!job) return null;
    db.prepare(
      "UPDATE jobs SET status = 'running', attempts = attempts + 1, started_at = datetime('now'), heartbeat_at = datetime('now'), message = 'Starting', error = NULL WHERE id = ? AND status = 'queued'",
    ).run(job.id);
    return db.prepare('SELECT * FROM jobs WHERE id = ?').get(job.id) as JobRow;
  })();
}

export function setProgress(db: DB, id: number, progress: number, message: string): void {
  db.prepare("UPDATE jobs SET progress = ?, message = ?, heartbeat_at = datetime('now') WHERE id = ? AND status = 'running'").run(
    Math.max(0, Math.min(1, progress)),
    message.slice(0, 300),
    id,
  );
}

export function completeJob(db: DB, id: number, result: unknown): void {
  db.prepare("UPDATE jobs SET status = 'done', progress = 1, finished_at = datetime('now'), result = ?, message = COALESCE(message, 'Done') WHERE id = ?").run(
    JSON.stringify(result ?? null),
    id,
  );
}

export function failJob(db: DB, id: number, error: string, retry: boolean): void {
  const job = db.prepare('SELECT attempts FROM jobs WHERE id = ?').get(id) as { attempts: number } | undefined;
  if (retry && job && job.attempts < MAX_ATTEMPTS) {
    db.prepare("UPDATE jobs SET status = 'queued', error = ?, message = 'Retrying after error' WHERE id = ?").run(error.slice(0, 2000), id);
  } else {
    db.prepare("UPDATE jobs SET status = 'failed', error = ?, finished_at = datetime('now'), message = 'Failed' WHERE id = ?").run(error.slice(0, 2000), id);
  }
}

export function isCancelled(db: DB, id: number): boolean {
  const r = db.prepare('SELECT status FROM jobs WHERE id = ?').get(id) as { status: string } | undefined;
  return !r || r.status === 'cancelled';
}

export function cancelJob(db: DB, id: number): boolean {
  return db.prepare("UPDATE jobs SET status = 'cancelled', finished_at = datetime('now'), message = 'Cancelled' WHERE id = ? AND status IN ('queued','running')").run(id).changes > 0;
}

/**
 * Recover jobs interrupted by a crash/restart: anything still marked "running" whose heartbeat is stale
 * (or every running job when `all` is set, e.g. on worker start) is re-queued, up to MAX_ATTEMPTS.
 */
export function recoverJobs(db: DB, opts: { all?: boolean; staleSeconds?: number } = {}): number {
  const cond = opts.all ? '' : `AND (heartbeat_at IS NULL OR heartbeat_at < datetime('now', '-${Math.max(10, opts.staleSeconds ?? 120)} seconds'))`;
  const requeued = db
    .prepare(`UPDATE jobs SET status = 'queued', message = 'Recovered after interruption' WHERE status = 'running' AND attempts < ${MAX_ATTEMPTS} ${cond}`)
    .run().changes;
  db.prepare(`UPDATE jobs SET status = 'failed', message = 'Failed after repeated interruptions', finished_at = datetime('now') WHERE status = 'running' AND attempts >= ${MAX_ATTEMPTS} ${cond}`).run();
  // keep campaign/site state consistent with recovered jobs
  db.prepare("UPDATE websites SET status = 'error', error = 'Crawl was interrupted' WHERE status = 'crawling' AND id NOT IN (SELECT website_id FROM jobs WHERE type='crawl' AND status IN ('queued','running') AND website_id IS NOT NULL)").run();
  return requeued;
}
