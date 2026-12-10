import type { AppConfig } from '../config.js';
import type { DB } from '../db.js';
import { nowIso } from '../db.js';
import { auditWebsite } from '../analysis/siteAudit.js';
import { getSettings } from '../lib/settings.js';
import { log } from '../lib/logger.js';
import { safeFetch, type FetchOptions, type FetchResult } from '../security/net.js';
import { extractPage, normalizeUrl } from './extract.js';
import { discoverSitemaps, fetchRobots, type RobotsInfo } from './robots-sitemap.js';

export interface CrawlContext {
  db: DB;
  config: AppConfig;
  websiteId: number;
  progress: (fraction: number, message: string) => void;
  isCancelled: () => boolean;
}

export interface CrawlSummary {
  available: boolean;
  homepageStatus: number | null;
  robotsFound: boolean;
  sitemapFiles: number;
  sitemapUrls: number;
  pagesCrawled: number;
  pagesBlocked: number;
  pagesErrored: number;
  brokenLinks: number;
  issues: number;
  limitReached: boolean;
}

const SKIP_EXT = /\.(jpe?g|png|gif|webp|svg|ico|bmp|tiff?|avif|pdf|zip|gz|rar|7z|tar|mp3|mp4|m4a|wav|ogg|webm|mov|avi|wmv|exe|dmg|msi|apk|css|js|mjs|json|xml|rss|atom|txt|csv|xlsx?|docx?|pptx?|woff2?|ttf|eot)$/i;

export function hostKey(host: string): string {
  return host.toLowerCase().replace(/^www\./, '');
}

export function fetchOptionsFor(db: DB, config: AppConfig): FetchOptions {
  return {
    policy: { allowPrivateTargets: config.allowPrivateTargets },
    timeoutMs: config.requestTimeoutMs,
    maxBytes: config.maxResponseBytes,
    userAgent: config.userAgent,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Store a fetched (or failed) page and its outgoing links. Returns internal link URLs to crawl next. */
export function storePage(
  db: DB,
  websiteId: number,
  url: string,
  depth: number,
  res: FetchResult | null,
  err: string | null,
  isSameSite: (u: URL) => boolean,
  extra: { inSitemap?: boolean; lastmod?: string | null; isCustom?: boolean } = {},
): { pageId: number; internal: string[] } {
  const ctype = res?.headers['content-type'] ?? null;
  const isHtml = Boolean(res && res.status < 400 && /html|xhtml/i.test(ctype ?? 'text/html') && /<html|<body|<head|<!doctype/i.test(res.body.slice(0, 3000)));
  const ex = isHtml && res ? extractPage(res.body, res.finalUrl) : null;
  const upsert = db.prepare(`
    INSERT INTO pages (website_id, url, final_url, canonical_url, status_code, content_type, fetch_error, title, meta_description, h1, headings,
      body_text, word_count, lang, internal_links_out, external_links_out, in_sitemap, sitemap_lastmod, last_modified, published_date,
      response_ms, html_bytes, has_viewport, schema_types, og, images_count, images_missing_alt, images_missing_dimensions, scripts_count,
      blocking_scripts, stylesheets_count, depth, noindex, robots_blocked, is_custom, crawled_at)
    VALUES (@website_id, @url, @final_url, @canonical_url, @status_code, @content_type, @fetch_error, @title, @meta_description, @h1, @headings,
      @body_text, @word_count, @lang, @internal_links_out, @external_links_out, @in_sitemap, @sitemap_lastmod, @last_modified, @published_date,
      @response_ms, @html_bytes, @has_viewport, @schema_types, @og, @images_count, @images_missing_alt, @images_missing_dimensions, @scripts_count,
      @blocking_scripts, @stylesheets_count, @depth, @noindex, 0, @is_custom, @crawled_at)
    ON CONFLICT(website_id, url) DO UPDATE SET final_url=excluded.final_url, canonical_url=excluded.canonical_url, status_code=excluded.status_code,
      content_type=excluded.content_type, fetch_error=excluded.fetch_error, title=excluded.title, meta_description=excluded.meta_description,
      h1=excluded.h1, headings=excluded.headings, body_text=excluded.body_text, word_count=excluded.word_count, lang=excluded.lang,
      internal_links_out=excluded.internal_links_out, external_links_out=excluded.external_links_out,
      in_sitemap=MAX(pages.in_sitemap, excluded.in_sitemap), sitemap_lastmod=COALESCE(excluded.sitemap_lastmod, pages.sitemap_lastmod),
      last_modified=excluded.last_modified, published_date=excluded.published_date, response_ms=excluded.response_ms, html_bytes=excluded.html_bytes,
      has_viewport=excluded.has_viewport, schema_types=excluded.schema_types, og=excluded.og, images_count=excluded.images_count,
      images_missing_alt=excluded.images_missing_alt, images_missing_dimensions=excluded.images_missing_dimensions, scripts_count=excluded.scripts_count,
      blocking_scripts=excluded.blocking_scripts, stylesheets_count=excluded.stylesheets_count, depth=MIN(pages.depth, excluded.depth),
      noindex=excluded.noindex, robots_blocked=0, is_custom=MAX(pages.is_custom, excluded.is_custom), crawled_at=excluded.crawled_at
  `);
  const internal: string[] = [];
  const external: string[] = [];
  for (const l of ex?.links ?? []) {
    try {
      (isSameSite(new URL(l.url)) ? internal : external).push(l.url);
    } catch {
      /* skip */
    }
  }
  const row = {
    website_id: websiteId,
    url,
    final_url: res?.finalUrl ?? null,
    canonical_url: ex?.canonical ?? null,
    status_code: res?.status ?? null,
    content_type: ctype,
    fetch_error: err ? err.slice(0, 300) : res?.truncated ? null : null,
    title: ex?.title ?? null,
    meta_description: ex?.metaDescription ?? null,
    h1: ex?.h1 ?? null,
    headings: JSON.stringify(ex?.headings ?? []),
    body_text: ex?.bodyText ?? null,
    word_count: ex?.wordCount ?? 0,
    lang: ex?.lang ?? null,
    internal_links_out: new Set(internal).size,
    external_links_out: new Set(external).size,
    in_sitemap: extra.inSitemap ? 1 : 0,
    sitemap_lastmod: extra.lastmod ?? null,
    last_modified: res?.headers['last-modified'] ?? null,
    published_date: ex?.publishedDate ?? null,
    response_ms: res?.ms ?? null,
    html_bytes: res?.bytes ?? null,
    has_viewport: ex?.hasViewport ? 1 : 0,
    schema_types: JSON.stringify(ex?.schemaTypes ?? []),
    og: JSON.stringify(ex?.og ?? {}),
    images_count: ex?.imagesCount ?? 0,
    images_missing_alt: ex?.imagesMissingAlt ?? 0,
    images_missing_dimensions: ex?.imagesMissingDimensions ?? 0,
    scripts_count: ex?.scriptsCount ?? 0,
    blocking_scripts: ex?.blockingScripts ?? 0,
    stylesheets_count: ex?.stylesheetsCount ?? 0,
    depth,
    noindex: ex?.noindex ? 1 : 0,
    is_custom: extra.isCustom ? 1 : 0,
    crawled_at: nowIso(),
  };
  let pageId = 0;
  db.transaction(() => {
    upsert.run(row);
    pageId = (db.prepare('SELECT id FROM pages WHERE website_id = ? AND url = ?').get(websiteId, url) as { id: number }).id;
    db.prepare('DELETE FROM links WHERE from_page_id = ?').run(pageId);
    const ins = db.prepare('INSERT INTO links (website_id, from_page_id, to_url, anchor, is_internal, in_nav, nofollow) VALUES (?,?,?,?,?,?,?)');
    for (const l of ex?.links ?? []) {
      let same = false;
      try {
        same = isSameSite(new URL(l.url));
      } catch {
        continue;
      }
      ins.run(websiteId, pageId, l.url, l.anchor, same ? 1 : 0, l.inNav ? 1 : 0, l.nofollow ? 1 : 0);
    }
  })();
  const follow = ex && !ex.nofollowPage ? [...new Set(internal)] : [];
  return { pageId, internal: follow };
}

function markBlocked(db: DB, websiteId: number, url: string, depth: number, inSitemap: boolean): void {
  db.prepare(
    `INSERT INTO pages (website_id, url, depth, robots_blocked, in_sitemap, crawled_at) VALUES (?,?,?,1,?,?)
     ON CONFLICT(website_id, url) DO UPDATE SET robots_blocked = 1, crawled_at = excluded.crawled_at`,
  ).run(websiteId, url, depth, inSitemap ? 1 : 0, nowIso());
}

export function sameSiteMatcher(baseHost: string): (u: URL) => boolean {
  const key = hostKey(baseHost);
  return (u: URL) => hostKey(u.hostname) === key && (u.protocol === 'http:' || u.protocol === 'https:');
}

/** Fetch a single URL on the website (used for custom URLs added by the user). */
export async function fetchSinglePage(db: DB, config: AppConfig, websiteId: number, rawUrl: string, robots?: RobotsInfo): Promise<number> {
  const site = db.prepare('SELECT * FROM websites WHERE id = ?').get(websiteId) as { base_url: string };
  const base = new URL(site.base_url);
  const isSame = sameSiteMatcher(base.hostname);
  const url = normalizeUrl(rawUrl, site.base_url);
  if (!url || !isSame(new URL(url))) throw new Error('Custom URLs must belong to the same website');
  const opts = fetchOptionsFor(db, config);
  const r = robots ?? (await fetchRobots(base.origin, opts, 'OrganicTrafficEngineBot'));
  if (r.robots.isAllowed(url, config.userAgent) === false) {
    markBlocked(db, websiteId, url, 1, false);
    db.prepare('UPDATE pages SET is_custom = 1 WHERE website_id = ? AND url = ?').run(websiteId, url);
    return (db.prepare('SELECT id FROM pages WHERE website_id = ? AND url = ?').get(websiteId, url) as { id: number }).id;
  }
  let res: FetchResult | null = null;
  let err: string | null = null;
  try {
    res = await safeFetch(url, { ...opts, allowRedirect: (to) => isSame(to) });
  } catch (e) {
    err = (e as Error).message;
  }
  const { pageId } = storePage(db, websiteId, url, 1, res, err, isSame, { isCustom: true });
  auditWebsite(db, websiteId);
  return pageId;
}

/**
 * When the site turns out to live on a different origin (e.g. http instead of https),
 * move rows created under the guessed origin (the placeholder homepage, custom URLs)
 * to the real one so they are not left behind as unreachable duplicates.
 */
export function migratePageOrigins(db: DB, websiteId: number, from: string, to: string): void {
  const rows = db.prepare('SELECT id, url FROM pages WHERE website_id = ? AND url LIKE ?').all(websiteId, `${from}/%`) as { id: number; url: string }[];
  const find = db.prepare('SELECT id FROM pages WHERE website_id = ? AND url = ?');
  const tx = db.transaction(() => {
    for (const r of rows) {
      const newUrl = to + r.url.slice(from.length);
      const existing = find.get(websiteId, newUrl) as { id: number } | undefined;
      if (!existing) {
        db.prepare('UPDATE pages SET url = ?, fetch_error = NULL WHERE id = ?').run(newUrl, r.id);
      } else {
        // Re-point campaign selections to the surviving row, then drop the duplicate.
        db.prepare('UPDATE OR IGNORE campaign_pages SET page_id = ? WHERE page_id = ?').run(existing.id, r.id);
        db.prepare('DELETE FROM pages WHERE id = ?').run(r.id);
      }
    }
  });
  tx();
}

export async function crawlWebsite(ctx: CrawlContext): Promise<CrawlSummary> {
  const { db, config, websiteId } = ctx;
  const settings = getSettings(db, config);
  const site = db.prepare('SELECT * FROM websites WHERE id = ?').get(websiteId) as { id: number; base_url: string; domain: string } | undefined;
  if (!site) throw new Error('Website not found');
  const opts = fetchOptionsFor(db, config);
  db.prepare("UPDATE websites SET status = 'crawling', error = NULL, updated_at = datetime('now') WHERE id = ?").run(websiteId);

  // 1-2. availability check (and follow http->https / www redirects on the same domain)
  ctx.progress(0.02, 'Checking website availability');
  let origin = new URL(site.base_url).origin;
  let isSame = sameSiteMatcher(new URL(origin).hostname);
  let home: FetchResult | null = null;
  let homeErr: string | null = null;
  const tryOrigins = [origin];
  if (origin.startsWith('https://')) tryOrigins.push(origin.replace('https://', 'http://'));
  for (const o of tryOrigins) {
    try {
      home = await safeFetch(`${o}/`, { ...opts, allowRedirect: (to) => isSame(to) });
      homeErr = null;
      const finalOrigin = new URL(home.finalUrl).origin;
      if (isSame(new URL(home.finalUrl))) origin = finalOrigin;
      break;
    } catch (e) {
      homeErr = (e as Error).message;
    }
  }
  if (!home) {
    db.prepare("UPDATE websites SET status = 'error', error = ?, updated_at = datetime('now') WHERE id = ?").run(`Website is not reachable: ${homeErr}`, websiteId);
    throw new Error(`Website is not reachable: ${homeErr}`);
  }
  if (origin !== new URL(site.base_url).origin) {
    db.prepare('UPDATE websites SET base_url = ? WHERE id = ?').run(origin, websiteId);
    migratePageOrigins(db, websiteId, new URL(site.base_url).origin, origin);
  }
  isSame = sameSiteMatcher(new URL(origin).hostname);

  // 3. robots.txt
  ctx.progress(0.05, 'Reading robots.txt');
  const uaToken = 'OrganicTrafficEngineBot';
  const robots = await fetchRobots(origin, opts, uaToken);
  const allowed = (u: string) => robots.robots.isAllowed(u, config.userAgent) !== false;

  // 4-5. sitemaps
  ctx.progress(0.08, 'Discovering sitemaps');
  const sm = await discoverSitemaps(origin, robots.sitemaps, opts, isSame, { maxFiles: 50, maxUrls: Math.max(settings.crawlMaxPages * 5, 1000) });
  db.prepare(
    "UPDATE websites SET robots_txt = ?, robots_found = ?, sitemap_urls = ?, sitemap_url_count = ?, updated_at = datetime('now') WHERE id = ?",
  ).run(robots.text || null, robots.found ? 1 : 0, JSON.stringify(sm.sitemapFiles), sm.entries.length, websiteId);
  const sitemapMap = new Map(sm.entries.map((e) => [e.url, e.lastmod]));

  // 6. crawl (BFS, robots-aware, rate limited)
  const delay = Math.max(settings.crawlDelayMs, (robots.crawlDelaySec ?? 0) * 1000);
  const concurrency = robots.crawlDelaySec ? 1 : settings.crawlConcurrency;
  const maxPages = settings.crawlMaxPages;
  const queue: { url: string; depth: number }[] = [];
  const seen = new Set<string>();
  const enqueue = (u: string, depth: number) => {
    const n = normalizeUrl(u, origin);
    if (!n || seen.has(n)) return;
    let parsed: URL;
    try {
      parsed = new URL(n);
    } catch {
      return;
    }
    if (!isSame(parsed) || SKIP_EXT.test(parsed.pathname)) return;
    seen.add(n);
    queue.push({ url: n, depth });
  };
  enqueue(`${origin}/`, 0);
  for (const e of sm.entries) enqueue(e.url, 1);

  let crawled = 0;
  let blocked = 0;
  let errored = 0;
  let limitReached = false;
  const homeUrl = normalizeUrl(`${origin}/`, origin)!;

  const worker = async () => {
    while (queue.length) {
      if (ctx.isCancelled()) return;
      if (crawled >= maxPages) {
        limitReached = queue.length > 0;
        return;
      }
      const item = queue.shift()!;
      if (!allowed(item.url)) {
        blocked++;
        markBlocked(db, websiteId, item.url, item.depth, sitemapMap.has(item.url));
        continue;
      }
      crawled++;
      let res: FetchResult | null = null;
      let err: string | null = null;
      if (item.url === homeUrl && home && crawled === 1) res = home;
      else {
        try {
          res = await safeFetch(item.url, { ...opts, allowRedirect: (to) => isSame(to) });
        } catch (e) {
          err = (e as Error).message;
        }
      }
      if (err || (res && res.status >= 400)) errored++;
      try {
        const { internal } = storePage(db, websiteId, item.url, item.depth, res, err, isSame, {
          inSitemap: sitemapMap.has(item.url),
          lastmod: sitemapMap.get(item.url) ?? null,
        });
        // follow the final URL after same-site redirects, too
        if (res && res.finalUrl !== item.url) enqueue(res.finalUrl, item.depth);
        for (const l of internal) enqueue(l, item.depth + 1);
      } catch (e) {
        log.warn('crawler', `Failed to store ${item.url}`, e);
      }
      const total = Math.min(maxPages, crawled + queue.length);
      ctx.progress(0.1 + 0.75 * (crawled / Math.max(1, total)), `Crawled ${crawled} page(s), ${queue.length} queued`);
      if (delay) await sleep(delay);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  if (ctx.isCancelled()) throw new Error('Crawl cancelled');

  // 7. check a bounded sample of external links + internal links that were not crawled
  ctx.progress(0.87, 'Checking links for broken destinations');
  const toCheck = db
    .prepare(
      `SELECT to_url, MIN(is_internal) is_internal FROM links WHERE website_id = ? AND to_page_id IS NULL AND status_code IS NULL
       GROUP BY to_url LIMIT 60`,
    )
    .all(websiteId) as { to_url: string; is_internal: number }[];
  const pageUrls = new Set((db.prepare('SELECT url FROM pages WHERE website_id = ?').all(websiteId) as { url: string }[]).map((r) => r.url));
  const setStatus = db.prepare('UPDATE links SET status_code = ?, check_error = ? WHERE website_id = ? AND to_url = ?');
  for (const l of toCheck) {
    if (ctx.isCancelled()) break;
    if (pageUrls.has(l.to_url)) continue;
    if (l.is_internal && !allowed(l.to_url)) continue;
    try {
      let r = await safeFetch(l.to_url, { ...opts, method: 'HEAD', maxBytes: 1024, timeoutMs: Math.min(opts.timeoutMs, 8000) });
      if (r.status === 405 || r.status === 501 || r.status === 403) r = await safeFetch(l.to_url, { ...opts, maxBytes: 64 * 1024, timeoutMs: Math.min(opts.timeoutMs, 8000) });
      setStatus.run(r.status, null, websiteId, l.to_url);
    } catch (e) {
      const msg = (e as Error).message;
      // SSRF refusals are not "broken links" - record a neutral note instead
      if (/private or reserved|refusing|not allowed|Only standard/i.test(msg)) setStatus.run(null, null, websiteId, l.to_url);
      else setStatus.run(null, msg.slice(0, 200), websiteId, l.to_url);
    }
    if (delay) await sleep(Math.min(delay, 300));
  }

  ctx.progress(0.95, 'Analysing pages');
  const audit = auditWebsite(db, websiteId);
  const pagesDiscovered = (db.prepare('SELECT COUNT(*) c FROM pages WHERE website_id = ?').get(websiteId) as { c: number }).c;
  db.prepare(
    "UPDATE websites SET status = 'ready', last_crawl_at = datetime('now'), pages_discovered = ?, updated_at = datetime('now') WHERE id = ?",
  ).run(pagesDiscovered, websiteId);
  ctx.progress(1, `Crawl complete: ${crawled} page(s) crawled`);
  return {
    available: true,
    homepageStatus: home.status,
    robotsFound: robots.found,
    sitemapFiles: sm.sitemapFiles.filter((f) => f.type !== 'invalid').length,
    sitemapUrls: sm.entries.length,
    pagesCrawled: crawled,
    pagesBlocked: blocked,
    pagesErrored: errored,
    brokenLinks: audit.broken,
    issues: audit.issues,
    limitReached,
  };
}
