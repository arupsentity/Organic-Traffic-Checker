import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { botReason, classifySource, device } from '../server/analytics/classify.js';
import { processCollect, type CollectInput } from '../server/analytics/collect.js';
import { overview } from '../server/analytics/report.js';
import { BROWSER_UA, MOBILE_UA, makeHarness, type Harness } from './helpers.js';

describe('source classification', () => {
  const base = { siteHostKey: 'shop.example', isOteCampaign: false };
  it.each([
    [{ ...base, referrerHost: null, isOteCampaign: true, utmSource: 'linkedin' }, 'campaign'],
    [{ ...base, referrerHost: 'www.google.co.uk' }, 'search'],
    [{ ...base, referrerHost: 'duckduckgo.com' }, 'search'],
    [{ ...base, referrerHost: 'l.facebook.com' }, 'social'],
    [{ ...base, referrerHost: 'blog.partner.org' }, 'referral'],
    [{ ...base, referrerHost: null, utmSource: 'news', utmMedium: 'email' }, 'email'],
    [{ ...base, referrerHost: null, utmSource: 'g', utmMedium: 'cpc' }, 'paid'],
    [{ ...base, referrerHost: null }, 'direct'],
    [{ ...base, referrerHost: 'shop.example' }, 'direct'],
    [{ ...base, referrerHost: 'www.shop.example' }, 'direct'],
  ] as const)('%o -> %s', (input, type) => {
    expect(classifySource(input as Parameters<typeof classifySource>[0]).type).toBe(type);
  });
});

describe('automated traffic detection', () => {
  it.each([
    ['Googlebot/2.1 (+http://www.google.com/bot.html)'],
    ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36'],
    ['curl/8.5.0'],
    ['python-requests/2.32'],
    ['UptimeRobot/2.0'],
    [''],
  ])('excludes %s', (ua) => {
    expect(botReason(ua)).not.toBeNull();
  });
  it('excludes automation flags and headless screens even with a normal UA', () => {
    expect(botReason(BROWSER_UA, { webdriver: true })).toMatch(/webdriver/);
    expect(botReason(BROWSER_UA, { screenWidth: 0 })).toMatch(/headless/);
  });
  it('accepts ordinary browsers', () => {
    expect(botReason(BROWSER_UA, { webdriver: false, screenWidth: 1440 })).toBeNull();
    expect(botReason(MOBILE_UA, { screenWidth: 390 })).toBeNull();
    expect(device(MOBILE_UA)).toBe('mobile');
    expect(device(BROWSER_UA)).toBe('desktop');
  });
});

describe('visitor counting', () => {
  let h: Harness;
  let key: string;
  beforeEach(() => {
    h = makeHarness({}, { worker: false });
    h.db.prepare("INSERT INTO websites (domain, base_url, site_key, status) VALUES ('shop.example', 'https://shop.example', 'unitkey123', 'ready')").run();
    key = 'unitkey123';
  });
  afterEach(() => h.close());

  const hit = (extra: Partial<CollectInput>, meta: { ip?: string; ua?: string; now: Date }) =>
    processCollect(h.db, { s: key, t: 'pageview', u: 'https://shop.example/', w: 1280, ...extra } as CollectInput, { ip: meta.ip ?? '203.0.113.7', userAgent: meta.ua ?? BROWSER_UA, countryHeader: null, now: meta.now }, { allowLocalHosts: false });

  it('recognises returning visitors only with a consented persistent id', () => {
    const d1 = new Date('2026-12-01T10:00:00Z');
    const d2 = new Date('2026-12-03T10:00:00Z');
    expect(hit({ v: 'consented-visitor-1' }, { now: d1 }).status).toBe('recorded');
    expect(hit({ v: 'consented-visitor-1' }, { now: d2 }).status).toBe('recorded');
    // cookieless visitor on two days: counted per day, never claimed as "returning"
    hit({}, { ip: '198.51.100.20', now: d1 });
    hit({}, { ip: '198.51.100.20', now: d2 });
    const o = overview(h.db, { from: '2026-12-01', to: '2026-12-03', websiteId: null, campaignId: null });
    expect(o.returningVisitors).toBe(1);
    expect(o.newVisitors).toBe(1);
    expect(o.sessions).toBe(4);
  });

  it('groups pageviews into one session within 30 minutes and starts a new one after', () => {
    const t0 = new Date('2026-12-05T09:00:00Z');
    hit({}, { now: t0 });
    hit({ u: 'https://shop.example/about' }, { now: new Date(t0.getTime() + 10 * 60_000) });
    hit({}, { now: new Date(t0.getTime() + 60 * 60_000) });
    const o = overview(h.db, { from: '2026-12-05', to: '2026-12-05', websiteId: null, campaignId: null });
    expect(o.sessions).toBe(2);
    expect(o.pageviews).toBe(3);
    expect(o.visitors).toBe(1);
  });

  it('rejects events for other hosts and unknown site keys, and excludes bots', () => {
    const now = new Date('2026-12-06T09:00:00Z');
    expect(hit({ u: 'https://evil.example/' }, { now }).status).toBe('rejected');
    expect(processCollect(h.db, { s: 'nope-nope-nope', t: 'pageview', u: 'https://shop.example/' } as CollectInput, { ip: '1.2.3.4', userAgent: BROWSER_UA, countryHeader: null, now }, { allowLocalHosts: false }).status).toBe('rejected');
    expect(hit({}, { now, ua: 'Googlebot/2.1' }).status).toBe('excluded');
    expect(hit({ wd: true }, { now }).status).toBe('excluded');
    const o = overview(h.db, { from: '2026-12-06', to: '2026-12-06', websiteId: null, campaignId: null });
    expect(o.visitors).toBe(0);
    expect(o.excludedAutomated).toBe(2);
  });

  it('never stores raw IP addresses', () => {
    hit({}, { ip: '203.0.113.99', now: new Date('2026-12-07T09:00:00Z') });
    const dump = JSON.stringify([
      ...h.db.prepare('SELECT * FROM sessions').all(),
      ...h.db.prepare('SELECT * FROM events').all(),
      ...h.db.prepare('SELECT * FROM visitors').all(),
    ]);
    expect(dump).not.toContain('203.0.113.99');
  });
});
