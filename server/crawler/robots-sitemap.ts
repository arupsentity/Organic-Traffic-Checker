import * as cheerio from 'cheerio';
import robotsParserImport from 'robots-parser';
import { safeFetch, type FetchOptions } from '../security/net.js';
import { normalizeUrl } from './extract.js';

type RobotsParserFn = (url: string, contents: string) => Robots;
const robotsParser = ((robotsParserImport as unknown as { default?: RobotsParserFn }).default ?? (robotsParserImport as unknown as RobotsParserFn)) as RobotsParserFn;

export interface Robots {
  isAllowed(url: string, ua?: string): boolean | undefined;
  getCrawlDelay(ua?: string): number | undefined;
  getSitemaps(): string[];
}

export interface RobotsInfo {
  found: boolean;
  status: number | null;
  text: string;
  robots: Robots;
  crawlDelaySec: number | null;
  sitemaps: string[];
}

export async function fetchRobots(origin: string, fetchOpts: FetchOptions, uaToken: string): Promise<RobotsInfo> {
  const robotsUrl = `${origin}/robots.txt`;
  let text = '';
  let status: number | null = null;
  try {
    const res = await safeFetch(robotsUrl, { ...fetchOpts, accept: 'text/plain,*/*;q=0.5', maxBytes: Math.min(fetchOpts.maxBytes, 512 * 1024) });
    status = res.status;
    if (res.status >= 200 && res.status < 300 && !/<html/i.test(res.body.slice(0, 500))) text = res.body;
    // Per RFC 9309: 4xx => no restrictions; 5xx => assume full disallow.
    if (res.status >= 500) text = 'User-agent: *\nDisallow: /';
  } catch {
    status = null; // unreachable robots.txt: treat as no restrictions but record it
  }
  const robots = robotsParser(robotsUrl, text);
  const delay = robots.getCrawlDelay(uaToken);
  return {
    found: Boolean(text) && status !== null && status < 400,
    status,
    text: text.slice(0, 100_000),
    robots,
    crawlDelaySec: typeof delay === 'number' && Number.isFinite(delay) ? Math.min(delay, 30) : null,
    sitemaps: robots.getSitemaps(),
  };
}

export interface SitemapEntry {
  url: string;
  lastmod: string | null;
}

export interface SitemapResult {
  sitemapFiles: { url: string; status: number | null; type: 'index' | 'urlset' | 'invalid'; urls: number; error?: string }[];
  entries: SitemapEntry[];
}

/** Discover sitemap.xml files (including sitemap index files) and collect page URLs. */
export async function discoverSitemaps(
  origin: string,
  robotsSitemaps: string[],
  fetchOpts: FetchOptions,
  isSameSite: (u: URL) => boolean,
  limits: { maxFiles: number; maxUrls: number },
): Promise<SitemapResult> {
  const queue: string[] = [];
  const add = (u: string) => {
    const n = normalizeUrl(u, origin);
    if (n && !queue.includes(n)) queue.push(n);
  };
  robotsSitemaps.forEach(add);
  add(`${origin}/sitemap.xml`);
  add(`${origin}/sitemap_index.xml`);
  add(`${origin}/wp-sitemap.xml`);

  const files: SitemapResult['sitemapFiles'] = [];
  const entries = new Map<string, SitemapEntry>();
  const done = new Set<string>();
  while (queue.length && done.size < limits.maxFiles && entries.size < limits.maxUrls) {
    const sm = queue.shift()!;
    if (done.has(sm)) continue;
    done.add(sm);
    let smUrl: URL;
    try {
      smUrl = new URL(sm);
    } catch {
      continue;
    }
    if (!isSameSite(smUrl)) {
      files.push({ url: sm, status: null, type: 'invalid', urls: 0, error: 'Sitemap hosted on a different domain was skipped' });
      continue;
    }
    if (/\.gz($|\?)/i.test(sm)) {
      files.push({ url: sm, status: null, type: 'invalid', urls: 0, error: 'Compressed (.gz) sitemap files are not supported; provide an uncompressed sitemap' });
      continue;
    }
    try {
      const res = await safeFetch(sm, { ...fetchOpts, accept: 'application/xml,text/xml;q=0.9,*/*;q=0.5' });
      if (res.status !== 200 || !/<(urlset|sitemapindex)[\s>]/i.test(res.body)) {
        // Default locations frequently 404 - only record files that exist or were explicitly declared
        if (res.status === 200 || robotsSitemaps.includes(sm)) files.push({ url: sm, status: res.status, type: 'invalid', urls: 0, error: res.status === 200 ? 'Not a valid XML sitemap' : `HTTP ${res.status}` });
        continue;
      }
      const $ = cheerio.load(res.body, { xml: true });
      if ($('sitemapindex').length) {
        let n = 0;
        $('sitemap > loc').each((_, el) => {
          add($(el).text().trim());
          n++;
        });
        files.push({ url: sm, status: res.status, type: 'index', urls: n });
      } else {
        let n = 0;
        $('url').each((_, el) => {
          if (entries.size >= limits.maxUrls) return;
          const loc = $(el).find('loc').first().text().trim();
          const lastmod = $(el).find('lastmod').first().text().trim() || null;
          const norm = normalizeUrl(loc, origin);
          if (!norm) return;
          try {
            if (!isSameSite(new URL(norm))) return;
          } catch {
            return;
          }
          entries.set(norm, { url: norm, lastmod });
          n++;
        });
        files.push({ url: sm, status: res.status, type: 'urlset', urls: n });
      }
    } catch (e) {
      if (robotsSitemaps.includes(sm)) files.push({ url: sm, status: null, type: 'invalid', urls: 0, error: (e as Error).message });
    }
  }
  return { sitemapFiles: files, entries: [...entries.values()] };
}
