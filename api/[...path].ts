import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

type VercelRequest = {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
};
type VercelResponse = {
  status(code: number): VercelResponse;
  json(value: unknown): void;
  setHeader(name: string, value: string): void;
  end(value?: string): void;
};

const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const adminPassword = process.env.ADMIN_PASSWORD || '';

function respondError(res: VercelResponse, status: number, error: string) {
  res.status(status).json({ error });
}

function authorized(req: VercelRequest): boolean {
  if (!adminPassword) return false;
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Basic ')) return false;
  try {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const password = decoded.slice(decoded.indexOf(':') + 1);
    const expected = createHash('sha256').update(adminPassword).digest();
    const actual = createHash('sha256').update(password).digest();
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

async function db(path: string, init: RequestInit = {}) {
  if (!supabaseUrl || !serviceKey) throw new Error('Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel.');
  const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const raw = await response.text();
  let data: any = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) {
    const message = typeof data === 'object' && data ? (data.message || data.details || data.hint || data.error) : data;
    const error = new Error(String(message || `Supabase request failed (${response.status})`));
    (error as any).status = response.status;
    throw error;
  }
  return { data, headers: response.headers };
}

function parseBody(body: unknown): Record<string, any> {
  if (typeof body === 'string') return JSON.parse(body) as Record<string, any>;
  return (body && typeof body === 'object' ? body : {}) as Record<string, any>;
}

function safeDomain(input: unknown): { domain: string; baseUrl: string } {
  if (typeof input !== 'string' || !input.trim() || input.length > 300) throw new Error('Enter a valid website domain.');
  const raw = input.trim().includes('://') ? input.trim() : `https://${input.trim()}`;
  const url = new URL(raw);
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (!['http:', 'https:'].includes(url.protocol) || !host || host === 'localhost' ||
      host.endsWith('.localhost') || host.endsWith('.local') ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    throw new Error('Enter a public website domain, not a local or IP address.');
  }
  return { domain: host, baseUrl: `${url.protocol}//${url.host}` };
}

function slugify(value: string): string {
  return value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100) || 'campaign';
}

function today(offset = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

async function handle(req: VercelRequest, res: VercelResponse) {
  const url = new URL(req.url || '/', 'https://vercel.local');
  const path = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
  const method = (req.method || 'GET').toUpperCase();

  if (path === 'health' && method === 'GET') {
    await db('websites?select=id&limit=1');
    res.status(200).json({ ok: true, database: 'connected' });
    return;
  }

  if (!authorized(req)) {
    res.setHeader('WWW-Authenticate', 'Basic realm="Organic Traffic Engine", charset="UTF-8"');
    respondError(res, 401, 'Admin password required. Set ADMIN_PASSWORD in Vercel and sign in with HTTP Basic authentication.');
    return;
  }

  if (path === 'websites' && method === 'POST') {
    const body = parseBody(req.body);
    let normalized: { domain: string; baseUrl: string };
    try { normalized = safeDomain(body.domain); }
    catch (error) { respondError(res, 400, (error as Error).message); return; }

    const existing = await db(`websites?domain=eq.${encodeURIComponent(normalized.domain)}&select=*`);
    let website = existing.data?.[0];
    let created = false;
    if (!website) {
      const inserted = await db('websites?select=*', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          domain: normalized.domain,
          base_url: normalized.baseUrl,
          name: typeof body.name === 'string' ? body.name.trim().slice(0, 120) : null,
          site_key: randomBytes(18).toString('base64url'),
          status: 'ready',
          pages_discovered: 1,
          updated_at: new Date().toISOString(),
        }),
      });
      website = inserted.data?.[0];
      created = true;
    }

    const homepage = `${website.base_url.replace(/\/$/, '')}/`;
    await db('pages?on_conflict=website_id,url', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({
        website_id: website.id,
        url: homepage,
        depth: 0,
        page_type: 'homepage',
        promotion_score: 0,
        promotable: 0,
      }),
    });
    res.status(created ? 201 : 200).json({
      website: {
        ...website,
        pages_discovered: Math.max(1, website.pages_discovered || 1),
        sitemap_urls: website.sitemap_urls || [],
        latestCrawlJob: null,
        stats: { pages: 1, ok: 0, errors: 0, blocked: 0, promotable: 0 },
        campaigns: 0,
      },
      created,
      crawlJob: null,
      cached: true,
    });
    return;
  }

  const websitePages = path.match(/^websites\/(\d+)\/pages$/);
  if (websitePages && method === 'GET') {
    const id = websitePages[1];
    const page = Math.max(1, Number(url.searchParams.get('page') || 1));
    const pageSize = Math.min(200, Math.max(1, Number(url.searchParams.get('pageSize') || 50)));
    const type = url.searchParams.get('type');
    const filters = [`website_id=eq.${id}`, 'select=id,url,title,meta_description,page_type,status_code,word_count,inbound_internal,internal_links_out,promotion_score,promotable,robots_blocked,noindex,is_custom,issues,crawled_at,fetch_error,canonical_url,in_sitemap'];
    if (type && type !== 'all') filters.push(`page_type=eq.${encodeURIComponent(type)}`);
    const result = await db(`pages?${filters.join('&')}&order=promotion_score.desc,id.asc&limit=${pageSize}&offset=${(page - 1) * pageSize}`, {
      headers: { Prefer: 'count=exact' },
    });
    const range = result.headers.get('content-range') || '*/0';
    const total = Number(range.split('/')[1]) || result.data.length;
    res.status(200).json({ total, page, pageSize, rows: result.data, typeCounts: [{ page_type: 'homepage', c: total }] });
    return;
  }

  const websiteDetail = path.match(/^websites\/(\d+)$/);
  if (websiteDetail && method === 'GET') {
    const id = websiteDetail[1];
    const [siteResult, pageResult, campaignResult] = await Promise.all([
      db(`websites?id=eq.${id}&select=*&limit=1`),
      db(`pages?website_id=eq.${id}&select=id,status_code,robots_blocked,promotable`),
      db(`campaigns?website_id=eq.${id}&select=id`),
    ]);
    const site = siteResult.data?.[0];
    if (!site) { respondError(res, 404, 'Website not found'); return; }
    const pages = pageResult.data || [];
    res.status(200).json({
      ...site,
      sitemap_urls: site.sitemap_urls || [],
      stats: {
        pages: pages.length,
        ok: pages.filter((p: any) => p.status_code === 200).length,
        errors: pages.filter((p: any) => p.status_code >= 400).length,
        blocked: pages.filter((p: any) => p.robots_blocked).length,
        promotable: pages.filter((p: any) => p.promotable).length,
      },
      latestCrawlJob: null,
      campaigns: campaignResult.data?.length || 0,
    });
    return;
  }

  if (path === 'campaigns' && method === 'POST') {
    const body = parseBody(req.body);
    const websiteId = Number(body.websiteId);
    const pages = Array.isArray(body.pages) ? body.pages : [];
    const dailyTarget = Number(body.dailyTarget ?? 100);
    const durationDays = Number(body.durationDays ?? 30);
    if (!Number.isSafeInteger(websiteId) || websiteId < 1 || !pages.length || pages.length > 200 ||
        !Number.isSafeInteger(dailyTarget) || dailyTarget < 1 || dailyTarget > 1000000 ||
        !Number.isSafeInteger(durationDays) || durationDays < 1 || durationDays > 365) {
      respondError(res, 400, 'Invalid campaign settings or no target pages selected.');
      return;
    }
    const ids = pages.map((p: any) => Number(p.pageId));
    if (ids.some((id: number) => !Number.isSafeInteger(id) || id < 1) || new Set(ids).size !== ids.length) {
      respondError(res, 400, 'Invalid or duplicate page selection.');
      return;
    }
    const pageHash = createHash('sha256').update([...ids].sort((a: number, b: number) => a - b).join(',')).digest('hex').slice(0, 32);
    const siteResult = await db(`websites?id=eq.${websiteId}&select=id,domain&limit=1`);
    const site = siteResult.data?.[0];
    if (!site) { respondError(res, 404, 'Website not found'); return; }
    const name = (typeof body.name === 'string' && body.name.trim())
      ? body.name.trim().slice(0, 120)
      : `${site.domain} - ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
    const rpc = await db('rpc/create_campaign_with_pages', {
      method: 'POST',
      body: JSON.stringify({
        p_website_id: websiteId,
        p_name: name,
        p_slug: slugify(name),
        p_daily_target: dailyTarget,
        p_country: typeof body.country === 'string' ? body.country.slice(0, 60) : null,
        p_language: typeof body.language === 'string' ? body.language.slice(0, 30) : null,
        p_audience: typeof body.audience === 'string' ? body.audience.slice(0, 200) : null,
        p_duration_days: durationDays,
        p_start_date: today(),
        p_end_date: today(durationDays - 1),
        p_page_set_hash: pageHash,
        p_pages: pages,
      }),
    });
    const result = rpc.data;
    if (result?.duplicate) {
      res.status(409).json({ error: 'An active campaign already exists for exactly these pages.', campaignId: result.campaign_id });
      return;
    }
    res.status(201).json({
      campaign: { ...result.campaign, id: result.campaign_id },
      job: { id: result.job_id, type: 'campaign_run', status: 'queued', progress: 0, message: 'Queued' },
    });
    return;
  }

  const campaignDetail = path.match(/^campaigns\/(\d+)$/);
  if (campaignDetail && method === 'GET') {
    const id = campaignDetail[1];
    const [campaignResult, pageResult, jobResult] = await Promise.all([
      db(`campaigns?id=eq.${id}&select=*,websites(domain,base_url)&limit=1`),
      db(`campaign_pages?campaign_id=eq.${id}&select=*,pages(url,title,page_type,status_code,promotion_score,crawled_at,fetch_error,robots_blocked)`),
      db(`jobs?campaign_id=eq.${id}&type=eq.campaign_run&select=*&order=id.desc&limit=1`),
    ]);
    const campaign = campaignResult.data?.[0];
    if (!campaign) { respondError(res, 404, 'Campaign not found'); return; }
    const pages = (pageResult.data || []).map((row: any) => ({ ...row, ...(row.pages || {}) }));
    res.status(200).json({
      ...campaign,
      domain: campaign.websites?.domain,
      base_url: campaign.websites?.base_url,
      pages,
      job: jobResult.data?.[0] || null,
      counts: { assets: 0, posted: 0, referrals: 0, referrals_done: 0, ideas: 0, internal: 0, links: 0 },
    });
    return;
  }

  if (path === 'overview' && method === 'GET') {
    const [sites, campaigns] = await Promise.all([
      db('websites?select=id,domain,status,pages_discovered,tracking_last_seen_at&order=updated_at.desc&limit=8'),
      db('campaigns?select=id,name,status,run_status,daily_target,website_id,websites(domain)&order=created_at.desc&limit=8'),
    ]);
    res.status(200).json({
      websites: sites.data?.length || 0,
      pages: 0,
      campaigns: [],
      last7: { visitors: 0, sessions: 0, campaignClicks: 0, excludedAutomated: 0, engagementRate: 0 },
      recentCampaigns: (campaigns.data || []).map((c: any) => ({
        id: c.id, name: c.name, status: c.status, run_status: c.run_status,
        daily_target: c.daily_target, domain: c.websites?.domain || '',
      })),
      recentWebsites: sites.data || [],
    });
    return;
  }

  respondError(res, 404, 'API route not found');
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    await handle(req, res);
  } catch (error) {
    const status = Number((error as any)?.status) || 500;
    const message = error instanceof Error ? error.message : 'Unexpected backend error';
    if (status >= 500) console.error('[api]', message);
    respondError(res, status, status >= 500 ? message : message);
  }
}
