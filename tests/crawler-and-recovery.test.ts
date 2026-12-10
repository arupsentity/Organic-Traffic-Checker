import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { extractPage, normalizeUrl } from '../server/crawler/extract.js';
import { migratePageOrigins } from '../server/crawler/crawl.js';
import { claimNextJob, enqueueJob, MAX_ATTEMPTS, recoverJobs } from '../server/jobs/queue.js';
import { openDb } from '../server/db.js';
import { startTestSite } from '../test-site/site.js';
import { makeHarness, waitForJob, type Harness } from './helpers.js';

describe('HTML extraction', () => {
  const html = `<!doctype html><html lang="en"><head>
    <title> Hello &amp; welcome </title><meta name="description" content="A test page">
    <link rel="canonical" href="/canonical"><meta name="robots" content="noindex">
    <meta name="viewport" content="width=device-width">
    <script type="application/ld+json">{"@type":"Article"}</script>
    <script>alert('x')</script></head><body>
    <nav><a href="/menu">Menu item</a></nav>
    <h1>Main <b>heading</b></h1><h2>Sub</h2><p>Body text with <a href="/a?utm_source=x#frag">a link</a>.</p>
    <img src="a.png"><a href="mailto:x@y.z">mail</a><a href="javascript:alert(1)">bad</a>
    <footer>Footer words</footer></body></html>`;
  const p = extractPage(html, 'https://site.example/page');

  it('extracts metadata, headings and robots directives as plain text', () => {
    expect(p.title).toBe('Hello & welcome');
    expect(p.metaDescription).toBe('A test page');
    expect(p.canonical).toBe('https://site.example/canonical');
    expect(p.noindex).toBe(true);
    expect(p.hasViewport).toBe(true);
    expect(p.h1).toBe('Main heading');
    expect(p.headings.map((h) => h.level)).toEqual([1, 2]);
    expect(p.schemaTypes).toContain('Article');
    expect(p.imagesMissingAlt).toBe(1);
  });

  it('keeps scripts and navigation chrome out of the body text', () => {
    expect(p.bodyText).toContain('Body text');
    expect(p.bodyText).not.toContain('alert');
    expect(p.bodyText).not.toContain('Menu item');
    expect(p.bodyText).not.toContain('Footer words');
  });

  it('normalises links and drops non-http and tracking parameters', () => {
    const hrefs = p.links.map((l) => l.url);
    expect(hrefs).toContain('https://site.example/a');
    expect(hrefs.some((h) => h.startsWith('mailto:') || h.startsWith('javascript:'))).toBe(false);
    expect(normalizeUrl('/x?b=2&a=1&utm_medium=y#top', 'https://site.example/')).toBe('https://site.example/x?a=1&b=2');
    expect(normalizeUrl('javascript:void(0)', 'https://site.example/')).toBeNull();
  });
});

describe('crawl limits and origin handling', () => {
  let h: Harness;
  afterEach(async () => h?.close());

  it('respects the configured maximum page count', async () => {
    const site = await startTestSite(0);
    try {
      h = makeHarness({ CRAWL_MAX_PAGES: '3' });
      h.db.prepare("INSERT INTO settings (key, value) VALUES ('crawlMaxPages', '3') ON CONFLICT(key) DO UPDATE SET value = '3'").run();
      const res = await request(h.app).post('/api/websites').send({ domain: site.url });
      const job = await waitForJob(h.db, res.body.crawlJob.id);
      expect(job.status).toBe('done');
      const crawled = h.db.prepare('SELECT COUNT(*) c FROM pages WHERE website_id = ? AND crawled_at IS NOT NULL AND status_code IS NOT NULL').get(res.body.website.id) as { c: number };
      expect(crawled.c).toBeLessThanOrEqual(3);
    } finally {
      await site.close();
    }
  });

  it('moves placeholder rows to the real origin instead of leaving duplicates', () => {
    h = makeHarness({}, { worker: false });
    const db = h.db;
    const w = db.prepare("INSERT INTO websites (domain, base_url, site_key) VALUES ('a.example', 'http://a.example', 'k-aexample1')").run().lastInsertRowid as number;
    const guessed = db.prepare("INSERT INTO pages (website_id, url, page_type) VALUES (?, 'https://a.example/', 'homepage')").run(w).lastInsertRowid as number;
    db.prepare("INSERT INTO pages (website_id, url) VALUES (?, 'https://a.example/custom')").run(w);
    const real = db.prepare("INSERT INTO pages (website_id, url, page_type) VALUES (?, 'http://a.example/', 'homepage')").run(w).lastInsertRowid as number;
    const c = db.prepare("INSERT INTO campaigns (website_id, name, slug, daily_target, start_date, end_date, page_set_hash, status) VALUES (?, 'c', 'c', 100, '2026-12-01', '2026-12-31', 'h', 'active')").run(w).lastInsertRowid as number;
    db.prepare('INSERT INTO campaign_pages (campaign_id, page_id) VALUES (?, ?)').run(c, guessed);
    migratePageOrigins(db, w, 'https://a.example', 'http://a.example');
    const urls = (db.prepare('SELECT url FROM pages WHERE website_id = ? ORDER BY url').all(w) as { url: string }[]).map((r) => r.url);
    expect(urls).toEqual(['http://a.example/', 'http://a.example/custom']);
    expect((db.prepare('SELECT page_id FROM campaign_pages WHERE campaign_id = ?').get(c) as { page_id: number }).page_id).toBe(real);
  });
});

describe('job queue persistence and recovery', () => {
  let h: Harness;
  afterEach(async () => h?.close());

  it('deduplicates active jobs', () => {
    h = makeHarness({}, { worker: false });
    const a = enqueueJob(h.db, { type: 'maintenance', dedupeKey: 'm' });
    const b = enqueueJob(h.db, { type: 'maintenance', dedupeKey: 'm' });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.job.id).toBe(a.job.id);
  });

  it('re-queues jobs interrupted by a crash and resumes them after a restart', async () => {
    h = makeHarness({}, { worker: false });
    const dir = h.dir;
    const dbPath = h.config.dbPath;
    const { job } = enqueueJob(h.db, { type: 'maintenance', dedupeKey: 'crashy' });
    const claimed = claimNextJob(h.db);
    expect(claimed?.id).toBe(job.id);
    // Simulate a crash: the process dies with the job still "running".
    h.db.close();

    const db2 = openDb(dbPath);
    expect((db2.prepare('SELECT status FROM jobs WHERE id = ?').get(job.id) as { status: string }).status).toBe('running');
    expect(recoverJobs(db2, { all: true })).toBe(1);
    expect((db2.prepare('SELECT status, message FROM jobs WHERE id = ?').get(job.id) as { status: string; message: string })).toMatchObject({ status: 'queued', message: 'Recovered after interruption' });
    db2.close();

    // A fresh server instance on the same data directory picks the job up and finishes it.
    h = makeHarness({}, { dir });
    const done = await waitForJob(h.db, job.id);
    expect(done.status).toBe('done');
  });

  it(`gives up after ${MAX_ATTEMPTS} interrupted attempts`, () => {
    h = makeHarness({}, { worker: false });
    const { job } = enqueueJob(h.db, { type: 'maintenance' });
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      expect(claimNextJob(h.db)?.id).toBe(job.id);
      recoverJobs(h.db, { all: true });
    }
    expect((h.db.prepare('SELECT status FROM jobs WHERE id = ?').get(job.id) as { status: string }).status).toBe('failed');
  });
});
