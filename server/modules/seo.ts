import { json } from '../db.js';
import type { Issue, PageRow } from '../analysis/siteAudit.js';
import { STOPWORDS, titleCase, truncate, firstSentences } from '../analysis/text.js';
import { displayTitle, headingsOf, pageKeywords, similarPages, type SiteContext } from './context.js';

export type Intent = 'informational' | 'commercial' | 'transactional' | 'navigational';

const INTENT_WORDS: Record<Intent, string[]> = {
  transactional: ['buy', 'price', 'pricing', 'order', 'shop', 'cart', 'discount', 'deal', 'coupon', 'subscribe', 'sign up', 'free trial', 'book', 'booking', 'download', 'install', 'get started', 'quote', 'hire', 'checkout', 'add to cart', 'in stock', 'shipping'],
  commercial: ['best', 'top', 'review', 'reviews', 'vs', 'versus', 'compare', 'comparison', 'alternative', 'alternatives', 'features', 'benefits', 'pros', 'cons', 'affordable', 'cheap', 'premium', 'rated'],
  informational: ['how', 'what', 'why', 'when', 'guide', 'tutorial', 'tips', 'learn', 'ideas', 'examples', 'explained', 'meaning', 'definition', 'steps', 'history', 'introduction', 'beginner', 'faq'],
  navigational: ['about', 'contact', 'login', 'official', 'home', 'team', 'careers', 'location'],
};

export function detectIntent(page: PageRow, text: string): { type: Intent; confidence: number; signals: string[]; secondary: Intent | null } {
  const lower = ` ${text.toLowerCase()} `;
  const score: Record<Intent, number> = { informational: 0, commercial: 0, transactional: 0, navigational: 0 };
  const signals: string[] = [];
  for (const [intent, words] of Object.entries(INTENT_WORDS) as [Intent, string[]][]) {
    for (const w of words) {
      const re = new RegExp(`[^\\p{L}]${w.replace(/\s+/g, '\\s+')}[^\\p{L}]`, 'giu');
      const n = (lower.match(re) ?? []).length;
      if (n) {
        score[intent] += Math.min(3, n);
        if (signals.length < 8) signals.push(`"${w}" (${intent})`);
      }
    }
  }
  const prior: Partial<Record<string, Intent>> = { product: 'transactional', blog: 'informational', category: 'commercial', homepage: 'navigational', landing: 'commercial' };
  const p = prior[page.page_type];
  if (p) {
    score[p] += 4;
    signals.unshift(`page type: ${page.page_type}`);
  }
  const schema = json<string[]>(page.schema_types, []).map((s) => s.toLowerCase());
  if (schema.includes('product') || schema.includes('offer')) score.transactional += 3;
  if (schema.some((s) => s.includes('article') || s === 'howto' || s === 'faqpage')) score.informational += 3;
  const ranked = (Object.entries(score) as [Intent, number][]).sort((a, b) => b[1] - a[1]);
  const total = ranked.reduce((s, [, v]) => s + v, 0) || 1;
  return {
    type: ranked[0][1] > 0 ? ranked[0][0] : 'informational',
    confidence: Math.round((ranked[0][1] / total) * 100),
    signals,
    secondary: ranked[1][1] > 0 ? ranked[1][0] : null,
  };
}

export function relatedQueries(primary: string, secondary: string[], intent: Intent, audience: string | null, year: number, alternative: string | null = null): string[] {
  if (!primary) return [];
  const q = new Set<string>();
  const aud = audience?.trim().toLowerCase();
  q.add(`what is ${primary}`);
  q.add(`how does ${primary} work`);
  q.add(`${primary} guide`);
  q.add(`${primary} tips`);
  q.add(`${primary} examples`);
  q.add(`best ${primary}`);
  q.add(`${primary} ${year}`);
  if (intent === 'commercial' || intent === 'transactional') {
    q.add(`${primary} price`);
    q.add(`${primary} reviews`);
    q.add(`${primary} alternatives`);
    q.add(`buy ${primary} online`);
  } else {
    q.add(`how to choose ${primary}`);
    q.add(`${primary} for beginners`);
    q.add(`${primary} mistakes to avoid`);
  }
  if (aud) q.add(`${primary} for ${aud}`);
  for (const s of secondary.slice(0, 4)) {
    if (s === primary || s.split(' ').some((w) => STOPWORDS.has(w))) continue;
    q.add(s.includes(' ') ? s : `${primary} ${s}`);
  }
  if (alternative) q.add(`${primary} vs ${alternative}`);
  return [...q].slice(0, 16);
}

function tagTitle(base: string, brand: string, max = 60): string {
  const withBrand = `${base} | ${brand}`;
  return withBrand.length <= max ? withBrand : truncate(base, max);
}

export function titleSuggestions(page: PageRow, primary: string, secondary: string[], brand: string, intent: Intent, year: number): string[] {
  const subject = displayTitle(page, brand);
  const kw = titleCase(primary || subject);
  const sec = secondary[0] ? titleCase(secondary[0]) : '';
  const out = new Set<string>();
  if (page.page_type === 'homepage') {
    out.add(tagTitle(`${kw}${sec ? ` & ${sec}` : ''}`, brand));
    out.add(tagTitle(`${brand} — ${kw}`, brand).replace(` | ${brand}`, ''));
  }
  switch (intent) {
    case 'transactional':
      out.add(tagTitle(`${kw} — Shop & Order Online`, brand));
      out.add(tagTitle(`Buy ${kw}${sec ? `: ${sec}` : ''}`, brand));
      break;
    case 'commercial':
      out.add(tagTitle(`${kw}: Features, Benefits & Pricing`, brand));
      out.add(tagTitle(`Best ${kw} for ${year}`, brand));
      break;
    case 'informational':
      out.add(tagTitle(`${kw}: A Practical Guide (${year})`, brand));
      out.add(tagTitle(`${kw} Explained: What You Need to Know`, brand));
      break;
    default:
      out.add(tagTitle(kw, brand));
  }
  if (subject && subject.toLowerCase().includes((primary || '').toLowerCase())) out.add(tagTitle(subject, brand));
  return [...out].filter((t) => t.length >= 15).slice(0, 4);
}

export function metaSuggestions(page: PageRow, primary: string, secondary: string[], brand: string, intent: Intent): string[] {
  const h1 = (page.h1 ?? '').trim();
  const body = (page.body_text ?? '').replace(h1, '').trim();
  const sentences = (body.match(/[^.!?]+[.!?]+/g) ?? []).map((x) => x.trim()).filter((x) => x.split(/\s+/).length >= 6);
  const lead = sentences.find((x) => primary && x.toLowerCase().includes(primary)) ?? sentences[0] ?? page.meta_description ?? '';
  const kw = primary || displayTitle(page, brand).toLowerCase();
  const cta = intent === 'transactional' ? 'Order online today.' : intent === 'commercial' ? 'Compare options and choose with confidence.' : intent === 'navigational' ? `Explore ${brand}.` : 'Read the full guide.';
  const a = `${truncate(`${titleCase(kw)}: ${lead}`, 155 - cta.length)} ${cta}`;
  const topics = secondary.filter((x) => !x.split(' ').some((w) => STOPWORDS.has(w))).slice(0, 3);
  const b = truncate(`Looking for ${kw}? ${brand} explains ${topics.length ? topics.join(', ') : kw} with clear, practical detail.`, 158);
  const out = [a, b];
  if (page.meta_description && page.meta_description.length > 160) out.unshift(truncate(page.meta_description, 155));
  return out.map((x) => truncate(x.replace(/\s+/g, ' ').trim(), 160)).slice(0, 3);
}

function jsonLd(obj: unknown): string {
  return `<script type="application/ld+json">\n${JSON.stringify(obj, null, 2)}\n</script>`;
}

export function structuredDataOpportunities(ctx: SiteContext, page: PageRow, faqs: { q: string; a: string }[]) {
  const existing = json<string[]>(page.schema_types, []);
  const has = (t: string) => existing.some((e) => e.toLowerCase() === t.toLowerCase());
  const recs: { type: string; reason: string; jsonLd: string; needsReview: string[] }[] = [];
  const name = displayTitle(page, ctx.brand);
  const desc = page.meta_description || firstSentences(page.body_text ?? '', 155);
  const origin = new URL(page.final_url ?? page.url).origin;
  if (page.page_type === 'homepage') {
    if (!has('Organization')) recs.push({ type: 'Organization', reason: 'Helps search engines show your brand name and logo.', jsonLd: jsonLd({ '@context': 'https://schema.org', '@type': 'Organization', name: ctx.brand, url: origin, logo: `${origin}/logo.png` }), needsReview: ['logo URL', 'sameAs social profile URLs'] });
    if (!has('WebSite')) recs.push({ type: 'WebSite', reason: 'Declares the site name used in search results.', jsonLd: jsonLd({ '@context': 'https://schema.org', '@type': 'WebSite', name: ctx.brand, url: origin }), needsReview: [] });
  }
  if (page.page_type === 'blog' && !existing.some((e) => /article|blogposting/i.test(e))) {
    recs.push({ type: 'Article', reason: 'Eligible for article rich results (headline, date, author).', jsonLd: jsonLd({ '@context': 'https://schema.org', '@type': 'Article', headline: truncate(name, 110), description: desc, datePublished: page.published_date ?? 'YYYY-MM-DD', author: { '@type': 'Person', name: 'Author Name' }, publisher: { '@type': 'Organization', name: ctx.brand }, mainEntityOfPage: page.url }), needsReview: ['author name', 'datePublished', 'image'] });
  }
  if (page.page_type === 'product' && !has('Product')) {
    recs.push({ type: 'Product', reason: 'Product rich results can show price, availability and ratings.', jsonLd: jsonLd({ '@context': 'https://schema.org', '@type': 'Product', name, description: desc, url: page.url, brand: { '@type': 'Brand', name: ctx.brand }, offers: { '@type': 'Offer', price: '0.00', priceCurrency: 'USD', availability: 'https://schema.org/InStock' } }), needsReview: ['price', 'priceCurrency', 'availability', 'image', 'only add ratings if they are genuine'] });
  }
  if (page.page_type === 'category' && !has('CollectionPage') && !has('ItemList')) {
    recs.push({ type: 'CollectionPage', reason: 'Describes listing pages and their contents.', jsonLd: jsonLd({ '@context': 'https://schema.org', '@type': 'CollectionPage', name, description: desc, url: page.url }), needsReview: [] });
  }
  if (page.page_type !== 'homepage' && !has('BreadcrumbList')) {
    const u = new URL(page.url);
    const segs = u.pathname.split('/').filter(Boolean);
    const items = [{ '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` }];
    segs.forEach((s, i) => items.push({ '@type': 'ListItem', position: i + 2, name: i === segs.length - 1 ? truncate(name, 60) : titleCase(s.replace(/[-_]+/g, ' ')), item: `${origin}/${segs.slice(0, i + 1).join('/')}${u.pathname.endsWith('/') ? '/' : ''}` }));
    recs.push({ type: 'BreadcrumbList', reason: 'Shows the page hierarchy as breadcrumbs in search results.', jsonLd: jsonLd({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items }), needsReview: ['intermediate breadcrumb names'] });
  }
  if (faqs.length >= 2 && !has('FAQPage')) {
    recs.push({ type: 'FAQPage', reason: 'Only use if the questions and answers are visible on the page.', jsonLd: jsonLd({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faqs.slice(0, 5).map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) }), needsReview: ['answers must match visible on-page text'] });
  }
  return { existing, recommended: recs };
}

export function freshness(page: PageRow, now = new Date()) {
  const candidates = [page.sitemap_lastmod, page.last_modified, page.published_date].filter(Boolean) as string[];
  const dates = candidates.map((d) => new Date(d)).filter((d) => !Number.isNaN(d.getTime()));
  if (dates.length === 0) {
    return { lastUpdated: null, ageDays: null, status: 'unknown' as const, recommendation: 'No modification date found (sitemap lastmod, Last-Modified header or article date). Add a visible "Last updated" date and accurate <lastmod> values in your sitemap.' };
  }
  const latest = new Date(Math.max(...dates.map((d) => d.getTime())));
  const ageDays = Math.max(0, Math.floor((now.getTime() - latest.getTime()) / 86400000));
  const status = ageDays <= 180 ? 'fresh' : ageDays <= 540 ? 'aging' : 'stale';
  const recommendation =
    status === 'fresh'
      ? 'Content was updated recently. Keep the date and facts current.'
      : status === 'aging'
        ? 'Review statistics, examples and screenshots; add a section on recent developments and update the date when you make substantive changes.'
        : 'Content looks stale. Refresh it with current information, expand thin sections and re-share it once updated.';
  return { lastUpdated: latest.toISOString().slice(0, 10), ageDays, status, recommendation };
}

export function mobileUsability(page: PageRow) {
  const checks = [
    { check: 'Responsive viewport meta tag', pass: Boolean(page.has_viewport), advice: 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.' },
    { check: 'Images declare width/height (prevents layout shift)', pass: page.images_missing_dimensions === 0, advice: `${page.images_missing_dimensions} image(s) lack width/height attributes.` },
    { check: 'Lightweight HTML (< 200 KB)', pass: (page.html_bytes ?? 0) < 200_000, advice: 'Reduce inline scripts/styles and markup size for slower mobile connections.' },
    { check: 'Few render-blocking scripts', pass: page.blocking_scripts <= 1, advice: 'Add defer/async to scripts in <head>.' },
  ];
  const score = Math.round((checks.filter((c) => c.pass).length / checks.length) * 100);
  return { score, checks, note: 'Static checks from the HTML. For tap-target and font-size checks, test in a real mobile browser.' };
}

export function performance(page: PageRow) {
  const recs: string[] = [];
  let score = 100;
  const ms = page.response_ms ?? 0;
  if (ms > 1500) { score -= 30; recs.push(`Server response took ${ms} ms when crawled. Enable caching/CDN and check server performance.`); }
  else if (ms > 800) { score -= 15; recs.push(`Server response took ${ms} ms; aim for under 800 ms.`); }
  const kb = Math.round((page.html_bytes ?? 0) / 1024);
  if (kb > 500) { score -= 20; recs.push(`HTML is ${kb} KB — very large. Paginate or trim markup.`); }
  else if (kb > 150) { score -= 8; recs.push(`HTML is ${kb} KB; consider trimming inline code.`); }
  if (page.blocking_scripts > 2) { score -= 15; recs.push(`${page.blocking_scripts} render-blocking scripts — add defer/async.`); }
  if (page.scripts_count > 20) { score -= 10; recs.push(`${page.scripts_count} external scripts; remove unused third-party tags.`); }
  if (page.images_count > 40) { score -= 5; recs.push(`${page.images_count} images — lazy-load below-the-fold images (loading="lazy").`); }
  if (page.stylesheets_count > 6) { score -= 5; recs.push(`${page.stylesheets_count} stylesheets — combine or inline critical CSS.`); }
  return {
    score: Math.max(0, score),
    responseMs: page.response_ms,
    htmlKb: kb,
    scripts: page.scripts_count,
    blockingScripts: page.blocking_scripts,
    stylesheets: page.stylesheets_count,
    images: page.images_count,
    recommendations: recs.length ? recs : ['No major issues detected from the HTML. Measure real-user Core Web Vitals for a complete picture.'],
    note: 'Measured from a single server-side fetch; this is not a lab or field Core Web Vitals measurement.',
  };
}

export function questionHeadings(page: PageRow): string[] {
  return headingsOf(page, [2, 3, 4]).filter((h) => /\?$|^(how|what|why|when|where|which|who|can|do|does|is|are|should)\b/i.test(h));
}

export function generateFaqs(page: PageRow, primary: string, secondary: string[], brand: string, intent: Intent): { q: string; a: string }[] {
  const existing = questionHeadings(page).slice(0, 3).map((q) => ({ q: q.endsWith('?') ? q : `${q}?`, a: 'Answer this using the content already on the page (keep it 40–60 words).' }));
  const kw = primary || displayTitle(page, brand).toLowerCase();
  const gen = [
    { q: `What is ${kw}?`, a: `Write a 2–3 sentence plain-language definition of ${kw} and how ${brand} approaches it.` },
    { q: `Who is ${kw} for?`, a: `Describe the ideal audience and the problem ${kw} solves for them.` },
    intent === 'transactional' || intent === 'commercial'
      ? { q: `How much does ${kw} cost?`, a: `State the real price range or how pricing works. Only include accurate figures.` }
      : { q: `How do I get started with ${kw}?`, a: `List the first 3 practical steps a reader should take.` },
    secondary[0] ? { q: `How is ${kw} different from ${secondary[0]}?`, a: `Explain the key difference in one short paragraph.` } : null,
  ].filter(Boolean) as { q: string; a: string }[];
  return [...existing, ...gen].slice(0, 6);
}

function contentGaps(ctx: SiteContext, page: PageRow, keywords: string[], intent: Intent): { topic: string; reason: string }[] {
  const gaps: { topic: string; reason: string }[] = [];
  const text = `${page.title} ${page.h1} ${page.body_text}`.toLowerCase();
  // topics covered by similar pages that this page does not mention
  const sims = similarPages(ctx, page, 6);
  const counts = new Map<string, number>();
  for (const s of sims) for (const k of pageKeywords(ctx, s.page, 10)) if (!text.includes(k)) counts.set(k, (counts.get(k) ?? 0) + 1);
  for (const [k, c] of [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
    if (k.split(' ').every((w) => STOPWORDS.has(w))) continue;
    gaps.push({ topic: k, reason: `Covered by ${c} related page(s) on your site but not mentioned here — consider a short section or a link.` });
  }
  const headings = headingsOf(page, [2, 3]).join(' ').toLowerCase();
  if (!/faq|question|\?/.test(headings) && page.page_type !== 'homepage') gaps.push({ topic: 'FAQ section', reason: 'No question-style headings found. An FAQ answers related queries directly.' });
  if (intent === 'informational' && !/step|how to|guide/.test(headings)) gaps.push({ topic: 'Step-by-step section', reason: 'Informational intent: readers expect actionable steps.' });
  if ((intent === 'commercial' || intent === 'transactional') && !/price|pricing|cost|plan/.test(text)) gaps.push({ topic: 'Pricing / cost information', reason: 'Commercial intent but no pricing language found.' });
  if ((intent === 'commercial' || intent === 'transactional') && !/review|testimonial|customer|rating/.test(text)) gaps.push({ topic: 'Social proof', reason: 'Add genuine testimonials, reviews or case studies (never fabricated).' });
  if (page.word_count < 600 && page.page_type === 'blog') gaps.push({ topic: 'Depth', reason: `Article has ${page.word_count} words; comprehensive articles on ${keywords[0] ?? 'this topic'} are typically longer.` });
  return gaps.slice(0, 8);
}

/** The main topic of the most similar page, if it is a different topic (a natural "X vs Y" comparison). */
export function alternativeTopic(ctx: SiteContext, page: PageRow, primary: string): string | null {
  // Comparisons only make sense between things a visitor chooses between (products, categories,
  // offers); comparing two articles' topics ("garam masala vs vegan curry") produces nonsense.
  if (!['product', 'category', 'landing'].includes(page.page_type ?? '')) return null;
  for (const s of similarPages(ctx, page, 5, 0.35)) {
    const k = pageKeywords(ctx, s.page, 1)[0];
    if (k && primary && !k.includes(primary) && !primary.includes(k) && s.page.page_type === page.page_type) return k;
  }
  return null;
}

export interface SeoReport {
  url: string;
  title: string;
  pageType: string;
  primaryKeyword: string;
  keywords: { term: string; inTitle: boolean; inH1: boolean; inMeta: boolean }[];
  searchIntent: ReturnType<typeof detectIntent>;
  relatedQueries: string[];
  contentGaps: { topic: string; reason: string }[];
  current: { title: string; titleLength: number; meta: string; metaLength: number; h1: string; wordCount: number };
  titleSuggestions: string[];
  metaSuggestions: string[];
  faqs: { q: string; a: string }[];
  structuredData: ReturnType<typeof structuredDataOpportunities>;
  internalLinking: { inbound: number; outbound: number; suggestions: { fromUrl: string; fromTitle: string; anchor: string; similarity: number }[] };
  freshness: ReturnType<typeof freshness>;
  mobile: ReturnType<typeof mobileUsability>;
  performance: ReturnType<typeof performance>;
  issues: Issue[];
  recommendations: { priority: 'high' | 'medium' | 'low'; area: string; action: string }[];
  score: number;
  dataNotice: string;
  generatedAt: string;
}

export function analyzePage(ctx: SiteContext, page: PageRow, opts: { audience: string | null; linkedFrom: Set<number> }): SeoReport {
  const year = new Date().getFullYear();
  const keywords = pageKeywords(ctx, page, 12);
  const primary = keywords[0] ?? '';
  const secondary = keywords.slice(1);
  const text = `${page.title ?? ''} ${page.h1 ?? ''} ${page.meta_description ?? ''} ${headingsOf(page).join(' ')} ${(page.body_text ?? '').slice(0, 4000)}`;
  const intent = detectIntent(page, text);
  const faqs = generateFaqs(page, primary, secondary, ctx.brand, intent.type);
  const issues = json<Issue[]>(page.issues, []);
  const sims = similarPages(ctx, page, 8);
  const linkSuggestions = sims
    .filter((s) => !opts.linkedFrom.has(s.page.id))
    .slice(0, 5)
    .map((s) => ({ fromUrl: s.page.url, fromTitle: displayTitle(s.page, ctx.brand), anchor: primary || displayTitle(page, ctx.brand), similarity: Math.round(s.score * 100) / 100 }));
  const tl = (page.title ?? '').toLowerCase();
  const recs: SeoReport['recommendations'] = [];
  for (const i of issues) {
    const area = /title/.test(i.code) ? 'Title' : /meta/.test(i.code) ? 'Meta description' : /link|orphan/.test(i.code) ? 'Internal linking' : /content|h1/.test(i.code) ? 'Content' : /viewport/.test(i.code) ? 'Mobile' : /slow|large|blocking/.test(i.code) ? 'Performance' : 'Technical';
    recs.push({ priority: i.severity === 'critical' ? 'high' : i.severity === 'warning' ? 'medium' : 'low', area, action: i.message });
  }
  if (primary && !tl.includes(primary)) recs.push({ priority: 'high', area: 'Title', action: `Include the main topic "${primary}" in the title tag. Suggested: "${titleSuggestions(page, primary, secondary, ctx.brand, intent.type, year)[0] ?? ''}"` });
  if (primary && !(page.h1 ?? '').toLowerCase().includes(primary)) recs.push({ priority: 'medium', area: 'Content', action: `Use "${primary}" naturally in the H1 heading.` });
  if (linkSuggestions.length) recs.push({ priority: 'medium', area: 'Internal linking', action: `Add contextual links to this page from ${linkSuggestions.length} related page(s) listed below.` });
  const sd = structuredDataOpportunities(ctx, page, faqs);
  if (sd.recommended.length) recs.push({ priority: 'low', area: 'Structured data', action: `Add ${sd.recommended.map((r) => r.type).join(', ')} markup (templates provided).` });
  const order = { high: 0, medium: 1, low: 2 };
  recs.sort((a, b) => order[a.priority] - order[b.priority]);
  const perf = performance(page);
  const mobile = mobileUsability(page);
  const crit = issues.filter((i) => i.severity === 'critical').length;
  const warn = issues.filter((i) => i.severity === 'warning').length;
  const score = Math.max(0, Math.min(100, Math.round(100 - crit * 20 - warn * 6 - (100 - perf.score) * 0.15 - (100 - mobile.score) * 0.15)));
  return {
    url: page.url,
    title: displayTitle(page, ctx.brand),
    pageType: page.page_type,
    primaryKeyword: primary,
    keywords: keywords.map((k) => ({ term: k, inTitle: tl.includes(k), inH1: (page.h1 ?? '').toLowerCase().includes(k), inMeta: (page.meta_description ?? '').toLowerCase().includes(k) })),
    searchIntent: intent,
    relatedQueries: relatedQueries(primary, secondary, intent.type, opts.audience, year, alternativeTopic(ctx, page, primary)),
    contentGaps: contentGaps(ctx, page, keywords, intent.type),
    current: { title: page.title ?? '', titleLength: (page.title ?? '').length, meta: page.meta_description ?? '', metaLength: (page.meta_description ?? '').length, h1: page.h1 ?? '', wordCount: page.word_count },
    titleSuggestions: titleSuggestions(page, primary, secondary, ctx.brand, intent.type, year),
    metaSuggestions: metaSuggestions(page, primary, secondary, ctx.brand, intent.type),
    faqs,
    structuredData: sd,
    internalLinking: { inbound: page.inbound_internal, outbound: page.internal_links_out, suggestions: linkSuggestions },
    freshness: freshness(page),
    mobile,
    performance: perf,
    issues,
    recommendations: recs.slice(0, 20),
    score,
    dataNotice: 'Keywords and related queries are derived locally from your page content. Search volumes and live rankings are not available without an optional external data source (e.g. Google Search Console) and are not shown.',
    generatedAt: new Date().toISOString(),
  };
}
