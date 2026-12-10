import type { DB } from '../db.js';
import { json } from '../db.js';

export type PageType = 'homepage' | 'landing' | 'category' | 'blog' | 'product' | 'utility' | 'other';

export interface Issue {
  code: string;
  severity: 'critical' | 'warning' | 'info';
  message: string;
}

export interface PageRow {
  id: number;
  website_id: number;
  url: string;
  final_url: string | null;
  canonical_url: string | null;
  status_code: number | null;
  fetch_error: string | null;
  title: string | null;
  meta_description: string | null;
  h1: string | null;
  headings: string;
  body_text: string | null;
  word_count: number;
  lang: string | null;
  internal_links_out: number;
  external_links_out: number;
  inbound_internal: number;
  in_sitemap: number;
  sitemap_lastmod: string | null;
  last_modified: string | null;
  published_date: string | null;
  response_ms: number | null;
  html_bytes: number | null;
  has_viewport: number;
  schema_types: string;
  og: string;
  images_count: number;
  images_missing_alt: number;
  images_missing_dimensions: number;
  scripts_count: number;
  blocking_scripts: number;
  stylesheets_count: number;
  depth: number;
  page_type: PageType;
  noindex: number;
  robots_blocked: number;
  is_custom: number;
  issues: string;
  promotion_score: number;
  promotable: number;
  crawled_at: string | null;
}

export function classifyPage(p: Pick<PageRow, 'url' | 'schema_types' | 'word_count' | 'internal_links_out' | 'depth'>): PageType {
  let path = '/';
  try {
    path = new URL(p.url).pathname.toLowerCase();
  } catch {
    /* ignore */
  }
  const schema = json<string[]>(p.schema_types, []).map((s) => s.toLowerCase());
  if (path === '/' || path === '' || /^\/(index\.(html?|php))?$/.test(path)) return 'homepage';
  if (/\/(contact|privacy|terms|cookie|legal|login|log-in|signin|sign-in|signup|register|cart|basket|checkout|account|my-account|search|wp-admin|wp-login|feed|404)(\/|$|\.)/.test(path)) return 'utility';
  if (schema.includes('product') || /\/(products?|shop|store|item|p)\/[^/]+/.test(path)) return 'product';
  if (schema.some((s) => ['article', 'blogposting', 'newsarticle', 'techarticle'].includes(s)) || /\/(blog|news|articles?|posts?|stories|insights|guides?|tutorials?|resources)\/[^/]+/.test(path) || /\/\d{4}\/\d{2}\//.test(path)) return 'blog';
  if (schema.includes('collectionpage') || schema.includes('itemlist') || /\/(category|categories|tag|tags|collections?|c|topics?|blog|news|shop|products)\/?$/.test(path) || /\/(category|categories|tag|collections)\//.test(path)) return 'category';
  if (p.depth <= 1 && p.word_count >= 80) return 'landing';
  if (/\/(pricing|features|services?|solutions?|about|team|careers|portfolio|games?|download|demo|plans)(\/|$)/.test(path)) return 'landing';
  return 'other';
}

export function pageIssues(p: PageRow, ctx: { dupTitles: Set<string>; dupMetas: Set<string>; brokenOut: number }): Issue[] {
  const issues: Issue[] = [];
  const add = (code: string, severity: Issue['severity'], message: string) => issues.push({ code, severity, message });
  if (p.robots_blocked) {
    add('robots_blocked', 'info', 'Blocked by robots.txt — not crawled. Search engines will not crawl it either.');
    return issues;
  }
  if (p.fetch_error) {
    add('fetch_error', 'critical', `Page could not be fetched: ${p.fetch_error}`);
    return issues;
  }
  if (p.status_code && p.status_code >= 400) {
    add('http_error', 'critical', `Page returns HTTP ${p.status_code} (broken page).`);
    return issues;
  }
  const title = (p.title ?? '').trim();
  const meta = (p.meta_description ?? '').trim();
  if (!title) add('missing_title', 'critical', 'Missing <title> tag.');
  else if (title.length > 60) add('title_too_long', 'warning', `Title is ${title.length} characters; search results usually show ~50–60.`);
  else if (title.length < 20) add('title_too_short', 'warning', `Title is only ${title.length} characters; it may not describe the page well.`);
  if (title && ctx.dupTitles.has(title.toLowerCase())) add('duplicate_title', 'warning', 'Title is duplicated on other pages of this site.');
  if (!meta) add('missing_meta_description', 'warning', 'Missing meta description.');
  else if (meta.length > 160) add('meta_too_long', 'info', `Meta description is ${meta.length} characters; may be truncated (aim for 120–158).`);
  else if (meta.length < 70) add('meta_too_short', 'info', `Meta description is only ${meta.length} characters.`);
  if (meta && ctx.dupMetas.has(meta.toLowerCase())) add('duplicate_meta_description', 'warning', 'Meta description is duplicated on other pages.');
  const headings = json<{ level: number; text: string }[]>(p.headings, []);
  const h1s = headings.filter((h) => h.level === 1).length;
  if (h1s === 0) add('missing_h1', 'warning', 'No H1 heading found.');
  if (h1s > 1) add('multiple_h1', 'info', `${h1s} H1 headings found; one clear H1 is recommended.`);
  const minWords = p.page_type === 'product' ? 150 : p.page_type === 'homepage' || p.page_type === 'category' ? 100 : 300;
  if (p.page_type !== 'utility' && p.word_count < minWords) add('thin_content', 'warning', `Only ${p.word_count} words of content (recommended at least ${minWords} for this page type).`);
  if (!p.has_viewport) add('no_viewport', 'warning', 'No responsive viewport meta tag — page may not be mobile-friendly.');
  if (p.noindex) add('noindex', 'warning', 'Page is marked noindex and will not appear in search results.');
  if (p.canonical_url && p.canonical_url !== p.url && p.canonical_url !== p.final_url) add('canonical_elsewhere', 'info', `Canonical URL points to ${p.canonical_url}.`);
  if (p.images_missing_alt > 0) add('images_missing_alt', 'info', `${p.images_missing_alt} image(s) without alt text.`);
  if (ctx.brokenOut > 0) add('broken_links', 'critical', `${ctx.brokenOut} broken link(s) on this page.`);
  if (p.page_type !== 'homepage' && p.inbound_internal === 0) add('orphan_page', 'warning', 'No internal links point to this page (orphan page).');
  else if (p.page_type !== 'homepage' && p.inbound_internal <= 1) add('weak_internal_linking', 'info', 'Only one internal link points to this page.');
  if (p.internal_links_out < 3 && p.page_type !== 'utility') add('few_outgoing_links', 'info', 'Fewer than 3 internal links out of this page.');
  if ((p.response_ms ?? 0) > 1500) add('slow_response', 'warning', `Server responded in ${p.response_ms} ms (aim for under 800 ms).`);
  if ((p.html_bytes ?? 0) > 500_000) add('large_html', 'info', `HTML document is ${Math.round((p.html_bytes ?? 0) / 1024)} KB.`);
  if (p.blocking_scripts > 2) add('render_blocking_scripts', 'info', `${p.blocking_scripts} render-blocking scripts in <head>.`);
  return issues;
}

export function promotionScore(p: PageRow, issues: Issue[]): number {
  if (p.robots_blocked || p.fetch_error || (p.status_code ?? 0) >= 400 || p.noindex || p.page_type === 'utility') return 0;
  let s = 40;
  s += { homepage: 25, landing: 20, product: 20, blog: 20, category: 10, other: 5, utility: 0 }[p.page_type] ?? 0;
  s += Math.min(20, Math.floor(p.word_count / 60));
  if (p.title) s += 5;
  if (p.meta_description) s += 5;
  s -= issues.filter((i) => i.severity === 'critical').length * 15;
  s -= issues.filter((i) => i.severity === 'warning').length * 3;
  return Math.max(0, Math.min(100, s));
}

/** Recompute link resolution, inbound counts, page types, issues and promotion scores for a website. */
export function auditWebsite(db: DB, websiteId: number): { pages: number; issues: number; broken: number } {
  const pages = db.prepare('SELECT * FROM pages WHERE website_id = ?').all(websiteId) as PageRow[];
  const byUrl = new Map<string, PageRow>();
  for (const p of pages) {
    byUrl.set(p.url, p);
    if (p.final_url) byUrl.set(p.final_url, p);
  }
  const tx = db.transaction(() => {
    // resolve internal link targets
    const links = db.prepare('SELECT id, to_url FROM links WHERE website_id = ? AND is_internal = 1').all(websiteId) as { id: number; to_url: string }[];
    const upd = db.prepare('UPDATE links SET to_page_id = ?, status_code = COALESCE(?, status_code), check_error = COALESCE(?, check_error) WHERE id = ?');
    for (const l of links) {
      const t = byUrl.get(l.to_url);
      upd.run(t?.id ?? null, t ? t.status_code : null, t?.fetch_error ?? null, l.id);
    }
    // inbound counts (distinct source pages, excluding self-links)
    db.prepare(
      `UPDATE pages SET inbound_internal = (
         SELECT COUNT(DISTINCT l.from_page_id) FROM links l WHERE l.to_page_id = pages.id AND l.from_page_id != pages.id
       ) WHERE website_id = ?`,
    ).run(websiteId);
  });
  tx();

  const fresh = db.prepare('SELECT * FROM pages WHERE website_id = ?').all(websiteId) as PageRow[];
  const titleCount = new Map<string, number>();
  const metaCount = new Map<string, number>();
  for (const p of fresh) {
    if (p.status_code !== 200) continue;
    const t = (p.title ?? '').trim().toLowerCase();
    const m = (p.meta_description ?? '').trim().toLowerCase();
    if (t) titleCount.set(t, (titleCount.get(t) ?? 0) + 1);
    if (m) metaCount.set(m, (metaCount.get(m) ?? 0) + 1);
  }
  const dupTitles = new Set([...titleCount].filter(([, c]) => c > 1).map(([k]) => k));
  const dupMetas = new Set([...metaCount].filter(([, c]) => c > 1).map(([k]) => k));
  const brokenOut = new Map<number, number>();
  for (const r of db
    .prepare(`SELECT from_page_id, COUNT(*) c FROM links WHERE website_id = ? AND (status_code >= 400 OR check_error IS NOT NULL) GROUP BY from_page_id`)
    .all(websiteId) as { from_page_id: number; c: number }[])
    brokenOut.set(r.from_page_id, r.c);

  let totalIssues = 0;
  const upd = db.prepare('UPDATE pages SET page_type = ?, issues = ?, promotion_score = ?, promotable = ? WHERE id = ?');
  db.transaction(() => {
    for (const p of fresh) {
      if (!p.crawled_at && !p.robots_blocked) continue;
      p.page_type = classifyPage(p);
      const issues = pageIssues(p, { dupTitles, dupMetas, brokenOut: brokenOut.get(p.id) ?? 0 });
      totalIssues += issues.length;
      const score = promotionScore(p, issues);
      upd.run(p.page_type, JSON.stringify(issues), score, score >= 50 ? 1 : 0, p.id);
    }
  })();
  const broken = (db.prepare('SELECT COUNT(*) c FROM links WHERE website_id = ? AND (status_code >= 400 OR check_error IS NOT NULL)').get(websiteId) as { c: number }).c;
  return { pages: fresh.length, issues: totalIssues, broken };
}
