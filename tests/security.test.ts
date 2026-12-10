import dns from 'node:dns';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildCidrMatcher, isPrivateIp, normalizeDomain, safeFetch, UnsafeTargetError, type FetchOptions } from '../server/security/net.js';
import { toCsv } from '../server/analytics/report.js';
import { makeHarness, type Harness } from './helpers.js';

const STRICT = { allowPrivateTargets: false };
const LOCAL = { allowPrivateTargets: true };
const opts = (policy = STRICT, extra: Partial<FetchOptions> = {}): FetchOptions => ({ policy, timeoutMs: 1000, maxBytes: 1000, userAgent: 'test', ...extra });

describe('domain validation', () => {
  it('normalises ordinary input', () => {
    expect(normalizeDomain('Example.COM/', STRICT).origin).toBe('https://example.com');
    expect(normalizeDomain('http://www.example.co.uk/path?q=1', STRICT)).toMatchObject({ hostname: 'www.example.co.uk', protocol: 'http:' });
  });

  it.each([
    ['', 'empty'],
    ['not a domain', 'spaces'],
    ['localhost', 'localhost'],
    ['printer.local', 'mDNS'],
    ['metadata.internal', 'internal'],
    ['127.0.0.1', 'loopback IP'],
    ['10.0.0.5', 'private IP'],
    ['169.254.169.254', 'cloud metadata IP'],
    ['[::1]', 'IPv6 loopback'],
    ['ftp://example.com', 'non-http scheme'],
    ['file:///etc/passwd', 'file scheme'],
    ['https://user:pass@example.com', 'credentials'],
    ['example.com:22', 'non-web port'],
    ['exa_mple.com', 'invalid characters'],
    ['x'.repeat(400) + '.com', 'too long'],
  ])('rejects %s (%s)', (input) => {
    expect(() => normalizeDomain(input, STRICT)).toThrow(UnsafeTargetError);
  });

  it('allows local targets only when explicitly enabled for testing', () => {
    expect(normalizeDomain('localhost:4100', LOCAL).origin).toBe('https://localhost:4100');
  });
});

describe('private address detection', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1', 'garbage'])('%s is blocked', (ip) => {
    expect(isPrivateIp(ip)).toBe(true);
  });
  it.each(['93.184.216.34', '8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('%s is public', (ip) => {
    expect(isPrivateIp(ip)).toBe(false);
  });
});

describe('SSRF-safe fetch', () => {
  let server: http.Server;
  let base: string;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/to-file') return res.writeHead(302, { Location: 'file:///etc/passwd' }).end();
      if (req.url === '/to-creds') return res.writeHead(302, { Location: 'http://user:pw@example.com/' }).end();
      if (req.url === '/loop') return res.writeHead(302, { Location: '/loop' }).end();
      if (req.url === '/big') return res.end('x'.repeat(50_000));
      if (req.url === '/slow') return setTimeout(() => res.end('late'), 3000);
      res.end('ok');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://localhost:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  afterEach(() => vi.restoreAllMocks());

  it('refuses loopback and private targets by default', async () => {
    await expect(safeFetch(`${base}/`, opts())).rejects.toThrow(UnsafeTargetError);
    await expect(safeFetch('http://127.0.0.1/', opts())).rejects.toThrow(UnsafeTargetError);
    await expect(safeFetch('http://10.0.0.1/', opts())).rejects.toThrow(UnsafeTargetError);
  });

  it('blocks a public-looking hostname that resolves to a private address at connect time (DNS rebinding)', async () => {
    const real = dns.lookup;
    vi.spyOn(dns, 'lookup').mockImplementation(((host: string, o: unknown, cb: (...a: unknown[]) => void) => {
      if (host === 'rebind.example.com') return cb(null, [{ address: '127.0.0.1', family: 4 }]);
      return (real as unknown as (...a: unknown[]) => void)(host, o, cb);
    }) as unknown as typeof dns.lookup);
    await expect(safeFetch('http://rebind.example.com/', opts())).rejects.toThrow(/private or reserved/);
  });

  it('re-validates every redirect hop', async () => {
    await expect(safeFetch(`${base}/to-file`, opts(LOCAL))).rejects.toThrow(UnsafeTargetError);
    await expect(safeFetch(`${base}/to-creds`, opts(LOCAL))).rejects.toThrow(UnsafeTargetError);
    await expect(safeFetch(`${base}/loop`, opts(LOCAL))).rejects.toThrow(/Too many redirects/);
  });

  it('enforces the maximum response size and timeouts', async () => {
    const big = await safeFetch(`${base}/big`, opts(LOCAL));
    expect(big.truncated).toBe(true);
    expect(big.bytes).toBeLessThanOrEqual(1000);
    await expect(safeFetch(`${base}/slow`, opts(LOCAL, { timeoutMs: 300 }))).rejects.toThrow(/timed out/);
  });
});

describe('admin deployment boundary', () => {
  let h: Harness;
  afterEach(async () => h?.close());

  it('matches CIDR lists including IPv4-mapped IPv6', () => {
    const m = buildCidrMatcher(['127.0.0.0/8', '10.0.0.0/8', '::1/128']);
    expect(m('127.0.0.1')).toBe(true);
    expect(m('::ffff:10.2.3.4')).toBe(true);
    expect(m('::1')).toBe(true);
    expect(m('8.8.8.8')).toBe(false);
  });

  it('rejects admin requests from outside ADMIN_ALLOWED_CIDRS but keeps public tracking endpoints open', async () => {
    h = makeHarness({ ADMIN_ALLOWED_CIDRS: '203.0.113.0/24' }, { worker: false });
    expect((await request(h.app).get('/api/websites')).status).toBe(403);
    expect((await request(h.app).get('/')).status).toBe(403);
    // A spoofed X-Forwarded-For is ignored unless TRUST_PROXY is configured.
    expect((await request(h.app).get('/api/websites').set('X-Forwarded-For', '203.0.113.9')).status).toBe(403);
    expect((await request(h.app).get('/health')).status).toBe(200);
    expect((await request(h.app).get('/t/ote.js')).status).toBe(200);
  });

  it('honours X-Forwarded-For only from a trusted proxy hop', async () => {
    h = makeHarness({ ADMIN_ALLOWED_CIDRS: '203.0.113.0/24', TRUST_PROXY: '1' }, { worker: false });
    expect((await request(h.app).get('/api/websites').set('X-Forwarded-For', '203.0.113.9')).status).toBe(200);
    expect((await request(h.app).get('/api/websites').set('X-Forwarded-For', '8.8.8.8')).status).toBe(403);
  });

  it('refuses to add private or invalid targets through the API when private targets are disabled', async () => {
    h = makeHarness({ ALLOW_PRIVATE_TARGETS: 'false' }, { worker: false });
    for (const domain of ['localhost', '127.0.0.1', '192.168.0.10', 'bad domain', 'file:///etc/passwd']) {
      const res = await request(h.app).post('/api/websites').send({ domain });
      expect(res.status, domain).toBe(400);
    }
    expect((h.db.prepare('SELECT COUNT(*) c FROM websites').get() as { c: number }).c).toBe(0);
  });

  it('sends security headers', async () => {
    h = makeHarness({}, { worker: false });
    const res = await request(h.app).get('/api/websites');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('CSV export', () => {
  it('neutralises spreadsheet formula injection and quotes fields', () => {
    const csv = toCsv([{ a: '=HYPERLINK("http://evil")', b: '+1', c: 'plain, "quoted"', d: '@SUM(A1)' }]);
    const line = csv.split(/\r?\n/)[1];
    expect(line).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(line).toContain(`'+1`);
    expect(line).toContain(`"plain, ""quoted"""`);
    expect(line).toContain(`'@SUM(A1)`);
  });
});

describe('admin password for publicly hosted instances', () => {
  let h: Harness;
  afterEach(async () => h?.close());
  const auth = (pw: string) => 'Basic ' + Buffer.from(`admin:${pw}`).toString('base64');

  it('requires the password from outside the allowed networks and keeps public endpoints open', async () => {
    h = makeHarness({ ADMIN_ALLOWED_CIDRS: 'none', ADMIN_PASSWORD: 'correct-horse-battery' }, { worker: false });
    const noAuth = await request(h.app).get('/api/websites');
    expect(noAuth.status).toBe(401);
    expect(noAuth.headers['www-authenticate']).toMatch(/^Basic/);
    expect((await request(h.app).get('/api/websites').set('Authorization', auth('wrong'))).status).toBe(401);
    expect((await request(h.app).get('/api/websites').set('Authorization', auth('correct-horse-battery'))).status).toBe(200);
    expect((await request(h.app).get('/health')).status).toBe(200);
    expect((await request(h.app).get('/t/ote.js')).status).toBe(200);
  });

  it('locks out an address after repeated wrong passwords', async () => {
    h = makeHarness({ ADMIN_ALLOWED_CIDRS: 'none', ADMIN_PASSWORD: 'correct-horse-battery' }, { worker: false });
    for (let i = 0; i < 10; i++) await request(h.app).get('/api/websites').set('Authorization', auth('nope'));
    expect((await request(h.app).get('/api/websites').set('Authorization', auth('correct-horse-battery'))).status).toBe(429);
  });
});
