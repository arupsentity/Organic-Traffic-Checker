import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import type { LookupFunction } from 'node:net';

/** Ranges that must never be reached by the crawler (SSRF protection). */
const BLOCKED = new net.BlockList();
for (const [addr, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) BLOCKED.addSubnet(addr, prefix, 'ipv4');
for (const [addr, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) BLOCKED.addSubnet(addr, prefix, 'ipv6');

export function isPrivateIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return BLOCKED.check(ip, 'ipv4');
  if (family === 6) {
    const lower = ip.toLowerCase();
    // IPv4-mapped / IPv4-compatible forms are checked against the IPv4 rules.
    const dotted = lower.match(/^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/);
    if (dotted) return BLOCKED.check(dotted[1], 'ipv4');
    const hex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex) {
      const a = parseInt(hex[1], 16);
      const b = parseInt(hex[2], 16);
      return BLOCKED.check(`${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`, 'ipv4');
    }
    // Note: BlockList also matches IPv4 rules against IPv4-mapped IPv6, so do not add ::ffff:0:0/96
    // here — it would make every IPv4 address look private.
    return BLOCKED.check(ip, 'ipv6');
  }
  return true; // not an IP => treat as unsafe
}

export class UnsafeTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeTargetError';
  }
}

export interface NetPolicy {
  allowPrivateTargets: boolean;
}

const HOSTNAME_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;

/**
 * Normalise user input ("Example.com/", "https://www.example.com/path") into a hostname.
 * Throws a descriptive error for anything that is not a valid public domain.
 */
export function normalizeDomain(input: string, policy: NetPolicy): { hostname: string; origin: string; protocol: 'http:' | 'https:'; port: string } {
  const raw = String(input ?? '').trim();
  if (!raw) throw new UnsafeTargetError('Please enter a domain, e.g. example.com');
  if (raw.length > 300) throw new UnsafeTargetError('Domain is too long');
  if (/\s/.test(raw)) throw new UnsafeTargetError('Domain must not contain spaces');
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new UnsafeTargetError('That does not look like a valid domain');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UnsafeTargetError('Only http and https websites are supported');
  if (url.username || url.password) throw new UnsafeTargetError('URLs with credentials are not allowed');
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  const bare = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(bare)) {
    if (!policy.allowPrivateTargets) throw new UnsafeTargetError('Please enter a domain name rather than an IP address');
  } else if (!HOSTNAME_RE.test(hostname)) {
    if (!(policy.allowPrivateTargets && /^[a-z0-9-]+$/.test(hostname))) {
      throw new UnsafeTargetError('That does not look like a valid public domain (example: example.com)');
    }
  }
  if (!policy.allowPrivateTargets && (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal'))) {
    throw new UnsafeTargetError('Local and internal hostnames cannot be crawled');
  }
  const port = url.port;
  if (port && !policy.allowPrivateTargets && !['80', '443', '8080', '8443'].includes(port)) {
    throw new UnsafeTargetError('Only standard web ports (80, 443, 8080, 8443) are allowed');
  }
  const protocol = url.protocol as 'http:' | 'https:';
  return { hostname, origin: `${protocol}//${url.host.toLowerCase()}`, protocol, port };
}

/** Validate an absolute URL before fetching it (protocol, port, hostname). */
export function assertSafeUrl(rawUrl: string, policy: NetPolicy): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new UnsafeTargetError(`Invalid URL: ${rawUrl}`);
  }
  normalizeDomain(url.href, policy);
  return url;
}

function safeLookup(policy: NetPolicy): LookupFunction {
  return ((hostname: string, options: dns.LookupOptions, callback: (...args: unknown[]) => void) => {
    dns.lookup(hostname, { ...options, all: true, verbatim: true }, (err, addresses) => {
      if (err) return callback(err);
      const list = (addresses as dns.LookupAddress[]) ?? [];
      if (list.length === 0) return callback(new UnsafeTargetError(`Could not resolve ${hostname}`));
      if (!policy.allowPrivateTargets) {
        const bad = list.find((a) => isPrivateIp(a.address));
        if (bad) return callback(new UnsafeTargetError(`${hostname} resolves to a private or reserved address (${bad.address}); refusing to connect`));
      }
      if (options && (options as { all?: boolean }).all) return callback(null, list);
      callback(null, list[0].address, list[0].family);
    });
  }) as LookupFunction;
}

/** Resolve a hostname and confirm that every address is public. */
export async function checkDns(hostname: string, policy: NetPolicy): Promise<string[]> {
  if (net.isIP(hostname)) {
    if (!policy.allowPrivateTargets && isPrivateIp(hostname)) throw new UnsafeTargetError('Private address blocked');
    return [hostname];
  }
  let addrs: dns.LookupAddress[];
  try {
    addrs = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new UnsafeTargetError(`The domain ${hostname} could not be resolved (DNS lookup failed)`);
  }
  if (!policy.allowPrivateTargets) {
    const bad = addrs.find((a) => isPrivateIp(a.address));
    if (bad) throw new UnsafeTargetError(`${hostname} resolves to a private or reserved address; it cannot be crawled`);
  }
  return addrs.map((a) => a.address);
}

export interface FetchOptions {
  policy: NetPolicy;
  timeoutMs: number;
  maxBytes: number;
  userAgent: string;
  method?: 'GET' | 'HEAD';
  maxRedirects?: number;
  accept?: string;
  /** Called for each redirect hop; return false to stop following (e.g. off-site). */
  allowRedirect?: (to: URL) => boolean;
}

export interface FetchResult {
  url: string;
  finalUrl: string;
  status: number;
  headers: Record<string, string>;
  body: string;
  bytes: number;
  truncated: boolean;
  ms: number;
  redirects: string[];
}

function singleRequest(url: URL, opts: FetchOptions): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer; truncated: boolean }> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(
      url,
      {
        method: opts.method ?? 'GET',
        lookup: safeLookup(opts.policy),
        headers: {
          'User-Agent': opts.userAgent,
          Accept: opts.accept ?? 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5',
          'Accept-Encoding': 'gzip, deflate, br',
        },
        timeout: opts.timeoutMs,
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let truncated = false;
        let stream: NodeJS.ReadableStream = res;
        const enc = String(res.headers['content-encoding'] ?? '').toLowerCase();
        if (enc === 'gzip' || enc === 'x-gzip') stream = res.pipe(zlib.createGunzip());
        else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
        const finish = () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks), truncated });
        stream.on('data', (c: Buffer) => {
          if (truncated) return;
          size += c.length;
          if (size > opts.maxBytes) {
            truncated = true;
            chunks.push(c.subarray(0, Math.max(0, c.length - (size - opts.maxBytes))));
            res.destroy();
            finish();
            return;
          }
          chunks.push(c);
        });
        stream.on('end', () => !truncated && finish());
        stream.on('error', (e) => (truncated ? undefined : reject(e)));
        res.on('error', (e) => (truncated ? undefined : reject(e)));
      },
    );
    const hardTimer = setTimeout(() => req.destroy(new Error(`Request timed out after ${opts.timeoutMs}ms`)), opts.timeoutMs + 1000);
    req.on('timeout', () => req.destroy(new Error(`Request timed out after ${opts.timeoutMs}ms`)));
    req.on('error', (e) => {
      clearTimeout(hardTimer);
      reject(e);
    });
    req.on('close', () => clearTimeout(hardTimer));
    req.end();
  });
}

/**
 * SSRF-safe HTTP fetch:
 *  - only http/https, standard ports
 *  - DNS is validated at connect time (custom lookup) so rebinding cannot bypass checks
 *  - every redirect destination is re-validated
 *  - timeouts and a maximum response size are enforced
 */
export async function safeFetch(rawUrl: string, opts: FetchOptions): Promise<FetchResult> {
  const started = Date.now();
  const redirects: string[] = [];
  let url = assertSafeUrl(rawUrl, opts.policy);
  const max = opts.maxRedirects ?? 5;
  for (let hop = 0; ; hop++) {
    const res = await singleRequest(url, opts);
    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      if (hop >= max) throw new Error(`Too many redirects (>${max})`);
      const next = new URL(String(res.headers.location), url);
      assertSafeUrl(next.href, opts.policy);
      if (opts.allowRedirect && !opts.allowRedirect(next)) {
        return {
          url: rawUrl,
          finalUrl: next.href,
          status: res.status,
          headers: flattenHeaders(res.headers),
          body: '',
          bytes: 0,
          truncated: false,
          ms: Date.now() - started,
          redirects: [...redirects, next.href],
        };
      }
      redirects.push(next.href);
      url = next;
      continue;
    }
    const headers = flattenHeaders(res.headers);
    const charset = /charset=([\w-]+)/i.exec(headers['content-type'] ?? '')?.[1]?.toLowerCase();
    let body: string;
    try {
      body = new TextDecoder(charset && charset !== 'utf8' ? charset : 'utf-8', { fatal: false }).decode(res.body);
    } catch {
      body = res.body.toString('utf8');
    }
    return { url: rawUrl, finalUrl: url.href, status: res.status, headers, body, bytes: res.body.length, truncated: res.truncated, ms: Date.now() - started, redirects };
  }
}

function flattenHeaders(h: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) if (v !== undefined) out[k] = Array.isArray(v) ? v.join(', ') : String(v);
  return out;
}

/** CIDR matcher for the admin deployment boundary. */
export function buildCidrMatcher(cidrs: string[]): (ip: string) => boolean {
  const list = new net.BlockList();
  let any = false;
  for (const c of cidrs) {
    if (c === '*' || c === '0.0.0.0/0') {
      any = true;
      continue;
    }
    const [addr, bits] = c.split('/');
    const fam = net.isIP(addr);
    if (!fam) continue;
    const prefix = bits === undefined ? (fam === 4 ? 32 : 128) : Number(bits);
    list.addSubnet(addr, prefix, fam === 4 ? 'ipv4' : 'ipv6');
  }
  return (ip: string) => {
    if (any) return true;
    if (!ip) return false;
    const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    const addr = mapped ? mapped[1] : ip;
    const fam = net.isIP(addr);
    if (!fam) return false;
    return list.check(addr, fam === 4 ? 'ipv4' : 'ipv6');
  };
}
