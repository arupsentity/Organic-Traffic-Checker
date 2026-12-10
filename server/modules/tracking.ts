import crypto from 'node:crypto';
import type { DB } from '../db.js';

export const CHANNEL_MEDIUM: Record<string, string> = {
  linkedin: 'social',
  facebook: 'social',
  instagram: 'social',
  reddit: 'social',
  pinterest: 'social',
  x: 'social',
  community: 'community',
  forum: 'community',
  qa: 'community',
  newsletter: 'email',
  short_video: 'social',
  article: 'referral',
  share: 'referral',
  referral: 'referral',
};

export function newCode(): string {
  return crypto.randomBytes(6).toString('base64url').replace(/[-_]/g, 'x').slice(0, 8).toLowerCase();
}

export function withUtm(destination: string, p: { source: string; medium: string; campaign: string; content: string }): string {
  const u = new URL(destination);
  u.searchParams.set('utm_source', p.source);
  u.searchParams.set('utm_medium', p.medium);
  u.searchParams.set('utm_campaign', p.campaign);
  u.searchParams.set('utm_content', p.content);
  return u.href;
}

export interface TrackingLink {
  code: string;
  trackingUrl: string;
  utmUrl: string;
}

/** Create (or reuse) a tracking link for campaign + page + channel. */
export function ensureTrackingLink(
  db: DB,
  publicBaseUrl: string,
  args: { campaignId: number; campaignPageId: number | null; campaignSlug: string; destination: string; channel: string },
): TrackingLink {
  const existing = db
    .prepare('SELECT * FROM tracking_links WHERE campaign_id = ? AND campaign_page_id IS ? AND channel = ? AND destination_url = ?')
    .get(args.campaignId, args.campaignPageId, args.channel, args.destination) as { code: string; utm_source: string; utm_medium: string; utm_campaign: string; utm_content: string } | undefined;
  const medium = CHANNEL_MEDIUM[args.channel] ?? 'referral';
  if (existing) {
    return {
      code: existing.code,
      trackingUrl: `${publicBaseUrl}/r/${existing.code}`,
      utmUrl: withUtm(args.destination, { source: existing.utm_source, medium: existing.utm_medium, campaign: existing.utm_campaign, content: existing.utm_content }),
    };
  }
  const code = newCode();
  const campaign = `ote-${args.campaignId}-${args.campaignSlug}`.slice(0, 80);
  db.prepare(
    'INSERT INTO tracking_links (code, campaign_id, campaign_page_id, destination_url, utm_source, utm_medium, utm_campaign, utm_content, channel) VALUES (?,?,?,?,?,?,?,?,?)',
  ).run(code, args.campaignId, args.campaignPageId, args.destination, args.channel, medium, campaign, code, args.channel);
  return {
    code,
    trackingUrl: `${publicBaseUrl}/r/${code}`,
    utmUrl: withUtm(args.destination, { source: args.channel, medium, campaign, content: code }),
  };
}
