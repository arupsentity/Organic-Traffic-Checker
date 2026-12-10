import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

/**
 * Thin wrapper over Node's built-in SQLite (node:sqlite). Using the built-in module means
 * there is no native add-on to compile, so `npm install` works on Windows, macOS and Linux
 * with any supported Node version and no build tools.
 */
type Params = SQLInputValue[] | [Record<string, SQLInputValue>];

export interface Statement {
  run(...params: unknown[]): { changes: number; lastInsertRowid: number };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

function bindArgs(params: unknown[]): Params {
  return params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p)) as Params;
}

export class DB {
  readonly raw: DatabaseSync;
  private cache = new Map<string, StatementSync>();
  private depth = 0;

  constructor(file: string) {
    this.raw = new DatabaseSync(file);
  }

  prepare(sql: string): Statement {
    let st = this.cache.get(sql);
    if (!st) {
      st = this.raw.prepare(sql);
      if (this.cache.size > 500) this.cache.clear();
      this.cache.set(sql, st);
    }
    const s = st;
    return {
      run: (...p) => {
        const r = s.run(...(bindArgs(p) as SQLInputValue[]));
        return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
      },
      get: (...p) => s.get(...(bindArgs(p) as SQLInputValue[])),
      all: (...p) => s.all(...(bindArgs(p) as SQLInputValue[])),
    };
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  /** Read a pragma value, e.g. pragma('user_version'). */
  pragma(name: string): unknown {
    const row = this.raw.prepare(`PRAGMA ${name}`).get() as Record<string, unknown> | undefined;
    return row ? Object.values(row)[0] : undefined;
  }

  /** better-sqlite3-style transaction helper: returns a function that runs `fn` atomically (nestable). */
  transaction<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    return (...args: A): R => {
      const sp = `sp${this.depth}`;
      this.raw.exec(this.depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
      this.depth++;
      try {
        const out = fn(...args);
        this.depth--;
        this.raw.exec(this.depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
        return out;
      } catch (e) {
        this.depth--;
        this.raw.exec(this.depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
        throw e;
      }
    };
  }

  /** Consistent online snapshot of the database into a new file. */
  backupTo(file: string): void {
    this.raw.prepare('VACUUM INTO ?').run(file);
  }

  close(): void {
    this.cache.clear();
    if (this.raw.isOpen) this.raw.close();
  }
}

const MIGRATIONS: string[] = [
  /* 1: core schema */ `
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS websites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    domain TEXT NOT NULL UNIQUE,
    base_url TEXT NOT NULL,
    name TEXT,
    site_key TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'new',
    error TEXT,
    robots_txt TEXT,
    robots_found INTEGER NOT NULL DEFAULT 0,
    sitemap_urls TEXT NOT NULL DEFAULT '[]',
    sitemap_url_count INTEGER NOT NULL DEFAULT 0,
    pages_discovered INTEGER NOT NULL DEFAULT 0,
    last_crawl_at TEXT,
    tracking_first_seen_at TEXT,
    tracking_last_seen_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS pages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    final_url TEXT,
    canonical_url TEXT,
    status_code INTEGER,
    content_type TEXT,
    fetch_error TEXT,
    title TEXT,
    meta_description TEXT,
    h1 TEXT,
    headings TEXT NOT NULL DEFAULT '[]',
    body_text TEXT,
    word_count INTEGER NOT NULL DEFAULT 0,
    lang TEXT,
    internal_links_out INTEGER NOT NULL DEFAULT 0,
    external_links_out INTEGER NOT NULL DEFAULT 0,
    inbound_internal INTEGER NOT NULL DEFAULT 0,
    in_sitemap INTEGER NOT NULL DEFAULT 0,
    sitemap_lastmod TEXT,
    last_modified TEXT,
    published_date TEXT,
    response_ms INTEGER,
    html_bytes INTEGER,
    has_viewport INTEGER NOT NULL DEFAULT 0,
    schema_types TEXT NOT NULL DEFAULT '[]',
    og TEXT NOT NULL DEFAULT '{}',
    images_count INTEGER NOT NULL DEFAULT 0,
    images_missing_alt INTEGER NOT NULL DEFAULT 0,
    images_missing_dimensions INTEGER NOT NULL DEFAULT 0,
    scripts_count INTEGER NOT NULL DEFAULT 0,
    blocking_scripts INTEGER NOT NULL DEFAULT 0,
    stylesheets_count INTEGER NOT NULL DEFAULT 0,
    depth INTEGER NOT NULL DEFAULT 0,
    page_type TEXT NOT NULL DEFAULT 'other',
    noindex INTEGER NOT NULL DEFAULT 0,
    robots_blocked INTEGER NOT NULL DEFAULT 0,
    is_custom INTEGER NOT NULL DEFAULT 0,
    issues TEXT NOT NULL DEFAULT '[]',
    promotion_score INTEGER NOT NULL DEFAULT 0,
    promotable INTEGER NOT NULL DEFAULT 0,
    crawled_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(website_id, url)
  );
  CREATE INDEX IF NOT EXISTS idx_pages_site ON pages(website_id, page_type);

  CREATE TABLE IF NOT EXISTS links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
    from_page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    to_url TEXT NOT NULL,
    to_page_id INTEGER REFERENCES pages(id) ON DELETE SET NULL,
    anchor TEXT,
    is_internal INTEGER NOT NULL,
    in_nav INTEGER NOT NULL DEFAULT 0,
    nofollow INTEGER NOT NULL DEFAULT 0,
    status_code INTEGER,
    check_error TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_links_from ON links(from_page_id);
  CREATE INDEX IF NOT EXISTS idx_links_to ON links(website_id, to_url);

  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    website_id INTEGER,
    campaign_id INTEGER,
    payload TEXT NOT NULL DEFAULT '{}',
    dedupe_key TEXT,
    status TEXT NOT NULL DEFAULT 'queued',
    progress REAL NOT NULL DEFAULT 0,
    message TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    result TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    started_at TEXT,
    finished_at TEXT,
    heartbeat_at TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_active_dedupe ON jobs(dedupe_key)
    WHERE status IN ('queued','running') AND dedupe_key IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, id);

  CREATE TABLE IF NOT EXISTS campaigns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    daily_target INTEGER NOT NULL DEFAULT 100,
    country TEXT,
    language TEXT,
    audience TEXT,
    duration_days INTEGER NOT NULL DEFAULT 30,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    page_set_hash TEXT NOT NULL,
    run_status TEXT NOT NULL DEFAULT 'pending',
    last_run_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_campaigns_dupe ON campaigns(website_id, page_set_hash)
    WHERE status IN ('active','paused');

  CREATE TABLE IF NOT EXISTS campaign_pages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    country TEXT,
    language TEXT,
    audience TEXT,
    duration_days INTEGER NOT NULL DEFAULT 30,
    daily_goal INTEGER NOT NULL DEFAULT 0,
    priority TEXT NOT NULL DEFAULT 'medium',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(campaign_id, page_id)
  );

  CREATE TABLE IF NOT EXISTS seo_reports (
    campaign_page_id INTEGER PRIMARY KEY REFERENCES campaign_pages(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS tracking_links (
    code TEXT PRIMARY KEY,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    campaign_page_id INTEGER REFERENCES campaign_pages(id) ON DELETE CASCADE,
    destination_url TEXT NOT NULL,
    utm_source TEXT NOT NULL,
    utm_medium TEXT NOT NULL,
    utm_campaign TEXT NOT NULL,
    utm_content TEXT NOT NULL,
    channel TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    campaign_page_id INTEGER NOT NULL REFERENCES campaign_pages(id) ON DELETE CASCADE,
    module TEXT NOT NULL,
    channel TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT,
    body TEXT NOT NULL,
    creative_direction TEXT,
    destination_url TEXT NOT NULL,
    tracking_url TEXT,
    link_code TEXT,
    char_limit INTEGER,
    status TEXT NOT NULL DEFAULT 'draft',
    posted_url TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_assets_campaign ON assets(campaign_id, module);

  CREATE TABLE IF NOT EXISTS referral_opportunities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    instructions TEXT NOT NULL,
    suggested_message TEXT NOT NULL,
    relevance INTEGER NOT NULL DEFAULT 50,
    reason TEXT,
    source TEXT NOT NULL,
    tracking_url TEXT,
    status TEXT NOT NULL DEFAULT 'todo',
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(campaign_id, url)
  );

  CREATE TABLE IF NOT EXISTS internal_recs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    page_id INTEGER REFERENCES pages(id) ON DELETE CASCADE,
    target_page_id INTEGER REFERENCES pages(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    detail TEXT NOT NULL,
    suggestion TEXT,
    priority TEXT NOT NULL DEFAULT 'medium',
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS content_ideas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    campaign_page_id INTEGER NOT NULL REFERENCES campaign_pages(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    intent TEXT NOT NULL,
    format TEXT NOT NULL,
    supporting_topics TEXT NOT NULL DEFAULT '[]',
    headings TEXT NOT NULL DEFAULT '[]',
    faqs TEXT NOT NULL DEFAULT '[]',
    internal_links TEXT NOT NULL DEFAULT '[]',
    priority TEXT NOT NULL DEFAULT 'medium',
    priority_score INTEGER NOT NULL DEFAULT 50,
    status TEXT NOT NULL DEFAULT 'proposed',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(campaign_page_id, title)
  );

  CREATE TABLE IF NOT EXISTS salts (
    day TEXT PRIMARY KEY,
    salt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS visitors (
    website_id INTEGER NOT NULL,
    visitor_hash TEXT NOT NULL,
    first_seen_day TEXT NOT NULL,
    last_seen_day TEXT NOT NULL,
    PRIMARY KEY (website_id, visitor_hash)
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
    visitor_hash TEXT NOT NULL,
    persistent INTEGER NOT NULL DEFAULT 0,
    visitor_type TEXT NOT NULL DEFAULT 'unknown',
    day TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    landing_path TEXT NOT NULL,
    landing_page_id INTEGER,
    source_type TEXT NOT NULL,
    source_name TEXT,
    campaign_id INTEGER,
    link_code TEXT,
    pageviews INTEGER NOT NULL DEFAULT 0,
    engaged_ms INTEGER NOT NULL DEFAULT 0,
    events INTEGER NOT NULL DEFAULT 0,
    country TEXT,
    country_source TEXT,
    device TEXT,
    browser TEXT,
    os TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_site_day ON sessions(website_id, day);
  CREATE INDEX IF NOT EXISTS idx_sessions_visitor ON sessions(website_id, visitor_hash, last_seen_at);
  CREATE INDEX IF NOT EXISTS idx_sessions_campaign ON sessions(campaign_id, day);

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
    session_id INTEGER,
    ts INTEGER NOT NULL,
    day TEXT NOT NULL,
    type TEXT NOT NULL,
    name TEXT,
    path TEXT,
    url TEXT,
    title TEXT,
    referrer_host TEXT,
    source_type TEXT,
    utm_source TEXT,
    utm_medium TEXT,
    utm_campaign TEXT,
    utm_content TEXT,
    campaign_id INTEGER,
    engaged_ms INTEGER,
    props TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_events_site_day ON events(website_id, day, type);

  CREATE TABLE IF NOT EXISTS excluded_traffic (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    website_id INTEGER,
    ts INTEGER NOT NULL,
    day TEXT NOT NULL,
    kind TEXT NOT NULL,
    reason TEXT NOT NULL,
    user_agent TEXT,
    path TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_excluded_site_day ON excluded_traffic(website_id, day);

  CREATE TABLE IF NOT EXISTS link_clicks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL,
    campaign_id INTEGER NOT NULL,
    ts INTEGER NOT NULL,
    day TEXT NOT NULL,
    referrer_host TEXT,
    device TEXT,
    country TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_clicks_campaign ON link_clicks(campaign_id, day);

  CREATE TABLE IF NOT EXISTS error_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL DEFAULT (datetime('now')),
    level TEXT NOT NULL,
    source TEXT NOT NULL,
    message TEXT NOT NULL,
    detail TEXT
  );
  `,
];

export function openDb(dbPath: string): DB {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DB(dbPath);
  if (dbPath !== ':memory:') db.pragma('journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 10000; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;');
  migrate(db);
  return db;
}

export function migrate(db: DB): void {
  const current = Number(db.pragma('user_version') ?? 0);
  for (let i = current; i < MIGRATIONS.length; i++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[i]);
      db.exec(`PRAGMA user_version = ${i + 1}`);
    })();
  }
}

export function json<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function today(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}
