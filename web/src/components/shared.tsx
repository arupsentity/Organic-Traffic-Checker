import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import { useApi, useQueryParam, type Job } from '../lib/hooks';
import { ProgressBar } from './ui';

export interface CampaignSummary {
  id: number;
  name: string;
  domain: string;
  status: string;
  run_status: string;
  website_id: number;
  daily_target: number;
}

/** Campaign selector shared by the module screens; keeps the choice in the URL (?campaign=). */
export function useCampaignSelection() {
  const { data: campaigns, loading } = useApi<CampaignSummary[]>('/campaigns');
  const [param, setParam] = useQueryParam('campaign');
  const id = param ? Number(param) : (campaigns?.[0]?.id ?? null);
  useEffect(() => {
    if (!param && campaigns?.[0]) setParam(String(campaigns[0].id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaigns]);
  return { campaigns: campaigns ?? [], loading, campaignId: id, setCampaignId: (v: number) => setParam(String(v)), campaign: campaigns?.find((c) => c.id === id) ?? null };
}

export function CampaignSelect({ campaigns, value, onChange }: { campaigns: CampaignSummary[]; value: number | null; onChange: (id: number) => void }) {
  return (
    <select className="input max-w-sm" value={value ?? ''} onChange={(e) => onChange(Number(e.target.value))} aria-label="Campaign">
      {campaigns.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name} — {c.domain}
        </option>
      ))}
    </select>
  );
}

export function NoCampaigns() {
  return (
    <div className="card flex flex-col items-center px-6 py-14 text-center">
      <div className="text-sm font-semibold">No campaigns yet</div>
      <p className="mt-1 max-w-md text-sm text-slate-500">Enter a domain on the Overview screen, pick the pages to promote and click Start Campaign. Results for every module appear here automatically.</p>
      <Link to="/" className="btn-primary mt-4">
        Start a campaign
      </Link>
    </div>
  );
}

export function JobProgress({ job, compact }: { job: Job | null | undefined; compact?: boolean }) {
  if (!job) return null;
  const active = job.status === 'queued' || job.status === 'running';
  if (!active && job.status !== 'failed') return null;
  const label = job.type === 'crawl' ? 'Website discovery' : job.type === 'campaign_run' ? 'Campaign preparation' : job.type === 'fetch_pages' ? 'Fetching custom pages' : 'Maintenance';
  return (
    <div className={`rounded-lg border ${job.status === 'failed' ? 'border-rose-200 bg-rose-50' : 'border-slate-200 bg-white'} ${compact ? 'px-3 py-2' : 'px-4 py-3'}`}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <div className="flex min-w-0 items-center gap-2">
          {job.status === 'failed' ? <XCircle className="h-4 w-4 text-rose-600" /> : <Loader2 className="h-4 w-4 animate-spin text-slate-500" />}
          <span className="font-medium">{label}</span>
          <span className="truncate text-slate-500">{job.status === 'failed' ? job.error : job.message}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="tabular-nums text-xs text-slate-500">{Math.round(job.progress * 100)}%</span>
          {active && (
            <button className="btn-ghost btn-sm" onClick={() => api(`/jobs/${job.id}/cancel`, { method: 'POST' })}>
              Cancel
            </button>
          )}
        </div>
      </div>
      {active && (
        <div className="mt-2">
          <ProgressBar value={job.progress * 100} />
        </div>
      )}
    </div>
  );
}

export const SOURCE_COLORS: Record<string, string> = {
  campaign: '#257de0',
  search: '#f47230',
  referral: '#00b894',
  direct: '#f2a600',
  other: '#ee7fac',
};

export const SOURCE_LABELS: Record<string, string> = {
  campaign: 'Campaign (tracking links)',
  search: 'Search',
  referral: 'Referral & social',
  social: 'Social',
  direct: 'Unattributed',
  other: 'Other tagged (email/paid)',
  email: 'Email',
  paid: 'Paid (tagged)',
};
