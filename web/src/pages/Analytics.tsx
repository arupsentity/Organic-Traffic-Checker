import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download } from 'lucide-react';
import { download, fmt } from '../lib/api';
import { useApi, useQueryParam } from '../lib/hooks';
import { Badge, Card, ErrorBox, Notice, PageHeader, ProgressBar, Spinner, Stat, statusTone } from '../components/ui';
import { SOURCE_COLORS, SOURCE_LABELS } from '../components/shared';

interface Dashboard {
  range: { from: string; to: string };
  totals: {
    visitors: number;
    sessions: number;
    pageviews: number;
    newVisitors: number;
    returningVisitors: number;
    unknownVisitors: number;
    engagementRate: number;
    avgSessionDurationSec: number;
    campaignVisits: number;
    campaignClicks: number;
    referralVisits: number;
    searchVisits: number;
    unattributedVisits: number;
    otherTaggedVisits: number;
    excludedAutomated: number;
  };
  daily: { day: string; visitors: number; sessions: number; pageviews: number; campaign: number; search: number; referral: number; direct: number; other: number; campaignClicks: number; excluded: number }[];
  weekly: { period: string; visitors: number; sessions: number; pageviews: number }[];
  monthly: { period: string; visitors: number; sessions: number; pageviews: number }[];
  landingPages: { path: string; title: string | null; sessions: number; visitors: number; engagement_rate: number; campaign_sessions: number }[];
  sources: { type: string; name: string; sessions: number; visitors: number; engagement_rate: number }[];
  countries: { label: string; sessions: number; visitors: number }[];
  devices: { label: string; sessions: number; visitors: number }[];
  pageSeries: { pages: string[]; series: Record<string, number | string>[] };
  excluded: { reason: string; kind: string; count: number }[];
  campaigns: { id: number; name: string; domain: string; status: string; dailyTarget: number; todayActual: number; avg7Actual: number; campaignVisitors: number; clicks: number; engagementRate: number; gap: number; progressPct: number }[];
  tracking: { id: number; domain: string; tracking_last_seen_at: string | null }[];
  notes: string[];
}

const PAGE_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac'];
const axis = { tick: { fontSize: 11, fill: '#64748b' }, tickLine: false };

export default function Analytics() {
  const { data: websites } = useApi<{ id: number; domain: string }[]>('/websites');
  const { data: campaigns } = useApi<{ id: number; name: string; website_id: number }[]>('/campaigns');
  const [websiteId, setWebsiteId] = useQueryParam('websiteId');
  const [campaignId, setCampaignId] = useQueryParam('campaignId');
  const [days, setDays] = useQueryParam('days');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const qs = new URLSearchParams();
  if (websiteId) qs.set('websiteId', websiteId);
  if (campaignId) qs.set('campaignId', campaignId);
  if (from && to) {
    qs.set('from', from);
    qs.set('to', to);
  } else qs.set('days', days ?? '30');
  const { data, error, loading } = useApi<Dashboard>(`/analytics/dashboard?${qs}`);
  const { data: rt } = useApi<{ activeSessions: number }>(`/analytics/realtime${websiteId ? `?websiteId=${websiteId}` : ''}`);
  const exp = (type: string) => download(`/analytics/export?${qs}&type=${type}`);
  const t = data?.totals;
  const noTracking = data && data.tracking.length > 0 && data.tracking.every((w) => !w.tracking_last_seen_at);

  return (
    <div className="space-y-6">
      <PageHeader title="Analytics" description="First-party, privacy-conscious measurement of genuine visitors. Every number below is a measured event — nothing is projected." actions={<span className="text-xs text-slate-500">{rt ? `${rt.activeSessions} active session(s) in the last 5 min` : ''}</span>} />
      <div className="card flex flex-wrap items-end gap-3 px-4 py-3">
        <label>
          <span className="label">Website</span>
          <select className="input w-52" value={websiteId ?? ''} onChange={(e) => (setWebsiteId(e.target.value || null), setCampaignId(null))}>
            <option value="">All websites</option>
            {websites?.map((w) => (
              <option key={w.id} value={w.id}>
                {w.domain}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">Campaign attribution</span>
          <select className="input w-56" value={campaignId ?? ''} onChange={(e) => setCampaignId(e.target.value || null)}>
            <option value="">All traffic</option>
            {campaigns
              ?.filter((c) => !websiteId || c.website_id === Number(websiteId))
              .map((c) => (
                <option key={c.id} value={c.id}>
                  Only visits from: {c.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          <span className="label">Period</span>
          <select className="input w-36" value={from && to ? 'custom' : (days ?? '30')} onChange={(e) => (e.target.value === 'custom' ? (setFrom(data?.range.from ?? ''), setTo(data?.range.to ?? '')) : (setFrom(''), setTo(''), setDays(e.target.value)))}>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="365">Last 12 months</option>
            <option value="custom">Custom range</option>
          </select>
        </label>
        {from && to && (
          <>
            <label>
              <span className="label">From</span>
              <input type="date" className="input" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label>
              <span className="label">To</span>
              <input type="date" className="input" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
            </label>
          </>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          <details className="relative">
            <summary className="btn-secondary cursor-pointer list-none">
              <Download className="h-4 w-4" /> Export CSV
            </summary>
            <div className="absolute right-0 z-10 mt-1 w-48 rounded-lg border border-slate-200 bg-white p-1 shadow-lg">
              {[
                ['daily', 'Daily summary'],
                ['sessions', 'All sessions'],
                ['pages', 'Landing pages'],
                ['sources', 'Sources'],
                ['campaigns', 'Campaign comparison'],
                ['countries', 'Countries'],
                ['devices', 'Devices'],
                ['excluded', 'Excluded automated'],
              ].map(([k, l]) => (
                <button key={k} className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-slate-100" onClick={() => exp(k)}>
                  {l}
                </button>
              ))}
            </div>
          </details>
        </div>
      </div>
      <ErrorBox error={error} />
      {noTracking && (
        <Notice>
          No visits have been recorded yet. Install the tracking snippet from the{' '}
          <Link className="underline" to={websiteId ? `/websites/${websiteId}` : '/websites'}>
            website page
          </Link>{' '}
          to start measuring genuine visitors.
        </Notice>
      )}
      {loading && !data && <Spinner />}
      {data && t && (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Actual visitors" value={fmt.n(t.visitors)} hint={`${fmt.n(t.pageviews)} pageviews · ${fmt.n(t.sessions)} sessions`} />
            <Stat label="Engagement rate" value={fmt.pct(t.engagementRate)} hint="Sessions ≥10s engaged, ≥2 pages or an event" />
            <Stat label="Avg. session duration" value={fmt.dur(t.avgSessionDurationSec)} />
            <Stat label="New vs returning" value={`${fmt.n(t.newVisitors)} / ${fmt.n(t.returningVisitors)}`} hint={`${fmt.n(t.unknownVisitors)} cookieless (not identifiable)`} />
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {[
              ['Campaign visits', t.campaignVisits, 'Arrived via your tracking links', SOURCE_COLORS.campaign],
              ['Campaign link clicks', t.campaignClicks, 'Clicks on /r/ links (bots removed)', SOURCE_COLORS.campaign],
              ['Referral visits', t.referralVisits, 'Other websites & social networks', SOURCE_COLORS.referral],
              ['Search traffic', t.searchVisits, 'From search engines', SOURCE_COLORS.search],
              ['Unattributed visits', t.unattributedVisits, 'No referrer or campaign tag', SOURCE_COLORS.direct],
              ['Excluded automated', t.excludedAutomated, 'Bots, monitors, headless browsers', '#94a3b8'],
            ].map(([l, v, h, c]) => (
              <div key={l as string} className="card px-4 py-3">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: c as string }} />
                  {l}
                </div>
                <div className="mt-1 text-xl font-semibold tabular-nums">{fmt.n(v as number)}</div>
                <div className="text-xs text-slate-500">{h}</div>
              </div>
            ))}
          </div>

          <Card title="Daily visitors" subtitle={`${fmt.day(data.range.from)} – ${fmt.day(data.range.to)} · measured visitors per day`}>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.daily} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                  <CartesianGrid stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="day" tickFormatter={fmt.day} {...axis} axisLine={{ stroke: '#cbd5e1' }} minTickGap={24} />
                  <YAxis allowDecimals={false} {...axis} axisLine={false} />
                  <Tooltip labelFormatter={(d) => fmt.day(String(d))} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line name="Visitors" dataKey="visitors" stroke="#257de0" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                  <Line name="Campaign link clicks" dataKey="campaignClicks" stroke="#f47230" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card title="Sessions by source per day" subtitle="Excluded automated traffic is not included">
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.daily} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                    <CartesianGrid stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="day" tickFormatter={fmt.day} {...axis} axisLine={{ stroke: '#cbd5e1' }} minTickGap={24} />
                    <YAxis allowDecimals={false} {...axis} axisLine={false} />
                    <Tooltip labelFormatter={(d) => fmt.day(String(d))} contentStyle={{ fontSize: 12, borderRadius: 8 }} cursor={{ fill: '#f1f5f9' }} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {(['campaign', 'search', 'referral', 'direct', 'other'] as const).map((k) => (
                      <Bar key={k} dataKey={k} name={SOURCE_LABELS[k]} stackId="s" fill={SOURCE_COLORS[k]} stroke="#fff" strokeWidth={1} isAnimationActive={false} />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card title="Top landing pages per day" subtitle="Sessions starting on each of the 5 most visited pages">
              {data.pageSeries.pages.length === 0 ? (
                <p className="text-sm text-slate-500">No landing page data yet.</p>
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.pageSeries.series} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                      <CartesianGrid stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="day" tickFormatter={fmt.day} {...axis} axisLine={{ stroke: '#cbd5e1' }} minTickGap={24} />
                      <YAxis allowDecimals={false} {...axis} axisLine={false} />
                      <Tooltip labelFormatter={(d) => fmt.day(String(d))} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      {data.pageSeries.pages.map((p, i) => (
                        <Line key={p} dataKey={p} name={p} stroke={PAGE_COLORS[i]} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          </div>

          <Card title="Campaign comparison" subtitle="Targets are growth objectives. Actual = measured visitors landing on campaign pages." padded={false}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px]">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="th">Campaign</th>
                    <th className="th">Status</th>
                    <th className="th text-right">Target/day</th>
                    <th className="th text-right">Actual today</th>
                    <th className="th text-right">Actual 7-day avg</th>
                    <th className="th text-right">Gap</th>
                    <th className="th w-36">Progress</th>
                    <th className="th text-right">Attributed visitors</th>
                    <th className="th text-right">Link clicks</th>
                    <th className="th text-right">Engagement</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.campaigns.map((c) => (
                    <tr key={c.id}>
                      <td className="td">
                        <Link className="font-medium hover:underline" to={`/campaigns/${c.id}`}>
                          {c.name}
                        </Link>
                        <div className="text-xs text-slate-500">{c.domain}</div>
                      </td>
                      <td className="td">
                        <Badge tone={statusTone(c.status)}>{c.status}</Badge>
                      </td>
                      <td className="td text-right tabular-nums">{fmt.n(c.dailyTarget)}</td>
                      <td className="td text-right tabular-nums">{fmt.n(c.todayActual)}</td>
                      <td className="td text-right tabular-nums">{fmt.n(c.avg7Actual)}</td>
                      <td className="td text-right tabular-nums">{fmt.n(c.gap)}</td>
                      <td className="td">
                        <ProgressBar value={c.progressPct} tone="emerald" />
                        <div className="text-xs text-slate-500">{c.progressPct}%</div>
                      </td>
                      <td className="td text-right tabular-nums">{fmt.n(c.campaignVisitors)}</td>
                      <td className="td text-right tabular-nums">{fmt.n(c.clicks)}</td>
                      <td className="td text-right tabular-nums">{fmt.pct(c.engagementRate)}</td>
                    </tr>
                  ))}
                  {data.campaigns.length === 0 && (
                    <tr>
                      <td className="td text-slate-500" colSpan={10}>
                        No campaigns.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          <div className="grid gap-6 xl:grid-cols-2">
            <SimpleTable title="Top landing pages" cols={['Page', 'Sessions', 'Visitors', 'Engaged', 'From campaigns']} rows={data.landingPages.map((p) => [<span key="p" title={p.path}>{p.title || p.path}<div className="text-xs text-slate-500">{p.path}</div></span>, fmt.n(p.sessions), fmt.n(p.visitors), fmt.pct(p.engagement_rate), fmt.n(p.campaign_sessions)])} onExport={() => exp('pages')} />
            <SimpleTable title="Referral sources" cols={['Source', 'Type', 'Sessions', 'Visitors', 'Engaged']} rows={data.sources.map((s) => [s.name, <Badge key="t">{SOURCE_LABELS[s.type] ?? s.type}</Badge>, fmt.n(s.sessions), fmt.n(s.visitors), fmt.pct(s.engagement_rate)])} onExport={() => exp('sources')} />
            <SimpleTable title="Countries" subtitle="From a trusted proxy GeoIP header when configured, otherwise the browser locale" cols={['Country', 'Sessions', 'Visitors']} rows={data.countries.map((c) => [c.label, fmt.n(c.sessions), fmt.n(c.visitors)])} onExport={() => exp('countries')} />
            <Card title="Devices">
              {data.devices.length === 0 ? (
                <p className="text-sm text-slate-500">No data.</p>
              ) : (
                <div className="h-48">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.devices} layout="vertical" margin={{ left: 16, right: 24 }}>
                      <XAxis type="number" allowDecimals={false} {...axis} axisLine={false} />
                      <YAxis type="category" dataKey="label" {...axis} axisLine={false} width={70} />
                      <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8 }} cursor={{ fill: '#f1f5f9' }} />
                      <Bar dataKey="sessions" name="Sessions" fill="#257de0" radius={[0, 4, 4, 0]} barSize={18} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
            <SimpleTable title="Weekly" cols={['Week', 'Visitors', 'Sessions', 'Pageviews']} rows={data.weekly.map((w) => [w.period, fmt.n(w.visitors), fmt.n(w.sessions), fmt.n(w.pageviews)])} />
            <SimpleTable title="Monthly" cols={['Month', 'Visitors', 'Sessions', 'Pageviews']} rows={data.monthly.map((w) => [w.period, fmt.n(w.visitors), fmt.n(w.sessions), fmt.n(w.pageviews)])} />
            <SimpleTable title="Excluded automated traffic" subtitle="Never counted as visitors" cols={['Reason', 'Event', 'Count']} rows={data.excluded.map((e) => [e.reason, e.kind, fmt.n(e.count)])} onExport={() => exp('excluded')} />
          </div>
          <Card title="How these numbers are measured">
            <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600">
              {data.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}

function SimpleTable({ title, subtitle, cols, rows, onExport }: { title: string; subtitle?: string; cols: string[]; rows: React.ReactNode[][]; onExport?: () => void }) {
  return (
    <Card title={title} subtitle={subtitle} padded={false} actions={onExport && <button className="btn-ghost btn-sm" onClick={onExport}><Download className="h-3.5 w-3.5" /> CSV</button>}>
      <div className="max-h-80 overflow-auto">
        <table className="w-full">
          <thead className="sticky top-0 bg-slate-50">
            <tr>
              {cols.map((c, i) => (
                <th key={c} className={`th ${i > 0 ? 'text-right' : ''}`}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className={`td ${j > 0 ? 'text-right tabular-nums' : 'max-w-xs truncate'}`}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td className="td text-slate-500" colSpan={cols.length}>
                  No data for this period.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
