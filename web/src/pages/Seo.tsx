import { useState } from 'react';
import { Download } from 'lucide-react';
import { api, download, fmt } from '../lib/api';
import { useApi, useQueryParam } from '../lib/hooks';
import { Badge, Card, CopyButton, ErrorBox, Notice, PageHeader, Spinner, Tabs } from '../components/ui';
import { CampaignSelect, NoCampaigns, useCampaignSelection } from '../components/shared';

interface SeoReport {
  url: string;
  title: string;
  pageType: string;
  primaryKeyword: string;
  keywords: { term: string; inTitle: boolean; inH1: boolean; inMeta: boolean }[];
  searchIntent: { type: string; confidence: number; signals: string[]; secondary: string | null };
  relatedQueries: string[];
  contentGaps: { topic: string; reason: string }[];
  current: { title: string; titleLength: number; meta: string; metaLength: number; h1: string; wordCount: number };
  titleSuggestions: string[];
  metaSuggestions: string[];
  faqs: { q: string; a: string }[];
  structuredData: { existing: string[]; recommended: { type: string; reason: string; jsonLd: string; needsReview: string[] }[] };
  internalLinking: { inbound: number; outbound: number; suggestions: { fromUrl: string; fromTitle: string; anchor: string; similarity: number }[] };
  freshness: { lastUpdated: string | null; ageDays: number | null; status: string; recommendation: string };
  mobile: { score: number; checks: { check: string; pass: boolean; advice: string }[]; note: string };
  performance: { score: number; responseMs: number | null; htmlKb: number; scripts: number; blockingScripts: number; recommendations: string[]; note: string };
  recommendations: { priority: string; area: string; action: string }[];
  score: number;
  dataNotice: string;
  unavailable?: boolean;
  reason?: string;
}

interface Row {
  campaign_page_id: number;
  url: string;
  title: string | null;
  data: SeoReport | null;
  created_at: string | null;
}

interface InternalRec {
  id: number;
  type: string;
  title: string;
  detail: string;
  suggestion: string;
  priority: string;
  status: string;
  page_url: string | null;
  target_url: string | null;
}

export default function Seo() {
  const sel = useCampaignSelection();
  const [tab, setTab] = useQueryParam('tab');
  const current = (tab as 'pages' | 'internal') ?? 'pages';
  if (sel.loading) return <Spinner />;
  if (!sel.campaigns.length) return <NoCampaigns />;
  return (
    <div>
      <PageHeader title="SEO Discovery" description="Search intent, keyword opportunities, content gaps, ready-to-use titles and descriptions, structured data, internal linking, freshness, mobile and performance checks." actions={<CampaignSelect campaigns={sel.campaigns} value={sel.campaignId} onChange={sel.setCampaignId} />} />
      <Tabs
        value={current}
        onChange={(v) => setTab(v)}
        tabs={[
          { id: 'pages', label: 'Page analysis' },
          { id: 'internal', label: 'Internal traffic optimisation' },
        ]}
      />
      {sel.campaignId && current === 'pages' && <PageReports campaignId={sel.campaignId} />}
      {sel.campaignId && current === 'internal' && <InternalRecs campaignId={sel.campaignId} />}
    </div>
  );
}

function PageReports({ campaignId }: { campaignId: number }) {
  const { data, error, loading } = useApi<Row[]>(`/campaigns/${campaignId}/seo`);
  const [active, setActive] = useState(0);
  if (loading && !data) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  if (!data?.length) return null;
  const row = data[Math.min(active, data.length - 1)];
  const r = row.data;
  return (
    <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
      <nav className="space-y-1" aria-label="Pages">
        {data.map((d, i) => (
          <button key={d.campaign_page_id} onClick={() => setActive(i)} className={`w-full rounded-lg border px-3 py-2 text-left transition ${i === active ? 'border-slate-900 bg-white shadow-sm' : 'border-transparent hover:bg-white'}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-medium">{d.title || fmt.path(d.url)}</span>
              {d.data && !d.data.unavailable && <span className={`text-xs font-semibold tabular-nums ${d.data.score >= 75 ? 'text-emerald-700' : d.data.score >= 50 ? 'text-amber-700' : 'text-rose-700'}`}>{d.data.score}</span>}
            </div>
            <div className="truncate text-xs text-slate-500">{fmt.path(d.url)}</div>
          </button>
        ))}
      </nav>
      <div className="min-w-0 space-y-6">
        {!r && <Notice>The analysis for this page is still being prepared.</Notice>}
        {r?.unavailable && <ErrorBox error={`This page could not be analysed: ${r.reason}`} />}
        {r && !r.unavailable && <Report r={r} />}
      </div>
    </div>
  );
}

function Report({ r }: { r: SeoReport }) {
  return (
    <>
      <Notice>{r.dataNotice}</Notice>
      <div className="grid gap-4 sm:grid-cols-4">
        <div className="card px-4 py-3">
          <div className="text-xs text-slate-500">SEO health score</div>
          <div className="text-2xl font-semibold">{r.score}</div>
        </div>
        <div className="card px-4 py-3">
          <div className="text-xs text-slate-500">Search intent</div>
          <div className="text-lg font-semibold capitalize">{r.searchIntent.type}</div>
          <div className="text-xs text-slate-500">{r.searchIntent.confidence}% signal share{r.searchIntent.secondary ? ` · also ${r.searchIntent.secondary}` : ''}</div>
        </div>
        <div className="card px-4 py-3">
          <div className="text-xs text-slate-500">Primary topic</div>
          <div className="truncate text-lg font-semibold">{r.primaryKeyword || '—'}</div>
        </div>
        <div className="card px-4 py-3">
          <div className="text-xs text-slate-500">Content freshness</div>
          <div className="text-lg font-semibold capitalize">{r.freshness.status}</div>
          <div className="text-xs text-slate-500">{r.freshness.lastUpdated ? `updated ${r.freshness.lastUpdated}` : 'no date found'}</div>
        </div>
      </div>

      <Card title="Prioritised recommendations" padded={false}>
        <ul className="divide-y divide-slate-100">
          {r.recommendations.map((x, i) => (
            <li key={i} className="flex items-start gap-3 px-5 py-3 text-sm">
              <Badge tone={x.priority === 'high' ? 'red' : x.priority === 'medium' ? 'amber' : 'gray'}>{x.priority}</Badge>
              <span className="w-32 shrink-0 text-xs font-medium text-slate-500">{x.area}</span>
              <span>{x.action}</span>
            </li>
          ))}
          {r.recommendations.length === 0 && <li className="px-5 py-3 text-sm text-slate-500">No issues — this page is in good shape.</li>}
        </ul>
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Title tag" subtitle={`Current (${r.current.titleLength} chars): ${r.current.title || '— missing —'}`}>
          <ul className="space-y-2">
            {r.titleSuggestions.map((t) => (
              <li key={t} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                <span>
                  {t} <span className="text-xs text-slate-400">({t.length})</span>
                </span>
                <CopyButton text={t} />
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Meta description" subtitle={`Current (${r.current.metaLength} chars): ${r.current.meta || '— missing —'}`}>
          <ul className="space-y-2">
            {r.metaSuggestions.map((t) => (
              <li key={t} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                <span>
                  {t} <span className="text-xs text-slate-400">({t.length})</span>
                </span>
                <CopyButton text={t} />
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Keyword opportunities" subtitle="Extracted from your page content (no search volume data)">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="th px-0">Term</th>
                <th className="th">Title</th>
                <th className="th">H1</th>
                <th className="th">Meta</th>
              </tr>
            </thead>
            <tbody>
              {r.keywords.map((k) => (
                <tr key={k.term}>
                  <td className="py-1">{k.term}</td>
                  {[k.inTitle, k.inH1, k.inMeta].map((v, i) => (
                    <td key={i} className="px-3 py-1 text-xs">
                      {v ? '✓' : <span className="text-slate-300">—</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="Related search queries to target" subtitle="Generated locally from your topic — validate before prioritising">
          <div className="flex flex-wrap gap-2">
            {r.relatedQueries.map((q) => (
              <span key={q} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs">
                {q}
              </span>
            ))}
          </div>
          <div className="mt-4 text-xs text-slate-500">Intent signals: {r.searchIntent.signals.join(', ') || 'none'}</div>
        </Card>
        <Card title="Content gaps">
          <ul className="space-y-2 text-sm">
            {r.contentGaps.map((g) => (
              <li key={g.topic}>
                <span className="font-medium">{g.topic}</span> — <span className="text-slate-600">{g.reason}</span>
              </li>
            ))}
            {r.contentGaps.length === 0 && <li className="text-slate-500">No obvious gaps.</li>}
          </ul>
        </Card>
        <Card title="FAQ opportunities">
          <ul className="space-y-2 text-sm">
            {r.faqs.map((f) => (
              <li key={f.q}>
                <div className="font-medium">{f.q}</div>
                <div className="text-xs text-slate-500">{f.a}</div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card title="Structured data opportunities" subtitle={`Existing on page: ${r.structuredData.existing.join(', ') || 'none'}`}>
        <div className="space-y-4">
          {r.structuredData.recommended.map((s) => (
            <div key={s.type}>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="font-medium">{s.type}</span> <span className="text-sm text-slate-500">— {s.reason}</span>
                </div>
                <CopyButton text={s.jsonLd} />
              </div>
              {s.needsReview.length > 0 && <div className="text-xs text-amber-700">Review before publishing: {s.needsReview.join(', ')}</div>}
              <pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">{s.jsonLd}</pre>
            </div>
          ))}
          {r.structuredData.recommended.length === 0 && <p className="text-sm text-slate-500">No additional structured data recommended.</p>}
        </div>
      </Card>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card title="Internal linking" subtitle={`${r.internalLinking.inbound} pages link here · ${r.internalLinking.outbound} internal links out`}>
          <ul className="space-y-2 text-sm">
            {r.internalLinking.suggestions.map((s) => (
              <li key={s.fromUrl}>
                Link from <span className="font-medium">{s.fromTitle}</span> with anchor “{s.anchor}”
                <div className="truncate text-xs text-slate-500">{s.fromUrl}</div>
              </li>
            ))}
            {r.internalLinking.suggestions.length === 0 && <li className="text-slate-500">No missing links found among related pages.</li>}
          </ul>
        </Card>
        <Card title={`Mobile usability · ${r.mobile.score}/100`} subtitle={r.mobile.note}>
          <ul className="space-y-1.5 text-sm">
            {r.mobile.checks.map((c) => (
              <li key={c.check}>
                <span className={c.pass ? 'text-emerald-700' : 'text-rose-700'}>{c.pass ? '✓' : '✗'}</span> {c.check}
                {!c.pass && <div className="text-xs text-slate-500">{c.advice}</div>}
              </li>
            ))}
          </ul>
        </Card>
        <Card title={`Page performance · ${r.performance.score}/100`} subtitle={r.performance.note}>
          <div className="mb-2 text-xs text-slate-500">
            Response {r.performance.responseMs ?? '—'} ms · HTML {r.performance.htmlKb} KB · {r.performance.scripts} scripts ({r.performance.blockingScripts} blocking)
          </div>
          <ul className="list-disc space-y-1 pl-4 text-sm">
            {r.performance.recommendations.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          <div className="mt-3 text-xs text-slate-500">Freshness: {r.freshness.recommendation}</div>
        </Card>
      </div>
    </>
  );
}

function InternalRecs({ campaignId }: { campaignId: number }) {
  const { data, error, loading, setData } = useApi<InternalRec[]>(`/campaigns/${campaignId}/internal`);
  const [filter, setFilter] = useState('open');
  if (loading && !data) return <Spinner />;
  const rows = (data ?? []).filter((r) => filter === 'all' || r.status === filter);
  const set = async (r: InternalRec, status: string) => {
    await api(`/internal-recs/${r.id}`, { method: 'PATCH', json: { status } });
    setData((d) => d?.map((x) => (x.id === r.id ? { ...x, status } : x)) ?? null);
  };
  const TYPE: Record<string, string> = { orphan_page: 'Orphan page', weak_inbound: 'Weak inbound links', few_outbound: 'Dead end', related_content: 'Related-content section', navigation: 'Navigation', content_cluster: 'Content cluster', broken_link: 'Broken link', cross_link: 'Cross-page link' };
  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <select className="input w-auto" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter">
          <option value="open">Open</option>
          <option value="done">Done</option>
          <option value="dismissed">Dismissed</option>
          <option value="all">All</option>
        </select>
        <button className="btn-secondary btn-sm" onClick={() => download(`/campaigns/${campaignId}/export/internal.csv`)}>
          <Download className="h-3.5 w-3.5" /> Export CSV
        </button>
      </div>
      {rows.map((r) => (
        <div key={r.id} className="card px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <Badge tone={r.priority === 'high' ? 'red' : r.priority === 'medium' ? 'amber' : 'gray'}>{r.priority}</Badge>
              <Badge tone="violet">{TYPE[r.type] ?? r.type}</Badge>
              <span className="text-sm font-semibold">{r.title}</span>
            </div>
            <div className="flex gap-1">
              {r.status !== 'done' && (
                <button className="btn-secondary btn-sm" onClick={() => void set(r, 'done')}>
                  Mark done
                </button>
              )}
              {r.status === 'open' ? (
                <button className="btn-ghost btn-sm" onClick={() => void set(r, 'dismissed')}>
                  Dismiss
                </button>
              ) : (
                <button className="btn-ghost btn-sm" onClick={() => void set(r, 'open')}>
                  Reopen
                </button>
              )}
            </div>
          </div>
          <p className="mt-2 text-sm text-slate-600">{r.detail}</p>
          <p className="mt-1 text-sm">
            <span className="font-medium">Suggestion:</span> {r.suggestion}
          </p>
        </div>
      ))}
      {rows.length === 0 && <p className="text-sm text-slate-500">No recommendations in this view.</p>}
    </div>
  );
}
