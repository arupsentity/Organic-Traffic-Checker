import { useMemo, useState } from 'react';
import { Download, ExternalLink } from 'lucide-react';
import { api, download, fmt } from '../lib/api';
import { useApi, useQueryParam } from '../lib/hooks';
import { Badge, CopyButton, ErrorBox, Notice, PageHeader, Spinner, Tabs, statusTone } from '../components/ui';
import { CampaignSelect, NoCampaigns, useCampaignSelection } from '../components/shared';

interface Asset {
  id: number;
  module: 'social' | 'distribution';
  channel: string;
  kind: string;
  title: string;
  body: string;
  creative_direction: string | null;
  destination_url: string;
  tracking_url: string;
  char_limit: number | null;
  status: string;
  posted_url: string | null;
  page_url: string;
  page_title: string | null;
  clicks: number;
  visits: number;
}

const CHANNEL_LABEL: Record<string, string> = {
  linkedin: 'LinkedIn',
  facebook: 'Facebook',
  instagram: 'Instagram',
  reddit: 'Reddit',
  pinterest: 'Pinterest',
  x: 'X',
  community: 'Communities',
  short_video: 'Short-form video',
  forum: 'Forums',
  newsletter: 'Newsletter',
  article: 'Article summary',
  qa: 'Q&A answers',
  share: 'Shareable descriptions',
};

const SHARE_URL: Record<string, (url: string, text: string) => string> = {
  linkedin: (u) => `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(u)}`,
  facebook: (u) => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(u)}`,
  x: (_u, t) => `https://x.com/intent/post?text=${encodeURIComponent(t)}`,
  reddit: (u, t) => `https://www.reddit.com/submit?url=${encodeURIComponent(u)}&title=${encodeURIComponent(t.split('\n')[0].slice(0, 290))}`,
  pinterest: (u, t) => `https://www.pinterest.com/pin/create/button/?url=${encodeURIComponent(u)}&description=${encodeURIComponent(t.slice(0, 480))}`,
};

export default function Distribution() {
  const sel = useCampaignSelection();
  const [mod, setMod] = useQueryParam('module');
  const module = (mod as 'social' | 'distribution') ?? 'social';
  if (sel.loading) return <Spinner />;
  if (!sel.campaigns.length) return <NoCampaigns />;
  return (
    <div>
      <PageHeader
        title="Content Distribution"
        description="Platform-specific drafts with destination URLs and UTM tracking links. Copy, edit and share manually — nothing is posted automatically."
        actions={
          <>
            <CampaignSelect campaigns={sel.campaigns} value={sel.campaignId} onChange={sel.setCampaignId} />
            {sel.campaignId && (
              <button className="btn-secondary" onClick={() => download(`/campaigns/${sel.campaignId}/export/assets.csv`)}>
                <Download className="h-4 w-4" /> CSV
              </button>
            )}
          </>
        }
      />
      <Tabs
        value={module}
        onChange={(v) => setMod(v)}
        tabs={[
          { id: 'social', label: 'Social workspace' },
          { id: 'distribution', label: 'Community, Q&A, newsletter & more' },
        ]}
      />
      {sel.campaignId && <AssetList campaignId={sel.campaignId} module={module} />}
    </div>
  );
}

function AssetList({ campaignId, module }: { campaignId: number; module: 'social' | 'distribution' }) {
  const { data, error, loading, setData } = useApi<Asset[]>(`/campaigns/${campaignId}/assets?module=${module}`);
  const [channel, setChannel] = useState<string>('all');
  const [status, setStatus] = useState<string>('all');
  const channels = useMemo(() => [...new Set((data ?? []).map((a) => a.channel))], [data]);
  if (loading && !data) return <Spinner />;
  const rows = (data ?? []).filter((a) => (channel === 'all' || a.channel === channel) && (status === 'all' || a.status === status));
  const update = (a: Asset) => setData((d) => d?.map((x) => (x.id === a.id ? { ...x, ...a } : x)) ?? null);
  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      <Notice>Follow each platform’s rules, disclose your affiliation, use your genuine account and never automate posting or create extra accounts. Mark items as posted to keep your distribution log accurate.</Notice>
      <div className="flex flex-wrap gap-2">
        <button className={`rounded-full px-3 py-1 text-xs font-medium ${channel === 'all' ? 'bg-slate-900 text-white' : 'bg-slate-100'}`} onClick={() => setChannel('all')}>
          All channels
        </button>
        {channels.map((c) => (
          <button key={c} className={`rounded-full px-3 py-1 text-xs font-medium ${channel === c ? 'bg-slate-900 text-white' : 'bg-slate-100'}`} onClick={() => setChannel(c)}>
            {CHANNEL_LABEL[c] ?? c}
          </button>
        ))}
        <select className="input ml-auto w-auto py-1 text-xs" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status filter">
          <option value="all">All statuses</option>
          <option value="draft">Draft</option>
          <option value="approved">Approved</option>
          <option value="posted">Posted</option>
          <option value="rejected">Rejected</option>
        </select>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {rows.map((a) => (
          <AssetCard key={a.id} a={a} onChange={update} />
        ))}
      </div>
      {rows.length === 0 && <p className="text-sm text-slate-500">No items in this view.</p>}
    </div>
  );
}

function AssetCard({ a, onChange }: { a: Asset; onChange: (a: Asset) => void }) {
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(a.body);
  const [postedUrl, setPostedUrl] = useState(a.posted_url ?? '');
  const [err, setErr] = useState<string | null>(null);
  const over = a.char_limit && a.channel !== 'x' ? body.length > a.char_limit : false;
  const save = async (patch: Record<string, unknown>) => {
    setErr(null);
    try {
      const r = await api<Asset>(`/assets/${a.id}`, { method: 'PATCH', json: patch });
      onChange({ ...a, ...r });
      setEditing(false);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const share = SHARE_URL[a.channel];
  return (
    <article className="card flex flex-col">
      <header className="flex items-start justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Badge tone="blue">{CHANNEL_LABEL[a.channel] ?? a.channel}</Badge>
            <span className="text-xs text-slate-500">{a.kind}</span>
          </div>
          <div className="mt-1 truncate text-sm font-medium">{a.title}</div>
          <div className="truncate text-xs text-slate-500">For: {a.page_title || fmt.path(a.page_url)}</div>
        </div>
        <Badge tone={statusTone(a.status)}>{a.status}</Badge>
      </header>
      <div className="flex-1 px-4 py-3">
        {editing ? (
          <textarea className="input min-h-48 font-mono text-xs" value={body} onChange={(e) => setBody(e.target.value)} aria-label="Edit draft" />
        ) : (
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap font-sans text-sm text-slate-800">{a.body}</pre>
        )}
        {a.char_limit && (
          <div className={`mt-1 text-xs ${over ? 'text-rose-600' : 'text-slate-400'}`}>
            {body.length.toLocaleString()} / {a.char_limit.toLocaleString()} characters{a.channel === 'x' ? ' (links count as 23 on X)' : ''}
          </div>
        )}
        {a.creative_direction && (
          <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <span className="font-semibold">Creative direction: </span>
            {a.creative_direction}
          </div>
        )}
        <div className="mt-3 space-y-1 text-xs">
          <div className="flex items-center gap-2">
            <span className="w-24 shrink-0 text-slate-500">Tracking link</span>
            <code className="truncate">{a.tracking_url}</code>
            <CopyButton text={a.tracking_url} label="" />
          </div>
          <div className="flex items-center gap-2">
            <span className="w-24 shrink-0 text-slate-500">Direct UTM URL</span>
            <code className="truncate">{a.destination_url}</code>
            <CopyButton text={a.destination_url} label="" />
          </div>
          <div className="text-slate-500">
            Measured: {a.clicks} link click(s) · {a.visits} visit(s)
          </div>
        </div>
        {err && (
          <div className="mt-2">
            <ErrorBox error={err} />
          </div>
        )}
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-4 py-3">
        {editing ? (
          <>
            <button className="btn-primary btn-sm" onClick={() => void save({ body })}>
              Save draft
            </button>
            <button className="btn-ghost btn-sm" onClick={() => (setEditing(false), setBody(a.body))}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <CopyButton text={a.body} label="Copy text" />
            <button className="btn-secondary btn-sm" onClick={() => setEditing(true)}>
              Edit
            </button>
            {a.status === 'draft' && (
              <button className="btn-secondary btn-sm" onClick={() => void save({ status: 'approved' })}>
                Approve
              </button>
            )}
            {share && (
              <a className="btn-secondary btn-sm" href={share(a.tracking_url, a.body)} target="_blank" rel="noopener noreferrer">
                Open share dialog <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {a.status !== 'posted' ? (
              <details className="relative">
                <summary className="btn-secondary btn-sm cursor-pointer list-none">Mark as posted</summary>
                <div className="absolute bottom-9 left-0 z-10 w-72 rounded-lg border border-slate-200 bg-white p-3 shadow-lg">
                  <label className="label">Link to the published post (optional)</label>
                  <input className="input" value={postedUrl} onChange={(e) => setPostedUrl(e.target.value)} placeholder="https://…" />
                  <button className="btn-primary btn-sm mt-2" onClick={() => void save({ status: 'posted', postedUrl: postedUrl || null })}>
                    Confirm posted
                  </button>
                </div>
              </details>
            ) : (
              a.posted_url && (
                <a className="text-xs text-sky-700 underline" href={a.posted_url} target="_blank" rel="noopener noreferrer">
                  View post
                </a>
              )
            )}
            {a.status !== 'rejected' && a.status !== 'posted' && (
              <button className="btn-ghost btn-sm ml-auto" onClick={() => void save({ status: 'rejected' })}>
                Reject
              </button>
            )}
          </>
        )}
      </footer>
    </article>
  );
}
