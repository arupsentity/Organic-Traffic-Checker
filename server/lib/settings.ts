import type { AppConfig } from '../config.js';
import type { DB } from '../db.js';

/** Settings that can be changed at runtime from the Settings screen (stored in SQLite). */
export interface RuntimeSettings {
  crawlMaxPages: number;
  crawlConcurrency: number;
  crawlDelayMs: number;
  crawlCacheHours: number;
  analyticsRetentionDays: number;
  defaultCountry: string;
  defaultLanguage: string;
  brandName: string;
}

const LIMITS: Record<string, [number, number]> = {
  crawlMaxPages: [1, 10000],
  crawlConcurrency: [1, 8],
  crawlDelayMs: [0, 10000],
  crawlCacheHours: [0, 720],
  analyticsRetentionDays: [30, 3650],
};

export function getSettings(db: DB, config: AppConfig): RuntimeSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const stored = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const num = (k: string, d: number) => {
    const n = Number(stored[k]);
    return Number.isFinite(n) && stored[k] !== undefined ? n : d;
  };
  return {
    crawlMaxPages: num('crawlMaxPages', config.crawlMaxPages),
    crawlConcurrency: num('crawlConcurrency', config.crawlConcurrency),
    crawlDelayMs: num('crawlDelayMs', config.crawlDelayMs),
    crawlCacheHours: num('crawlCacheHours', config.crawlCacheHours),
    analyticsRetentionDays: num('analyticsRetentionDays', 395),
    defaultCountry: stored.defaultCountry ?? 'Worldwide',
    defaultLanguage: stored.defaultLanguage ?? 'en',
    brandName: stored.brandName ?? '',
  };
}

export function updateSettings(db: DB, patch: Partial<RuntimeSettings>): void {
  const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  db.transaction(() => {
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      if (LIMITS[k]) {
        const n = Number(v);
        if (!Number.isFinite(n)) throw new Error(`Invalid value for ${k}`);
        const [min, max] = LIMITS[k];
        stmt.run(k, String(Math.round(Math.min(max, Math.max(min, n)))));
      } else {
        stmt.run(k, String(v).slice(0, 200));
      }
    }
  })();
}
