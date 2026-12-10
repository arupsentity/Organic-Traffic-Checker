import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowRight, Download, Pause, Play, RefreshCw, Trash2, CheckCircle2 } from 'lucide-react';
import { api, download, fmt } from '../lib/api';
import { useApi, useJobs, useJobWatcher, type Job } from '../lib/hooks';
import { Badge, Card, ErrorBox, Notice, PageHeader, ProgressBar, Spinner, Stat, statusTone } from '../components/ui';
import { JobProgress } from '../components/shared';

interface CampaignDetailData {
  id: number;
  name: string;
  domain: string;
  website_id: number;
  status: string;
  run_status: string;
  daily_target: number;
  country: string | null;
  language: string | null;
  audience: string | null;
  duration_days: number;
  start_date: string;
  end_date: string;
  last_run_at: string | null;
  job: Job | null;
  pages: { id: number; page_id: number; url: string; title: string | null; page_type: string; priority: string; daily_goal: number; status: string; country: string | null; audience: string | null; status_code: number | null; fetch_error: string | null; robots_blocked: number }[];
  counts: { assets: number; posted: number; referrals: number; referrals_done: number; ideas: number; internal: number; links: number };
}

interface Progress {
  dailyTarget: number;
  daysElapsed: number;
  durationDays: number;
  today: { targetPageVisitors: number; campaignVisitors: number; campaignClicks: number };
  last7: { avgTargetPageVisitors: number; avgCampaignVisitors: number; campaignClicks: number };
  total: { targetPageVisitors: number; campaignVisitors: number; campaignClicks: number; engagementRate: number };
  gap: number;
  gapPct: number;
  daily: { day: string; target: number; targetPageVisitors: number; campaignVisitors: number; clicks: number }[];
  trackingInstalled: boolean;
  recommendations: { priority: string; action: string; why: string; link: string }[];
}

export default function CampaignDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: c, error, reload } = useApi<CampaignDetailData>(`/campaigns/${id}`);
  const { data: p, reload: reloadP } = useApi<Progress>(`/campaigns/${id}/progress`);
  const jobs = useJobs();
  const job = jobs.find((j) => j.campaign_id === Number(id) && j.type === 'campaign_run') ?? null;
  useJobWatcher(jobs, [job?.id ?? c?.job?.id], () => {
    void reload();
    void reloadP();
  });
  const preparing = Boolean(c && ['pending', 'queued', 'running'].includes(c.run_status));
  useEffect(() => {
    if (!preparing) return;
    const t = setInterval(() => {
      void reload();
      void reloadP();
    }, 3000);
    return () => clearInterval(t);
  }, [preparing, reload, reloadP]);
  const [err, setErr] = useState<string | null>(null);
  const [editTarget, setEditTarget] = useState<string | null>(null);

  if (error) return <ErrorBox error={error} />;
  if (!c) return <Spinner />;

  const patch = async (body: Record<string, unknown>) => {
    setErr(null);
    try {
      await api(`/campaigns/${id}`, { method: 'PATCH', json: body });
      await reload();
      await reloadP();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const running = Boolean(job && (job.status === 'queued' || job.status === 'running'));
  const modules = [
    { to: `/seo?campaign=${c.id}`, label: 'SEO Discovery', value: `${c.pages.length} page report(s)` },
    { to: `/distribution?campaign=${c.id}`, label: 'Content Distribution', value: `${c.counts.assets} drafts · ${c.counts.posted} posted` },
    { to: `/referrals?campaign=${c.id}`, label: 'Referral Opportunities', value: `${c.counts.referrals} found · ${c.counts.referrals_done} submitted` },
    { to: `/seo?campaign=${c.id}&tab=internal`, label: 'Internal Optimisation', value: `${c.counts.internal} recommendations` },
    { to: `/ideas?campaign=${c.id}`, label: 'Content Generator', value: `${c.counts.ideas} ideas` },
    { to: `/analytics?websiteId=${c.website_id}&campaignId=${c.id}`, label: 'Analytics', value: `${c.counts.links} tracking links` },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={c.name}
        description={
          <>
            {c.domain} · <Badge tone={statusTone(c.status)}>{c.status}</Badge> · {fmt.day(c.start_date)} → {fmt.day(c.end_date)} · {c.country ?? 'Worldwide'} · {c.language ?? 'any language'}
            {c.audience ? ` · ${c.audience}` : ''}
          </>
        }
        actions={
          <>
            {c.status === 'active' && (
              <button className="btn-secondary" onClick={() => void patch({ status: 'paused' })}>
                <Pause className="h-4 w-4" /> Pause
              </button>
            )}
            {c.status !== 'active' && (
              <button className="btn-secondary" onClick={() => void patch({ status: 'active' })}>
                <Play className="h-4 w-4" /> Resume
              </button>
            )}
            {c.status !== 'completed' && (
              <button className="btn-secondary" onClick={() => void patch({ status: 'completed' })}>
                <CheckCircle2 className="h-4 w-4" /> Complete
              </button>
            )}
            <button
              className="btn-secondary"
              disabled={running}
              onClick={async () => {
                await api(`/campaigns/${id}/run`, { method: 'POST' });
                void reload();
              }}
            >
              <RefreshCw className="h-4 w-4" /> Refresh analysis
            </button>
            <button
              className="btn-ghost"
              onClick={async () => {
                if (!confirm('Delete this campaign and its drafts? Analytics events for the website are kept.')) return;
                await api(`/campaigns/${id}`, { method: 'DELETE' });
                navigate('/campaigns');
              }}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </>
        }
      />
      <ErrorBox error={err} />
      <JobProgress job={job ?? (c.job?.status === 'failed' ? c.job : null)} />
      {!running && c.run_status === 'complete' && <Notice>Campaign preparation finished {fmt.date(c.last_run_at)}. Review the drafts and opportunities below — nothing is published or submitted without your approval.</Notice>}

      {p && (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            <Stat
              label="Daily growth target"
              value={
                editTarget !== null ? (
                  <form
                    className="flex gap-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void patch({ dailyTarget: Number(editTarget) }).then(() => setEditTarget(null));
                    }}
                  >
                    <input className="input w-24 py-1 text-base" type="number" min={1} value={editTarget} onChange={(e) => setEditTarget(e.target.value)} autoFocus />
                    <button className="btn-primary btn-sm">Save</button>
                  </form>
                ) : (
                  <button className="hover:underline" onClick={() => setEditTarget(String(p.dailyTarget))} title="Edit target">
                    {fmt.n(p.dailyTarget)}
                  </button>
                )
              }
              hint="Objective, not guaranteed"
            />
            <Stat label="Actual visitors today" value={p.trackingInstalled ? fmt.n(p.today.targetPageVisitors) : '—'} hint="Landed on campaign pages (any source)" />
            <Stat label="7-day average (actual)" value={p.trackingInstalled ? fmt.n(p.last7.avgTargetPageVisitors) : '—'} hint={`Gap: ${fmt.n(p.gap)}/day (${p.gapPct}%)`} />
            <Stat label="Campaign-attributed visitors" value={fmt.n(p.total.campaignVisitors)} hint="Arrived via this campaign's tracking links" />
            <Stat label="Tracking link clicks" value={fmt.n(p.total.campaignClicks)} hint={`Engagement ${fmt.pct(p.total.engagementRate)}`} />
          </div>
          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2" title="Target vs actual visitors per day" subtitle="Lines show measured visitors only. The dashed line is the target." actions={<button className="btn-ghost btn-sm" onClick={() => download(`/campaigns/${id}/export/progress.csv`)}><Download className="h-3.5 w-3.5" /> CSV</button>}>
              {!p.trackingInstalled && (
                <div className="mb-3">
                  <Notice>
                    The analytics snippet has not reported any visits for {c.domain} yet, so actual visitors are 0.{' '}
                    <Link className="underline" to={`/websites/${c.website_id}`}>
                      Install it
                    </Link>{' '}
                    to measure progress.
                  </Notice>
                </div>
              )}
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={p.daily} margin={{ top: 8, right: 16, bottom: 0, left: -8 }}>
                    <CartesianGrid stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="day" tickFormatter={fmt.day} tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={{ stroke: '#cbd5e1' }} minTickGap={24} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                    <Tooltip labelFormatter={(d) => fmt.day(String(d))} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Line name="Target" dataKey="target" stroke="#94a3b8" strokeWidth={0} dot={false} activeDot={false} isAnimationActive={false} />
                    <ReferenceLine y={p.dailyTarget} stroke="#94a3b8" strokeDasharray="5 4" strokeWidth={2} ifOverflow="extendDomain" />
                    <Line name="Actual visitors to campaign pages" dataKey="targetPageVisitors" stroke="#257de0" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                    <Line name="Campaign-attributed visitors" dataKey="campaignVisitors" stroke="#f47230" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-3">
                <div className="mb-1 flex justify-between text-xs text-slate-500">
                  <span>Day {Math.min(p.daysElapsed, p.durationDays)} of {p.durationDays}</span>
                  <span>{p.dailyTarget ? Math.round(Math.min(100, (p.last7.avgTargetPageVisitors / p.dailyTarget) * 100)) : 0}% of daily target (7-day avg)</span>
                </div>
                <ProgressBar value={p.dailyTarget ? (p.last7.avgTargetPageVisitors / p.dailyTarget) * 100 : 0} tone="emerald" />
              </div>
            </Card>
            <Card title="Close the gap" subtitle="Legitimate next actions, ranked">
              <ol className="space-y-3">
                {p.recommendations.map((r, i) => (
                  <li key={i} className="text-sm">
                    <div className="flex items-start gap-2">
                      <Badge tone={r.priority === 'high' ? 'red' : r.priority === 'medium' ? 'amber' : 'gray'}>{r.priority}</Badge>
                      <Link to={r.link} className="font-medium text-slate-900 hover:underline">
                        {r.action}
                      </Link>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">{r.why}</p>
                  </li>
                ))}
                {p.recommendations.length === 0 && <li className="text-sm text-slate-500">No open actions.</li>}
              </ol>
            </Card>
          </div>
        </>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {modules.map((m) => (
          <Link key={m.label} to={m.to} className="card flex items-center justify-between px-5 py-4 transition hover:border-slate-400">
            <div>
              <div className="text-sm font-semibold">{m.label}</div>
              <div className="text-xs text-slate-500">{m.value}</div>
            </div>
            <ArrowRight className="h-4 w-4 text-slate-400" />
          </Link>
        ))}
      </div>

      <Card title={`Target pages (${c.pages.length})`} padded={false} actions={<Link to="/target-pages" className="btn-ghost btn-sm">Configure</Link>}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px]">
            <thead className="bg-slate-50">
              <tr>
                <th className="th">Page</th>
                <th className="th">Type</th>
                <th className="th">Priority</th>
                <th className="th text-right">Daily goal</th>
                <th className="th">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {c.pages.map((pg) => (
                <tr key={pg.id}>
                  <td className="td max-w-md">
                    <div className="truncate font-medium">{pg.title || fmt.path(pg.url)}</div>
                    <a className="truncate text-xs text-sky-700 hover:underline" href={pg.url} target="_blank" rel="noopener noreferrer">
                      {pg.url}
                    </a>
                    {(pg.fetch_error || pg.robots_blocked === 1 || (pg.status_code ?? 0) >= 400) && <div className="text-xs text-rose-600">{pg.robots_blocked ? 'Blocked by robots.txt' : pg.fetch_error ?? `HTTP ${pg.status_code}`}</div>}
                  </td>
                  <td className="td">
                    <Badge>{pg.page_type}</Badge>
                  </td>
                  <td className="td">
                    <Badge tone={pg.priority === 'high' ? 'red' : pg.priority === 'medium' ? 'amber' : 'gray'}>{pg.priority}</Badge>
                  </td>
                  <td className="td text-right tabular-nums">{fmt.n(pg.daily_goal)}</td>
                  <td className="td">
                    <Badge tone={statusTone(pg.status)}>{pg.status}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
