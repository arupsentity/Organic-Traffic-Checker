import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { json, today } from '../db.js';
import { slugify } from '../analysis/text.js';
import { enqueueJob } from '../jobs/queue.js';
import { campaignProgress, gapRecommendations, toCsv } from '../analytics/report.js';
import { HttpError, intParam, parseBody } from './util.js';

const PRIORITY = z.enum(['high', 'medium', 'low']);
const pageConfig = z.object({
  pageId: z.number().int().positive(),
  country: z.string().max(60).optional().nullable(),
  language: z.string().max(30).optional().nullable(),
  audience: z.string().max(200).optional().nullable(),
  durationDays: z.number().int().min(1).max(365).optional(),
  dailyGoal: z.number().int().min(0).max(1_000_000).optional(),
  priority: PRIORITY.optional(),
});

const createSchema = z.object({
  websiteId: z.number().int().positive(),
  name: z.string().max(120).optional().nullable(),
  dailyTarget: z.number().int().min(1).max(1_000_000).default(100),
  country: z.string().max(60).optional().nullable(),
  language: z.string().max(30).optional().nullable(),
  audience: z.string().max(200).optional().nullable(),
  durationDays: z.number().int().min(1).max(365).default(30),
  pages: z.array(pageConfig).min(1).max(200),
});

export function campaignsRouter(deps: AppDeps): Router {
  const { db } = deps;
  const r = Router();

  function runJob(campaignId: number, websiteId: number) {
    const { job } = enqueueJob(db, { type: 'campaign_run', websiteId, campaignId, dedupeKey: `campaign:${campaignId}` });
    db.prepare("UPDATE campaigns SET run_status = 'queued' WHERE id = ? AND run_status != 'running'").run(campaignId);
    deps.notifyWorker();
    return job;
  }

  function detail(id: number) {
    const c = db.prepare('SELECT c.*, w.domain, w.base_url FROM campaigns c JOIN websites w ON w.id = c.website_id WHERE c.id = ?').get(id) as Record<string, unknown> | undefined;
    if (!c) return null;
    const pages = db
      .prepare(
        `SELECT cp.*, p.url, p.title, p.page_type, p.status_code, p.promotion_score, p.crawled_at, p.fetch_error, p.robots_blocked
         FROM campaign_pages cp JOIN pages p ON p.id = cp.page_id WHERE cp.campaign_id = ? ORDER BY cp.id`,
      )
      .all(id);
    const job = db.prepare("SELECT * FROM jobs WHERE campaign_id = ? AND type = 'campaign_run' ORDER BY id DESC LIMIT 1").get(id) ?? null;
    const counts = db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM assets WHERE campaign_id = ?) assets, (SELECT COUNT(*) FROM assets WHERE campaign_id = ? AND status='posted') posted,
                (SELECT COUNT(*) FROM referral_opportunities WHERE campaign_id = ?) referrals, (SELECT COUNT(*) FROM referral_opportunities WHERE campaign_id = ? AND status IN ('submitted','live')) referrals_done,
                (SELECT COUNT(*) FROM content_ideas WHERE campaign_id = ?) ideas, (SELECT COUNT(*) FROM internal_recs WHERE campaign_id = ?) internal,
                (SELECT COUNT(*) FROM tracking_links WHERE campaign_id = ?) links`,
      )
      .get(id, id, id, id, id, id, id);
    return { ...c, pages, job, counts };
  }

  r.post('/', (req, res) => {
    const body = parseBody(createSchema, req.body);
    const site = db.prepare('SELECT id, domain FROM websites WHERE id = ?').get(body.websiteId) as { id: number; domain: string } | undefined;
    if (!site) throw new HttpError(404, 'Website not found');
    const pageIds = [...new Set(body.pages.map((p) => p.pageId))].sort((a, b) => a - b);
    const valid = db.prepare(`SELECT id FROM pages WHERE website_id = ? AND id IN (${pageIds.map(() => '?').join(',')})`).all(site.id, ...pageIds) as { id: number }[];
    if (valid.length !== pageIds.length) throw new HttpError(400, 'One or more selected pages do not belong to this website');
    const hash = crypto.createHash('sha256').update(pageIds.join(',')).digest('hex').slice(0, 32);
    // Duplicate campaign prevention: same website + same page set while active/paused
    const dupe = db.prepare("SELECT id FROM campaigns WHERE website_id = ? AND page_set_hash = ? AND status IN ('active','paused')").get(site.id, hash) as { id: number } | undefined;
    if (dupe) {
      res.status(409).json({ error: 'An active campaign already exists for exactly these pages.', campaignId: dupe.id, campaign: detail(dupe.id) });
      return;
    }
    const start = today();
    const end = today(new Date(Date.now() + (body.durationDays - 1) * 86400000));
    const name = body.name?.trim() || `${site.domain} — ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
    const perPage = Math.max(1, Math.round(body.dailyTarget / pageIds.length));
    const id = db.transaction(() => {
      const info = db
        .prepare(
          'INSERT INTO campaigns (website_id, name, slug, daily_target, country, language, audience, duration_days, start_date, end_date, page_set_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        )
        .run(site.id, name, slugify(name), body.dailyTarget, body.country ?? null, body.language ?? null, body.audience ?? null, body.durationDays, start, end, hash);
      const cid = Number(info.lastInsertRowid);
      const ins = db.prepare('INSERT INTO campaign_pages (campaign_id, page_id, country, language, audience, duration_days, daily_goal, priority) VALUES (?,?,?,?,?,?,?,?)');
      for (const p of body.pages) {
        ins.run(cid, p.pageId, p.country ?? body.country ?? null, p.language ?? body.language ?? null, p.audience ?? body.audience ?? null, p.durationDays ?? body.durationDays, p.dailyGoal ?? perPage, p.priority ?? 'medium');
      }
      return cid;
    })();
    const job = runJob(id, site.id);
    res.status(201).json({ campaign: detail(id), job });
  });

  r.get('/', (req, res) => {
    const websiteId = req.query.websiteId ? intParam(req.query.websiteId) : null;
    const rows = db
      .prepare(`SELECT c.id FROM campaigns c ${websiteId ? 'WHERE c.website_id = ?' : ''} ORDER BY c.created_at DESC, c.id DESC`)
      .all(...(websiteId ? [websiteId] : [])) as { id: number }[];
    res.json(
      rows.map(({ id }) => {
        const d = detail(id)!;
        const p = campaignProgress(db, id);
        return { ...d, progress: p && { today: p.today, last7: p.last7, total: p.total, gap: p.gap, gapPct: p.gapPct, trackingInstalled: p.trackingInstalled } };
      }),
    );
  });

  r.get('/:id', (req, res) => {
    const d = detail(intParam(req.params.id));
    if (!d) throw new HttpError(404, 'Campaign not found');
    res.json(d);
  });

  r.get('/:id/progress', (req, res) => {
    const p = campaignProgress(db, intParam(req.params.id));
    if (!p) throw new HttpError(404, 'Campaign not found');
    res.json({ ...p, recommendations: gapRecommendations(db, p) });
  });

  r.patch('/:id', (req, res) => {
    const id = intParam(req.params.id);
    const body = parseBody(
      z.object({
        name: z.string().min(1).max(120).optional(),
        status: z.enum(['active', 'paused', 'completed']).optional(),
        dailyTarget: z.number().int().min(1).max(1_000_000).optional(),
        country: z.string().max(60).nullable().optional(),
        language: z.string().max(30).nullable().optional(),
        audience: z.string().max(200).nullable().optional(),
        durationDays: z.number().int().min(1).max(365).optional(),
      }),
      req.body,
    );
    const c = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id) as { start_date: string; status: string; website_id: number; page_set_hash: string } | undefined;
    if (!c) throw new HttpError(404, 'Campaign not found');
    if (body.status === 'active' && c.status === 'completed') {
      const dupe = db.prepare("SELECT id FROM campaigns WHERE website_id = ? AND page_set_hash = ? AND status IN ('active','paused') AND id != ?").get(c.website_id, c.page_set_hash, id);
      if (dupe) throw new HttpError(409, 'Another active campaign already targets these pages');
    }
    const sets: string[] = [];
    const vals: unknown[] = [];
    const map: Record<string, string> = { name: 'name', status: 'status', dailyTarget: 'daily_target', country: 'country', language: 'language', audience: 'audience', durationDays: 'duration_days' };
    for (const [k, col] of Object.entries(map)) {
      const v = (body as Record<string, unknown>)[k];
      if (v !== undefined) {
        sets.push(`${col} = ?`);
        vals.push(v);
      }
    }
    if (body.durationDays) {
      sets.push('end_date = ?');
      vals.push(today(new Date(new Date(`${c.start_date}T00:00:00Z`).getTime() + (body.durationDays - 1) * 86400000)));
    }
    if (sets.length) db.prepare(`UPDATE campaigns SET ${sets.join(', ')}, updated_at = datetime('now') WHERE id = ?`).run(...vals, id);
    res.json(detail(id));
  });

  r.post('/:id/run', (req, res) => {
    const id = intParam(req.params.id);
    const c = db.prepare('SELECT website_id, status FROM campaigns WHERE id = ?').get(id) as { website_id: number; status: string } | undefined;
    if (!c) throw new HttpError(404, 'Campaign not found');
    res.json({ job: runJob(id, c.website_id) });
  });

  r.delete('/:id', (req, res) => {
    const id = intParam(req.params.id);
    db.prepare("UPDATE jobs SET status = 'cancelled' WHERE campaign_id = ? AND status IN ('queued','running')").run(id);
    const info = db.prepare('DELETE FROM campaigns WHERE id = ?').run(id);
    if (!info.changes) throw new HttpError(404, 'Campaign not found');
    res.json({ deleted: true });
  });

  // ----- module outputs -----
  r.get('/:id/seo', (req, res) => {
    const rows = db
      .prepare(
        `SELECT cp.id campaign_page_id, cp.page_id, p.url, p.title, sr.data, sr.created_at FROM campaign_pages cp JOIN pages p ON p.id = cp.page_id
         LEFT JOIN seo_reports sr ON sr.campaign_page_id = cp.id WHERE cp.campaign_id = ? ORDER BY cp.id`,
      )
      .all(intParam(req.params.id)) as { data: string | null }[];
    res.json(rows.map((x) => ({ ...x, data: json(x.data, null) })));
  });

  r.get('/:id/assets', (req, res) => {
    const q = z.object({ module: z.enum(['social', 'distribution']).optional(), channel: z.string().max(30).optional(), status: z.string().max(20).optional() }).parse(req.query);
    const where = ['a.campaign_id = ?'];
    const params: unknown[] = [intParam(req.params.id)];
    if (q.module) (where.push('a.module = ?'), params.push(q.module));
    if (q.channel) (where.push('a.channel = ?'), params.push(q.channel));
    if (q.status) (where.push('a.status = ?'), params.push(q.status));
    const rows = db
      .prepare(
        `SELECT a.*, p.url page_url, p.title page_title, (SELECT COUNT(*) FROM link_clicks lc WHERE lc.code = a.link_code) clicks,
                (SELECT COUNT(*) FROM sessions s WHERE s.link_code = a.link_code) visits
         FROM assets a JOIN campaign_pages cp ON cp.id = a.campaign_page_id JOIN pages p ON p.id = cp.page_id WHERE ${where.join(' AND ')} ORDER BY a.campaign_page_id, a.module DESC, a.id`,
      )
      .all(...params);
    res.json(rows);
  });

  r.get('/:id/referrals', (req, res) => {
    res.json(db.prepare('SELECT * FROM referral_opportunities WHERE campaign_id = ? ORDER BY relevance DESC, id').all(intParam(req.params.id)));
  });

  r.get('/:id/internal', (req, res) => {
    res.json(
      db
        .prepare(
          `SELECT r.*, p.url page_url, t.url target_url FROM internal_recs r LEFT JOIN pages p ON p.id = r.page_id LEFT JOIN pages t ON t.id = r.target_page_id
           WHERE r.campaign_id = ? ORDER BY CASE r.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, r.id`,
        )
        .all(intParam(req.params.id)),
    );
  });

  r.get('/:id/ideas', (req, res) => {
    const rows = db
      .prepare(
        `SELECT i.*, p.url page_url, p.title page_title FROM content_ideas i JOIN campaign_pages cp ON cp.id = i.campaign_page_id JOIN pages p ON p.id = cp.page_id
         WHERE i.campaign_id = ? ORDER BY i.priority_score DESC, i.id`,
      )
      .all(intParam(req.params.id)) as Record<string, string>[];
    res.json(rows.map((x) => ({ ...x, supporting_topics: json(x.supporting_topics, []), headings: json(x.headings, []), faqs: json(x.faqs, []), internal_links: json(x.internal_links, []) })));
  });

  r.get('/:id/links', (req, res) => {
    res.json(
      db
        .prepare(
          `SELECT t.*, (SELECT COUNT(*) FROM link_clicks lc WHERE lc.code = t.code) clicks, (SELECT COUNT(*) FROM sessions s WHERE s.link_code = t.code) visits
           FROM tracking_links t WHERE t.campaign_id = ? ORDER BY clicks DESC, t.created_at`,
        )
        .all(intParam(req.params.id)),
    );
  });

  r.get('/:id/export/:kind', (req, res) => {
    const id = intParam(req.params.id);
    const kind = String(req.params.kind).replace(/\.csv$/, '');
    let rows: Record<string, unknown>[];
    switch (kind) {
      case 'assets':
        rows = db.prepare('SELECT a.id, a.module, a.channel, a.kind, a.title, a.body, a.destination_url, a.tracking_url, a.status, a.posted_url, p.url page_url FROM assets a JOIN campaign_pages cp ON cp.id = a.campaign_page_id JOIN pages p ON p.id = cp.page_id WHERE a.campaign_id = ?').all(id) as Record<string, unknown>[];
        break;
      case 'referrals':
        rows = db.prepare('SELECT category, name, url, relevance, reason, instructions, suggested_message, status, notes FROM referral_opportunities WHERE campaign_id = ? ORDER BY relevance DESC').all(id) as Record<string, unknown>[];
        break;
      case 'ideas':
        rows = db.prepare('SELECT title, intent, format, priority, priority_score, status, headings, faqs, supporting_topics FROM content_ideas WHERE campaign_id = ? ORDER BY priority_score DESC').all(id) as Record<string, unknown>[];
        break;
      case 'internal':
        rows = db.prepare('SELECT type, priority, title, detail, suggestion, status FROM internal_recs WHERE campaign_id = ?').all(id) as Record<string, unknown>[];
        break;
      case 'links':
        rows = db.prepare('SELECT t.code, t.channel, t.destination_url, t.utm_source, t.utm_medium, t.utm_campaign, t.utm_content, (SELECT COUNT(*) FROM link_clicks lc WHERE lc.code = t.code) clicks FROM tracking_links t WHERE t.campaign_id = ?').all(id) as Record<string, unknown>[];
        break;
      case 'progress': {
        const p = campaignProgress(db, id);
        if (!p) throw new HttpError(404, 'Campaign not found');
        rows = p.daily.map((d) => ({ day: d.day, daily_target: d.target, actual_visitors_to_target_pages: d.targetPageVisitors, campaign_attributed_visitors: d.campaignVisitors, tracking_link_clicks: d.clicks, gap: Math.max(0, d.target - d.targetPageVisitors) }));
        break;
      }
      default:
        throw new HttpError(404, 'Unknown export');
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="campaign-${id}-${kind}.csv"`);
    res.send(toCsv(rows));
  });

  return r;
}

export function itemsRouter(deps: AppDeps): Router {
  const { db } = deps;
  const r = Router();

  r.get('/target-pages', (_req, res) => {
    res.json(
      db
        .prepare(
          `SELECT cp.*, p.url, p.title, p.page_type, p.status_code, p.promotion_score, c.name campaign_name, c.status campaign_status, c.website_id, w.domain
           FROM campaign_pages cp JOIN pages p ON p.id = cp.page_id JOIN campaigns c ON c.id = cp.campaign_id JOIN websites w ON w.id = c.website_id
           ORDER BY c.created_at DESC, cp.id`,
        )
        .all(),
    );
  });

  r.patch('/campaign-pages/:id', (req, res) => {
    const id = intParam(req.params.id);
    const body = parseBody(
      z.object({
        country: z.string().max(60).nullable().optional(),
        language: z.string().max(30).nullable().optional(),
        audience: z.string().max(200).nullable().optional(),
        durationDays: z.number().int().min(1).max(365).optional(),
        dailyGoal: z.number().int().min(0).max(1_000_000).optional(),
        priority: PRIORITY.optional(),
        status: z.enum(['active', 'paused', 'completed']).optional(),
      }),
      req.body,
    );
    const map: Record<string, string> = { country: 'country', language: 'language', audience: 'audience', durationDays: 'duration_days', dailyGoal: 'daily_goal', priority: 'priority', status: 'status' };
    const sets: string[] = [];
    const vals: unknown[] = [];
    for (const [k, col] of Object.entries(map)) {
      const v = (body as Record<string, unknown>)[k];
      if (v !== undefined) (sets.push(`${col} = ?`), vals.push(v));
    }
    if (!sets.length) throw new HttpError(400, 'Nothing to update');
    const info = db.prepare(`UPDATE campaign_pages SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
    if (!info.changes) throw new HttpError(404, 'Target page not found');
    res.json(db.prepare('SELECT * FROM campaign_pages WHERE id = ?').get(id));
  });

  r.patch('/assets/:id', (req, res) => {
    const id = intParam(req.params.id);
    const body = parseBody(
      z.object({ status: z.enum(['draft', 'approved', 'posted', 'rejected']).optional(), body: z.string().min(1).max(40000).optional(), postedUrl: z.string().url().max(2048).nullable().optional() }),
      req.body,
    );
    const a = db.prepare('SELECT id FROM assets WHERE id = ?').get(id);
    if (!a) throw new HttpError(404, 'Asset not found');
    db.prepare("UPDATE assets SET status = COALESCE(?, status), body = COALESCE(?, body), posted_url = COALESCE(?, posted_url), updated_at = datetime('now') WHERE id = ?").run(
      body.status ?? null,
      body.body ?? null,
      body.postedUrl ?? null,
      id,
    );
    res.json(db.prepare('SELECT * FROM assets WHERE id = ?').get(id));
  });

  r.patch('/referrals/:id', (req, res) => {
    const id = intParam(req.params.id);
    const body = parseBody(z.object({ status: z.enum(['todo', 'in_progress', 'submitted', 'live', 'rejected', 'skipped']).optional(), notes: z.string().max(2000).nullable().optional() }), req.body);
    const info = db.prepare("UPDATE referral_opportunities SET status = COALESCE(?, status), notes = COALESCE(?, notes), updated_at = datetime('now') WHERE id = ?").run(body.status ?? null, body.notes ?? null, id);
    if (!info.changes) throw new HttpError(404, 'Referral opportunity not found');
    res.json(db.prepare('SELECT * FROM referral_opportunities WHERE id = ?').get(id));
  });

  r.patch('/internal-recs/:id', (req, res) => {
    const id = intParam(req.params.id);
    const body = parseBody(z.object({ status: z.enum(['open', 'done', 'dismissed']) }), req.body);
    const info = db.prepare('UPDATE internal_recs SET status = ? WHERE id = ?').run(body.status, id);
    if (!info.changes) throw new HttpError(404, 'Recommendation not found');
    res.json(db.prepare('SELECT * FROM internal_recs WHERE id = ?').get(id));
  });

  r.patch('/ideas/:id', (req, res) => {
    const id = intParam(req.params.id);
    const body = parseBody(z.object({ status: z.enum(['proposed', 'approved', 'in_progress', 'published', 'rejected']) }), req.body);
    const info = db.prepare('UPDATE content_ideas SET status = ? WHERE id = ?').run(body.status, id);
    if (!info.changes) throw new HttpError(404, 'Idea not found');
    res.json(db.prepare('SELECT * FROM content_ideas WHERE id = ?').get(id));
  });

  return r;
}
