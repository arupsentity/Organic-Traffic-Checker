import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { breakdown, campaignProgress, daily, defaultRange, excludedBreakdown, overview, pageSeries, periodRollup, sources, toCsv, topLandingPages, type Range } from '../analytics/report.js';
import { HttpError } from './util.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function parseRange(query: Record<string, unknown>): Range {
  const q = z
    .object({
      websiteId: z.coerce.number().int().positive().optional(),
      campaignId: z.coerce.number().int().positive().optional(),
      from: z.string().regex(DAY).optional(),
      to: z.string().regex(DAY).optional(),
      days: z.coerce.number().int().min(1).max(730).optional(),
    })
    .parse(query);
  const d = defaultRange(q.days ?? 30);
  const from = q.from ?? d.from;
  const to = q.to ?? d.to;
  if (from > to) throw new HttpError(400, '"from" must be before "to"');
  return { from, to, websiteId: q.websiteId ?? null, campaignId: q.campaignId ?? null };
}

export function analyticsRouter(deps: AppDeps): Router {
  const { db } = deps;
  const r = Router();

  r.get('/dashboard', (req, res) => {
    const range = parseRange(req.query as Record<string, unknown>);
    const campaigns = (
      db
        .prepare(`SELECT id FROM campaigns ${range.websiteId ? 'WHERE website_id = ?' : ''} ORDER BY created_at DESC`)
        .all(...(range.websiteId ? [range.websiteId] : [])) as { id: number }[]
    )
      .map((c) => campaignProgress(db, c.id))
      .filter(Boolean)
      .map((p) => ({
        id: p!.campaignId,
        name: p!.name,
        domain: p!.domain,
        status: p!.status,
        dailyTarget: p!.dailyTarget,
        daysElapsed: p!.daysElapsed,
        durationDays: p!.durationDays,
        todayActual: p!.today.targetPageVisitors,
        avg7Actual: p!.last7.avgTargetPageVisitors,
        campaignVisitors: p!.total.campaignVisitors,
        clicks: p!.total.campaignClicks,
        engagementRate: p!.total.engagementRate,
        gap: p!.gap,
        progressPct: p!.dailyTarget ? Math.min(100, Math.round((p!.last7.avgTargetPageVisitors / p!.dailyTarget) * 100)) : 0,
      }));
    const tracking = db
      .prepare(`SELECT id, domain, tracking_first_seen_at, tracking_last_seen_at FROM websites ${range.websiteId ? 'WHERE id = ?' : ''}`)
      .all(...(range.websiteId ? [range.websiteId] : []));
    res.json({
      range,
      totals: overview(db, range),
      daily: daily(db, range),
      weekly: periodRollup(db, range, 'week'),
      monthly: periodRollup(db, range, 'month'),
      landingPages: topLandingPages(db, range, 20),
      sources: sources(db, range),
      countries: breakdown(db, range, 'country'),
      devices: breakdown(db, range, 'device'),
      browsers: breakdown(db, range, 'browser'),
      pageSeries: pageSeries(db, range, 5),
      excluded: excludedBreakdown(db, range),
      campaigns,
      tracking,
      notes: [
        'All figures are measured visits recorded by the first-party snippet. Nothing is projected or estimated.',
        'Cookieless visitors are counted once per day (the anonymous identifier rotates daily), so "visitors" across several days may count the same person more than once. Visitors who granted consent get a persistent ID and can be identified as new or returning.',
        'Automated traffic (bots, monitors, headless browsers) is excluded from all visitor figures and reported separately.',
      ],
    });
  });

  r.get('/realtime', (req, res) => {
    const websiteId = req.query.websiteId ? Number(req.query.websiteId) : null;
    const since = Date.now() - 5 * 60 * 1000;
    const rows = db
      .prepare(`SELECT landing_path, source_type, source_name, device, country, pageviews, last_seen_at FROM sessions WHERE last_seen_at > ? ${websiteId ? 'AND website_id = ?' : ''} ORDER BY last_seen_at DESC LIMIT 50`)
      .all(since, ...(websiteId ? [websiteId] : []));
    res.json({ activeSessions: rows.length, sessions: rows });
  });

  r.get('/export', (req, res) => {
    const range = parseRange(req.query as Record<string, unknown>);
    const type = String(req.query.type ?? 'daily');
    let rows: Record<string, unknown>[];
    switch (type) {
      case 'daily':
        rows = daily(db, range).map((d) => ({
          day: d.day,
          actual_visitors: d.visitors,
          sessions: d.sessions,
          pageviews: d.pageviews,
          campaign_visits: d.campaign,
          campaign_link_clicks: d.campaignClicks,
          referral_visits: d.referral,
          search_visits: d.search,
          unattributed_visits: d.direct,
          other_tagged_visits: d.other,
          excluded_automated: d.excluded,
        }));
        break;
      case 'pages':
        rows = topLandingPages(db, range, 1000) as Record<string, unknown>[];
        break;
      case 'sources':
        rows = sources(db, range) as Record<string, unknown>[];
        break;
      case 'countries':
        rows = breakdown(db, range, 'country') as Record<string, unknown>[];
        break;
      case 'devices':
        rows = breakdown(db, range, 'device') as Record<string, unknown>[];
        break;
      case 'excluded':
        rows = excludedBreakdown(db, range) as Record<string, unknown>[];
        break;
      case 'sessions': {
        const params: unknown[] = [range.from, range.to];
        let extra = '';
        if (range.websiteId) (extra += ' AND s.website_id = ?'), params.push(range.websiteId);
        if (range.campaignId) (extra += ' AND s.campaign_id = ?'), params.push(range.campaignId);
        rows = db
          .prepare(
            `SELECT s.id, w.domain, s.day, datetime(s.started_at/1000, 'unixepoch') started_utc, s.landing_path, s.source_type, s.source_name, c.name campaign,
                    s.pageviews, ROUND(MAX(s.last_seen_at - s.started_at, s.engaged_ms)/1000.0) duration_sec, ROUND(s.engaged_ms/1000.0) engaged_sec, s.visitor_type,
                    s.country, s.country_source, s.device, s.browser, s.os
             FROM sessions s JOIN websites w ON w.id = s.website_id LEFT JOIN campaigns c ON c.id = s.campaign_id
             WHERE s.day BETWEEN ? AND ? ${extra} ORDER BY s.started_at LIMIT 100000`,
          )
          .all(...params) as Record<string, unknown>[];
        break;
      }
      case 'campaigns': {
        const ids = db.prepare(`SELECT id FROM campaigns ${range.websiteId ? 'WHERE website_id = ?' : ''}`).all(...(range.websiteId ? [range.websiteId] : [])) as { id: number }[];
        rows = ids
          .map((c) => campaignProgress(db, c.id)!)
          .map((p) => ({
            campaign: p.name,
            domain: p.domain,
            status: p.status,
            daily_target: p.dailyTarget,
            actual_today: p.today.targetPageVisitors,
            actual_7day_avg: p.last7.avgTargetPageVisitors,
            gap_vs_7day_avg: p.gap,
            campaign_attributed_visitors_total: p.total.campaignVisitors,
            tracking_link_clicks_total: p.total.campaignClicks,
            engagement_rate_pct: p.total.engagementRate,
          }));
        break;
      }
      default:
        throw new HttpError(400, 'Unknown export type');
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="ote-${type}-${range.from}-to-${range.to}.csv"`);
    res.send(toCsv(rows));
  });

  return r;
}
