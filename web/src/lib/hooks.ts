import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from './api';

export function useApi<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const id = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(path);
      if (id === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (id === seq.current) setError((e as Error).message);
    } finally {
      if (id === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}

export interface Job {
  id: number;
  type: string;
  website_id: number | null;
  campaign_id: number | null;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  progress: number;
  message: string | null;
  error: string | null;
  result: unknown;
}

/** Live job status over Server-Sent Events (falls back to polling). */
export function useJobs(): Job[] {
  const [jobs, setJobs] = useState<Job[]>([]);
  useEffect(() => {
    let es: EventSource | null = null;
    let poll: number | null = null;
    const startPolling = () => {
      if (poll) return;
      poll = window.setInterval(() => api<Job[]>('/jobs?status=active').then(setJobs).catch(() => undefined), 2000);
    };
    try {
      es = new EventSource('/api/jobs/stream');
      es.addEventListener('jobs', (e) => setJobs(JSON.parse((e as MessageEvent).data)));
      es.onerror = () => {
        es?.close();
        startPolling();
      };
    } catch {
      startPolling();
    }
    return () => {
      es?.close();
      if (poll) clearInterval(poll);
    };
  }, []);
  return jobs;
}

/** Calls `onDone` once when a watched job finishes (even if it finished before it was first observed). */
export function useJobWatcher(jobs: Job[], ids: (number | null | undefined)[], onDone: () => void) {
  const handled = useRef(new Set<number>());
  useEffect(() => {
    for (const id of ids) {
      if (!id || handled.current.has(id)) continue;
      const j = jobs.find((x) => x.id === id);
      if (j && ['done', 'failed', 'cancelled'].includes(j.status)) {
        handled.current.add(id);
        onDone();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs, ids.join(',')]);
}

export function useQueryParam(name: string): [string | null, (v: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const set = (v: string | null) => {
    const next = new URLSearchParams(params);
    if (v === null) next.delete(name);
    else next.set(name, v);
    setParams(next, { replace: true });
  };
  return [params.get(name), set];
}
