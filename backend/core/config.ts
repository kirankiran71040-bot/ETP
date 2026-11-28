import path from 'node:path';
import fs from 'node:fs';

export const ROOT_DIR = process.cwd();
export const DATA_DIR = path.resolve(ROOT_DIR, 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
export const BACKUPS_DIR = path.resolve(DATA_DIR, 'backups');
export const LOGS_DIR = process.env.ETP_LOGS_DIR
  ? path.resolve(ROOT_DIR, process.env.ETP_LOGS_DIR)
  : path.resolve(ROOT_DIR, 'logs');
export const DB_PATH = process.env.ETP_DB_PATH
  ? path.resolve(ROOT_DIR, process.env.ETP_DB_PATH)
  : path.resolve(DATA_DIR, 'sludge_management.db');

export const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.csv',
  '.xlsx',
  '.txt',
  '.md',
]);

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export function ensureAppDirectories(): void {
  for (const dir of [DATA_DIR, UPLOADS_DIR, BACKUPS_DIR, LOGS_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function sanitizeStoredFilename(originalName: string): string {
  const ext = path.extname(originalName).toLowerCase();
  const base = path
    .basename(originalName, ext)
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64);
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  return `${base || 'document'}_${stamp}${ext}`;
}

export function resolveSafePath(baseDir: string, unsafeRelativePath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, unsafeRelativePath);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error('Path traversal attempt blocked');
  }
  return resolvedTarget;
}
