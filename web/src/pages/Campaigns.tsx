import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { fmt } from '../lib/api';
import { useApi, useJobs, useJobWatcher } from '../lib/hooks';
import { Badge, Empty, ErrorBox, PageHeader, ProgressBar, Spinner, statusTone } from '../components/ui';
import { JobProgress } from '../components/shared';

interface CampaignListItem {
  id: number;
  name: string;
  domain: string;
  status: string;
  run_status: string;
  daily_target: number;
  start_date: string;
  end_date: string;
  pages: unknown[];
  counts: { assets: number; posted: number; referrals: number; ideas: number };
  progress: { today: { targetPageVisitors: number }; last7: { avgTargetPageVisitors: number }; gap: number; trackingInstalled: boolean } | null;
}

export default function Campaigns() {
  const { data, error, loading, reload } = useApi<CampaignListItem[]>('/campaigns');
  const jobs = useJobs();
  useJobWatcher(jobs, jobs.filter((j) => j.type === 'campaign_run').map((j) => j.id), () => void reload());
  return (
    <div>
      <PageHeader
        title="Campaigns"
        description="Each campaign tracks its daily growth target against actual, measured visitors. Targets are objectives — never simulated."
        actions={
          <Link to="/" className="btn-primary">
            <Plus className="h-4 w-4" /> New campaign
          </Link>
        }
      />
      <ErrorBox error={error} />
      {loading && !data && <Spinner />}
      {data && data.length === 0 && (
        <Empty title="No campaigns yet" action={<Link to="/" className="btn-primary">Start a campaign</Link>}>
          Enter a domain on the Overview screen to get started.
        </Empty>
      )}
      {data && data.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[860px]">
            <thead className="bg-slate-50">
              <tr>
                <th className="th">Campaign</th>
                <th className="th">Status</th>
                <th className="th text-right">Pages</th>
                <th className="th text-right">Target / day</th>
                <th className="th text-right">Actual today</th>
                <th className="th text-right">7-day avg</th>
                <th className="th w-40">Progress (7-day avg)</th>
                <th className="th text-right">Assets posted</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((c) => {
                const job = jobs.find((j) => j.campaign_id === c.id);
                const pct = c.progress ? Math.min(100, (c.progress.last7.avgTargetPageVisitors / c.daily_target) * 100) : 0;
                return (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="td">
                      <Link to={`/campaigns/${c.id}`} className="font-medium text-slate-900 hover:underline">
                        {c.name}
                      </Link>
                      <div className="text-xs text-slate-500">
                        {c.domain} · {fmt.day(c.start_date)} → {fmt.day(c.end_date)}
                      </div>
                      {job && (
                        <div className="mt-2">
                          <JobProgress job={job} compact />
                        </div>
                      )}
                    </td>
                    <td className="td">
                      <Badge tone={statusTone(c.status)}>{c.status}</Badge>
                      {c.run_status !== 'complete' && (
                        <div className="mt-1">
                          <Badge tone={statusTone(c.run_status)}>{c.run_status}</Badge>
                        </div>
                      )}
                    </td>
                    <td className="td text-right tabular-nums">{c.pages.length}</td>
                    <td className="td text-right tabular-nums">{fmt.n(c.daily_target)}</td>
                    <td className="td text-right tabular-nums">{c.progress?.trackingInstalled ? fmt.n(c.progress.today.targetPageVisitors) : <span className="text-xs text-slate-400">no tracking</span>}</td>
                    <td className="td text-right tabular-nums">{c.progress?.trackingInstalled ? fmt.n(c.progress.last7.avgTargetPageVisitors) : '—'}</td>
                    <td className="td">
                      <ProgressBar value={pct} tone="emerald" />
                      <div className="mt-1 text-xs text-slate-500">{Math.round(pct)}% of target</div>
                    </td>
                    <td className="td text-right tabular-nums">
                      {c.counts.posted} / {c.counts.assets}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
