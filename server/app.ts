import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import compression from 'compression';
import { ZodError } from 'zod';
import type { AppConfig } from './config.js';
import type { DB } from './db.js';
import { log } from './lib/logger.js';
import { buildCidrMatcher } from './security/net.js';
import { collectSchema, processCollect, recordLinkClick } from './analytics/collect.js';
import { TRACKER_JS } from './analytics/snippet.js';
import { websitesRouter, pagesRouter } from './routes/websites.js';
import { campaignsRouter, itemsRouter } from './routes/campaigns.js';
import { analyticsRouter } from './routes/analytics.js';
import { systemRouter } from './routes/system.js';
import { HttpError } from './routes/util.js';

export interface AppDeps {
  db: DB;
  config: AppConfig;
  notifyWorker: () => void;
  webDir?: string;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Simple fixed-window limiter for expensive admin actions (e.g. starting crawls). */
function rateLimit(max: number, windowMs: number) {
  const hits = new Map<string, { start: number; n: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip ?? 'unknown';
    const now = Date.now();
    const h = hits.get(key);
    if (!h || now - h.start > windowMs) hits.set(key, { start: now, n: 1 });
    else if (++h.n > max) {
      res.status(429).json({ error: 'Too many requests — please wait a moment.' });
      return;
    }
    next();
  };
}

export function createApp(deps: AppDeps): express.Express {
  const { db, config } = deps;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy > 0 ? config.trustProxy : false);
  const isAdminIp = buildCidrMatcher(config.adminAllowedCidrs);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          fontSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          upgradeInsecureRequests: null,
        },
      },
      crossOriginEmbedderPolicy: false,
      strictTransportSecurity: config.publicBaseUrl.startsWith('https://'),
    }),
  );
  app.use(compression({ filter: (req, res) => !req.path.endsWith('/stream') && compression.filter(req, res) }));

  // ---------- Public endpoints (tracking snippet, event collection, tracking links, health) ----------
  const publicCors = (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    next();
  };

  app.get('/health', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ ok: true });
  });

  app.get('/t/ote.js', publicCors, (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(TRACKER_JS);
  });

  app.options('/t/collect', publicCors, (_req, res) => {
    res.status(204).end();
  });
  app.post('/t/collect', publicCors, express.text({ type: '*/*', limit: '16kb' }), (req, res) => {
    let payload: unknown;
    try {
      payload = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    } catch {
      res.status(400).json({ error: 'invalid json' });
      return;
    }
    const parsed = collectSchema.safeParse(payload);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid payload' });
      return;
    }
    const countryHeader =
      config.trustProxy > 0
        ? ((req.headers['cf-ipcountry'] ?? req.headers['x-country-code'] ?? req.headers['cloudfront-viewer-country'] ?? req.headers['x-vercel-ip-country']) as string | undefined) ?? null
        : null;
    const out = processCollect(db, parsed.data, { ip: req.ip ?? '', userAgent: req.headers['user-agent'], countryHeader }, { allowLocalHosts: config.allowPrivateTargets });
    if (out.status === 'rejected') {
      res.status(out.reason === 'unknown site key' ? 404 : 422).json({ error: out.reason });
      return;
    }
    res.status(202).json({ status: out.status });
  });

  app.get('/r/:code', (req, res) => {
    const code = String(req.params.code).slice(0, 20);
    const out = recordLinkClick(db, code, {
      ip: req.ip ?? '',
      userAgent: req.headers['user-agent'],
      countryHeader: config.trustProxy > 0 ? ((req.headers['cf-ipcountry'] as string | undefined) ?? null) : null,
      referrer: (req.headers.referer as string | undefined) ?? null,
    });
    if (!out) {
      res.status(404).type('html').send('<!doctype html><title>Link not found</title><p>This tracking link does not exist.</p>');
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex');
    res.redirect(302, out.destination);
  });

  // ---------- Admin boundary ----------
  // Allowed: clients inside ADMIN_ALLOWED_CIDRS, or (when ADMIN_PASSWORD is set) anyone presenting it via
  // HTTP Basic auth. There are no user accounts; the password only protects a publicly hosted instance.
  const pwHash = config.adminPassword ? crypto.createHash('sha256').update(config.adminPassword).digest() : null;
  const failures = new Map<string, { n: number; until: number }>();
  const passwordOk = (req: Request): boolean => {
    if (!pwHash) return false;
    const m = /^Basic\s+(.+)$/i.exec(req.headers.authorization ?? '');
    if (!m) return false;
    const decoded = Buffer.from(m[1], 'base64').toString('utf8');
    const pw = decoded.slice(decoded.indexOf(':') + 1);
    return crypto.timingSafeEqual(crypto.createHash('sha256').update(pw).digest(), pwHash);
  };
  app.use((req, res, next) => {
    if (isAdminIp(req.ip ?? '')) return next();
    if (pwHash) {
      const key = req.ip ?? 'unknown';
      const f = failures.get(key);
      if (f && f.until > Date.now() && f.n >= 10) {
        res.status(429).type('text').send('Too many failed attempts. Try again in 15 minutes.');
        return;
      }
      if (passwordOk(req)) {
        failures.delete(key);
        return next();
      }
      if (req.headers.authorization) {
        const cur = f && f.until > Date.now() ? f : { n: 0, until: Date.now() + 15 * 60_000 };
        cur.n++;
        failures.set(key, cur);
        if (failures.size > 10_000) failures.clear();
      }
      res.setHeader('WWW-Authenticate', 'Basic realm="Organic Traffic Engine", charset="UTF-8"');
      res.status(401).type('html').send('<!doctype html><title>Sign in</title><h1>401 — Admin password required</h1><p>Enter the ADMIN_PASSWORD configured for this instance (any username).</p>');
      return;
    }
    log.warn('http', `Blocked admin request from ${req.ip} to ${req.path}`);
    res.status(403).type('html').send(`<!doctype html><title>Forbidden</title><h1>403 — Admin access restricted</h1><p>This Organic Traffic Engine instance only accepts admin connections from its private deployment network. Your address (${escapeHtml(req.ip ?? 'unknown')}) is not in ADMIN_ALLOWED_CIDRS. To host it publicly, set ADMIN_PASSWORD.</p>`);
  });

  const api = express.Router();
  api.use(express.json({ limit: '256kb' }));
  api.use('/websites', (req, res, next) => (req.method === 'POST' && req.path === '/' ? rateLimit(30, 60_000)(req, res, next) : next()));
  api.use('/websites', websitesRouter(deps));
  api.use('/pages', pagesRouter(deps));
  api.use('/campaigns', campaignsRouter(deps));
  api.use('/analytics', analyticsRouter(deps));
  api.use('/', itemsRouter(deps));
  api.use('/', systemRouter(deps));
  api.use((_req, _res, next) => next(new HttpError(404, 'Not found')));
  app.use('/api', api);

  // ---------- Frontend (built SPA) ----------
  const webDir = deps.webDir ?? path.resolve(process.cwd(), 'dist/web');
  if (fs.existsSync(path.join(webDir, 'index.html'))) {
    app.use(express.static(webDir, { index: false, maxAge: '1h', setHeaders: (res, p) => p.includes(`${path.sep}assets${path.sep}`) && res.setHeader('Cache-Control', 'public, max-age=31536000, immutable') }));
    app.get(/^\/(?!api\/|t\/|r\/).*/, (_req, res) => res.sendFile(path.join(webDir, 'index.html')));
  } else {
    app.get('/', (_req, res) => res.type('html').send('<!doctype html><p>Frontend not built. Run <code>npm run build</code> (or <code>npm run dev</code> for development).</p>'));
  }

  // ---------- Errors ----------
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, details: err.details });
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json({ error: `Invalid input — ${err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}` });
      return;
    }
    const e = err as { status?: number; type?: string; message?: string };
    if (e?.type === 'entity.parse.failed' || e?.type === 'entity.too.large') {
      res.status(e.status ?? 400).json({ error: e.type === 'entity.too.large' ? 'Request body too large' : 'Malformed JSON' });
      return;
    }
    log.error('http', `${req.method} ${req.path} failed`, err);
    res.status(500).json({ error: 'Internal server error' });
  });
  return app;
}
