import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api, fmt } from '../lib/api';
import { useApi } from '../lib/hooks';
import { Badge, ErrorBox, Pagination, Spinner, statusTone } from './ui';

export interface PageRowLite {
  id: number;
  url: string;
  title: string | null;
  page_type: string;
  status_code: number | null;
  word_count: number;
  inbound_internal: number;
  promotion_score: number;
  promotable: number;
  robots_blocked: number;
  is_custom: number;
  crawled_at: string | null;
  issues: { code: string; severity: string; message: string }[];
}

interface PagesResponse {
  total: number;
  page: number;
  pageSize: number;
  rows: PageRowLite[];
  typeCounts: { page_type: string; c: number }[];
}

const TYPES = ['all', 'homepage', 'landing', 'category', 'blog', 'product', 'other', 'utility'];
const TYPE_LABEL: Record<string, string> = { all: 'All', homepage: 'Homepage', landing: 'Landing pages', category: 'Category pages', blog: 'Blog articles', product: 'Product pages', other: 'Other', utility: 'Utility' };

export function PageSelector({ websiteId, selected, onToggle, refreshKey }: { websiteId: number; selected: Map<number, PageRowLite>; onToggle: (p: PageRowLite, on: boolean) => void; refreshKey?: unknown }) {
  const [type, setType] = useState('all');
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [onlyPromotable, setOnlyPromotable] = useState(false);
  const [page, setPage] = useState(1);
  const [custom, setCustom] = useState('');
  const [customMsg, setCustomMsg] = useState<string | null>(null);
  const [customErr, setCustomErr] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => setPage(1), [type, debounced, onlyPromotable]);
  const qs = new URLSearchParams({ type, page: String(page), pageSize: '25', ...(debounced ? { q: debounced } : {}), ...(onlyPromotable ? { promotable: '1' } : {}) });
  const { data, error, loading, reload } = useApi<PagesResponse>(`/websites/${websiteId}/pages?${qs}`, [refreshKey]);
  const counts = Object.fromEntries((data?.typeCounts ?? []).map((t) => [t.page_type, t.c]));
  const total = Object.values(counts).reduce((a: number, b) => a + (b as number), 0);

  async function addCustom() {
    setCustomErr(null);
    setCustomMsg(null);
    const urls = custom.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    if (!urls.length) return;
    try {
      const r = await api<{ accepted: { url: string; pageId: number }[]; rejected: { url: string; reason: string }[] }>(`/websites/${websiteId}/custom-pages`, { method: 'POST', json: { urls } });
      for (const a of r.accepted) onToggle({ id: a.pageId, url: a.url, title: null, page_type: 'other', status_code: null, word_count: 0, inbound_internal: 0, promotion_score: 0, promotable: 0, robots_blocked: 0, is_custom: 1, crawled_at: null, issues: [] }, true);
      if (r.rejected.length) setCustomErr(r.rejected.map((x) => `${x.url}: ${x.reason}`).join('; '));
      if (r.accepted.length) setCustomMsg(`Added ${r.accepted.length} custom URL(s); they are being fetched now.`);
      setCustom('');
      void reload();
    } catch (e) {
      setCustomErr((e as Error).message);
    }
  }

  return (
    <div>
      <div className="mb-3 flex gap-1 overflow-x-auto">
        {TYPES.filter((t) => t === 'all' || counts[t]).map((t) => (
          <button key={t} onClick={() => setType(t)} className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${type === t ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
            {TYPE_LABEL[t]} <span className="opacity-70">{t === 'all' ? total : counts[t]}</span>
          </button>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <input className="input max-w-xs" placeholder="Search URL or title…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search pages" />
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={onlyPromotable} onChange={(e) => setOnlyPromotable(e.target.checked)} /> Suitable for promotion only
        </label>
      </div>
      <ErrorBox error={error} />
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full min-w-[640px]">
          <thead className="bg-slate-50">
            <tr>
              <th className="th w-10"></th>
              <th className="th">Page</th>
              <th className="th">Type</th>
              <th className="th text-right">Words</th>
              <th className="th text-right">Links in</th>
              <th className="th">Promotion fit</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && !data && (
              <tr>
                <td className="td" colSpan={6}>
                  <Spinner />
                </td>
              </tr>
            )}
            {data?.rows.map((p) => {
              const on = selected.has(p.id);
              const blocked = p.robots_blocked === 1 || (p.status_code ?? 0) >= 400;
              return (
                <tr key={p.id} className={`${on ? 'bg-emerald-50/50' : ''} ${blocked ? 'opacity-60' : 'cursor-pointer hover:bg-slate-50'}`} onClick={() => !blocked && onToggle(p, !on)}>
                  <td className="td">
                    <input type="checkbox" checked={on} disabled={blocked} onChange={(e) => onToggle(p, e.target.checked)} onClick={(e) => e.stopPropagation()} aria-label={`Select ${p.url}`} />
                  </td>
                  <td className="td max-w-md">
                    <div className="truncate font-medium text-slate-900">{p.title || (p.crawled_at ? '(no title)' : 'Not crawled yet')}</div>
                    <div className="truncate text-xs text-slate-500">{fmt.path(p.url)}</div>
                  </td>
                  <td className="td">
                    <Badge>{p.page_type}</Badge> {p.is_custom ? <Badge tone="violet">custom</Badge> : null}
                  </td>
                  <td className="td text-right tabular-nums">{p.word_count}</td>
                  <td className="td text-right tabular-nums">{p.inbound_internal}</td>
                  <td className="td">
                    {p.robots_blocked ? (
                      <Badge tone="gray">blocked by robots.txt</Badge>
                    ) : (p.status_code ?? 0) >= 400 ? (
                      <Badge tone="red">HTTP {p.status_code}</Badge>
                    ) : !p.crawled_at ? (
                      <Badge tone="blue">pending</Badge>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className={`tabular-nums text-xs font-semibold ${p.promotion_score >= 70 ? 'text-emerald-700' : p.promotion_score >= 50 ? 'text-slate-800' : 'text-slate-400'}`}>{p.promotion_score}</span>
                        {p.promotable ? <Badge tone="green">good fit</Badge> : null}
                        {p.issues.filter((i) => i.severity !== 'info').length > 0 && <Badge tone={statusTone(p.issues.some((i) => i.severity === 'critical') ? 'critical' : 'warning')}>{p.issues.filter((i) => i.severity !== 'info').length} issues</Badge>}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
            {data && data.rows.length === 0 && (
              <tr>
                <td className="td text-slate-500" colSpan={6}>
                  No pages match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <div className="min-w-64 flex-1">
          <label className="label" htmlFor="custom-url">
            Add custom URLs on this website
          </label>
          <input id="custom-url" className="input" placeholder="https://example.com/landing-page (separate several with spaces)" value={custom} onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void addCustom())} />
        </div>
        <button className="btn-secondary" onClick={() => void addCustom()} type="button">
          <Plus className="h-4 w-4" /> Add URL
        </button>
      </div>
      {customMsg && <p className="mt-2 text-xs text-emerald-700">{customMsg}</p>}
      {customErr && (
        <div className="mt-2">
          <ErrorBox error={customErr} />
        </div>
      )}
    </div>
  );
}
