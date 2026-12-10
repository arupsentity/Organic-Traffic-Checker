import { loadConfig, loadDotEnv } from '../config.js';
import { openDb } from '../db.js';
import { createBackup } from '../lib/backup.js';

loadDotEnv();
const config = loadConfig();
const db = openDb(config.dbPath);
const r = await createBackup(db, config.dataDir, config.backupKeep);
console.log(`Backup written: ${r.file} (${r.bytes} bytes)`);
db.close();
