import { useState } from 'react';
import { Download, ExternalLink } from 'lucide-react';
import { api, download } from '../lib/api';
import { useApi } from '../lib/hooks';
import { Badge, CopyButton, ErrorBox, Notice, PageHeader, Spinner } from '../components/ui';
import { CampaignSelect, NoCampaigns, useCampaignSelection } from '../components/shared';

interface Referral {
  id: number;
  category: string;
  name: string;
  url: string;
  instructions: string;
  suggested_message: string;
  relevance: number;
  reason: string;
  source: string;
  tracking_url: string | null;
  status: string;
  notes: string | null;
}

const CATEGORY: Record<string, string> = {
  search_engine_tools: 'Search engine tools',
  community: 'Communities',
  directory: 'Industry directories',
  listing: 'Website & business listings',
  forum: 'Forums',
  guest_article: 'Guest articles',
  resource_page: 'Resource pages',
  gaming: 'Gaming communities',
  editorial: 'Editorial & PR',
};
const SOURCE: Record<string, string> = { catalog: 'Curated directory', 'site-outbound': 'Found on your site', 'search-query': 'Manual search' };
const STATUSES = ['todo', 'in_progress', 'submitted', 'live', 'rejected', 'skipped'];

export default function Referrals() {
  const sel = useCampaignSelection();
  if (sel.loading) return <Spinner />;
  if (!sel.campaigns.length) return <NoCampaigns />;
  return (
    <div>
      <PageHeader
        title="Referral Opportunities"
        description="Legitimate places where your audience can discover the website: listings, directories, communities, resource pages and editorial opportunities — each with instructions and a suggested message."
        actions={
          <>
            <CampaignSelect campaigns={sel.campaigns} value={sel.campaignId} onChange={sel.setCampaignId} />
            {sel.campaignId && (
              <button className="btn-secondary" onClick={() => download(`/campaigns/${sel.campaignId}/export/referrals.csv`)}>
                <Download className="h-4 w-4" /> CSV
              </button>
            )}
          </>
        }
      />
      {sel.campaignId && <ReferralList campaignId={sel.campaignId} />}
    </div>
  );
}

function ReferralList({ campaignId }: { campaignId: number }) {
  const { data, error, loading, setData } = useApi<Referral[]>(`/campaigns/${campaignId}/referrals`);
  const [category, setCategory] = useState('all');
  const [status, setStatus] = useState('open');
  const [open, setOpen] = useState<number | null>(null);
  if (loading && !data) return <Spinner />;
  const cats = [...new Set((data ?? []).map((r) => r.category))];
  const rows = (data ?? []).filter((r) => (category === 'all' || r.category === category) && (status === 'all' || (status === 'open' ? ['todo', 'in_progress'].includes(r.status) : r.status === status)));
  const update = async (r: Referral, patch: Partial<Referral>) => {
    const u = await api<Referral>(`/referrals/${r.id}`, { method: 'PATCH', json: patch });
    setData((d) => d?.map((x) => (x.id === r.id ? u : x)) ?? null);
  };
  const counts = { total: data?.length ?? 0, done: (data ?? []).filter((r) => ['submitted', 'live'].includes(r.status)).length };
  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      <Notice>Submit manually and only where you genuinely fit. The platform never submits content, creates accounts or sends messages on your behalf. {counts.done} of {counts.total} opportunities submitted.</Notice>
      <div className="flex flex-wrap items-center gap-2">
        <select className="input w-auto" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
          <option value="all">All categories</option>
          {cats.map((c) => (
            <option key={c} value={c}>
              {CATEGORY[c] ?? c}
            </option>
          ))}
        </select>
        <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="open">To do / in progress</option>
          <option value="submitted">Submitted</option>
          <option value="live">Live</option>
          <option value="rejected">Rejected</option>
          <option value="skipped">Skipped</option>
          <option value="all">All</option>
        </select>
      </div>
      <div className="card divide-y divide-slate-100">
        {rows.map((r) => (
          <div key={r.id} className="px-5 py-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{r.name}</span>
                  <Badge tone="violet">{CATEGORY[r.category] ?? r.category}</Badge>
                  <Badge>{SOURCE[r.source] ?? r.source}</Badge>
                  <span className="text-xs text-slate-500">relevance {r.relevance}</span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500">{r.reason}</div>
              </div>
              <div className="flex items-center gap-2">
                <a className="btn-secondary btn-sm" href={r.url} target="_blank" rel="noopener noreferrer">
                  Open <ExternalLink className="h-3 w-3" />
                </a>
                <select className="input w-auto py-1 text-xs" value={r.status} onChange={(e) => void update(r, { status: e.target.value })} aria-label="Status">
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s.replace('_', ' ')}
                    </option>
                  ))}
                </select>
                <button className="btn-ghost btn-sm" onClick={() => setOpen(open === r.id ? null : r.id)}>
                  {open === r.id ? 'Hide' : 'Details'}
                </button>
              </div>
            </div>
            {open === r.id && (
              <div className="mt-3 grid gap-4 lg:grid-cols-2">
                <div>
                  <div className="label">How to submit</div>
                  <p className="text-sm text-slate-700">{r.instructions}</p>
                  {r.tracking_url && (
                    <div className="mt-3 flex items-center gap-2 text-xs">
                      <span className="text-slate-500">Tracking link to use:</span>
                      <code>{r.tracking_url}</code>
                      <CopyButton text={r.tracking_url} label="" />
                    </div>
                  )}
                  <label className="label mt-3">Notes</label>
                  <textarea className="input min-h-16 text-sm" defaultValue={r.notes ?? ''} onBlur={(e) => e.target.value !== (r.notes ?? '') && void update(r, { notes: e.target.value })} placeholder="Contact, submission date, outcome…" />
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <div className="label">Suggested message</div>
                    <CopyButton text={r.suggested_message} />
                  </div>
                  <pre className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 font-sans text-sm">{r.suggested_message}</pre>
                </div>
              </div>
            )}
          </div>
        ))}
        {rows.length === 0 && <div className="px-5 py-6 text-sm text-slate-500">Nothing in this view.</div>}
      </div>
    </div>
  );
}
