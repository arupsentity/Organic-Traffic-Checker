import { Fragment, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, RefreshCw, Trash2 } from 'lucide-react';
import { api, fmt } from '../lib/api';
import { useApi, useJobs, useJobWatcher } from '../lib/hooks';
import { Badge, Card, CopyButton, ErrorBox, Notice, PageHeader, Pagination, Spinner, Stat, Tabs, statusTone } from '../components/ui';
import { JobProgress } from '../components/shared';
import type { WebsiteListItem } from './Websites';
import type { PageRowLite } from '../components/PageSelector';

interface WebsiteDetailData extends WebsiteListItem {
  site_key: string;
  snippet: string;
  robots_found: number;
  sitemap_url_count: number;
  sitemap_urls: { url: string; status: number | null; type: string; urls: number; error?: string }[];
  tracking_first_seen_at: string | null;
}

interface Audit {
  issueCounts: { code: string; severity: string; count: number; example: string }[];
  brokenLinks: { from_url: string; to_url: string; anchor: string; status_code: number | null; check_error: string | null; is_internal: number }[];
  duplicateTitles: { value: string; urls: string[] }[];
  duplicateMetas: { value: string; urls: string[] }[];
  robotsFound: boolean;
  sitemapUrlCount: number;
}

type Tab = 'audit' | 'pages' | 'tracking' | 'robots';

export default function WebsiteDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: w, error, reload } = useApi<WebsiteDetailData>(`/websites/${id}`);
  const { data: audit, reload: reloadAudit } = useApi<Audit>(`/websites/${id}/audit`);
  const jobs = useJobs();
  const job = jobs.find((j) => j.website_id === Number(id) && j.type === 'crawl');
  useJobWatcher(jobs, [job?.id], () => {
    void reload();
    void reloadAudit();
  });
  const [tab, setTab] = useState<Tab>('audit');
  const [err, setErr] = useState<string | null>(null);

  if (error) return <ErrorBox error={error} />;
  if (!w) return <Spinner />;

  return (
    <div>
      <PageHeader
        title={w.domain}
        description={
          <>
            {w.base_url} · <Badge tone={statusTone(w.status)}>{w.status}</Badge> · last crawl {fmt.date(w.last_crawl_at)}
          </>
        }
        actions={
          <>
            <Link className="btn-primary" to="/">
              New campaign
            </Link>
            <button
              className="btn-secondary"
              disabled={Boolean(job)}
              onClick={async () => {
                setErr(null);
                try {
                  await api(`/websites/${id}/crawl`, { method: 'POST', json: { force: true } });
                  void reload();
                } catch (e) {
                  setErr((e as Error).message);
                }
              }}
            >
              <RefreshCw className="h-4 w-4" /> Re-crawl
            </button>
            <button
              className="btn-ghost"
              onClick={async () => {
                if (!confirm(`Delete ${w.domain} and all its pages, campaigns and analytics data?`)) return;
                await api(`/websites/${id}`, { method: 'DELETE' });
                navigate('/websites');
              }}
            >
              <Trash2 className="h-4 w-4" /> Delete
            </button>
          </>
        }
      />
      <div className="mb-4 space-y-2">
        <ErrorBox error={err ?? w.error} />
        <JobProgress job={job} />
      </div>
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="URLs discovered" value={fmt.n(w.stats.pages)} />
        <Stat label="Crawled OK" value={fmt.n(w.stats.ok)} />
        <Stat label="Errors / broken" value={fmt.n(w.stats.errors)} />
        <Stat label="Blocked by robots.txt" value={fmt.n(w.stats.blocked)} />
        <Stat label="Suitable for promotion" value={fmt.n(w.stats.promotable)} />
      </div>
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'audit', label: 'Site audit', count: audit?.issueCounts.reduce((a, b) => a + b.count, 0) },
          { id: 'pages', label: 'Pages', count: w.stats.pages },
          { id: 'tracking', label: 'Analytics installation' },
          { id: 'robots', label: 'robots.txt & sitemaps' },
        ]}
      />
      {tab === 'audit' && audit && <AuditView audit={audit} />}
      {tab === 'pages' && <PagesTable websiteId={w.id} />}
      {tab === 'tracking' && <TrackingInstall w={w} onCheck={() => void reload()} />}
      {tab === 'robots' && <RobotsView w={w} />}
    </div>
  );
}

const ISSUE_LABEL: Record<string, string> = {
  missing_title: 'Missing title',
  title_too_long: 'Title too long',
  title_too_short: 'Title too short',
  duplicate_title: 'Duplicate title',
  missing_meta_description: 'Missing meta description',
  meta_too_long: 'Meta description too long',
  meta_too_short: 'Meta description too short',
  duplicate_meta_description: 'Duplicate meta description',
  missing_h1: 'Missing H1',
  multiple_h1: 'Multiple H1s',
  thin_content: 'Insufficient content',
  no_viewport: 'Not mobile-friendly (no viewport)',
  noindex: 'Noindex',
  canonical_elsewhere: 'Canonical points elsewhere',
  images_missing_alt: 'Images missing alt text',
  broken_links: 'Contains broken links',
  orphan_page: 'Orphan page',
  weak_internal_linking: 'Weak internal linking',
  few_outgoing_links: 'Few outgoing links',
  slow_response: 'Slow server response',
  large_html: 'Large HTML',
  render_blocking_scripts: 'Render-blocking scripts',
  http_error: 'Broken page (HTTP error)',
  fetch_error: 'Fetch error',
  robots_blocked: 'Blocked by robots.txt',
};

function AuditView({ audit }: { audit: Audit }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Issues by type" padded={false}>
        <table className="w-full">
          <tbody className="divide-y divide-slate-100">
            {audit.issueCounts.map((i) => (
              <tr key={i.code}>
                <td className="td">
                  <Badge tone={i.severity === 'critical' ? 'red' : i.severity === 'warning' ? 'amber' : 'gray'}>{i.severity}</Badge>
                </td>
                <td className="td font-medium">{ISSUE_LABEL[i.code] ?? i.code}</td>
                <td className="td text-right tabular-nums">{i.count}</td>
                <td className="td max-w-48 truncate text-xs text-slate-500">e.g. {fmt.path(i.example)}</td>
              </tr>
            ))}
            {audit.issueCounts.length === 0 && (
              <tr>
                <td className="td text-slate-500">No issues found.</td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
      <Card title={`Broken links (${audit.brokenLinks.length})`} padded={false}>
        <div className="max-h-96 overflow-auto">
          <table className="w-full">
            <thead className="sticky top-0 bg-slate-50">
              <tr>
                <th className="th">On page</th>
                <th className="th">Link</th>
                <th className="th">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {audit.brokenLinks.map((b, i) => (
                <tr key={i}>
                  <td className="td max-w-40 truncate text-xs">{fmt.path(b.from_url)}</td>
                  <td className="td max-w-56 truncate text-xs">
                    {b.anchor && <span className="font-medium">“{b.anchor}” → </span>}
                    {b.is_internal ? fmt.path(b.to_url) : b.to_url}
                  </td>
                  <td className="td text-xs">
                    <Badge tone="red">{b.status_code ?? b.check_error?.slice(0, 40)}</Badge>
                  </td>
                </tr>
              ))}
              {audit.brokenLinks.length === 0 && (
                <tr>
                  <td className="td text-slate-500" colSpan={3}>
                    No broken links detected.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title={`Duplicate titles (${audit.duplicateTitles.length})`}>
        <DupList items={audit.duplicateTitles} />
      </Card>
      <Card title={`Duplicate meta descriptions (${audit.duplicateMetas.length})`}>
        <DupList items={audit.duplicateMetas} />
      </Card>
    </div>
  );
}

function DupList({ items }: { items: { value: string; urls: string[] }[] }) {
  if (!items.length) return <p className="text-sm text-slate-500">None found.</p>;
  return (
    <ul className="space-y-3">
      {items.map((d) => (
        <li key={d.value} className="text-sm">
          <div className="font-medium">“{d.value}”</div>
          <ul className="mt-1 text-xs text-slate-500">
            {d.urls.map((u) => (
              <li key={u}>{fmt.path(u)}</li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

function PagesTable({ websiteId }: { websiteId: number }) {
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState('score');
  const [open, setOpen] = useState<number | null>(null);
  const { data } = useApi<{ total: number; page: number; pageSize: number; rows: PageRowLite[] }>(`/websites/${websiteId}/pages?page=${page}&pageSize=50&sort=${sort}`);
  return (
    <Card
      padded={false}
      title="All discovered pages"
      actions={
        <select className="input w-auto" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
          <option value="score">Sort: promotion fit</option>
          <option value="issues">Sort: most issues</option>
          <option value="words">Sort: word count</option>
          <option value="inbound">Sort: internal links in</option>
          <option value="url">Sort: URL</option>
        </select>
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px]">
          <thead className="bg-slate-50">
            <tr>
              <th className="th">Page</th>
              <th className="th">Type</th>
              <th className="th">Status</th>
              <th className="th text-right">Words</th>
              <th className="th text-right">Links in</th>
              <th className="th text-right">Score</th>
              <th className="th">Issues</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data?.rows.map((p) => (
              <Fragment key={p.id}>
                <tr className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(open === p.id ? null : p.id)}>
                  <td className="td max-w-sm">
                    <div className="truncate font-medium">{p.title || '—'}</div>
                    <div className="truncate text-xs text-slate-500">{fmt.path(p.url)}</div>
                  </td>
                  <td className="td">
                    <Badge>{p.page_type}</Badge>
                  </td>
                  <td className="td text-xs">{p.robots_blocked ? 'robots' : (p.status_code ?? '—')}</td>
                  <td className="td text-right tabular-nums">{p.word_count}</td>
                  <td className="td text-right tabular-nums">{p.inbound_internal}</td>
                  <td className="td text-right tabular-nums">{p.promotion_score}</td>
                  <td className="td text-xs">{p.issues.length}</td>
                </tr>
                {open === p.id && (
                  <tr>
                    <td colSpan={7} className="bg-slate-50 px-4 py-3">
                      <ul className="space-y-1 text-xs">
                        {p.issues.map((i) => (
                          <li key={i.code}>
                            <Badge tone={i.severity === 'critical' ? 'red' : i.severity === 'warning' ? 'amber' : 'gray'}>{i.severity}</Badge> {i.message}
                          </li>
                        ))}
                        {p.issues.length === 0 && <li>No issues.</li>}
                      </ul>
                      <a className="mt-2 inline-block text-xs text-sky-700 underline" href={p.url} target="_blank" rel="noopener noreferrer">
                        Open page ↗
                      </a>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {data && (
        <div className="px-4">
          <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </div>
      )}
    </Card>
  );
}

function TrackingInstall({ w, onCheck }: { w: WebsiteDetailData; onCheck: () => void }) {
  const withNoConsent = w.snippet.replace('></script>', ' data-consent="not-required"></script>');
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2" title="Install the first-party analytics snippet" subtitle="Paste this into the <head> of every page on your website.">
        <div className="relative">
          <pre className="overflow-x-auto rounded-lg bg-slate-900 p-4 text-xs text-slate-100">{w.snippet}</pre>
          <CopyButton text={w.snippet} className="absolute right-2 top-2" />
        </div>
        <div className="mt-4 space-y-2 text-sm text-slate-600">
          <p>
            <strong>Privacy defaults:</strong> no cookies; visitors are counted with an anonymous hash that rotates daily and the IP address is never stored. Do Not Track and Global Privacy Control are honoured.
          </p>
          <p>
            <strong>Returning visitors:</strong> to identify returning visitors, the script can store a random ID in localStorage — only after consent. Call <code className="rounded bg-slate-100 px-1">ote.consent(true)</code> from your consent banner when the visitor accepts analytics (and <code className="rounded bg-slate-100 px-1">ote.consent(false)</code> to withdraw).
          </p>
          <p>
            If your legal basis does not require consent for first-party analytics in your jurisdiction, you may use:
            <code className="mt-1 block overflow-x-auto rounded bg-slate-100 p-2 text-xs">{withNoConsent}</code>
          </p>
          <p>
            <strong>Custom engagement events:</strong> <code className="rounded bg-slate-100 px-1">ote.track('signup', {'{'} plan: 'free' {'}'})</code>
          </p>
        </div>
      </Card>
      <Card title="Installation status">
        {w.tracking_last_seen_at ? (
          <div className="flex items-start gap-2 text-sm">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            <div>
              <div className="font-medium">Receiving data</div>
              <div className="text-xs text-slate-500">First event {fmt.date(w.tracking_first_seen_at)} · last {fmt.date(w.tracking_last_seen_at)}</div>
            </div>
          </div>
        ) : (
          <p className="text-sm text-slate-600">No pageviews received yet. After installing the snippet, open your website in a normal browser and press “Check again”.</p>
        )}
        <button className="btn-secondary mt-4" onClick={onCheck}>
          Check again
        </button>
        <div className="mt-4">
          <Notice>Events are accepted only for pages on {w.domain} (and its subdomains). Bots, monitors and headless browsers are recorded as excluded automated traffic, never as visitors.</Notice>
        </div>
      </Card>
    </div>
  );
}

function RobotsView({ w }: { w: WebsiteDetailData }) {
  const { data } = useApi<{ robots_txt: string | null; robots_found: number }>(`/websites/${w.id}/robots`);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="robots.txt" subtitle={w.robots_found ? 'Found and respected during crawling' : 'Not found — no crawl restrictions declared'}>
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs">{data?.robots_txt || '(empty)'}</pre>
      </Card>
      <Card title="Sitemap files" subtitle={`${w.sitemap_url_count} URLs listed in sitemaps`} padded={false}>
        <table className="w-full">
          <tbody className="divide-y divide-slate-100">
            {w.sitemap_urls.map((s) => (
              <tr key={s.url}>
                <td className="td max-w-xs truncate text-xs">{s.url}</td>
                <td className="td">
                  <Badge tone={s.type === 'invalid' ? 'red' : s.type === 'index' ? 'violet' : 'green'}>{s.type === 'index' ? 'sitemap index' : s.type}</Badge>
                </td>
                <td className="td text-right text-xs tabular-nums">{s.error ?? `${s.urls} entries`}</td>
              </tr>
            ))}
            {w.sitemap_urls.length === 0 && (
              <tr>
                <td className="td text-sm text-slate-500">No sitemap found at /sitemap.xml, /sitemap_index.xml or in robots.txt.</td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
