import { isbot } from 'isbot';

const EXTRA_BOT = /(headlesschrome|phantomjs|slimerjs|lighthouse|chrome-lighthouse|ptst|gtmetrix|pingdom|uptimerobot|statuscake|site24x7|datadog|newrelic|synthetic|monitor|checkly|uptime|curl\/|wget\/|python-requests|python-urllib|aiohttp|httpx|axios\/|node-fetch|undici|got \(|go-http-client|java\/|okhttp|libwww|scrapy|httpclient|puppeteer|playwright|selenium|webdriver|cypress|organictrafficenginebot|preview|prerender)/i;

export function botReason(ua: string | undefined, signals: { webdriver?: boolean; screenWidth?: number | null } = {}): string | null {
  if (!ua || ua.length < 10) return 'missing or invalid user agent';
  if (isbot(ua)) return 'known bot user agent';
  if (EXTRA_BOT.test(ua)) return 'automation or monitoring tool';
  if (signals.webdriver) return 'browser automation flag (navigator.webdriver)';
  if (signals.screenWidth !== undefined && signals.screenWidth !== null && signals.screenWidth <= 0) return 'no screen (headless)';
  return null;
}

export function device(ua: string): 'mobile' | 'tablet' | 'desktop' {
  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(ua)) return 'tablet';
  if (/mobi|iphone|ipod|android.*mobile|windows phone|blackberry|opera mini/i.test(ua)) return 'mobile';
  return 'desktop';
}

export function browser(ua: string): string {
  if (/edg\//i.test(ua)) return 'Edge';
  if (/opr\/|opera/i.test(ua)) return 'Opera';
  if (/samsungbrowser/i.test(ua)) return 'Samsung Internet';
  if (/firefox|fxios/i.test(ua)) return 'Firefox';
  if (/chrome|crios/i.test(ua)) return 'Chrome';
  if (/safari/i.test(ua)) return 'Safari';
  return 'Other';
}

export function os(ua: string): string {
  if (/windows/i.test(ua)) return 'Windows';
  if (/iphone|ipad|ipod/i.test(ua)) return 'iOS';
  if (/android/i.test(ua)) return 'Android';
  if (/mac os x|macintosh/i.test(ua)) return 'macOS';
  if (/cros/i.test(ua)) return 'ChromeOS';
  if (/linux/i.test(ua)) return 'Linux';
  return 'Other';
}

const SEARCH = [
  [/(^|\.)google\.[a-z.]+$/, 'Google'],
  [/(^|\.)bing\.com$/, 'Bing'],
  [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo'],
  [/(^|\.)search\.yahoo\.[a-z.]+$|(^|\.)yahoo\.[a-z.]+$/, 'Yahoo'],
  [/(^|\.)yandex\.[a-z.]+$/, 'Yandex'],
  [/(^|\.)baidu\.com$/, 'Baidu'],
  [/(^|\.)ecosia\.org$/, 'Ecosia'],
  [/(^|\.)search\.brave\.com$/, 'Brave Search'],
  [/(^|\.)startpage\.com$/, 'Startpage'],
  [/(^|\.)qwant\.com$/, 'Qwant'],
  [/(^|\.)naver\.com$/, 'Naver'],
  [/(^|\.)seznam\.cz$/, 'Seznam'],
] as const;

const SOCIAL = [
  [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, 'Facebook'],
  [/(^|\.)instagram\.com$/, 'Instagram'],
  [/(^|\.)(t\.co|twitter\.com|x\.com)$/, 'X'],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, 'LinkedIn'],
  [/(^|\.)reddit\.com$/, 'Reddit'],
  [/(^|\.)(pinterest\.[a-z.]+|pin\.it)$/, 'Pinterest'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube'],
  [/(^|\.)tiktok\.com$/, 'TikTok'],
  [/(^|\.)quora\.com$/, 'Quora'],
  [/(^|\.)threads\.net$/, 'Threads'],
  [/(^|\.)bsky\.app$/, 'Bluesky'],
  [/(^|\.)news\.ycombinator\.com$/, 'Hacker News'],
  [/(^|\.)(discord\.com|discordapp\.com)$/, 'Discord'],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, 'WhatsApp'],
  [/(^|\.)(t\.me|telegram\.org)$/, 'Telegram'],
  [/(^|\.)medium\.com$/, 'Medium'],
] as const;

export type SourceType = 'campaign' | 'search' | 'social' | 'referral' | 'email' | 'paid' | 'direct';

export function classifySource(input: {
  referrerHost: string | null;
  siteHostKey: string;
  utmSource?: string | null;
  utmMedium?: string | null;
  isOteCampaign: boolean;
}): { type: SourceType; name: string } {
  const medium = (input.utmMedium ?? '').toLowerCase();
  if (input.isOteCampaign) return { type: 'campaign', name: input.utmSource || 'campaign' };
  if (/^(cpc|ppc|paid|paidsearch|display|cpm|banner|paid_social|paidsocial)$/.test(medium)) return { type: 'paid', name: input.utmSource || 'paid' };
  if (/^(email|e-mail|newsletter)$/.test(medium)) return { type: 'email', name: input.utmSource || 'email' };
  const host = (input.referrerHost ?? '').toLowerCase().replace(/^www\./, '').replace(/^(m|l|lm|out|old|mobile)\./, '');
  if (host && host !== input.siteHostKey && !host.endsWith(`.${input.siteHostKey}`)) {
    for (const [re, name] of SEARCH) if (re.test(host)) return { type: 'search', name };
    for (const [re, name] of SOCIAL) if (re.test(host)) return { type: 'social', name };
    return { type: 'referral', name: host };
  }
  if (input.utmSource) {
    if (/^(social|social-network|social-media|sm)$/.test(medium)) return { type: 'social', name: input.utmSource };
    return { type: 'referral', name: input.utmSource };
  }
  return { type: 'direct', name: host ? 'internal' : 'direct / unattributed' };
}
