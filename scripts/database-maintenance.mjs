import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync, backup } from 'node:sqlite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'data');
const backupsDir = path.join(dataDir, 'backups');
const dbPath = process.env.ETP_DB_PATH
  ? path.resolve(root, process.env.ETP_DB_PATH)
  : path.join(dataDir, 'sludge_management.db');

function assertIntegrity(db, label) {
  const result = db.prepare('PRAGMA integrity_check').all();
  if (result.length !== 1 || result[0].integrity_check !== 'ok') {
    throw new Error(`${label} failed SQLite integrity_check: ${JSON.stringify(result)}`);
  }
}

async function assertApplicationStopped() {
  const pidPath = path.join(root, '.pids', 'etp_server.json');
  if (fs.existsSync(pidPath)) {
    const record = JSON.parse(fs.readFileSync(pidPath, 'utf8'));
    if (Number.isInteger(record.pid)) {
      try {
        process.kill(record.pid, 0);
        throw new Error(
          `Tracked application PID ${record.pid} is still running. Run stop_app.bat before database restoration.`
        );
      } catch (error) {
        if (error instanceof Error && error.message.includes('Tracked application PID')) throw error;
        if (error?.code !== 'ESRCH') throw error;
      }
    }
  }

  const configuredHost = process.env.HOST || '127.0.0.1';
  const probeHost = ['0.0.0.0', '::'].includes(configuredHost) ? '127.0.0.1' : configuredHost;
  const urlHost = probeHost.includes(':') ? `[${probeHost}]` : probeHost;
  const port = Number(process.env.PORT || 3000);
  try {
    const response = await fetch(`http://${urlHost}:${port}/api/v1/health`, {
      signal: AbortSignal.timeout(1500),
    });
    if (response.ok) {
      const health = await response.json();
      if (health?.status === 'ok' && health?.database === 'sqlite') {
        throw new Error(`An ETP application is listening on port ${port}. Stop it before restoring a database.`);
      }
    }
    throw new Error(`A service is responding on port ${port}; refusing database restoration until it is stopped.`);
  } catch (error) {
    if (error instanceof Error && error.message.includes('refusing database restoration')) throw error;
    if (error instanceof Error && error.message.includes('Stop it before restoring')) throw error;
    if (error?.cause?.code !== 'ECONNREFUSED' && error?.cause?.code !== 'EHOSTUNREACH') throw error;
  }
}

async function createBackup(destination) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    assertIntegrity(db, 'Source database');
    await backup(db, destination);
  } finally {
    db.close();
  }
  const check = new DatabaseSync(destination, { readOnly: true });
  try {
    assertIntegrity(check, 'Created backup');
  } finally {
    check.close();
  }
}

async function backupCommand() {
  if (!fs.existsSync(dbPath)) throw new Error(`Database not found: ${dbPath}`);
  fs.mkdirSync(backupsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const destination = path.join(backupsDir, `sludge_management_backup_${stamp}.db`);
  await createBackup(destination);
  console.log(`Verified SQLite backup created: ${destination}`);
}

async function restoreCommand(filename) {
  if (!filename || path.basename(filename) !== filename || !filename.endsWith('.db')) {
    throw new Error('Provide the name of a .db backup file located directly in data/backups/.');
  }
  const source = path.resolve(backupsDir, filename);
  if (!source.startsWith(`${path.resolve(backupsDir)}${path.sep}`) || !fs.existsSync(source)) {
    throw new Error(`Backup not found in data/backups/: ${filename}`);
  }
  if (source === path.resolve(dbPath)) throw new Error('The selected backup is the active database.');
  await assertApplicationStopped();

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(backupsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const stagedRestore = path.join(dataDir, `.restore-${stamp}.db`);
  const preRestore = path.join(backupsDir, `sludge_management_pre_restore_${stamp}.db`);
  const restoreSource = new DatabaseSync(source, { readOnly: true });
  try {
    assertIntegrity(restoreSource, 'Selected backup');
    await backup(restoreSource, stagedRestore);
  } finally {
    restoreSource.close();
  }

  const stagedDb = new DatabaseSync(stagedRestore, { readOnly: true });
  try {
    assertIntegrity(stagedDb, 'Staged restore');
  } finally {
    stagedDb.close();
  }

  let liveDb;
  try {
    if (fs.existsSync(dbPath)) {
      liveDb = new DatabaseSync(dbPath);
      const checkpoint = liveDb.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
      if (checkpoint?.busy) throw new Error('SQLite reported an active reader/writer; restore was cancelled.');
      await backup(liveDb, preRestore);
      assertIntegrity(liveDb, 'Current database before restore');
      liveDb.close();
      liveDb = undefined;
      for (const suffix of ['-wal', '-shm']) {
        const sidecar = `${dbPath}${suffix}`;
        if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
      }
      fs.renameSync(dbPath, `${dbPath}.pre-restore-${stamp}`);
    }

    fs.renameSync(stagedRestore, dbPath);
  } catch (error) {
    liveDb?.close();
    if (!fs.existsSync(dbPath) && fs.existsSync(`${dbPath}.pre-restore-${stamp}`)) {
      fs.renameSync(`${dbPath}.pre-restore-${stamp}`, dbPath);
    }
    if (fs.existsSync(stagedRestore)) fs.unlinkSync(stagedRestore);
    throw error;
  }

  const restoredDb = new DatabaseSync(dbPath, { readOnly: true });
  try {
    assertIntegrity(restoredDb, 'Restored database');
  } finally {
    restoredDb.close();
  }
  console.log(`Restored and verified ${filename}. Pre-restore SQLite backup: ${preRestore}`);
}

const [command, filename] = process.argv.slice(2);
try {
  if (command === 'backup') {
    await backupCommand();
  } else if (command === 'restore') {
    await restoreCommand(filename);
  } else {
    throw new Error('Usage: node scripts/database-maintenance.mjs backup | restore <backup-file.db>');
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
