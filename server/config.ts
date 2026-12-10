import fs from 'node:fs';
import path from 'node:path';

function bool(v: string | undefined, d: boolean): boolean {
  if (v === undefined || v === '') return d;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}
function int(v: string | undefined, d: number): number {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) ? n : d;
}
function list(v: string | undefined, d: string[]): string[] {
  if (!v) return d;
  return v.split(',').map((s) => s.trim()).filter(Boolean);
}

export interface AppConfig {
  port: number;
  host: string;
  dataDir: string;
  dbPath: string;
  /** CIDR ranges allowed to reach the admin UI and /api. Tracking endpoints stay public. */
  adminAllowedCidrs: string[];
  /** Optional shared admin password (HTTP Basic). Needed when the admin UI is reachable from the internet. */
  adminPassword: string;
  /** Number of reverse-proxy hops to trust for X-Forwarded-For (0 = none). */
  trustProxy: number;
  /** Public base URL used in tracking snippets and tracking links (e.g. https://ote.example.com). */
  publicBaseUrl: string;
  /** Allow crawling hosts that resolve to private / loopback addresses. Only for local testing. */
  allowPrivateTargets: boolean;
  crawlMaxPages: number;
  crawlConcurrency: number;
  crawlDelayMs: number;
  requestTimeoutMs: number;
  maxResponseBytes: number;
  crawlCacheHours: number;
  userAgent: string;
  backupIntervalHours: number;
  backupKeep: number;
  /** Run the job worker as a forked child process (true) or in-process (false, used by tests). */
  forkWorker: boolean;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}

/** Load a `.env` file from the working directory, if present. Real environment variables win. */
export function loadDotEnv(file = '.env'): void {
  if (!fs.existsSync(file)) return;
  const before = { ...process.env };
  process.loadEnvFile(file);
  for (const [k, v] of Object.entries(before)) process.env[k] = v;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const dataDir = path.resolve(env.DATA_DIR ?? './data');
  const port = int(env.PORT, 8080);
  return {
    port,
    host: env.HOST ?? '0.0.0.0',
    dataDir,
    dbPath: env.DB_PATH ? path.resolve(env.DB_PATH) : path.join(dataDir, 'ote.sqlite'),
    adminPassword: env.ADMIN_PASSWORD ?? '',
    adminAllowedCidrs: (env.ADMIN_ALLOWED_CIDRS ?? '').trim().toLowerCase() === 'none' ? [] : list(env.ADMIN_ALLOWED_CIDRS, [
      '127.0.0.0/8',
      '::1/128',
      '10.0.0.0/8',
      '172.16.0.0/12',
      '192.168.0.0/16',
      'fc00::/7',
    ]),
    trustProxy: int(env.TRUST_PROXY, 0),
    // Hosting platforms announce the service's public URL; use it when PUBLIC_BASE_URL is not set.
    publicBaseUrl: (
      env.PUBLIC_BASE_URL ||
      env.RENDER_EXTERNAL_URL ||
      (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : '') ||
      (env.FLY_APP_NAME ? `https://${env.FLY_APP_NAME}.fly.dev` : '') ||
      `http://localhost:${port}`
    ).replace(/\/+$/, ''),
    allowPrivateTargets: bool(env.ALLOW_PRIVATE_TARGETS, false),
    crawlMaxPages: int(env.CRAWL_MAX_PAGES, 500),
    crawlConcurrency: Math.max(1, Math.min(8, int(env.CRAWL_CONCURRENCY, 2))),
    crawlDelayMs: int(env.CRAWL_DELAY_MS, 500),
    requestTimeoutMs: int(env.REQUEST_TIMEOUT_MS, 15000),
    maxResponseBytes: int(env.MAX_RESPONSE_BYTES, 5 * 1024 * 1024),
    crawlCacheHours: int(env.CRAWL_CACHE_HOURS, 24),
    userAgent:
      env.CRAWLER_USER_AGENT ??
      'OrganicTrafficEngineBot/1.0 (+self-hosted site audit; respects robots.txt)',
    backupIntervalHours: int(env.BACKUP_INTERVAL_HOURS, 24),
    backupKeep: int(env.BACKUP_KEEP, 7),
    forkWorker: bool(env.FORK_WORKER, true),
    logLevel: (env.LOG_LEVEL as AppConfig['logLevel']) ?? 'info',
  };
}
