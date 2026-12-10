import crypto from 'node:crypto';
import { z } from 'zod';
import type { DB } from '../db.js';
import { today } from '../db.js';
import { normalizeUrl } from '../crawler/extract.js';
import { hostKey } from '../crawler/crawl.js';
import { botReason, browser, classifySource, device, os } from './classify.js';

export const collectSchema = z.object({
  s: z.string().min(8).max(64),
  t: z.enum(['pageview', 'engagement', 'event']),
  u: z.string().min(1).max(2048),
  r: z.string().max(2048).optional().nullable(),
  ti: z.string().max(300).optional().nullable(),
  w: z.number().int().min(-1).max(100000).optional().nullable(),
  l: z.string().max(35).optional().nullable(),
  n: z.string().max(60).optional().nullable(),
  p: z.record(z.string().max(40), z.union([z.string().max(200), z.number(), z.boolean()])).optional().nullable(),
  e: z.number().int().min(0).max(24 * 3600 * 1000).optional().nullable(),
  sd: z.number().int().min(0).max(100).optional().nullable(),
  v: z.string().regex(/^[a-z0-9-]{8,64}$/i).optional().nullable(),
  wd: z.boolean().optional().nullable(),
});
export type CollectInput = z.infer<typeof collectSchema>;

export interface CollectMeta {
  ip: string;
  userAgent: string | undefined;
  countryHeader: string | null;
  now?: Date;
}

export type CollectOutcome =
  | { status: 'recorded'; sessionId: number; sourceType: string }
  | { status: 'excluded'; reason: string }
  | { status: 'rejected'; reason: string };

const SESSION_TIMEOUT_MS = 30 * 60 * 1000;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 60;
const rate = new Map<string, { start: number; count: number }>();

function rateExceeded(key: string, now: number): boolean {
  const r = rate.get(key);
  if (!r || now - r.start > RATE_WINDOW_MS) {
    rate.set(key, { start: now, count: 1 });
    if (rate.size > 50_000) for (const [k, v] of rate) if (now - v.start > RATE_WINDOW_MS) rate.delete(k);
    return false;
  }
  r.count++;
  return r.count > RATE_MAX;
}

export function dailySalt(db: DB, day: string): string {
  const row = db.prepare('SELECT salt FROM salts WHERE day = ?').get(day) as { salt: string } | undefined;
  if (row) return row.salt;
  const salt = crypto.randomBytes(16).toString('hex');
  db.prepare('INSERT OR IGNORE INTO salts (day, salt) VALUES (?, ?)').run(day, salt);
  return (db.prepare('SELECT salt FROM salts WHERE day = ?').get(day) as { salt: string }).salt;
}

function sha(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);
}

function countryFromLocale(l: string | null | undefined): string | null {
  const m = /^[a-z]{2,3}[-_]([A-Z]{2})\b/i.exec(l ?? '');
  return m ? m[1].toUpperCase() : null;
}

interface SiteRow {
  id: number;
  domain: string;
  site_key: string;
}

export function processCollect(db: DB, input: CollectInput, meta: CollectMeta, opts: { allowLocalHosts: boolean }): CollectOutcome {
  const now = meta.now ?? new Date();
  const ts = now.getTime();
  const day = today(now);
  const site = db.prepare('SELECT id, domain, site_key FROM websites WHERE site_key = ?').get(input.s) as SiteRow | undefined;
  if (!site) return { status: 'rejected', reason: 'unknown site key' };

  let pageUrl: URL;
  try {
    pageUrl = new URL(input.u);
  } catch {
    return { status: 'rejected', reason: 'invalid url' };
  }
  const siteKey = hostKey(site.domain.split(':')[0]);
  const pageHost = hostKey(pageUrl.hostname);
  const hostOk = pageHost === siteKey || pageHost.endsWith(`.${siteKey}`) || (opts.allowLocalHosts && /^(localhost|127\.0\.0\.1)$/.test(pageUrl.hostname));
  if (!hostOk) return { status: 'rejected', reason: 'page hostname does not match the registered website' };

  const path = pageUrl.pathname || '/';
  const ua = meta.userAgent ?? '';
  const bot = botReason(ua, { webdriver: input.wd ?? false, screenWidth: input.w ?? null });
  if (bot) {
    db.prepare('INSERT INTO excluded_traffic (website_id, ts, day, kind, reason, user_agent, path) VALUES (?,?,?,?,?,?,?)').run(site.id, ts, day, input.t, bot, ua.slice(0, 300), path.slice(0, 500));
    return { status: 'excluded', reason: bot };
  }

  const persistent = Boolean(input.v);
  const visitorHash = persistent ? sha(`${site.site_key}:${input.v}`) : sha(`${dailySalt(db, day)}:${site.id}:${meta.ip}:${ua}`);
  if (rateExceeded(`${site.id}:${visitorHash}`, ts)) {
    db.prepare('INSERT INTO excluded_traffic (website_id, ts, day, kind, reason, user_agent, path) VALUES (?,?,?,?,?,?,?)').run(site.id, ts, day, input.t, 'excessive request rate', ua.slice(0, 300), path.slice(0, 500));
    return { status: 'excluded', reason: 'excessive request rate' };
  }

  const utm = {
    source: pageUrl.searchParams.get('utm_source')?.slice(0, 100) ?? null,
    medium: pageUrl.searchParams.get('utm_medium')?.slice(0, 100) ?? null,
    campaign: pageUrl.searchParams.get('utm_campaign')?.slice(0, 150) ?? null,
    content: pageUrl.searchParams.get('utm_content')?.slice(0, 100) ?? null,
  };
  let campaignId: number | null = null;
  let linkCode: string | null = null;
  if (utm.content) {
    const tl = db.prepare('SELECT t.code, t.campaign_id FROM tracking_links t JOIN campaigns c ON c.id = t.campaign_id WHERE t.code = ? AND c.website_id = ?').get(utm.content, site.id) as
      | { code: string; campaign_id: number }
      | undefined;
    if (tl) {
      campaignId = tl.campaign_id;
      linkCode = tl.code;
    }
  }
  if (!campaignId && utm.campaign) {
    const m = /^ote-(\d+)-/.exec(utm.campaign);
    if (m) {
      const c = db.prepare('SELECT id FROM campaigns WHERE id = ? AND website_id = ?').get(Number(m[1]), site.id) as { id: number } | undefined;
      if (c) campaignId = c.id;
    }
  }
  let referrerHost: string | null = null;
  if (input.r) {
    try {
      referrerHost = new URL(input.r).hostname.toLowerCase();
    } catch {
      referrerHost = null;
    }
  }
  const source = classifySource({ referrerHost, siteHostKey: siteKey, utmSource: utm.source, utmMedium: utm.medium, isOteCampaign: Boolean(campaignId) });

  let country: string | null = null;
  let countrySource: string | null = null;
  if (meta.countryHeader && /^[A-Z]{2}$/i.test(meta.countryHeader) && meta.countryHeader.toUpperCase() !== 'XX') {
    country = meta.countryHeader.toUpperCase();
    countrySource = 'proxy-geoip';
  } else {
    country = countryFromLocale(input.l);
    countrySource = country ? 'browser-locale' : null;
  }

  return db.transaction((): CollectOutcome => {
    type Sess = { id: number; source_type: string; campaign_id: number | null; last_seen_at: number };
    let session = db
      .prepare('SELECT id, source_type, campaign_id, last_seen_at FROM sessions WHERE website_id = ? AND visitor_hash = ? AND last_seen_at > ? ORDER BY id DESC LIMIT 1')
      .get(site.id, visitorHash, ts - SESSION_TIMEOUT_MS) as Sess | undefined;

    // A new campaign/referral/search arrival starts a new session (standard attribution behaviour)
    const isExternalArrival = input.t === 'pageview' && source.type !== 'direct';
    if (session && isExternalArrival && (source.type !== session.source_type || campaignId !== session.campaign_id)) session = undefined;

    if (!session) {
      if (input.t !== 'pageview') return { status: 'rejected', reason: 'no active session for non-pageview event' };
      let visitorType = 'unknown';
      if (persistent) {
        const v = db.prepare('SELECT first_seen_day FROM visitors WHERE website_id = ? AND visitor_hash = ?').get(site.id, visitorHash) as { first_seen_day: string } | undefined;
        const prevSession = db.prepare('SELECT 1 FROM sessions WHERE website_id = ? AND visitor_hash = ? LIMIT 1').get(site.id, visitorHash);
        visitorType = v && (v.first_seen_day < day || prevSession) ? 'returning' : 'new';
      }
      const norm = normalizeUrl(pageUrl.href, pageUrl.origin);
      const pg = db.prepare('SELECT id FROM pages WHERE website_id = ? AND (url = ? OR final_url = ?) LIMIT 1').get(site.id, norm, norm) as { id: number } | undefined;
      const info = db
        .prepare(
          `INSERT INTO sessions (website_id, visitor_hash, persistent, visitor_type, day, started_at, last_seen_at, landing_path, landing_page_id, source_type, source_name,
             campaign_id, link_code, pageviews, country, country_source, device, browser, os)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?)`,
        )
        .run(site.id, visitorHash, persistent ? 1 : 0, visitorType, day, ts, ts, path.slice(0, 500), pg?.id ?? null, source.type, source.name.slice(0, 120), campaignId, linkCode, country, countrySource, device(ua), browser(ua), os(ua));
      session = { id: Number(info.lastInsertRowid), source_type: source.type, campaign_id: campaignId, last_seen_at: ts };
    }
    if (persistent) {
      db.prepare(
        `INSERT INTO visitors (website_id, visitor_hash, first_seen_day, last_seen_day) VALUES (?,?,?,?)
         ON CONFLICT(website_id, visitor_hash) DO UPDATE SET last_seen_day = excluded.last_seen_day`,
      ).run(site.id, visitorHash, day, day);
    }

    const engaged = input.t === 'engagement' ? Math.min(input.e ?? 0, SESSION_TIMEOUT_MS) : 0;
    db.prepare(
      `INSERT INTO events (website_id, session_id, ts, day, type, name, path, url, title, referrer_host, source_type, utm_source, utm_medium, utm_campaign, utm_content, campaign_id, engaged_ms, props)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      site.id,
      session.id,
      ts,
      day,
      input.t,
      input.t === 'event' ? input.n ?? 'event' : input.t === 'engagement' ? 'engagement' : null,
      path.slice(0, 500),
      `${pageUrl.origin}${pageUrl.pathname}`.slice(0, 1000),
      input.ti?.slice(0, 300) ?? null,
      referrerHost,
      source.type,
      utm.source,
      utm.medium,
      utm.campaign,
      utm.content,
      campaignId,
      engaged || null,
      input.p ? JSON.stringify(input.p).slice(0, 2000) : input.sd != null ? JSON.stringify({ scroll: input.sd }) : null,
    );
    db.prepare(
      `UPDATE sessions SET last_seen_at = ?, pageviews = pageviews + ?, engaged_ms = engaged_ms + ?, events = events + ? WHERE id = ?`,
    ).run(ts, input.t === 'pageview' ? 1 : 0, engaged, input.t === 'event' ? 1 : 0, session.id);
    if (input.t === 'pageview') {
      db.prepare("UPDATE websites SET tracking_first_seen_at = COALESCE(tracking_first_seen_at, datetime('now')), tracking_last_seen_at = datetime('now') WHERE id = ?").run(site.id);
    }
    return { status: 'recorded', sessionId: session.id, sourceType: source.type };
  })();
}

const recentClicks = new Map<string, number>();

/** Record a click on a campaign tracking link (/r/:code). Returns the destination URL. */
export function recordLinkClick(db: DB, code: string, meta: CollectMeta & { referrer: string | null }): { destination: string; counted: boolean; reason?: string } | null {
  const tl = db.prepare('SELECT t.*, c.website_id FROM tracking_links t JOIN campaigns c ON c.id = t.campaign_id WHERE t.code = ?').get(code) as
    | { code: string; campaign_id: number; website_id: number; destination_url: string; utm_source: string; utm_medium: string; utm_campaign: string; utm_content: string }
    | undefined;
  if (!tl) return null;
  const dest = new URL(tl.destination_url);
  dest.searchParams.set('utm_source', tl.utm_source);
  dest.searchParams.set('utm_medium', tl.utm_medium);
  dest.searchParams.set('utm_campaign', tl.utm_campaign);
  dest.searchParams.set('utm_content', tl.utm_content);
  const now = meta.now ?? new Date();
  const ua = meta.userAgent ?? '';
  const bot = botReason(ua);
  if (bot) {
    db.prepare('INSERT INTO excluded_traffic (website_id, ts, day, kind, reason, user_agent, path) VALUES (?,?,?,?,?,?,?)').run(tl.website_id, now.getTime(), today(now), 'link_click', bot, ua.slice(0, 300), `/r/${code}`);
    return { destination: dest.href, counted: false, reason: bot };
  }
  const key = sha(`${code}:${meta.ip}:${ua}`);
  const last = recentClicks.get(key);
  if (last && now.getTime() - last < 30_000) return { destination: dest.href, counted: false, reason: 'duplicate click within 30s' };
  recentClicks.set(key, now.getTime());
  if (recentClicks.size > 20000) for (const [k, v] of recentClicks) if (now.getTime() - v > 30_000) recentClicks.delete(k);
  let refHost: string | null = null;
  try {
    refHost = meta.referrer ? new URL(meta.referrer).hostname : null;
  } catch {
    refHost = null;
  }
  db.prepare('INSERT INTO link_clicks (code, campaign_id, ts, day, referrer_host, device, country) VALUES (?,?,?,?,?,?,?)').run(
    code,
    tl.campaign_id,
    now.getTime(),
    today(now),
    refHost,
    device(ua),
    meta.countryHeader && /^[A-Z]{2}$/i.test(meta.countryHeader) ? meta.countryHeader.toUpperCase() : null,
  );
  return { destination: dest.href, counted: true };
}
