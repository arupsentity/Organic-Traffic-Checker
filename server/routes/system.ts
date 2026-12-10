import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { json } from '../db.js';
import { cancelJob, type JobRow } from '../jobs/queue.js';
import { createBackup, listBackups } from '../lib/backup.js';
import { getSettings, updateSettings } from '../lib/settings.js';
import { overview, defaultRange } from '../analytics/report.js';
import { HttpError, intParam, parseBody } from './util.js';

function presentJob(j: JobRow) {
  return { ...j, payload: json(j.payload, {}), result: json(j.result, null) };
}

export function systemRouter(deps: AppDeps): Router {
  const { db, config } = deps;
  const r = Router();

  r.get('/overview', (_req, res) => {
    const range = { ...defaultRange(7), websiteId: null };
    res.json({
      websites: (db.prepare('SELECT COUNT(*) c FROM websites').get() as { c: number }).c,
      campaigns: db.prepare('SELECT status, COUNT(*) c FROM campaigns GROUP BY status').all(),
      pages: (db.prepare('SELECT COUNT(*) c FROM pages').get() as { c: number }).c,
      activeJobs: (db.prepare("SELECT * FROM jobs WHERE status IN ('queued','running') ORDER BY id").all() as JobRow[]).map(presentJob),
      last7: overview(db, range),
      recentCampaigns: db.prepare('SELECT c.id, c.name, c.status, c.run_status, c.daily_target, w.domain FROM campaigns c JOIN websites w ON w.id = c.website_id ORDER BY c.id DESC LIMIT 5').all(),
      recentWebsites: db.prepare('SELECT id, domain, status, pages_discovered, last_crawl_at, tracking_last_seen_at FROM websites ORDER BY updated_at DESC LIMIT 5').all(),
    });
  });

  r.get('/jobs', (req, res) => {
    const status = String(req.query.status ?? 'recent');
    const rows =
      status === 'active'
        ? db.prepare("SELECT * FROM jobs WHERE status IN ('queued','running') ORDER BY id").all()
        : db.prepare('SELECT * FROM jobs ORDER BY id DESC LIMIT 50').all();
    res.json((rows as JobRow[]).map(presentJob));
  });

  r.get('/jobs/stream', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    let last = '';
    const send = () => {
      const rows = (db.prepare("SELECT * FROM jobs WHERE status IN ('queued','running') OR finished_at > datetime('now','-15 seconds') ORDER BY id").all() as JobRow[]).map(presentJob);
      const payload = JSON.stringify(rows);
      if (payload !== last) {
        last = payload;
        res.write(`event: jobs\ndata: ${payload}\n\n`);
      } else res.write(': ping\n\n');
    };
    send();
    const t = setInterval(send, 1000);
    req.on('close', () => clearInterval(t));
  });

  r.get('/jobs/:id', (req, res) => {
    const j = db.prepare('SELECT * FROM jobs WHERE id = ?').get(intParam(req.params.id)) as JobRow | undefined;
    if (!j) throw new HttpError(404, 'Job not found');
    res.json(presentJob(j));
  });

  r.post('/jobs/:id/cancel', (req, res) => {
    res.json({ cancelled: cancelJob(db, intParam(req.params.id)) });
  });

  r.get('/settings', (_req, res) => {
    res.json({
      settings: getSettings(db, config),
      deployment: {
        publicBaseUrl: config.publicBaseUrl,
        adminAllowedCidrs: config.adminAllowedCidrs,
        trustProxy: config.trustProxy,
        allowPrivateTargets: config.allowPrivateTargets,
        requestTimeoutMs: config.requestTimeoutMs,
        maxResponseBytes: config.maxResponseBytes,
        userAgent: config.userAgent,
        dataDir: config.dataDir,
        backupIntervalHours: config.backupIntervalHours,
        backupKeep: config.backupKeep,
      },
    });
  });

  r.put('/settings', (req, res) => {
    const body = parseBody(
      z.object({
        crawlMaxPages: z.number().optional(),
        crawlConcurrency: z.number().optional(),
        crawlDelayMs: z.number().optional(),
        crawlCacheHours: z.number().optional(),
        analyticsRetentionDays: z.number().optional(),
        defaultCountry: z.string().max(60).optional(),
        defaultLanguage: z.string().max(30).optional(),
        brandName: z.string().max(120).optional(),
      }),
      req.body,
    );
    try {
      updateSettings(db, body);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    res.json({ settings: getSettings(db, config) });
  });

  r.get('/backups', (_req, res) => res.json(listBackups(config.dataDir)));
  r.post('/backups', async (_req, res) => {
    const b = await createBackup(db, config.dataDir, config.backupKeep);
    res.json({ ok: true, bytes: b.bytes, name: b.file.split(/[\\/]/).pop() });
  });

  r.get('/errors', (_req, res) => {
    res.json(db.prepare('SELECT * FROM error_log ORDER BY id DESC LIMIT 200').all());
  });

  return r;
}
