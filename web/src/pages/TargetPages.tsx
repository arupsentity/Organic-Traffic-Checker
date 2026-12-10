import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmt } from '../lib/api';
import { useApi } from '../lib/hooks';
import { Badge, Empty, ErrorBox, PageHeader, Spinner, statusTone } from '../components/ui';

interface TargetPage {
  id: number;
  campaign_id: number;
  campaign_name: string;
  campaign_status: string;
  domain: string;
  url: string;
  title: string | null;
  page_type: string;
  country: string | null;
  language: string | null;
  audience: string | null;
  duration_days: number;
  daily_goal: number;
  priority: string;
  status: string;
}

export default function TargetPages() {
  const { data, error, loading, setData } = useApi<TargetPage[]>('/target-pages');
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState<number | null>(null);

  async function update(row: TargetPage, patch: Partial<Record<string, unknown>>) {
    setErr(null);
    try {
      const updated = await api<TargetPage>(`/campaign-pages/${row.id}`, { method: 'PATCH', json: patch });
      setData((d) => d?.map((x) => (x.id === row.id ? { ...x, ...updated } : x)) ?? null);
      setSaved(row.id);
      setTimeout(() => setSaved(null), 1200);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <div>
      <PageHeader title="Target pages" description="Per-page campaign configuration: target country, language, audience, duration, daily goal, distribution priority and status. Changes save automatically." />
      <ErrorBox error={err ?? error} />
      {loading && !data && <Spinner />}
      {data && data.length === 0 && <Empty title="No target pages">Pages appear here once you start a campaign.</Empty>}
      {data && data.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[1100px]">
            <thead className="bg-slate-50">
              <tr>
                <th className="th">Page / campaign</th>
                <th className="th">Country</th>
                <th className="th">Language</th>
                <th className="th">Audience</th>
                <th className="th">Duration</th>
                <th className="th">Daily goal</th>
                <th className="th">Priority</th>
                <th className="th">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((r) => (
                <tr key={r.id} className={saved === r.id ? 'bg-emerald-50' : ''}>
                  <td className="td max-w-xs">
                    <div className="truncate font-medium">{r.title || fmt.path(r.url)}</div>
                    <div className="truncate text-xs text-slate-500">{r.url}</div>
                    <Link to={`/campaigns/${r.campaign_id}`} className="text-xs text-sky-700 hover:underline">
                      {r.campaign_name}
                    </Link>{' '}
                    <Badge tone={statusTone(r.campaign_status)}>{r.campaign_status}</Badge>
                  </td>
                  <td className="td">
                    <input className="input w-32" defaultValue={r.country ?? ''} onBlur={(e) => e.target.value !== (r.country ?? '') && void update(r, { country: e.target.value || null })} aria-label="Country" />
                  </td>
                  <td className="td">
                    <input className="input w-20" defaultValue={r.language ?? ''} onBlur={(e) => e.target.value !== (r.language ?? '') && void update(r, { language: e.target.value || null })} aria-label="Language" />
                  </td>
                  <td className="td">
                    <input className="input w-44" defaultValue={r.audience ?? ''} onBlur={(e) => e.target.value !== (r.audience ?? '') && void update(r, { audience: e.target.value || null })} aria-label="Audience" />
                  </td>
                  <td className="td">
                    <input className="input w-20" type="number" min={1} max={365} defaultValue={r.duration_days} onBlur={(e) => Number(e.target.value) !== r.duration_days && void update(r, { durationDays: Number(e.target.value) })} aria-label="Duration days" />
                  </td>
                  <td className="td">
                    <input className="input w-24" type="number" min={0} defaultValue={r.daily_goal} onBlur={(e) => Number(e.target.value) !== r.daily_goal && void update(r, { dailyGoal: Number(e.target.value) })} aria-label="Daily goal" />
                  </td>
                  <td className="td">
                    <select className="input w-28" value={r.priority} onChange={(e) => void update(r, { priority: e.target.value })} aria-label="Priority">
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                    </select>
                  </td>
                  <td className="td">
                    <select className="input w-28" value={r.status} onChange={(e) => void update(r, { status: e.target.value })} aria-label="Status">
                      <option value="active">Active</option>
                      <option value="paused">Paused</option>
                      <option value="completed">Completed</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
