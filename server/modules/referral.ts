import type { DB } from '../db.js';
import type { PageRow } from '../analysis/siteAudit.js';
import { firstSentences, titleCase } from '../analysis/text.js';
import { CATALOG, type CatalogEntry } from './referral-catalog.js';
import { displayTitle, pageKeywords, type SiteContext } from './context.js';

export interface ReferralDraft {
  category: string;
  name: string;
  url: string;
  instructions: string;
  suggestedMessage: string;
  relevance: number;
  reason: string;
  source: 'catalog' | 'site-outbound' | 'search-query';
}

function message(kind: CatalogEntry['message'], ctx: SiteContext, page: PageRow, link: string): string {
  const brand = ctx.brand;
  const title = displayTitle(page, brand);
  const summary = firstSentences(page.meta_description || page.body_text || title, 200);
  switch (kind) {
    case 'listing':
      return `Business/product name: ${brand}\nWebsite: ${link}\nShort description: ${summary}\nCategories: ${ctx.siteTopics.slice(0, 3).map(titleCase).join(', ')}`;
    case 'product':
      return `${brand} — ${title}\n\n${summary}\n\nWhat makes it useful: [add 2–3 honest, specific points]\nLink: ${link}`;
    case 'community':
      return `Hi everyone — I’m part of the team behind ${brand}. We’ve been working on ${title.toLowerCase()} and would value honest feedback from this community.\n\n${summary}\n\n${link}\n\nWhat would you improve?`;
    case 'pitch':
      return `Hi [Name],\n\nI saw your request about [topic]. I work on ${brand} and have hands-on experience with ${ctx.siteTopics[0] ?? title.toLowerCase()}.\n\n[2–3 sentence expert answer specific to their question]\n\nMore background, if helpful: ${link}\n\nBest,\n[Your name]`;
    case 'resource':
      return `Hi [Name],\n\nI found your page [page title] while researching ${ctx.siteTopics[0] ?? 'this topic'} — it’s a genuinely useful list.\n\nWe recently published "${title}" (${link}). ${summary}\n\nIf you think it would help your readers, it might be a fit for your list. Either way, thanks for maintaining the page.\n\nBest,\n[Your name], ${brand}`;
    default:
      return 'No outreach message needed — this is a self-service submission.';
  }
}

function relevanceFor(entry: CatalogEntry, terms: string[]): { score: number; matched: string[] } {
  if (entry.topics.includes('*') && entry.topics.length === 1) return { score: 55, matched: [] };
  const hay = ` ${terms.join(' | ')} `;
  const matched = entry.topics.filter((t) => t !== '*' && new RegExp(`(^|[^\\p{L}])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'iu').test(hay));
  if (matched.length === 0) return { score: entry.topics.includes('*') ? 45 : 0, matched };
  return { score: Math.min(95, 55 + matched.length * 10), matched };
}

export function buildReferralOpportunities(
  db: DB,
  ctx: SiteContext,
  pages: PageRow[],
  opts: { link: (channel: string) => string; country: string | null },
): ReferralDraft[] {
  const terms = [...new Set([...ctx.siteTopics, ...pages.flatMap((p) => pageKeywords(ctx, p, 12)), ...pages.map((p) => (p.title ?? '').toLowerCase())])];
  const primaryPage = pages[0];
  const link = opts.link('referral');
  const out: ReferralDraft[] = [];

  for (const entry of CATALOG) {
    const { score, matched } = relevanceFor(entry, terms);
    if (score < 40) continue;
    // country-specific listings
    if (/justdial|zomato/i.test(entry.name) && opts.country && !/india|in\b|worldwide/i.test(opts.country) && matched.every((m) => !/india/.test(m))) continue;
    out.push({
      category: entry.category,
      name: entry.name,
      url: entry.url,
      instructions: entry.instructions,
      suggestedMessage: message(entry.message, ctx, primaryPage, link),
      relevance: entry.category === 'search_engine_tools' ? 90 : score,
      reason: matched.length ? `Matches your topics: ${matched.slice(0, 4).join(', ')}` : 'Generally applicable to most websites',
      source: 'catalog',
    });
  }

  // Local discovery: external sites your own pages already reference (potential partners / resource pages)
  const outbound = db
    .prepare(
      `SELECT to_url, COUNT(*) c, MAX(anchor) anchor FROM links WHERE website_id = ? AND is_internal = 0 AND (status_code IS NULL OR status_code < 400)
       GROUP BY to_url ORDER BY c DESC LIMIT 200`,
    )
    .all(ctx.site.id) as { to_url: string; c: number; anchor: string }[];
  const SKIP = /(facebook|twitter|x\.com|instagram|linkedin|youtube|tiktok|pinterest|google|apple\.com|microsoft|wordpress\.org|w\.org|gravatar|cloudflare|wa\.me|whatsapp|t\.me|github\.com\/?$|schema\.org|w3\.org|amazon|bit\.ly)/i;
  const seenHosts = new Set<string>();
  for (const o of outbound) {
    let host: string;
    try {
      host = new URL(o.to_url).hostname.replace(/^www\./, '');
    } catch {
      continue;
    }
    if (SKIP.test(host) || seenHosts.has(host)) continue;
    seenHosts.add(host);
    out.push({
      category: 'resource_page',
      name: host,
      url: `https://${host}`,
      instructions: `Your site already links to this site (${o.c}×, e.g. "${o.anchor || o.to_url}"). Check whether they have a partners, resources or "featured in" page and whether a mention of your page would genuinely help their readers. Contact them through their published contact page.`,
      suggestedMessage: message('resource', ctx, primaryPage, link),
      relevance: Math.min(80, 50 + o.c * 5),
      reason: 'Existing relationship: your website links to them',
      source: 'site-outbound',
    });
    if (seenHosts.size >= 12) break;
  }

  // Manual search queries (opened by the user in their browser; the platform never scrapes search engines)
  const kws = [...new Set(pages.flatMap((p) => pageKeywords(ctx, p, 3)))].slice(0, 3);
  const footprints: [string, string, string][] = [
    ['resource_page', 'Resource pages', '"{k}" intitle:resources OR inurl:resources'],
    ['guest_article', 'Guest article opportunities', '"{k}" "write for us" OR "guest post guidelines"'],
    ['forum', 'Forums', '"{k}" forum OR community'],
    ['editorial', 'Editorial roundups', '"{k}" "best of" OR roundup ' + new Date().getFullYear()],
    ['directory', 'Niche directories', '"{k}" directory "submit"'],
  ];
  for (const k of kws) {
    for (const [cat, label, q] of footprints) {
      const query = q.replace('{k}', k);
      out.push({
        category: cat,
        name: `${label}: "${k}"`,
        url: `https://duckduckgo.com/?q=${encodeURIComponent(query)}`,
        instructions: `Open this search in your browser and review results manually. Shortlist only genuinely relevant, editorially independent sites. Avoid sites that sell links or accept any content.`,
        suggestedMessage: message(cat === 'guest_article' || cat === 'editorial' ? 'pitch' : cat === 'forum' ? 'community' : 'resource', ctx, primaryPage, link),
        relevance: 50,
        reason: `Manual discovery query for your topic "${k}"`,
        source: 'search-query',
      });
    }
  }
  return out.sort((a, b) => b.relevance - a.relevance);
}
