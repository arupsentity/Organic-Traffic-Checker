import * as cheerio from 'cheerio';

export interface ExtractedLink {
  url: string;
  anchor: string;
  inNav: boolean;
  nofollow: boolean;
}

export interface ExtractedPage {
  title: string;
  metaDescription: string;
  canonical: string | null;
  h1: string;
  headings: { level: number; text: string }[];
  bodyText: string;
  wordCount: number;
  lang: string;
  hasViewport: boolean;
  noindex: boolean;
  nofollowPage: boolean;
  schemaTypes: string[];
  og: Record<string, string>;
  imagesCount: number;
  imagesMissingAlt: number;
  imagesMissingDimensions: number;
  scriptsCount: number;
  blockingScripts: number;
  stylesheetsCount: number;
  publishedDate: string | null;
  links: ExtractedLink[];
}

/** Strip control characters and collapse whitespace; also caps length. Values are treated strictly as text. */
export function cleanText(value: string | undefined | null, max = 500): string {
  if (!value) return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function normalizeUrl(href: string, base: string): string | null {
  try {
    const u = new URL(href, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    u.hostname = u.hostname.toLowerCase();
    if ((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) u.port = '';
    // drop common tracking params so we do not crawl duplicates
    for (const p of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|mc_|ref$|ote_)/i.test(p)) u.searchParams.delete(p);
    }
    u.searchParams.sort();
    return u.href;
  } catch {
    return null;
  }
}

function collectSchemaTypes($: cheerio.CheerioAPI): string[] {
  const types = new Set<string>();
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text();
    try {
      const data = JSON.parse(raw);
      const visit = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) return node.forEach(visit);
        const obj = node as Record<string, unknown>;
        const t = obj['@type'];
        if (typeof t === 'string') types.add(t);
        else if (Array.isArray(t)) t.forEach((x) => typeof x === 'string' && types.add(x));
        if (obj['@graph']) visit(obj['@graph']);
      };
      visit(data);
    } catch {
      /* ignore invalid JSON-LD */
    }
  });
  $('[itemtype]').each((_, el) => {
    const t = $(el).attr('itemtype') ?? '';
    const name = t.split('/').pop();
    if (name) types.add(name);
  });
  return [...types].slice(0, 30);
}

export function extractPage(html: string, pageUrl: string): ExtractedPage {
  const $ = cheerio.load(html);
  const title = cleanText($('head > title').first().text() || $('title').first().text(), 300);
  const metaDescription = cleanText($('meta[name="description" i]').attr('content'), 500);
  const canonicalHref = $('link[rel="canonical" i]').attr('href');
  const canonical = canonicalHref ? normalizeUrl(canonicalHref, pageUrl) : null;
  const robotsMeta = ($('meta[name="robots" i]').attr('content') ?? '').toLowerCase();
  const og: Record<string, string> = {};
  $('meta[property^="og:"]').each((_, el) => {
    const k = $(el).attr('property');
    const v = $(el).attr('content');
    if (k && v) og[k.slice(3)] = cleanText(v, 500);
  });

  const headings: { level: number; text: string }[] = [];
  $('h1, h2, h3, h4').each((_, el) => {
    const text = cleanText($(el).text(), 200);
    if (text) headings.push({ level: Number(el.tagName.slice(1)), text });
  });

  const scripts = $('script[src]');
  let blockingScripts = 0;
  $('head script[src]').each((_, el) => {
    const $el = $(el);
    if ($el.attr('async') === undefined && $el.attr('defer') === undefined && $el.attr('type') !== 'module') blockingScripts++;
  });
  const images = $('img');
  let missingAlt = 0;
  let missingDims = 0;
  images.each((_, el) => {
    const $el = $(el);
    if (!($el.attr('alt') ?? '').trim()) missingAlt++;
    if (!$el.attr('width') || !$el.attr('height')) missingDims++;
  });

  const published =
    $('meta[property="article:published_time"]').attr('content') ??
    $('meta[property="article:modified_time"]').attr('content') ??
    $('time[datetime]').first().attr('datetime') ??
    null;

  const links: ExtractedLink[] = [];
  const seen = new Set<string>();
  $('a[href]').each((_, el) => {
    const $el = $(el);
    const href = $el.attr('href') ?? '';
    if (/^(mailto:|tel:|javascript:|#)/i.test(href)) return;
    const url = normalizeUrl(href, pageUrl);
    if (!url) return;
    const key = url;
    const inNav = $el.closest('nav, header, [role="navigation"]').length > 0;
    if (seen.has(key)) {
      if (inNav) {
        const existing = links.find((l) => l.url === key);
        if (existing) existing.inNav = true;
      }
      return;
    }
    seen.add(key);
    links.push({ url, anchor: cleanText($el.text() || $el.attr('title') || $el.find('img').attr('alt'), 150), inNav, nofollow: /nofollow/i.test($el.attr('rel') ?? '') });
  });

  const schemaTypes = collectSchemaTypes($); // must run before <script> elements are stripped
  $('script, style, noscript, svg, template, iframe, nav, header, footer, [role="navigation"]').remove();
  // keep words from adjacent block elements apart ("Heading" + "Paragraph" must not become "HeadingParagraph")
  $('p, h1, h2, h3, h4, h5, h6, li, dt, dd, td, th, div, section, article, blockquote, figcaption, br, tr').each((_, el) => {
    $(el).append(' ');
  });
  const main = $('main').length ? $('main') : $('article').length ? $('article') : $('body');
  const bodyText = cleanText(main.text(), 20000);
  const wordCount = bodyText ? bodyText.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length : 0;

  return {
    title,
    metaDescription,
    canonical,
    h1: headings.find((h) => h.level === 1)?.text ?? '',
    headings: headings.slice(0, 80),
    bodyText,
    wordCount,
    lang: cleanText($('html').attr('lang'), 20),
    hasViewport: $('meta[name="viewport" i]').length > 0,
    noindex: robotsMeta.includes('noindex'),
    nofollowPage: robotsMeta.includes('nofollow'),
    schemaTypes,
    og,
    imagesCount: images.length,
    imagesMissingAlt: missingAlt,
    imagesMissingDimensions: missingDims,
    scriptsCount: scripts.length,
    blockingScripts,
    stylesheetsCount: $('link[rel="stylesheet" i]').length,
    publishedDate: published ? cleanText(published, 40) : null,
    links: links.slice(0, 1000),
  };
}
