import type { AppConfig } from '../config.js';
import type { DB } from '../db.js';
import { json } from '../db.js';
import { crawlWebsite, fetchSinglePage } from '../crawler/crawl.js';
import { runCampaign } from '../modules/campaignRunner.js';
import { getSettings } from '../lib/settings.js';
import { isCancelled, setProgress, type JobRow } from './queue.js';

export async function runJob(db: DB, config: AppConfig, job: JobRow): Promise<unknown> {
  const progress = (p: number, m: string) => setProgress(db, job.id, p, m);
  const cancelled = () => isCancelled(db, job.id);
  switch (job.type) {
    case 'crawl':
      if (!job.website_id) throw new Error('crawl job without website');
      return crawlWebsite({ db, config, websiteId: job.website_id, progress, isCancelled: cancelled });
    case 'campaign_run':
      if (!job.campaign_id) throw new Error('campaign job without campaign');
      return runCampaign(db, config, job.campaign_id, progress, cancelled);
    case 'fetch_pages': {
      const { urls } = json<{ urls: string[] }>(job.payload, { urls: [] });
      const ids: number[] = [];
      for (const [i, u] of urls.entries()) {
        progress(i / Math.max(1, urls.length), `Fetching ${u}`);
        ids.push(await fetchSinglePage(db, config, job.website_id!, u));
      }
      return { pageIds: ids };
    }
    case 'maintenance': {
      const s = getSettings(db, config);
      const cutoff = new Date(Date.now() - s.analyticsRetentionDays * 86400000).toISOString().slice(0, 10);
      const ev = db.prepare('DELETE FROM events WHERE day < ?').run(cutoff).changes;
      const se = db.prepare('DELETE FROM sessions WHERE day < ?').run(cutoff).changes;
      const ex = db.prepare('DELETE FROM excluded_traffic WHERE day < ?').run(cutoff).changes;
      const cl = db.prepare('DELETE FROM link_clicks WHERE day < ?').run(cutoff).changes;
      db.prepare("DELETE FROM salts WHERE day < date('now', '-2 days')").run();
      db.prepare("DELETE FROM jobs WHERE status IN ('done','failed','cancelled') AND finished_at < datetime('now', '-30 days')").run();
      return { deleted: { events: ev, sessions: se, excluded: ex, clicks: cl } };
    }
    default:
      throw new Error(`Unknown job type ${job.type}`);
  }
}
