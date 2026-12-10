import type { DB } from '../db.js';
import { today } from '../db.js';

export interface Range {
  from: string;
  to: string;
  websiteId: number | null;
  campaignId?: number | null;
}

export function defaultRange(days = 30): { from: string; to: string } {
  const to = new Date();
  const from = new Date(to.getTime() - (days - 1) * 86400000);
  return { from: today(from), to: today(to) };
}

export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  let guard = 0;
  while (d <= end && guard++ < 1000) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function where(r: Range, alias = ''): { sql: string; params: unknown[] } {
  const a = alias ? `${alias}.` : '';
  const parts = [`${a}day BETWEEN ? AND ?`];
  const params: unknown[] = [r.from, r.to];
  if (r.websiteId) {
    parts.push(`${a}website_id = ?`);
    params.push(r.websiteId);
  }
  if (r.campaignId) {
    parts.push(`${a}campaign_id = ?`);
    params.push(r.campaignId);
  }
  return { sql: parts.join(' AND '), params };
}

const ENGAGED = '(engaged_ms >= 10000 OR pageviews >= 2 OR events > 0)';

export function overview(db: DB, r: Range) {
  const w = where(r);
  const totals = db
    .prepare(
      `SELECT COUNT(*) sessions,
              COUNT(DISTINCT visitor_hash || ':' || CASE WHEN persistent = 1 THEN '' ELSE day END) visitors,
              COALESCE(SUM(pageviews),0) pageviews,
              COUNT(DISTINCT CASE WHEN visitor_type = 'new' THEN visitor_hash END) new_visitors,
              COUNT(DISTINCT CASE WHEN visitor_type = 'returning' THEN visitor_hash END) returning_visitors,
              COUNT(DISTINCT CASE WHEN visitor_type = 'unknown' THEN visitor_hash || ':' || day END) unknown_visitors,
              SUM(CASE WHEN ${ENGAGED} THEN 1 ELSE 0 END) engaged_sessions,
              COALESCE(AVG(MAX(last_seen_at - started_at, engaged_ms)),0) avg_duration_ms,
              SUM(CASE WHEN source_type = 'campaign' THEN 1 ELSE 0 END) campaign_visits,
              SUM(CASE WHEN source_type IN ('referral','social') THEN 1 ELSE 0 END) referral_visits,
              SUM(CASE WHEN source_type = 'search' THEN 1 ELSE 0 END) search_visits,
              SUM(CASE WHEN source_type = 'direct' THEN 1 ELSE 0 END) unattributed_visits,
              SUM(CASE WHEN source_type IN ('email','paid') THEN 1 ELSE 0 END) other_tagged_visits
       FROM sessions WHERE ${w.sql}`,
    )
    .get(...w.params) as Record<string, number>;
  const clicksW = where({ ...r, websiteId: null });
  const clicks = db
    .prepare(
      `SELECT COUNT(*) c FROM link_clicks lc WHERE ${clicksW.sql.replace(/day/g, 'lc.day').replace(/campaign_id/g, 'lc.campaign_id')}
       ${r.websiteId ? 'AND lc.campaign_id IN (SELECT id FROM campaigns WHERE website_id = ?)' : ''}`,
    )
    .get(...clicksW.params, ...(r.websiteId ? [r.websiteId] : [])) as { c: number };
  const exW = where({ ...r, campaignId: null });
  const excluded = db.prepare(`SELECT COUNT(*) c FROM excluded_traffic WHERE ${exW.sql}`).get(...exW.params) as { c: number };
  return {
    visitors: totals.visitors ?? 0,
    sessions: totals.sessions ?? 0,
    pageviews: totals.pageviews ?? 0,
    newVisitors: totals.new_visitors ?? 0,
    returningVisitors: totals.returning_visitors ?? 0,
    unknownVisitors: totals.unknown_visitors ?? 0,
    engagedSessions: totals.engaged_sessions ?? 0,
    engagementRate: totals.sessions ? Math.round(((totals.engaged_sessions ?? 0) / totals.sessions) * 1000) / 10 : 0,
    avgSessionDurationSec: Math.round((totals.avg_duration_ms ?? 0) / 1000),
    campaignVisits: totals.campaign_visits ?? 0,
    campaignClicks: clicks.c,
    referralVisits: totals.referral_visits ?? 0,
    searchVisits: totals.search_visits ?? 0,
    unattributedVisits: totals.unattributed_visits ?? 0,
    otherTaggedVisits: totals.other_tagged_visits ?? 0,
    excludedAutomated: excluded.c,
  };
}

export function daily(db: DB, r: Range) {
  const w = where(r);
  const rows = db
    .prepare(
      `SELECT day, COUNT(DISTINCT visitor_hash) visitors, COUNT(*) sessions, SUM(pageviews) pageviews,
              SUM(CASE WHEN source_type='campaign' THEN 1 ELSE 0 END) campaign,
              SUM(CASE WHEN source_type='search' THEN 1 ELSE 0 END) search,
              SUM(CASE WHEN source_type IN ('referral','social') THEN 1 ELSE 0 END) referral,
              SUM(CASE WHEN source_type='direct' THEN 1 ELSE 0 END) direct,
              SUM(CASE WHEN source_type IN ('email','paid') THEN 1 ELSE 0 END) other
       FROM sessions WHERE ${w.sql} GROUP BY day`,
    )
    .all(...w.params) as Record<string, number | string>[];
  const exW = where({ ...r, campaignId: null });
  const ex = db.prepare(`SELECT day, COUNT(*) c FROM excluded_traffic WHERE ${exW.sql} GROUP BY day`).all(...exW.params) as { day: string; c: number }[];
  const cw = where({ ...r, websiteId: null });
  const clicks = db
    .prepare(`SELECT day, COUNT(*) c FROM link_clicks WHERE ${cw.sql} ${r.websiteId ? 'AND campaign_id IN (SELECT id FROM campaigns WHERE website_id = ?)' : ''} GROUP BY day`)
    .all(...cw.params, ...(r.websiteId ? [r.websiteId] : [])) as { day: string; c: number }[];
  const byDay = new Map(rows.map((x) => [x.day as string, x]));
  const exBy = new Map(ex.map((x) => [x.day, x.c]));
  const clBy = new Map(clicks.map((x) => [x.day, x.c]));
  return eachDay(r.from, r.to).map((day) => {
    const x = byDay.get(day);
    return {
      day,
      visitors: Number(x?.visitors ?? 0),
      sessions: Number(x?.sessions ?? 0),
      pageviews: Number(x?.pageviews ?? 0),
      campaign: Number(x?.campaign ?? 0),
      search: Number(x?.search ?? 0),
      referral: Number(x?.referral ?? 0),
      direct: Number(x?.direct ?? 0),
      other: Number(x?.other ?? 0),
      campaignClicks: clBy.get(day) ?? 0,
      excluded: exBy.get(day) ?? 0,
    };
  });
}

export function periodRollup(db: DB, r: Range, period: 'week' | 'month') {
  const w = where(r);
  const fmt = period === 'week' ? "strftime('%Y-W%W', day)" : "strftime('%Y-%m', day)";
  return db
    .prepare(`SELECT ${fmt} period, COUNT(DISTINCT visitor_hash || ':' || CASE WHEN persistent = 1 THEN '' ELSE day END) visitors, COUNT(*) sessions, SUM(pageviews) pageviews FROM sessions WHERE ${w.sql} GROUP BY period ORDER BY period`)
    .all(...w.params);
}

export function topLandingPages(db: DB, r: Range, limit = 20) {
  const w = where(r, 's');
  return db
    .prepare(
      `SELECT s.landing_path path, s.landing_page_id page_id, p.title, COUNT(*) sessions, COUNT(DISTINCT s.visitor_hash || s.day) visitors,
              ROUND(100.0 * SUM(CASE WHEN ${ENGAGED.replace(/(engaged_ms|pageviews|events)/g, 's.$1')} THEN 1 ELSE 0 END) / COUNT(*), 1) engagement_rate,
              SUM(CASE WHEN s.source_type='campaign' THEN 1 ELSE 0 END) campaign_sessions
       FROM sessions s LEFT JOIN pages p ON p.id = s.landing_page_id WHERE ${w.sql}
       GROUP BY s.landing_path ORDER BY sessions DESC LIMIT ?`,
    )
    .all(...w.params, limit);
}

export function sources(db: DB, r: Range) {
  const w = where(r);
  return db
    .prepare(
      `SELECT source_type type, source_name name, COUNT(*) sessions, COUNT(DISTINCT visitor_hash || day) visitors,
              ROUND(100.0 * SUM(CASE WHEN ${ENGAGED} THEN 1 ELSE 0 END) / COUNT(*), 1) engagement_rate
       FROM sessions WHERE ${w.sql} GROUP BY source_type, source_name ORDER BY sessions DESC LIMIT 100`,
    )
    .all(...w.params);
}

export function breakdown(db: DB, r: Range, column: 'country' | 'device' | 'browser' | 'os') {
  const w = where(r);
  return db
    .prepare(`SELECT COALESCE(${column}, 'Unknown') label, COUNT(*) sessions, COUNT(DISTINCT visitor_hash || day) visitors FROM sessions WHERE ${w.sql} GROUP BY label ORDER BY sessions DESC LIMIT 50`)
    .all(...w.params);
}

export function pageSeries(db: DB, r: Range, top = 5) {
  const pages = (topLandingPages(db, r, top) as { path: string }[]).map((p) => p.path);
  if (!pages.length) return { pages: [], series: [] };
  const w = where(r);
  const rows = db
    .prepare(`SELECT day, landing_path path, COUNT(*) sessions FROM sessions WHERE ${w.sql} AND landing_path IN (${pages.map(() => '?').join(',')}) GROUP BY day, landing_path`)
    .all(...w.params, ...pages) as { day: string; path: string; sessions: number }[];
  const series = eachDay(r.from, r.to).map((day) => {
    const o: Record<string, number | string> = { day };
    for (const p of pages) o[p] = 0;
    for (const x of rows) if (x.day === day) o[x.path] = x.sessions;
    return o;
  });
  return { pages, series };
}

export function excludedBreakdown(db: DB, r: Range) {
  const w = where({ ...r, campaignId: null });
  return db.prepare(`SELECT reason, kind, COUNT(*) count FROM excluded_traffic WHERE ${w.sql} GROUP BY reason, kind ORDER BY count DESC`).all(...w.params);
}

export interface CampaignProgress {
  campaignId: number;
  name: string;
  websiteId: number;
  domain: string;
  status: string;
  dailyTarget: number;
  startDate: string;
  endDate: string;
  daysElapsed: number;
  durationDays: number;
  today: { targetPageVisitors: number; campaignVisitors: number; campaignClicks: number };
  last7: { avgTargetPageVisitors: number; avgCampaignVisitors: number; campaignClicks: number };
  total: { targetPageVisitors: number; campaignVisitors: number; campaignClicks: number; engagementRate: number };
  gap: number;
  gapPct: number;
  daily: { day: string; target: number; targetPageVisitors: number; campaignVisitors: number; clicks: number }[];
  trackingInstalled: boolean;
}

export function campaignProgress(db: DB, campaignId: number): CampaignProgress | null {
  const c = db.prepare('SELECT c.*, w.domain, w.tracking_last_seen_at FROM campaigns c JOIN websites w ON w.id = c.website_id WHERE c.id = ?').get(campaignId) as
    | { id: number; name: string; website_id: number; domain: string; status: string; daily_target: number; start_date: string; end_date: string; duration_days: number; tracking_last_seen_at: string | null }
    | undefined;
  if (!c) return null;
  const pageIds = (db.prepare('SELECT page_id FROM campaign_pages WHERE campaign_id = ?').all(campaignId) as { page_id: number }[]).map((x) => x.page_id);
  const t = today();
  const end = c.end_date < t ? c.end_date : t;
  const days = eachDay(c.start_date, end);
  const placeholders = pageIds.map(() => '?').join(',') || 'NULL';
  const tp = db
    .prepare(
      `SELECT day, COUNT(DISTINCT visitor_hash) v FROM sessions WHERE website_id = ? AND day BETWEEN ? AND ? AND landing_page_id IN (${placeholders}) GROUP BY day`,
    )
    .all(c.website_id, c.start_date, end, ...pageIds) as { day: string; v: number }[];
  const cv = db.prepare('SELECT day, COUNT(DISTINCT visitor_hash) v FROM sessions WHERE campaign_id = ? AND day BETWEEN ? AND ? GROUP BY day').all(campaignId, c.start_date, end) as { day: string; v: number }[];
  const cl = db.prepare('SELECT day, COUNT(*) v FROM link_clicks WHERE campaign_id = ? AND day BETWEEN ? AND ? GROUP BY day').all(campaignId, c.start_date, end) as { day: string; v: number }[];
  const eng = db
    .prepare(`SELECT COUNT(*) s, SUM(CASE WHEN ${ENGAGED} THEN 1 ELSE 0 END) e FROM sessions WHERE website_id = ? AND day BETWEEN ? AND ? AND (campaign_id = ? OR landing_page_id IN (${placeholders}))`)
    .get(c.website_id, c.start_date, end, campaignId, ...pageIds) as { s: number; e: number };
  const m = (rows: { day: string; v: number }[]) => new Map(rows.map((x) => [x.day, x.v]));
  const tpM = m(tp);
  const cvM = m(cv);
  const clM = m(cl);
  const series = days.map((day) => ({ day, target: c.daily_target, targetPageVisitors: tpM.get(day) ?? 0, campaignVisitors: cvM.get(day) ?? 0, clicks: clM.get(day) ?? 0 }));
  const last7 = series.slice(-7);
  const avg = (arr: number[]) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : 0);
  const sum = (arr: number[]) => arr.reduce((a, b) => a + b, 0);
  const todayRow = series.find((s) => s.day === t);
  const avgTp = avg(last7.map((x) => x.targetPageVisitors));
  const gap = Math.max(0, Math.round((c.daily_target - avgTp) * 10) / 10);
  return {
    campaignId: c.id,
    name: c.name,
    websiteId: c.website_id,
    domain: c.domain,
    status: c.status,
    dailyTarget: c.daily_target,
    startDate: c.start_date,
    endDate: c.end_date,
    daysElapsed: days.length,
    durationDays: c.duration_days,
    today: { targetPageVisitors: todayRow?.targetPageVisitors ?? 0, campaignVisitors: todayRow?.campaignVisitors ?? 0, campaignClicks: todayRow?.clicks ?? 0 },
    last7: { avgTargetPageVisitors: avgTp, avgCampaignVisitors: avg(last7.map((x) => x.campaignVisitors)), campaignClicks: sum(last7.map((x) => x.clicks)) },
    total: {
      targetPageVisitors: sum(series.map((x) => x.targetPageVisitors)),
      campaignVisitors: sum(series.map((x) => x.campaignVisitors)),
      campaignClicks: sum(series.map((x) => x.clicks)),
      engagementRate: eng.s ? Math.round((eng.e / eng.s) * 1000) / 10 : 0,
    },
    gap,
    gapPct: c.daily_target ? Math.round((gap / c.daily_target) * 100) : 0,
    daily: series,
    trackingInstalled: Boolean(c.tracking_last_seen_at),
  };
}

export function gapRecommendations(db: DB, p: CampaignProgress): { priority: 'high' | 'medium' | 'low'; action: string; why: string; link: string }[] {
  const recs: { priority: 'high' | 'medium' | 'low'; action: string; why: string; link: string }[] = [];
  const cid = p.campaignId;
  const count = (sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { c: number }).c;
  if (!p.trackingInstalled) recs.push({ priority: 'high', action: 'Install the first-party analytics snippet on your website', why: 'Without it, actual visitors cannot be measured and progress will always show 0.', link: `/websites/${p.websiteId}` });
  const drafts = count("SELECT COUNT(*) c FROM assets WHERE campaign_id = ? AND module = 'social' AND status IN ('draft','approved')", cid);
  const posted = count("SELECT COUNT(*) c FROM assets WHERE campaign_id = ? AND status = 'posted'", cid);
  if (drafts > 0) recs.push({ priority: posted === 0 ? 'high' : 'medium', action: `Review and publish ${drafts} social draft(s) from the Content Distribution workspace`, why: posted === 0 ? 'No content has been marked as posted yet; distribution is what brings referral visitors.' : `${posted} asset(s) posted so far — consistent posting compounds reach.`, link: `/distribution?campaign=${cid}` });
  const dist = count("SELECT COUNT(*) c FROM assets WHERE campaign_id = ? AND module = 'distribution' AND status IN ('draft','approved')", cid);
  if (dist > 0) recs.push({ priority: 'medium', action: `Use ${dist} community, Q&A, newsletter and short-video drafts`, why: 'Answering real questions in communities and newsletters creates durable referral traffic.', link: `/distribution?campaign=${cid}&module=distribution` });
  const refTodo = count("SELECT COUNT(*) c FROM referral_opportunities WHERE campaign_id = ? AND status = 'todo'", cid);
  if (refTodo > 0) recs.push({ priority: 'medium', action: `Work through the top ${Math.min(10, refTodo)} of ${refTodo} referral opportunities`, why: 'Listings, directories and resource pages send steady referral visits and help discovery.', link: `/referrals?campaign=${cid}` });
  const seoHigh = (db.prepare('SELECT data FROM seo_reports sr JOIN campaign_pages cp ON cp.id = sr.campaign_page_id WHERE cp.campaign_id = ?').all(cid) as { data: string }[])
    .map((r) => JSON.parse(r.data) as { recommendations?: { priority: string }[] })
    .reduce((n, r) => n + (r.recommendations?.filter((x) => x.priority === 'high').length ?? 0), 0);
  if (seoHigh > 0) recs.push({ priority: 'high', action: `Fix ${seoHigh} high-priority SEO issue(s) on target pages`, why: 'Search engines are the largest long-term source of organic visitors; titles, metadata and content quality determine click-through.', link: `/seo?campaign=${cid}` });
  const internalOpen = count("SELECT COUNT(*) c FROM internal_recs WHERE campaign_id = ? AND status = 'open' AND priority = 'high'", cid);
  if (internalOpen > 0) recs.push({ priority: 'medium', action: `Implement ${internalOpen} high-priority internal linking change(s)`, why: 'Visitors already on your site can be routed to campaign pages for free.', link: `/seo?campaign=${cid}&tab=internal` });
  const ideas = count("SELECT COUNT(*) c FROM content_ideas WHERE campaign_id = ? AND status IN ('proposed','approved')", cid);
  if (ideas > 0) recs.push({ priority: p.gapPct > 70 ? 'high' : 'low', action: `Publish supporting articles (${ideas} idea(s) available)`, why: 'Each supporting article targets additional search queries and links back to campaign pages.', link: `/ideas?campaign=${cid}` });
  if (p.dailyTarget >= 1000 && p.last7.avgTargetPageVisitors < p.dailyTarget / 10) {
    recs.push({ priority: 'low', action: 'Set an interim milestone', why: `Moving from ~${p.last7.avgTargetPageVisitors}/day to ${p.dailyTarget}/day usually requires months of consistent publishing and distribution. A 2–3× interim goal keeps progress measurable. This target is an objective, not a guaranteed volume.`, link: `/campaigns/${cid}` });
  }
  const rank = { high: 0, medium: 1, low: 2 } as const;
  const sorted = recs.map((r, i) => ({ r, i })).sort((a, b) => rank[a.r.priority] - rank[b.r.priority] || a.i - b.i).map((x) => x.r);
  if (p.gap === 0 && p.trackingInstalled) sorted.unshift({ priority: 'low', action: 'Target met over the last 7 days — consider raising the target', why: 'Actual measured visitors to campaign pages meet or exceed the daily target.', link: `/campaigns/${cid}` });
  return sorted;
}

/** RFC 4180 CSV with protection against spreadsheet formula injection. */
export function toCsv(rows: Record<string, unknown>[], columns?: string[]): string {
  const cols = columns ?? (rows[0] ? Object.keys(rows[0]) : []);
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\r\n') + '\r\n';
}
