import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { json } from '../db.js';
import type { PageRow } from '../analysis/siteAudit.js';
import { normalizeUrl } from '../crawler/extract.js';
import { hostKey, sameSiteMatcher } from '../crawler/crawl.js';
import { checkDns, normalizeDomain } from '../security/net.js';
import { enqueueJob } from '../jobs/queue.js';
import { getSettings } from '../lib/settings.js';
import { snippetHtml } from '../analytics/snippet.js';
import { HttpError, parseBody, intParam } from './util.js';

export function websitesRouter(deps: AppDeps): Router {
  const { db, config } = deps;
  const r = Router();
  const policy = { allowPrivateTargets: config.allowPrivateTargets };

  function queueCrawl(websiteId: number, force: boolean) {
    const site = db.prepare('SELECT last_crawl_at, status FROM websites WHERE id = ?').get(websiteId) as { last_crawl_at: string | null; status: string };
    const s = getSettings(db, config);
    if (!force && site.last_crawl_at && site.status === 'ready') {
      const age = (Date.now() - new Date(`${site.last_crawl_at}Z`).getTime()) / 3600000;
      if (age < s.crawlCacheHours) return { job: null, cached: true };
    }
    const { job, created } = enqueueJob(db, { type: 'crawl', websiteId, dedupeKey: `crawl:${websiteId}` });
    if (created) db.prepare("UPDATE websites SET status = 'queued', updated_at = datetime('now') WHERE id = ?").run(websiteId);
    deps.notifyWorker();
    return { job, cached: false };
  }

  r.post('/', async (req, res) => {
    const body = parseBody(z.object({ domain: z.string().max(300), name: z.string().max(120).optional(), force: z.boolean().optional() }), req.body);
    let norm;
    try {
      norm = normalizeDomain(body.domain, policy);
      await checkDns(norm.hostname, policy);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    const domainKey = hostKey(norm.hostname) + (norm.port ? `:${norm.port}` : '');
    let site = db.prepare('SELECT * FROM websites WHERE domain = ?').get(domainKey) as { id: number } | undefined;
    let created = false;
    if (!site) {
      const info = db
        .prepare('INSERT INTO websites (domain, base_url, name, site_key) VALUES (?,?,?,?)')
        .run(domainKey, norm.origin, body.name?.trim() || null, crypto.randomBytes(12).toString('base64url'));
      site = { id: Number(info.lastInsertRowid) };
      created = true;
      // The homepage is available for selection immediately, before the crawl finishes.
      db.prepare("INSERT OR IGNORE INTO pages (website_id, url, depth, page_type) VALUES (?, ?, 0, 'homepage')").run(site.id, normalizeUrl(`${norm.origin}/`, norm.origin));
    } else if (body.name) {
      db.prepare('UPDATE websites SET name = ? WHERE id = ?').run(body.name.trim(), site.id);
    }
    const q = queueCrawl(site.id, Boolean(body.force));
    res.status(created ? 201 : 200).json({ website: getWebsite(site.id), created, crawlJob: q.job, cached: q.cached });
  });

  function getWebsite(id: number) {
    const w = db.prepare('SELECT * FROM websites WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!w) return null;
    const stats = db
      .prepare(
        `SELECT COUNT(*) pages, SUM(CASE WHEN status_code = 200 THEN 1 ELSE 0 END) ok, SUM(CASE WHEN status_code >= 400 OR fetch_error IS NOT NULL THEN 1 ELSE 0 END) errors,
                SUM(robots_blocked) blocked, SUM(promotable) promotable FROM pages WHERE website_id = ?`,
      )
      .get(id);
    const job = db.prepare("SELECT * FROM jobs WHERE website_id = ? AND type = 'crawl' ORDER BY id DESC LIMIT 1").get(id);
    return {
      ...w,
      robots_txt: undefined,
      sitemap_urls: json(w.sitemap_urls as string, []),
      stats,
      latestCrawlJob: job ?? null,
      snippet: snippetHtml(config.publicBaseUrl, w.site_key as string),
      campaigns: (db.prepare('SELECT COUNT(*) c FROM campaigns WHERE website_id = ?').get(id) as { c: number }).c,
    };
  }

  r.get('/', (_req, res) => {
    const rows = db.prepare('SELECT id FROM websites ORDER BY updated_at DESC').all() as { id: number }[];
    res.json(rows.map((x) => getWebsite(x.id)));
  });

  r.get('/:id', (req, res) => {
    const w = getWebsite(intParam(req.params.id));
    if (!w) throw new HttpError(404, 'Website not found');
    res.json(w);
  });

  r.get('/:id/robots', (req, res) => {
    const w = db.prepare('SELECT robots_txt, robots_found FROM websites WHERE id = ?').get(intParam(req.params.id)) as { robots_txt: string | null; robots_found: number } | undefined;
    if (!w) throw new HttpError(404, 'Website not found');
    res.json(w);
  });

  r.post('/:id/crawl', (req, res) => {
    const id = intParam(req.params.id);
    if (!db.prepare('SELECT 1 FROM websites WHERE id = ?').get(id)) throw new HttpError(404, 'Website not found');
    const q = queueCrawl(id, req.body?.force !== false);
    res.json(q);
  });

  r.delete('/:id', (req, res) => {
    const id = intParam(req.params.id);
    const active = db.prepare("SELECT 1 FROM jobs WHERE website_id = ? AND status IN ('queued','running')").get(id);
    if (active) db.prepare("UPDATE jobs SET status = 'cancelled' WHERE website_id = ? AND status IN ('queued','running')").run(id);
    const info = db.prepare('DELETE FROM websites WHERE id = ?').run(id);
    if (!info.changes) throw new HttpError(404, 'Website not found');
    res.json({ deleted: true });
  });

  r.get('/:id/pages', (req, res) => {
    const id = intParam(req.params.id);
    const q = z
      .object({
        type: z.string().optional(),
        q: z.string().max(200).optional(),
        promotable: z.enum(['1', '0']).optional(),
        issue: z.string().max(60).optional(),
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(200).default(50),
        sort: z.enum(['score', 'url', 'words', 'inbound', 'issues']).default('score'),
      })
      .parse(req.query);
    const where = ['website_id = ?'];
    const params: unknown[] = [id];
    if (q.type && q.type !== 'all') {
      where.push('page_type = ?');
      params.push(q.type);
    }
    if (q.q) {
      where.push('(url LIKE ? OR title LIKE ?)');
      params.push(`%${q.q}%`, `%${q.q}%`);
    }
    if (q.promotable) {
      where.push('promotable = ?');
      params.push(Number(q.promotable));
    }
    if (q.issue) {
      where.push('issues LIKE ?');
      params.push(`%"code":"${q.issue.replace(/[^a-z_]/g, '')}"%`);
    }
    const order = {
      score: "CASE page_type WHEN 'homepage' THEN 0 ELSE 1 END, promotion_score DESC, id",
      url: 'url',
      words: 'word_count DESC',
      inbound: 'inbound_internal DESC',
      issues: 'json_array_length(issues) DESC',
    }[q.sort];
    const total = (db.prepare(`SELECT COUNT(*) c FROM pages WHERE ${where.join(' AND ')}`).get(...params) as { c: number }).c;
    const rows = db
      .prepare(
        `SELECT id, url, title, meta_description, page_type, status_code, word_count, inbound_internal, internal_links_out, promotion_score, promotable,
                robots_blocked, noindex, is_custom, issues, crawled_at, fetch_error, canonical_url, in_sitemap
         FROM pages WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`,
      )
      .all(...params, q.pageSize, (q.page - 1) * q.pageSize) as (PageRow & { issues: string })[];
    const typeCounts = db.prepare('SELECT page_type, COUNT(*) c FROM pages WHERE website_id = ? GROUP BY page_type').all(id);
    res.json({ total, page: q.page, pageSize: q.pageSize, rows: rows.map((p) => ({ ...p, issues: json(p.issues, []) })), typeCounts });
  });

  r.post('/:id/custom-pages', (req, res) => {
    const id = intParam(req.params.id);
    const body = parseBody(z.object({ urls: z.array(z.string().max(2048)).min(1).max(50) }), req.body);
    const site = db.prepare('SELECT base_url FROM websites WHERE id = ?').get(id) as { base_url: string } | undefined;
    if (!site) throw new HttpError(404, 'Website not found');
    const isSame = sameSiteMatcher(new URL(site.base_url).hostname);
    const accepted: { url: string; pageId: number }[] = [];
    const rejected: { url: string; reason: string }[] = [];
    for (const raw of body.urls) {
      const n = normalizeUrl(raw.trim(), site.base_url);
      if (!n) {
        rejected.push({ url: raw, reason: 'Invalid URL' });
        continue;
      }
      if (!isSame(new URL(n))) {
        rejected.push({ url: raw, reason: 'URL must be on the same website' });
        continue;
      }
      db.prepare('INSERT INTO pages (website_id, url, depth, is_custom) VALUES (?,?,1,1) ON CONFLICT(website_id, url) DO UPDATE SET is_custom = 1').run(id, n);
      accepted.push({ url: n, pageId: (db.prepare('SELECT id FROM pages WHERE website_id = ? AND url = ?').get(id, n) as { id: number }).id });
    }
    let job = null;
    if (accepted.length) {
      job = enqueueJob(db, { type: 'fetch_pages', websiteId: id, payload: { urls: accepted.map((a) => a.url) } }).job;
      deps.notifyWorker();
    }
    res.json({ accepted, rejected, job });
  });

  r.get('/:id/audit', (req, res) => {
    const id = intParam(req.params.id);
    const pages = db.prepare('SELECT id, url, title, meta_description, issues, status_code FROM pages WHERE website_id = ?').all(id) as { id: number; url: string; title: string | null; meta_description: string | null; issues: string; status_code: number | null }[];
    const counts: Record<string, { code: string; severity: string; count: number; example: string }> = {};
    for (const p of pages) {
      for (const i of json<{ code: string; severity: string; message: string }[]>(p.issues, [])) {
        counts[i.code] ??= { code: i.code, severity: i.severity, count: 0, example: p.url };
        counts[i.code].count++;
      }
    }
    const broken = db
      .prepare(
        `SELECT p.url from_url, l.to_url, l.anchor, l.status_code, l.check_error, l.is_internal FROM links l JOIN pages p ON p.id = l.from_page_id
         WHERE l.website_id = ? AND (l.status_code >= 400 OR l.check_error IS NOT NULL) ORDER BY l.is_internal DESC LIMIT 500`,
      )
      .all(id);
    const group = (key: 'title' | 'meta_description') => {
      const m = new Map<string, string[]>();
      for (const p of pages) {
        const v = (p[key] ?? '').trim();
        if (!v || p.status_code !== 200) continue;
        m.set(v, [...(m.get(v) ?? []), p.url]);
      }
      return [...m.entries()].filter(([, u]) => u.length > 1).map(([value, urls]) => ({ value, urls }));
    };
    const site = db.prepare('SELECT sitemap_urls, robots_found, sitemap_url_count FROM websites WHERE id = ?').get(id) as { sitemap_urls: string; robots_found: number; sitemap_url_count: number } | undefined;
    if (!site) throw new HttpError(404, 'Website not found');
    res.json({
      issueCounts: Object.values(counts).sort((a, b) => b.count - a.count),
      brokenLinks: broken,
      duplicateTitles: group('title'),
      duplicateMetas: group('meta_description'),
      sitemapFiles: json(site.sitemap_urls, []),
      robotsFound: Boolean(site.robots_found),
      sitemapUrlCount: site.sitemap_url_count,
    });
  });

  return r;
}

export function pagesRouter(deps: AppDeps): Router {
  const { db } = deps;
  const r = Router();
  r.get('/:id', (req, res) => {
    const p = db.prepare('SELECT * FROM pages WHERE id = ?').get(intParam(req.params.id)) as PageRow | undefined;
    if (!p) throw new HttpError(404, 'Page not found');
    const outLinks = db.prepare('SELECT to_url, anchor, is_internal, in_nav, nofollow, status_code, check_error FROM links WHERE from_page_id = ? LIMIT 500').all(p.id);
    const inLinks = db.prepare('SELECT DISTINCT pg.url, l.anchor FROM links l JOIN pages pg ON pg.id = l.from_page_id WHERE l.to_page_id = ? LIMIT 500').all(p.id);
    res.json({ ...p, body_text: (p.body_text ?? '').slice(0, 3000), headings: json(p.headings, []), issues: json(p.issues, []), schema_types: json(p.schema_types, []), og: json(p.og, {}), outLinks, inLinks });
  });
  return r;
}
