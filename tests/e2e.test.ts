import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestSite, type TestSite } from '../test-site/site.js';
import { BROWSER_UA, MOBILE_UA, makeHarness, waitForJob, type Harness } from './helpers.js';

let site: TestSite;
let h: Harness;
let websiteId: number;
let campaignId: number;
let siteKey: string;

beforeAll(async () => {
  site = await startTestSite(0);
  h = makeHarness();
});
afterAll(async () => {
  await h.close();
  await site.close();
});

describe('full workflow: domain → crawl → campaign → tracking → analytics', () => {
  it('accepts a domain, creates the website and queues a crawl', async () => {
    const res = await request(h.app).post('/api/websites').send({ domain: site.url });
    expect(res.status).toBe(201);
    websiteId = res.body.website.id;
    siteKey = res.body.website.site_key;
    expect(res.body.crawlJob.type).toBe('crawl');
    expect(res.body.website.snippet).toContain(siteKey);
    // homepage is selectable immediately
    const pages = await request(h.app).get(`/api/websites/${websiteId}/pages`);
    expect(pages.body.rows.some((p: { page_type: string }) => p.page_type === 'homepage')).toBe(true);
    const job = await waitForJob(h.db, res.body.crawlJob.id);
    expect(job.error).toBeNull();
    expect(job.status).toBe('done');
  });

  it('discovered robots.txt, the sitemap index and pages', async () => {
    const w = (await request(h.app).get(`/api/websites/${websiteId}`)).body;
    expect(w.status).toBe('ready');
    expect(w.robots_found).toBe(1);
    const files = w.sitemap_urls as { type: string; url: string }[];
    expect(files.filter((f) => f.type === 'index')).toHaveLength(1);
    expect(files.filter((f) => f.type === 'urlset')).toHaveLength(2);
    const pages = (await request(h.app).get(`/api/websites/${websiteId}/pages?pageSize=200`)).body;
    const byPath = new Map<string, Record<string, unknown>>(pages.rows.map((p: { url: string }) => [new URL(p.url).pathname, p]));
    expect(byPath.get('/private/secret')?.robots_blocked).toBe(1);
    expect(byPath.get('/blog/how-to-make-garam-masala')?.page_type).toBe('blog');
    expect(byPath.get('/products/garam-masala-blend')?.page_type).toBe('product');
    expect(byPath.get('/blog/')?.page_type).toBe('category');
    expect(byPath.get('/contact')?.page_type).toBe('utility');
    const orphan = byPath.get('/blog/orphan-spice-storage-tips') as { issues: { code: string }[] };
    expect(orphan.issues.map((i) => i.code)).toContain('orphan_page');
    const vegan = byPath.get('/blog/vegan-curry-recipes') as { issues: { code: string }[] };
    expect(vegan.issues.map((i) => i.code)).toContain('missing_meta_description');
    const thin = byPath.get('/blog/turmeric-health-guide') as { issues: { code: string }[] };
    expect(thin.issues.map((i) => i.code)).toContain('thin_content');
  });

  it('reports broken links and duplicate titles in the audit', async () => {
    const a = (await request(h.app).get(`/api/websites/${websiteId}/audit`)).body;
    expect(a.brokenLinks.some((l: { to_url: string; status_code: number }) => l.to_url.endsWith('/old-recipe-page') && l.status_code === 404)).toBe(true);
    expect(a.duplicateTitles.some((d: { urls: string[] }) => d.urls.length === 2)).toBe(true);
  });

  it('does not re-crawl a recently crawled site (crawl cache) unless forced', async () => {
    const res = await request(h.app).post('/api/websites').send({ domain: site.url });
    expect(res.status).toBe(200);
    expect(res.body.cached).toBe(true);
    expect(res.body.crawlJob).toBeNull();
  });

  it('adds a custom URL on the same site and rejects other domains', async () => {
    const res = await request(h.app).post(`/api/websites/${websiteId}/custom-pages`).send({ urls: [`${site.url}/about`, 'https://other-domain.example/x'] });
    expect(res.body.accepted).toHaveLength(1);
    expect(res.body.rejected[0].reason).toMatch(/same website/);
    await waitForJob(h.db, res.body.job.id);
  });

  it('creates a campaign for multiple pages and runs every module', async () => {
    const pages = (await request(h.app).get(`/api/websites/${websiteId}/pages?pageSize=200`)).body.rows as { id: number; url: string }[];
    const pick = (p: string) => pages.find((x) => new URL(x.url).pathname === p)!.id;
    const res = await request(h.app)
      .post('/api/campaigns')
      .send({
        websiteId,
        name: 'Spring spice push',
        dailyTarget: 500,
        country: 'United Kingdom',
        language: 'en',
        audience: 'home cooks',
        durationDays: 30,
        pages: [{ pageId: pick('/') }, { pageId: pick('/blog/how-to-make-garam-masala'), priority: 'high' }, { pageId: pick('/products/garam-masala-blend') }],
      });
    expect(res.status).toBe(201);
    campaignId = res.body.campaign.id;
    const job = await waitForJob(h.db, res.body.job.id);
    expect(job.error).toBeNull();
    expect(job.status).toBe('done');

    const seo = (await request(h.app).get(`/api/campaigns/${campaignId}/seo`)).body;
    expect(seo).toHaveLength(3);
    const blog = seo.find((s: { url: string }) => s.url.includes('garam-masala') && s.url.includes('blog')).data;
    expect(blog.primaryKeyword).toMatch(/garam masala|spice/);
    expect(blog.searchIntent.type).toBe('informational');
    expect(blog.titleSuggestions.length).toBeGreaterThan(0);
    expect(blog.metaSuggestions.length).toBe(2);
    expect(blog.dataNotice).toMatch(/not available/);
    const product = seo.find((s: { url: string }) => s.url.includes('products')).data;
    expect(product.searchIntent.type).toBe('transactional');

    const assets = (await request(h.app).get(`/api/campaigns/${campaignId}/assets`)).body as { channel: string; module: string; tracking_url: string; destination_url: string; body: string }[];
    const channels = new Set(assets.map((a) => a.channel));
    for (const c of ['linkedin', 'facebook', 'instagram', 'reddit', 'pinterest', 'x', 'community', 'newsletter', 'qa', 'short_video', 'forum', 'article', 'share']) expect(channels.has(c)).toBe(true);
    const x = assets.find((a) => a.channel === 'x')!;
    expect(x.tracking_url).toMatch(/^http:\/\/ote\.test\/r\/[a-z0-9]+$/);
    expect(x.destination_url).toContain('utm_source=x');
    expect(assets.every((a) => a.body.length > 20)).toBe(true);

    const refs = (await request(h.app).get(`/api/campaigns/${campaignId}/referrals`)).body as { category: string; source: string; name: string }[];
    expect(refs.some((r) => r.category === 'search_engine_tools')).toBe(true);
    expect(refs.some((r) => r.source === 'site-outbound' && r.name === 'example.org')).toBe(true);
    expect(refs.some((r) => r.source === 'search-query')).toBe(true);
    expect(refs.some((r) => /Google Business Profile|Pinterest/.test(r.name))).toBe(true);

    const internal = (await request(h.app).get(`/api/campaigns/${campaignId}/internal`)).body as { type: string }[];
    expect(internal.some((r) => r.type === 'orphan_page')).toBe(true);
    expect(internal.some((r) => r.type === 'broken_link')).toBe(true);

    const ideas = (await request(h.app).get(`/api/campaigns/${campaignId}/ideas`)).body as { headings: string[]; faqs: string[]; internal_links: unknown[]; priority: string }[];
    expect(ideas.length).toBeGreaterThanOrEqual(10);
    expect(ideas[0].headings.length).toBeGreaterThan(2);
    expect(ideas[0].internal_links.length).toBeGreaterThan(0);
  });

  it('prevents duplicate campaigns for the same page set', async () => {
    const c = (await request(h.app).get(`/api/campaigns/${campaignId}`)).body;
    const res = await request(h.app)
      .post('/api/campaigns')
      .send({ websiteId, dailyTarget: 100, pages: c.pages.map((p: { page_id: number }) => ({ pageId: p.page_id })) });
    expect(res.status).toBe(409);
    expect(res.body.campaignId).toBe(campaignId);
  });

  it('serves the tracking script and records genuine visits from the snippet', async () => {
    const js = await request(h.app).get('/t/ote.js');
    expect(js.status).toBe(200);
    expect(js.headers['content-type']).toMatch(/javascript/);
    expect(js.headers['access-control-allow-origin']).toBe('*');

    const link = (await request(h.app).get(`/api/campaigns/${campaignId}/links`)).body.find((l: { channel: string }) => l.channel === 'linkedin');
    // 1) campaign click through the tracking redirect
    const click = await request(h.app).get(`/r/${link.code}`).set('User-Agent', BROWSER_UA).set('X-Forwarded-For', '203.0.113.9');
    expect(click.status).toBe(302);
    expect(click.headers.location).toContain(`utm_content=${link.code}`);
    // 2) the landing pageview sent by the snippet (text/plain beacon)
    const land = await request(h.app)
      .post('/t/collect')
      .set('Content-Type', 'text/plain')
      .set('User-Agent', BROWSER_UA)
      .send(JSON.stringify({ s: siteKey, t: 'pageview', u: click.headers.location, r: 'https://www.linkedin.com/', ti: 'Garam masala', w: 1440, l: 'en-GB' }));
    expect(land.status).toBe(202);
    expect(land.body.status).toBe('recorded');
    // engagement for that session
    await request(h.app).post('/t/collect').set('User-Agent', BROWSER_UA).set('Content-Type', 'text/plain').send(JSON.stringify({ s: siteKey, t: 'engagement', u: click.headers.location, e: 45000, sd: 80 }));
    // 3) a search visitor on mobile
    await request(h.app).post('/t/collect').set('User-Agent', MOBILE_UA).set('Content-Type', 'text/plain').send(JSON.stringify({ s: siteKey, t: 'pageview', u: `${site.url}/blog/vegan-curry-recipes`, r: 'https://www.google.com/', w: 390, l: 'en-IN' }));
    // 4) a referral visitor
    await request(h.app).post('/t/collect').set('User-Agent', BROWSER_UA + ' x').set('Content-Type', 'text/plain').send(JSON.stringify({ s: siteKey, t: 'pageview', u: `${site.url}/`, r: 'https://someblog.example/post', w: 1280, l: 'en-US' }));
    // 5) a direct / unattributed visitor with consent (persistent id)
    await request(h.app).post('/t/collect').set('User-Agent', BROWSER_UA + ' y').set('Content-Type', 'text/plain').send(JSON.stringify({ s: siteKey, t: 'pageview', u: `${site.url}/about`, w: 1280, l: 'de-DE', v: 'abcdef0123456789' }));
    // 6) automated traffic: must be excluded
    const bot = await request(h.app).post('/t/collect').set('User-Agent', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)').set('Content-Type', 'text/plain').send(JSON.stringify({ s: siteKey, t: 'pageview', u: `${site.url}/` }));
    expect(bot.body.status).toBe('excluded');
    const headless = await request(h.app).post('/t/collect').set('User-Agent', BROWSER_UA).set('Content-Type', 'text/plain').send(JSON.stringify({ s: siteKey, t: 'pageview', u: `${site.url}/`, wd: true }));
    expect(headless.body.status).toBe('excluded');
    // 7) events for a different hostname are rejected (no pollution)
    const foreign = await request(h.app).post('/t/collect').set('User-Agent', BROWSER_UA).set('Content-Type', 'text/plain').send(JSON.stringify({ s: siteKey, t: 'pageview', u: 'https://evil.example/' }));
    expect(foreign.status).toBe(422);
  });

  it('shows measured visitors with clear source distinctions on the dashboard', async () => {
    const d = (await request(h.app).get(`/api/analytics/dashboard?websiteId=${websiteId}`)).body;
    expect(d.totals.visitors).toBe(4);
    expect(d.totals.sessions).toBe(4);
    expect(d.totals.campaignVisits).toBe(1);
    expect(d.totals.campaignClicks).toBe(1);
    expect(d.totals.searchVisits).toBe(1);
    expect(d.totals.referralVisits).toBe(1);
    expect(d.totals.unattributedVisits).toBe(1);
    expect(d.totals.excludedAutomated).toBe(2);
    expect(d.totals.newVisitors).toBe(1);
    expect(d.devices.find((x: { label: string }) => x.label === 'mobile').sessions).toBe(1);
    expect(d.countries.map((c: { label: string }) => c.label)).toEqual(expect.arrayContaining(['GB', 'IN', 'US', 'DE']));
    const todayRow = d.daily[d.daily.length - 1];
    expect(todayRow.visitors).toBe(4);
    expect(d.campaigns[0].dailyTarget).toBe(500);

    const p = (await request(h.app).get(`/api/campaigns/${campaignId}/progress`)).body;
    expect(p.dailyTarget).toBe(500);
    expect(p.today.campaignVisitors).toBe(1);
    expect(p.today.targetPageVisitors).toBe(2); // blog landing (campaign) + homepage (referral)
    expect(p.gap).toBeGreaterThan(0);
    expect(p.recommendations.length).toBeGreaterThan(0);
    expect(p.trackingInstalled).toBe(true);
  });

  it('exports CSV reports', async () => {
    const csv = await request(h.app).get(`/api/analytics/export?type=daily&websiteId=${websiteId}`);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text.split('\r\n')[0]).toContain('actual_visitors');
    for (const type of ['pages', 'sources', 'sessions', 'campaigns', 'countries', 'devices', 'excluded']) {
      const r = await request(h.app).get(`/api/analytics/export?type=${type}&websiteId=${websiteId}`);
      expect(r.status).toBe(200);
    }
    for (const kind of ['assets', 'referrals', 'ideas', 'internal', 'links', 'progress']) {
      const r = await request(h.app).get(`/api/campaigns/${campaignId}/export/${kind}.csv`);
      expect(r.status).toBe(200);
      expect(r.text.length).toBeGreaterThan(20);
    }
  });

  it('keeps user-approved assets when a campaign is re-run', async () => {
    const assets = (await request(h.app).get(`/api/campaigns/${campaignId}/assets?channel=linkedin`)).body;
    const a = assets[0];
    const edited = await request(h.app).patch(`/api/assets/${a.id}`).send({ body: 'My edited LinkedIn post', status: 'approved' });
    expect(edited.body.status).toBe('approved');
    const run = await request(h.app).post(`/api/campaigns/${campaignId}/run`);
    await waitForJob(h.db, run.body.job.id);
    const after = (await request(h.app).get(`/api/campaigns/${campaignId}/assets?channel=linkedin`)).body;
    expect(after.find((x: { id: number }) => x.id === a.id).body).toBe('My edited LinkedIn post');
    expect(after.filter((x: { campaign_page_id: number; kind: string }) => x.campaign_page_id === a.campaign_page_id && x.kind === a.kind)).toHaveLength(1);
  });
});
