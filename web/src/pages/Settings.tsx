import { useEffect, useState } from 'react';
import { api, fmt } from '../lib/api';
import { useApi } from '../lib/hooks';
import { Badge, Card, ErrorBox, Field, Notice, PageHeader, Spinner, statusTone } from '../components/ui';

interface SettingsData {
  settings: { crawlMaxPages: number; crawlConcurrency: number; crawlDelayMs: number; crawlCacheHours: number; analyticsRetentionDays: number; defaultCountry: string; defaultLanguage: string; brandName: string };
  deployment: { publicBaseUrl: string; adminAllowedCidrs: string[]; trustProxy: number; allowPrivateTargets: boolean; requestTimeoutMs: number; maxResponseBytes: number; userAgent: string; dataDir: string; backupIntervalHours: number; backupKeep: number };
}

export default function Settings() {
  const { data, error, reload } = useApi<SettingsData>('/settings');
  const { data: backups, reload: reloadBackups } = useApi<{ name: string; bytes: number; createdAt: string }[]>('/backups');
  const { data: errors } = useApi<{ id: number; ts: string; level: string; source: string; message: string }[]>('/errors');
  const { data: jobs } = useApi<{ id: number; type: string; status: string; message: string | null; error: string | null; created_at: string }[]>('/jobs');
  const [form, setForm] = useState<SettingsData['settings'] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (data) setForm(data.settings);
  }, [data]);
  if (error) return <ErrorBox error={error} />;
  if (!data || !form) return <Spinner />;
  const d = data.deployment;
  const num = (k: keyof SettingsData['settings']) => ({ value: String(form[k]), onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: Number(e.target.value) }), type: 'number', className: 'input' });

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Crawl limits, data retention, backups and the deployment boundary." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Crawler & analysis">
          <form
            className="grid gap-4 sm:grid-cols-2"
            onSubmit={async (e) => {
              e.preventDefault();
              setErr(null);
              setMsg(null);
              try {
                await api('/settings', { method: 'PUT', json: form });
                setMsg('Settings saved.');
                void reload();
              } catch (e2) {
                setErr((e2 as Error).message);
              }
            }}
          >
            <Field label="Max pages per crawl" hint="1–10,000">
              <input {...num('crawlMaxPages')} min={1} max={10000} />
            </Field>
            <Field label="Concurrent requests" hint="1–8 (1 when robots.txt sets Crawl-delay)">
              <input {...num('crawlConcurrency')} min={1} max={8} />
            </Field>
            <Field label="Delay between requests (ms)" hint="robots.txt Crawl-delay overrides if larger">
              <input {...num('crawlDelayMs')} min={0} max={10000} />
            </Field>
            <Field label="Crawl cache (hours)" hint="Re-use a recent crawl instead of crawling again">
              <input {...num('crawlCacheHours')} min={0} max={720} />
            </Field>
            <Field label="Analytics retention (days)">
              <input {...num('analyticsRetentionDays')} min={30} max={3650} />
            </Field>
            <div className="sm:col-span-2">
              <button className="btn-primary">Save settings</button>
              {msg && <span className="ml-3 text-sm text-emerald-700">{msg}</span>}
              <div className="mt-2">
                <ErrorBox error={err} />
              </div>
            </div>
          </form>
        </Card>
        <Card title="Deployment boundary & security" subtitle="Set through environment variables (see README)">
          <dl className="grid grid-cols-[180px_1fr] gap-y-2 text-sm">
            <dt className="text-slate-500">Admin access allowed from</dt>
            <dd className="font-mono text-xs">{d.adminAllowedCidrs.join(', ')}</dd>
            <dt className="text-slate-500">Public base URL</dt>
            <dd className="font-mono text-xs">{d.publicBaseUrl}</dd>
            <dt className="text-slate-500">Trusted proxy hops</dt>
            <dd>{d.trustProxy}</dd>
            <dt className="text-slate-500">Private network targets</dt>
            <dd>{d.allowPrivateTargets ? <Badge tone="red">allowed (testing only)</Badge> : <Badge tone="green">blocked (SSRF protection)</Badge>}</dd>
            <dt className="text-slate-500">Request timeout</dt>
            <dd>{d.requestTimeoutMs} ms</dd>
            <dt className="text-slate-500">Max response size</dt>
            <dd>{(d.maxResponseBytes / 1024 / 1024).toFixed(1)} MB</dd>
            <dt className="text-slate-500">Crawler user agent</dt>
            <dd className="font-mono text-xs">{d.userAgent}</dd>
            <dt className="text-slate-500">Data directory</dt>
            <dd className="font-mono text-xs">{d.dataDir}</dd>
          </dl>
          <div className="mt-4">
            <Notice>Only /t/* (tracking snippet & event collection), /r/* (tracking links) and /health are public. Everything else is restricted to ADMIN_ALLOWED_CIDRS.</Notice>
          </div>
        </Card>
        <Card
          title="Database backups"
          subtitle={`Automatic every ${d.backupIntervalHours}h · keeping ${d.backupKeep}`}
          actions={
            <button
              className="btn-secondary btn-sm"
              onClick={async () => {
                await api('/backups', { method: 'POST' });
                void reloadBackups();
              }}
            >
              Back up now
            </button>
          }
          padded={false}
        >
          <table className="w-full">
            <tbody className="divide-y divide-slate-100">
              {backups?.map((b) => (
                <tr key={b.name}>
                  <td className="td font-mono text-xs">{b.name}</td>
                  <td className="td text-right text-xs">{(b.bytes / 1024).toFixed(0)} KB</td>
                  <td className="td text-right text-xs">{fmt.date(b.createdAt)}</td>
                </tr>
              ))}
              {backups?.length === 0 && (
                <tr>
                  <td className="td text-sm text-slate-500">No backups yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </Card>
        <Card title="Recent background jobs" padded={false}>
          <div className="max-h-72 overflow-auto">
            <table className="w-full">
              <tbody className="divide-y divide-slate-100">
                {jobs?.map((j) => (
                  <tr key={j.id}>
                    <td className="td text-xs">#{j.id}</td>
                    <td className="td text-xs">{j.type}</td>
                    <td className="td">
                      <Badge tone={statusTone(j.status)}>{j.status}</Badge>
                    </td>
                    <td className="td max-w-xs truncate text-xs text-slate-500">{j.error ?? j.message}</td>
                    <td className="td text-right text-xs">{fmt.date(j.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card title="Error log" className="lg:col-span-2" padded={false}>
          <div className="max-h-72 overflow-auto">
            <table className="w-full">
              <tbody className="divide-y divide-slate-100">
                {errors?.map((e) => (
                  <tr key={e.id}>
                    <td className="td whitespace-nowrap text-xs">{fmt.date(e.ts)}</td>
                    <td className="td">
                      <Badge tone={e.level === 'error' ? 'red' : 'amber'}>{e.level}</Badge>
                    </td>
                    <td className="td text-xs">{e.source}</td>
                    <td className="td text-xs">{e.message}</td>
                  </tr>
                ))}
                {errors?.length === 0 && (
                  <tr>
                    <td className="td text-sm text-slate-500">No errors logged.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}
