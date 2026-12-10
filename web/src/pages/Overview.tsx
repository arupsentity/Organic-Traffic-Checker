import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, ChevronDown, Globe, Rocket, ShieldCheck, Trash2 } from 'lucide-react';
import { api, ApiError, fmt } from '../lib/api';
import { useApi, useJobs, useJobWatcher, type Job } from '../lib/hooks';
import { Badge, Card, ErrorBox, Field, Notice, Stat, statusTone } from '../components/ui';
import { JobProgress } from '../components/shared';
import { PageSelector, type PageRowLite } from '../components/PageSelector';

interface Website {
  id: number;
  domain: string;
  base_url: string;
  status: string;
  error: string | null;
  pages_discovered: number;
  last_crawl_at: string | null;
  latestCrawlJob: Job | null;
  sitemap_url_count: number;
  robots_found: number;
}

interface OverviewData {
  websites: number;
  pages: number;
  campaigns: { status: string; c: number }[];
  last7: { visitors: number; sessions: number; campaignClicks: number; excludedAutomated: number; engagementRate: number };
  recentCampaigns: { id: number; name: string; status: string; run_status: string; daily_target: number; domain: string }[];
  recentWebsites: { id: number; domain: string; status: string; pages_discovered: number; tracking_last_seen_at: string | null }[];
}

const TARGETS = [100, 500, 1000, 5000, 10000];
const COUNTRIES = ['Worldwide', 'India', 'United States', 'United Kingdom', 'Canada', 'Australia', 'Germany', 'France', 'Spain', 'United Arab Emirates', 'Singapore', 'Other'];

interface PageOverride {
  priority: 'high' | 'medium' | 'low';
  audience: string;
  country: string;
  language: string;
  dailyGoal: string;
  durationDays: string;
}

export default function Overview() {
  const navigate = useNavigate();
  const jobs = useJobs();
  const { data: ov, reload: reloadOv } = useApi<OverviewData>('/overview');
  const [domain, setDomain] = useState('');
  const [website, setWebsite] = useState<Website | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Map<number, PageRowLite>>(new Map());
  const [overrides, setOverrides] = useState<Record<number, PageOverride>>({});
  const [showOptions, setShowOptions] = useState(false);
  const [opts, setOpts] = useState({ name: '', dailyTarget: 100, customTarget: '', country: 'Worldwide', language: 'en', audience: '', durationDays: 30 });
  const [refreshKey, setRefreshKey] = useState(0);

  const crawlJob = useMemo(() => (website ? (jobs.find((j) => j.website_id === website.id && j.type === 'crawl') ?? null) : null), [jobs, website]);

  const refreshWebsite = useCallback(async () => {
    if (!website) return;
    const w = await api<Website>(`/websites/${website.id}`);
    setWebsite(w);
    setRefreshKey((k) => k + 1);
  }, [website]);
  useJobWatcher(jobs, [crawlJob?.id ?? website?.latestCrawlJob?.id], () => void refreshWebsite());

  // while discovery is in progress, refresh website status and the page list so new pages appear
  const discovering = Boolean(website && !['ready', 'error'].includes(website.status));
  useEffect(() => {
    if (!discovering) return;
    const t = setInterval(() => void refreshWebsite(), 3000);
    return () => clearInterval(t);
  }, [discovering, refreshWebsite]);

  async function preselectHomepage(id: number) {
    const r = await api<{ rows: PageRowLite[] }>(`/websites/${id}/pages?type=homepage&pageSize=1`);
    if (r.rows[0]) setSelected(new Map([[r.rows[0].id, r.rows[0]]]));
    return r.rows[0];
  }

  async function discover(force = false): Promise<Website | null> {
    setError(null);
    setBusy(true);
    try {
      const r = await api<{ website: Website }>('/websites', { method: 'POST', json: { domain, force } });
      setWebsite(r.website);
      setSelected(new Map());
      await preselectHomepage(r.website.id);
      setRefreshKey((k) => k + 1);
      void reloadOv();
      return r.website;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function startCampaign() {
    setError(null);
    let site = website;
    let sel = selected;
    if (!site) {
      if (!domain.trim()) return setError('Enter a website domain first.');
      site = await discover();
      if (!site) return;
      const home = await preselectHomepage(site.id);
      sel = new Map(home ? [[home.id, home]] : []);
    }
    if (sel.size === 0) return setError('Select at least one page to promote.');
    setBusy(true);
    try {
      const target = opts.customTarget ? Number(opts.customTarget) : opts.dailyTarget;
      const r = await api<{ campaign: { id: number } }>('/campaigns', {
        method: 'POST',
        json: {
          websiteId: site.id,
          name: opts.name || null,
          dailyTarget: target,
          country: opts.country,
          language: opts.language,
          audience: opts.audience || null,
          durationDays: opts.durationDays,
          pages: [...sel.keys()].map((pageId) => {
            const o = overrides[pageId];
            return {
              pageId,
              priority: o?.priority ?? 'medium',
              audience: o?.audience || undefined,
              country: o?.country || undefined,
              language: o?.language || undefined,
              dailyGoal: o?.dailyGoal ? Number(o.dailyGoal) : undefined,
              durationDays: o?.durationDays ? Number(o.durationDays) : undefined,
            };
          }),
        },
      });
      navigate(`/campaigns/${r.campaign.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const id = (e.body as { campaignId: number }).campaignId;
        setError(`${e.message} Opening the existing campaign…`);
        setTimeout(() => navigate(`/campaigns/${id}`), 1200);
      } else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const toggle = (p: PageRowLite, on: boolean) =>
    setSelected((prev) => {
      const next = new Map(prev);
      if (on) next.set(p.id, p);
      else next.delete(p.id);
      return next;
    });
  const setOverride = (id: number, patch: Partial<PageOverride>) =>
    setOverrides((o) => ({ ...o, [id]: { ...{ priority: 'medium' as const, audience: '', country: '', language: '', dailyGoal: '', durationDays: '' }, ...o[id], ...patch } }));

  const campaignsActive = ov?.campaigns.find((c) => c.status === 'active')?.c ?? 0;

  return (
    <div className="space-y-8">
      <section className="rounded-2xl border border-slate-200 bg-gradient-to-b from-white to-slate-50 px-5 py-10 shadow-sm sm:px-10">
        <div className="mx-auto max-w-3xl text-center">
          <Badge tone="green">
            <ShieldCheck className="h-3.5 w-3.5" /> Genuine visitors only — no bots, no simulated traffic
          </Badge>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">Grow organic traffic to any page</h1>
          <p className="mt-2 text-sm text-slate-500">Enter a domain, choose the pages to promote and start. Discovery, SEO analysis, distribution content, referral research and measurement are prepared automatically.</p>
          <form
            className="mt-6 flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              void discover();
            }}
          >
            <div className="relative flex-1">
              <Globe className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
              <input
                className="input h-12 pl-11 text-base"
                placeholder="example.com"
                value={domain}
                onChange={(e) => {
                  setDomain(e.target.value);
                  if (website) {
                    setWebsite(null);
                    setSelected(new Map());
                  }
                }}
                aria-label="Website domain"
                autoFocus
                autoComplete="url"
                inputMode="url"
              />
            </div>
            <button type="submit" className="btn-secondary h-12 px-5" disabled={busy || !domain.trim()}>
              Discover pages
            </button>
            <button type="button" className="btn-primary h-12 px-6" disabled={busy || (!domain.trim() && !website)} onClick={() => void startCampaign()}>
              <Rocket className="h-4 w-4" /> Start Campaign
            </button>
          </form>
          <div className="mt-3 text-left">
            <ErrorBox error={error} />
          </div>
          <button className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900" onClick={() => setShowOptions((s) => !s)} type="button">
            Campaign options <ChevronDown className={`h-3.5 w-3.5 transition ${showOptions ? 'rotate-180' : ''}`} />
          </button>
          {showOptions && (
            <div className="mt-4 grid gap-4 rounded-xl border border-slate-200 bg-white p-4 text-left sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Campaign name (optional)">
                <input className="input" value={opts.name} onChange={(e) => setOpts({ ...opts, name: e.target.value })} placeholder="e.g. Spring launch" maxLength={120} />
              </Field>
              <Field label="Daily growth target (visitors/day)" hint="A goal to measure against, not a guaranteed volume.">
                <div className="flex gap-2">
                  <select className="input" value={opts.customTarget ? 'custom' : opts.dailyTarget} onChange={(e) => (e.target.value === 'custom' ? setOpts({ ...opts, customTarget: String(opts.dailyTarget) }) : setOpts({ ...opts, dailyTarget: Number(e.target.value), customTarget: '' }))}>
                    {TARGETS.map((t) => (
                      <option key={t} value={t}>
                        {t.toLocaleString()} / day
                      </option>
                    ))}
                    <option value="custom">Custom…</option>
                  </select>
                  {opts.customTarget !== '' && <input className="input w-28" type="number" min={1} value={opts.customTarget} onChange={(e) => setOpts({ ...opts, customTarget: e.target.value })} aria-label="Custom daily target" />}
                </div>
              </Field>
              <Field label="Campaign duration">
                <select className="input" value={opts.durationDays} onChange={(e) => setOpts({ ...opts, durationDays: Number(e.target.value) })}>
                  {[7, 14, 30, 60, 90, 180, 365].map((d) => (
                    <option key={d} value={d}>
                      {d} days
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Target country">
                <select className="input" value={opts.country} onChange={(e) => setOpts({ ...opts, country: e.target.value })}>
                  {COUNTRIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label="Target language">
                <input className="input" value={opts.language} onChange={(e) => setOpts({ ...opts, language: e.target.value })} placeholder="en" maxLength={30} />
              </Field>
              <Field label="Target audience">
                <input className="input" value={opts.audience} onChange={(e) => setOpts({ ...opts, audience: e.target.value })} placeholder="e.g. home cooks, small business owners" maxLength={200} />
              </Field>
            </div>
          )}
        </div>
      </section>

      {website && (
        <section className="space-y-4">
          <JobProgress job={crawlJob} />
          {website.status === 'error' && <ErrorBox error={website.error} />}
          <div className="grid gap-6 lg:grid-cols-3">
            <Card
              className="lg:col-span-2"
              title={`Select pages to promote on ${website.domain}`}
              subtitle={
                website.status === 'ready'
                  ? `${website.pages_discovered} URLs discovered · robots.txt ${website.robots_found ? 'found' : 'not found'} · ${website.sitemap_url_count} sitemap URLs · last crawl ${fmt.date(website.last_crawl_at)}`
                  : 'Discovery is running — the homepage is already selectable and more pages appear as they are crawled.'
              }
              actions={
                <>
                  <Link className="btn-ghost btn-sm" to={`/websites/${website.id}`}>
                    Site audit <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                  <button className="btn-secondary btn-sm" disabled={Boolean(crawlJob)} onClick={() => void discover(true)}>
                    Re-crawl
                  </button>
                </>
              }
            >
              <PageSelector websiteId={website.id} selected={selected} onToggle={toggle} refreshKey={refreshKey} />
            </Card>
            <Card title={`Selected pages (${selected.size})`} subtitle="Optional per-page configuration">
              {selected.size === 0 ? (
                <p className="text-sm text-slate-500">Tick pages on the left.</p>
              ) : (
                <ul className="space-y-3">
                  {[...selected.values()].map((p) => {
                    const o = overrides[p.id];
                    return (
                      <li key={p.id} className="rounded-lg border border-slate-200 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium">{p.title || fmt.path(p.url)}</div>
                            <div className="truncate text-xs text-slate-500">{fmt.path(p.url)}</div>
                          </div>
                          <button className="btn-ghost btn-sm" onClick={() => toggle(p, false)} aria-label="Remove page">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <details className="mt-2">
                          <summary className="cursor-pointer text-xs text-slate-600">Page settings{o ? ' (customised)' : ''}</summary>
                          <div className="mt-2 grid grid-cols-2 gap-2">
                            <Field label="Priority">
                              <select className="input" value={o?.priority ?? 'medium'} onChange={(e) => setOverride(p.id, { priority: e.target.value as PageOverride['priority'] })}>
                                <option value="high">High</option>
                                <option value="medium">Medium</option>
                                <option value="low">Low</option>
                              </select>
                            </Field>
                            <Field label="Daily goal">
                              <input className="input" type="number" min={0} placeholder="auto" value={o?.dailyGoal ?? ''} onChange={(e) => setOverride(p.id, { dailyGoal: e.target.value })} />
                            </Field>
                            <Field label="Country">
                              <input className="input" placeholder={opts.country} value={o?.country ?? ''} onChange={(e) => setOverride(p.id, { country: e.target.value })} />
                            </Field>
                            <Field label="Language">
                              <input className="input" placeholder={opts.language} value={o?.language ?? ''} onChange={(e) => setOverride(p.id, { language: e.target.value })} />
                            </Field>
                            <Field label="Duration (days)">
                              <input className="input" type="number" min={1} max={365} placeholder={String(opts.durationDays)} value={o?.durationDays ?? ''} onChange={(e) => setOverride(p.id, { durationDays: e.target.value })} />
                            </Field>
                            <Field label="Audience">
                              <input className="input" placeholder={opts.audience || 'campaign default'} value={o?.audience ?? ''} onChange={(e) => setOverride(p.id, { audience: e.target.value })} />
                            </Field>
                          </div>
                        </details>
                      </li>
                    );
                  })}
                </ul>
              )}
              <button className="btn-primary mt-4 w-full" disabled={busy || selected.size === 0} onClick={() => void startCampaign()}>
                <Rocket className="h-4 w-4" /> Start Campaign ({selected.size} page{selected.size === 1 ? '' : 's'})
              </button>
              <div className="mt-3">
                <Notice>Starting a campaign runs SEO discovery, content distribution drafts, referral discovery, internal-link analysis and content ideas immediately. Nothing is posted or submitted anywhere without your approval.</Notice>
              </div>
            </Card>
          </div>
        </section>
      )}

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="Genuine visitors (7 days)" value={fmt.n(ov?.last7.visitors)} hint="Measured by the tracking snippet" />
        <Stat label="Sessions (7 days)" value={fmt.n(ov?.last7.sessions)} hint={`${fmt.pct(ov?.last7.engagementRate)} engaged`} />
        <Stat label="Campaign link clicks (7 days)" value={fmt.n(ov?.last7.campaignClicks)} />
        <Stat label="Active campaigns" value={fmt.n(campaignsActive)} hint={`${fmt.n(ov?.websites)} websites · ${fmt.n(ov?.pages)} pages`} />
        <Stat label="Automated traffic excluded" value={fmt.n(ov?.last7.excludedAutomated)} hint="Bots never count as visitors" tone="muted" />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Recent campaigns" actions={<Link to="/campaigns" className="btn-ghost btn-sm">All campaigns</Link>} padded={false}>
          <ul className="divide-y divide-slate-100">
            {(ov?.recentCampaigns ?? []).map((c) => (
              <li key={c.id}>
                <Link to={`/campaigns/${c.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{c.name}</div>
                    <div className="text-xs text-slate-500">
                      {c.domain} · target {c.daily_target.toLocaleString()}/day
                    </div>
                  </div>
                  <Badge tone={statusTone(c.run_status === 'complete' ? c.status : c.run_status)}>{c.run_status === 'complete' ? c.status : c.run_status}</Badge>
                </Link>
              </li>
            ))}
            {ov && ov.recentCampaigns.length === 0 && <li className="px-5 py-6 text-sm text-slate-500">No campaigns yet.</li>}
          </ul>
        </Card>
        <Card title="Websites" actions={<Link to="/websites" className="btn-ghost btn-sm">All websites</Link>} padded={false}>
          <ul className="divide-y divide-slate-100">
            {(ov?.recentWebsites ?? []).map((w) => (
              <li key={w.id}>
                <Link to={`/websites/${w.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{w.domain}</div>
                    <div className="text-xs text-slate-500">
                      {w.pages_discovered} pages · tracking {w.tracking_last_seen_at ? 'active' : 'not installed'}
                    </div>
                  </div>
                  <Badge tone={statusTone(w.status)}>{w.status}</Badge>
                </Link>
              </li>
            ))}
            {ov && ov.recentWebsites.length === 0 && <li className="px-5 py-6 text-sm text-slate-500">No websites yet — enter a domain above.</li>}
          </ul>
        </Card>
      </div>
    </div>
  );
}
