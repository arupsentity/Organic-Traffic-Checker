import type { AppConfig } from '../config.js';
import type { DB } from '../db.js';
import type { PageRow } from '../analysis/siteAudit.js';
import { fetchSinglePage } from '../crawler/crawl.js';
import { loadSiteContext, type CampaignPageRow, type CampaignRow } from './context.js';
import { analyzePage } from './seo.js';
import { generateDistributionAssets } from './distribution.js';
import { buildReferralOpportunities } from './referral.js';
import { buildInternalRecs } from './internal.js';
import { generateContentIdeas } from './ideas.js';
import { ensureTrackingLink } from './tracking.js';

export interface CampaignRunResult {
  pages: number;
  seoReports: number;
  assets: number;
  referrals: number;
  internalRecs: number;
  ideas: number;
  trackingLinks: number;
}

export async function runCampaign(
  db: DB,
  config: AppConfig,
  campaignId: number,
  progress: (p: number, msg: string) => void,
  isCancelled: () => boolean,
): Promise<CampaignRunResult> {
  const campaign = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(campaignId) as CampaignRow | undefined;
  if (!campaign) throw new Error('Campaign not found');
  db.prepare("UPDATE campaigns SET run_status = 'running', updated_at = datetime('now') WHERE id = ?").run(campaignId);

  const cps = db.prepare('SELECT * FROM campaign_pages WHERE campaign_id = ?').all(campaignId) as CampaignPageRow[];
  // Make sure every target page has been fetched (custom URLs or pages selected before the crawl finished)
  for (const [i, cp] of cps.entries()) {
    const page = db.prepare('SELECT url, crawled_at FROM pages WHERE id = ?').get(cp.page_id) as { url: string; crawled_at: string | null };
    if (!page.crawled_at) {
      progress(0.02 + (0.1 * i) / cps.length, `Fetching ${page.url}`);
      try {
        await fetchSinglePage(db, config, campaign.website_id, page.url);
      } catch {
        /* recorded on the page row; analysis continues with what is available */
      }
    }
  }
  if (isCancelled()) throw new Error('Cancelled');

  progress(0.15, 'Building site content model');
  const ctx = loadSiteContext(db, campaign.website_id);
  const result: CampaignRunResult = { pages: cps.length, seoReports: 0, assets: 0, referrals: 0, internalRecs: 0, ideas: 0, trackingLinks: 0 };
  const selectedPages: PageRow[] = [];
  const base = config.publicBaseUrl;
  const linkFor = (cp: CampaignPageRow, dest: string) => (channel: string) => {
    const l = ensureTrackingLink(db, base, { campaignId, campaignPageId: cp.id, campaignSlug: campaign.slug, destination: dest, channel });
    return l.trackingUrl;
  };

  for (const [i, cp] of cps.entries()) {
    if (isCancelled()) throw new Error('Cancelled');
    const page = ctx.byId.get(cp.page_id) ?? (db.prepare('SELECT * FROM pages WHERE id = ?').get(cp.page_id) as PageRow);
    selectedPages.push(page);
    const label = page.title || page.url;
    const frac = (step: number) => 0.15 + 0.65 * ((i + step / 5) / cps.length);
    const dest = page.final_url ?? page.url;

    // A. SEO discovery
    progress(frac(0), `SEO analysis: ${label}`);
    const linkedFrom = new Set(
      (db.prepare('SELECT DISTINCT from_page_id FROM links WHERE to_page_id = ?').all(page.id) as { from_page_id: number }[]).map((r) => r.from_page_id),
    );
    if (page.status_code === 200 && page.body_text !== null) {
      const report = analyzePage(ctx, page, { audience: cp.audience ?? campaign.audience, linkedFrom });
      db.prepare("INSERT INTO seo_reports (campaign_page_id, data) VALUES (?, ?) ON CONFLICT(campaign_page_id) DO UPDATE SET data = excluded.data, created_at = datetime('now')").run(
        cp.id,
        JSON.stringify(report),
      );
      result.seoReports++;
    } else {
      db.prepare("INSERT INTO seo_reports (campaign_page_id, data) VALUES (?, ?) ON CONFLICT(campaign_page_id) DO UPDATE SET data = excluded.data, created_at = datetime('now')").run(
        cp.id,
        JSON.stringify({ url: page.url, unavailable: true, reason: page.robots_blocked ? 'Blocked by robots.txt' : page.fetch_error ?? `HTTP ${page.status_code ?? 'unknown'}` }),
      );
      continue;
    }

    // B + F. distribution content + social workspace
    progress(frac(1), `Preparing distribution content: ${label}`);
    const drafts = generateDistributionAssets({ ctx, page, audience: cp.audience ?? campaign.audience, country: cp.country ?? campaign.country, link: linkFor(cp, dest) });
    db.transaction(() => {
      // regenerate untouched drafts only; edited, approved or posted assets are preserved
      db.prepare("DELETE FROM assets WHERE campaign_page_id = ? AND status = 'draft' AND updated_at = created_at").run(cp.id);
      const keep = new Set(
        (db.prepare("SELECT channel || '|' || kind k FROM assets WHERE campaign_page_id = ?").all(cp.id) as { k: string }[]).map((r) => r.k),
      );
      const ins = db.prepare(
        'INSERT INTO assets (campaign_id, campaign_page_id, module, channel, kind, title, body, creative_direction, destination_url, tracking_url, link_code, char_limit) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      );
      for (const d of drafts) {
        if (keep.has(`${d.channel}|${d.kind}`)) continue; // user edited/approved/posted this one; keep their version
        const tl = ensureTrackingLink(db, base, { campaignId, campaignPageId: cp.id, campaignSlug: campaign.slug, destination: dest, channel: d.channel });
        ins.run(campaignId, cp.id, d.module, d.channel, d.kind, d.title, d.body, d.creativeDirection, tl.utmUrl, tl.trackingUrl, tl.code, d.charLimit);
        result.assets++;
      }
    })();

    // E. content ideas
    progress(frac(3), `Generating content ideas: ${label}`);
    const existing = new Set((db.prepare('SELECT LOWER(title) t FROM content_ideas WHERE campaign_page_id = ?').all(cp.id) as { t: string }[]).map((r) => r.t));
    const ideas = generateContentIdeas(ctx, page, cp.audience ?? campaign.audience, existing);
    const insIdea = db.prepare(
      'INSERT OR IGNORE INTO content_ideas (campaign_id, campaign_page_id, title, intent, format, supporting_topics, headings, faqs, internal_links, priority, priority_score) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    );
    db.transaction(() => {
      for (const idea of ideas) {
        result.ideas += insIdea.run(campaignId, cp.id, idea.title, idea.intent, idea.format, JSON.stringify(idea.supportingTopics), JSON.stringify(idea.headings), JSON.stringify(idea.faqs), JSON.stringify(idea.internalLinks), idea.priority, idea.priorityScore).changes;
      }
    })();
  }

  // C. referral discovery
  progress(0.82, 'Discovering referral opportunities');
  const okSelected = selectedPages.filter((p) => p.status_code === 200);
  if (okSelected.length) {
    const firstCp = cps.find((c) => c.page_id === okSelected[0].id)!;
    const refs = buildReferralOpportunities(db, ctx, okSelected, { link: linkFor(firstCp, okSelected[0].final_url ?? okSelected[0].url), country: campaign.country });
    const tl = ensureTrackingLink(db, base, { campaignId, campaignPageId: firstCp.id, campaignSlug: campaign.slug, destination: okSelected[0].final_url ?? okSelected[0].url, channel: 'referral' });
    const ins = db.prepare(
      `INSERT INTO referral_opportunities (campaign_id, category, name, url, instructions, suggested_message, relevance, reason, source, tracking_url)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(campaign_id, url) DO UPDATE SET relevance = excluded.relevance, reason = excluded.reason, instructions = excluded.instructions,
         suggested_message = CASE WHEN referral_opportunities.status = 'todo' THEN excluded.suggested_message ELSE referral_opportunities.suggested_message END,
         updated_at = datetime('now')`,
    );
    db.transaction(() => {
      for (const r of refs) {
        ins.run(campaignId, r.category, r.name, r.url, r.instructions, r.suggestedMessage, r.relevance, r.reason, r.source, tl.trackingUrl);
        result.referrals++;
      }
    })();
  }

  // D. internal traffic optimisation
  progress(0.9, 'Analysing internal linking');
  const recs = buildInternalRecs(db, ctx, okSelected);
  db.transaction(() => {
    db.prepare("DELETE FROM internal_recs WHERE campaign_id = ? AND status = 'open'").run(campaignId);
    const done = new Set((db.prepare("SELECT title FROM internal_recs WHERE campaign_id = ?").all(campaignId) as { title: string }[]).map((r) => r.title));
    const ins = db.prepare('INSERT INTO internal_recs (campaign_id, type, page_id, target_page_id, title, detail, suggestion, priority) VALUES (?,?,?,?,?,?,?,?)');
    for (const r of recs) {
      if (done.has(r.title)) continue;
      ins.run(campaignId, r.type, r.pageId, r.targetPageId, r.title, r.detail, r.suggestion, r.priority);
      result.internalRecs++;
    }
  })();

  result.trackingLinks = (db.prepare('SELECT COUNT(*) c FROM tracking_links WHERE campaign_id = ?').get(campaignId) as { c: number }).c;
  db.prepare("UPDATE campaigns SET run_status = 'complete', last_run_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(campaignId);
  progress(1, 'Campaign preparation complete');
  return result;
}
