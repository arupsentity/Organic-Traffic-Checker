import type { DB } from '../db.js';
import { json } from '../db.js';
import type { PageRow } from '../analysis/siteAudit.js';
import { Corpus } from '../analysis/text.js';

export interface WebsiteRow {
  id: number;
  domain: string;
  base_url: string;
  name: string | null;
  site_key: string;
  status: string;
  error: string | null;
  robots_txt: string | null;
  robots_found: number;
  sitemap_urls: string;
  sitemap_url_count: number;
  pages_discovered: number;
  last_crawl_at: string | null;
  tracking_first_seen_at: string | null;
  tracking_last_seen_at: string | null;
  created_at: string;
}

export interface CampaignRow {
  id: number;
  website_id: number;
  name: string;
  slug: string;
  status: string;
  daily_target: number;
  country: string | null;
  language: string | null;
  audience: string | null;
  duration_days: number;
  start_date: string;
  end_date: string;
  page_set_hash: string;
  run_status: string;
  last_run_at: string | null;
  created_at: string;
}

export interface CampaignPageRow {
  id: number;
  campaign_id: number;
  page_id: number;
  country: string | null;
  language: string | null;
  audience: string | null;
  duration_days: number;
  daily_goal: number;
  priority: 'high' | 'medium' | 'low';
  status: string;
}

export interface SiteContext {
  site: WebsiteRow;
  pages: PageRow[];
  okPages: PageRow[];
  byId: Map<number, PageRow>;
  corpus: Corpus;
  brand: string;
  siteTopics: string[];
}

export function deriveBrand(site: WebsiteRow, home?: PageRow): string {
  if (site.name) return site.name;
  const og = json<Record<string, string>>(home?.og, {});
  if (og.site_name) return og.site_name;
  const title = home?.title ?? '';
  const parts = title.split(/\s[|\-–—:·]\s/).map((s) => s.trim()).filter(Boolean);
  if (parts.length > 1) return parts.sort((a, b) => a.length - b.length)[0];
  if (title && title.length <= 30) return title;
  const label = site.domain.replace(/^www\./, '').split(':')[0].split('.')[0];
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function loadSiteContext(db: DB, websiteId: number): SiteContext {
  const site = db.prepare('SELECT * FROM websites WHERE id = ?').get(websiteId) as WebsiteRow;
  const pages = db.prepare('SELECT * FROM pages WHERE website_id = ?').all(websiteId) as PageRow[];
  const okPages = pages.filter((p) => p.status_code === 200 && p.body_text !== null);
  const corpus = new Corpus(
    okPages.map((p) => ({
      id: p.id,
      title: p.title ?? '',
      h1: p.h1 ?? '',
      headings: json<{ text: string }[]>(p.headings, []).map((h) => h.text),
      metaDescription: p.meta_description ?? '',
      bodyText: p.body_text ?? '',
    })),
  );
  const home = pages.find((p) => p.page_type === 'homepage' && p.status_code === 200) ?? pages.find((p) => p.page_type === 'homepage');
  const brand = deriveBrand(site, home);
  const topicScore = new Map<string, number>();
  for (const p of okPages) for (const k of corpus.keywords(p.id, 8)) topicScore.set(k.term, (topicScore.get(k.term) ?? 0) + k.score);
  const siteTopics = [...topicScore.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k)
    .filter((k) => !isBrandTerm(k, brand))
    .slice(0, 25);
  return { site, pages, okPages, byId: new Map(pages.map((p) => [p.id, p])), corpus, brand, siteTopics };
}

/** Words that are rarely useful as a topic on their own. */
const GENERIC = new Set('need needs whole making made make makes thing things people time times way ways step steps guide guides tips tip using use used start started easy simple quick full part parts best list type types kind lot lots day days year years today help info information more less right left'.split(' '));

export function isBrandTerm(term: string, brand: string): boolean {
  const b = brand.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!b.length) return false;
  const t = term.split(' ');
  if (t.every((w) => b.includes(w))) return true; // only brand words ("spice route")
  for (let i = 0; i < b.length - 1; i++) if (` ${term} `.includes(` ${b[i]} ${b[i + 1]} `)) return true;
  return b.length > 1 && t.length > 1 && (b.includes(t[t.length - 1]) && b.includes(t[t.length - 2]));
}

export function pageKeywords(ctx: SiteContext, page: PageRow, limit = 12): string[] {
  const kws = ctx.corpus
    .keywords(page.id, limit + 8)
    .map((k) => k.term)
    .filter((k) => !isBrandTerm(k, ctx.brand) && !GENERIC.has(k));
  if (kws.length === 0) {
    // fall back to title words when page has little text
    const fromTitle = (page.title ?? page.h1 ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3);
    return [...new Set(fromTitle)].slice(0, limit);
  }
  return kws.slice(0, limit);
}

export function similarPages(ctx: SiteContext, page: PageRow, limit = 5, minScore = 0.08): { page: PageRow; score: number }[] {
  return ctx.okPages
    .filter((p) => p.id !== page.id && p.page_type !== 'utility' && !p.noindex)
    .map((p) => ({ page: p, score: ctx.corpus.similarity(page.id, p.id) }))
    .filter((x) => x.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function headingsOf(page: PageRow, levels = [2, 3]): string[] {
  return json<{ level: number; text: string }[]>(page.headings, [])
    .filter((h) => levels.includes(h.level))
    .map((h) => h.text)
    .filter((t) => t.length > 3 && t.length < 120);
}

export function displayTitle(page: PageRow, brand: string): string {
  const raw = page.h1 || page.title || page.url;
  const parts = raw.split(/\s[|\-–—·]\s/).map((s) => s.trim());
  const cleaned = parts.filter((p) => p.toLowerCase() !== brand.toLowerCase());
  return (cleaned[0] || raw).trim();
}
