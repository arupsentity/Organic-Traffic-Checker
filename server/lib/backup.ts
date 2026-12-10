import fs from 'node:fs';
import path from 'node:path';
import type { DB } from '../db.js';

export function backupDir(dataDir: string): string {
  return path.join(dataDir, 'backups');
}

/** Create an online, consistent SQLite backup and prune old ones. */
export async function createBackup(db: DB, dataDir: string, keep: number): Promise<{ file: string; bytes: number }> {
  const dir = backupDir(dataDir);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `ote-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
  db.backupTo(file);
  const bytes = fs.statSync(file).size;
  const files = listBackups(dataDir);
  for (const f of files.slice(Math.max(1, keep))) fs.rmSync(path.join(dir, f.name), { force: true });
  return { file, bytes };
}

export function listBackups(dataDir: string): { name: string; bytes: number; createdAt: string }[] {
  const dir = backupDir(dataDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^ote-.*\.sqlite$/.test(f))
    .map((name) => {
      const st = fs.statSync(path.join(dir, name));
      return { name, bytes: st.size, createdAt: st.mtime.toISOString() };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
