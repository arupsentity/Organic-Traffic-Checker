import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api, fmt } from '../lib/api';
import { useApi, useJobs, useJobWatcher, type Job } from '../lib/hooks';
import { Badge, Card, Empty, ErrorBox, PageHeader, Spinner, statusTone } from '../components/ui';
import { JobProgress } from '../components/shared';

export interface WebsiteListItem {
  id: number;
  domain: string;
  base_url: string;
  status: string;
  error: string | null;
  pages_discovered: number;
  last_crawl_at: string | null;
  tracking_last_seen_at: string | null;
  campaigns: number;
  stats: { pages: number; ok: number; errors: number; blocked: number; promotable: number };
  latestCrawlJob: Job | null;
}

export default function Websites() {
  const { data, error, loading, reload } = useApi<WebsiteListItem[]>('/websites');
  const jobs = useJobs();
  useJobWatcher(jobs, jobs.filter((j) => j.type === 'crawl').map((j) => j.id), () => void reload());
  const [domain, setDomain] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await api('/websites', { method: 'POST', json: { domain } });
      setDomain('');
      await reload();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader title="Websites" description="Websites discovered by the crawler. Crawls respect robots.txt, use rate limits and only fetch publicly accessible pages." />
      <form onSubmit={add} className="mb-6 flex max-w-xl gap-2">
        <input className="input" placeholder="Add a website, e.g. example.com" value={domain} onChange={(e) => setDomain(e.target.value)} aria-label="Domain" />
        <button className="btn-primary" disabled={busy || !domain.trim()}>
          <Plus className="h-4 w-4" /> Add & crawl
        </button>
      </form>
      <div className="mb-4">
        <ErrorBox error={err ?? error} />
      </div>
      {loading && !data && <Spinner />}
      {data && data.length === 0 && <Empty title="No websites yet">Add a domain above or start from the Overview screen.</Empty>}
      <div className="grid gap-4 md:grid-cols-2">
        {data?.map((w) => {
          const job = jobs.find((j) => j.website_id === w.id && j.type === 'crawl');
          return (
            <Card key={w.id} title={<Link to={`/websites/${w.id}`} className="hover:underline">{w.domain}</Link>} subtitle={w.base_url} actions={<Badge tone={statusTone(w.status)}>{w.status}</Badge>}>
              <div className="grid grid-cols-4 gap-3 text-center">
                {[
                  ['Pages', w.stats.pages],
                  ['OK', w.stats.ok],
                  ['Errors', w.stats.errors],
                  ['Good fit', w.stats.promotable],
                ].map(([l, v]) => (
                  <div key={l as string}>
                    <div className="text-lg font-semibold tabular-nums">{fmt.n(v as number)}</div>
                    <div className="text-xs text-slate-500">{l}</div>
                  </div>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>
                  Last crawl {fmt.date(w.last_crawl_at)} · {w.campaigns} campaign(s) · tracking{' '}
                  {w.tracking_last_seen_at ? <Badge tone="green">receiving data</Badge> : <Badge tone="amber">not installed</Badge>}
                </span>
                <Link className="btn-secondary btn-sm" to={`/websites/${w.id}`}>
                  Open
                </Link>
              </div>
              {w.error && (
                <div className="mt-3">
                  <ErrorBox error={w.error} />
                </div>
              )}
              {job && (
                <div className="mt-3">
                  <JobProgress job={job} compact />
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
