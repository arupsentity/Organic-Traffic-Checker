import { useState } from 'react';
import { Download } from 'lucide-react';
import { api, download, fmt } from '../lib/api';
import { useApi } from '../lib/hooks';
import { Badge, CopyButton, ErrorBox, Notice, PageHeader, Spinner, statusTone } from '../components/ui';
import { CampaignSelect, NoCampaigns, useCampaignSelection } from '../components/shared';

interface Idea {
  id: number;
  title: string;
  intent: string;
  format: string;
  supporting_topics: string[];
  headings: string[];
  faqs: string[];
  internal_links: { url: string; anchor: string; note: string }[];
  priority: string;
  priority_score: number;
  status: string;
  page_url: string;
  page_title: string | null;
}

export default function Ideas() {
  const sel = useCampaignSelection();
  if (sel.loading) return <Spinner />;
  if (!sel.campaigns.length) return <NoCampaigns />;
  return (
    <div>
      <PageHeader
        title="Content Generator"
        description="New content ideas based on your existing pages: search intent, supporting topics, suggested headings, FAQs, internal links and publication priority. Nothing is published without approval."
        actions={
          <>
            <CampaignSelect campaigns={sel.campaigns} value={sel.campaignId} onChange={sel.setCampaignId} />
            {sel.campaignId && (
              <button className="btn-secondary" onClick={() => download(`/campaigns/${sel.campaignId}/export/ideas.csv`)}>
                <Download className="h-4 w-4" /> CSV
              </button>
            )}
          </>
        }
      />
      {sel.campaignId && <IdeaList campaignId={sel.campaignId} />}
    </div>
  );
}

function brief(i: Idea): string {
  return [
    `# ${i.title}`,
    `Format: ${i.format}`,
    `Search intent: ${i.intent}`,
    `Supporting topics: ${i.supporting_topics.join(', ')}`,
    '',
    '## Suggested outline',
    ...i.headings.map((h) => `- ${h}`),
    '',
    '## FAQs to answer',
    ...i.faqs.map((f) => `- ${f}`),
    '',
    '## Internal links',
    ...i.internal_links.map((l) => `- "${l.anchor}" → ${l.url} (${l.note})`),
  ].join('\n');
}

function IdeaList({ campaignId }: { campaignId: number }) {
  const { data, error, loading, setData } = useApi<Idea[]>(`/campaigns/${campaignId}/ideas`);
  const [status, setStatus] = useState('active');
  if (loading && !data) return <Spinner />;
  const rows = (data ?? []).filter((i) => (status === 'active' ? i.status !== 'rejected' : status === 'all' || i.status === status));
  const set = async (i: Idea, s: string) => {
    await api(`/ideas/${i.id}`, { method: 'PATCH', json: { status: s } });
    setData((d) => d?.map((x) => (x.id === i.id ? { ...x, status: s } : x)) ?? null);
  };
  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      <Notice>Ideas are generated locally from your own page content. Write the articles yourself (or with your team), fact-check them, and publish on your own website.</Notice>
      <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
        <option value="active">All except rejected</option>
        <option value="proposed">Proposed</option>
        <option value="approved">Approved</option>
        <option value="in_progress">In progress</option>
        <option value="published">Published</option>
        <option value="rejected">Rejected</option>
        <option value="all">All</option>
      </select>
      <div className="grid gap-4 lg:grid-cols-2">
        {rows.map((i) => (
          <article key={i.id} className="card flex flex-col px-5 py-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone={i.priority === 'high' ? 'red' : i.priority === 'medium' ? 'amber' : 'gray'}>
                    {i.priority} priority · {i.priority_score}
                  </Badge>
                  <Badge tone="blue">{i.intent}</Badge>
                  <Badge tone={statusTone(i.status)}>{i.status.replace('_', ' ')}</Badge>
                </div>
                <h3 className="mt-2 font-semibold">{i.title}</h3>
                <div className="text-xs text-slate-500">
                  {i.format} · supports {i.page_title || fmt.path(i.page_url)}
                </div>
              </div>
            </div>
            <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <div className="label">Suggested headings</div>
                <ul className="list-disc pl-4 text-slate-700">
                  {i.headings.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="label">FAQ opportunities</div>
                <ul className="list-disc pl-4 text-slate-700">
                  {i.faqs.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="mt-3 text-sm">
              <div className="label">Supporting topics</div>
              <div className="flex flex-wrap gap-1">
                {i.supporting_topics.map((t) => (
                  <span key={t} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">
                    {t}
                  </span>
                ))}
              </div>
            </div>
            <div className="mt-3 text-sm">
              <div className="label">Internal links to include</div>
              <ul className="space-y-0.5 text-xs text-slate-600">
                {i.internal_links.map((l) => (
                  <li key={l.url}>
                    “{l.anchor}” → {fmt.path(l.url)} <span className="text-slate-400">({l.note})</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
              <CopyButton text={brief(i)} label="Copy brief" />
              {i.status === 'proposed' && (
                <button className="btn-secondary btn-sm" onClick={() => void set(i, 'approved')}>
                  Approve
                </button>
              )}
              {i.status === 'approved' && (
                <button className="btn-secondary btn-sm" onClick={() => void set(i, 'in_progress')}>
                  Start writing
                </button>
              )}
              {['approved', 'in_progress'].includes(i.status) && (
                <button className="btn-secondary btn-sm" onClick={() => void set(i, 'published')}>
                  Mark published
                </button>
              )}
              {i.status !== 'rejected' ? (
                <button className="btn-ghost btn-sm ml-auto" onClick={() => void set(i, 'rejected')}>
                  Reject
                </button>
              ) : (
                <button className="btn-ghost btn-sm ml-auto" onClick={() => void set(i, 'proposed')}>
                  Restore
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
      {rows.length === 0 && <p className="text-sm text-slate-500">No ideas in this view.</p>}
    </div>
  );
}
