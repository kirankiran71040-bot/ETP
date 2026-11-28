import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import type { Server } from 'node:http';
import { createServer as createViteServer } from 'vite';
import { ensureAppDirectories, LOGS_DIR } from './backend/core/config';
import { getDatabase } from './backend/db/database';
import { seedDemonstrationDataIfEmpty } from './backend/db/seed';
import { createApiV1Router } from './backend/api/router';

export function createExpressApp(customDbPath?: string) {
  ensureAppDirectories();
  const db = getDatabase(customDbPath);
  seedDemonstrationDataIfEmpty(db);

  const app = express();
  app.disable('x-powered-by');

  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Local CORS restriction (only explicit localhost / 127.0.0.1 origins, or configured APP_URL)
  const localOriginPattern = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
  const configuredAppUrl = process.env.APP_URL ? process.env.APP_URL.replace(/\/$/, '') : null;

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (
      origin &&
      (localOriginPattern.test(origin) || (configuredAppUrl && origin === configuredAppUrl))
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Structured API request logging to logs/backend.log
  const logFile = path.join(LOGS_DIR, 'backend.log');
  app.use('/api', (req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      const line = `${new Date().toISOString()} ${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - start}ms\n`;
      fs.appendFile(logFile, line, () => {});
    });
    next();
  });

  app.use('/api/v1', createApiV1Router(db));

  app.use('/api', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const message = err?.message || 'Internal server error';
    fs.appendFile(logFile, `${new Date().toISOString()} ERROR ${message}\n`, () => {});
    const status = err?.code === 'LIMIT_FILE_SIZE' || message.includes('Unsupported file type') ? 400 : 500;
    res.status(status).json({ error: message });
  });

  return { app, db };
}

export async function startServer(): Promise<Server> {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  const isLoopback = ['127.0.0.1', 'localhost', '::1'].includes(host);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT "${process.env.PORT}". Set a TCP port between 1 and 65535.`);
  }
  if (!isLoopback && process.env.ETP_ALLOW_EXTERNAL !== 'true') {
    throw new Error('External network binding is disabled. Set ETP_ALLOW_EXTERNAL=true explicitly to use a non-loopback HOST.');
  }

  const { app, db } = createExpressApp();

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  let stopping = false;
  const shutdownToken = process.env.ETP_SHUTDOWN_TOKEN;
  app.post('/__local/shutdown', (req, res) => {
    const received = Buffer.from(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
    const expected = Buffer.from(shutdownToken || '');
    if (!shutdownToken || received.length !== expected.length || !timingSafeEqual(received, expected)) {
      res.status(404).end();
      return;
    }
    res.status(202).json({ status: 'shutting_down' });
    setTimeout(() => void shutdown(), 25).unref();
  });

  const server = await new Promise<Server>((resolve, reject) => {
    const listeningServer = app.listen(port, host, () => resolve(listeningServer));
    listeningServer.once('error', reject);
  });
  console.log(`ETP Sludge Intelligence server running at http://${host}:${port}`);

  async function shutdown(): Promise<void> {
    if (stopping) return;
    stopping = true;
    server.close((error) => {
      if (error) {
        console.error('HTTP server shutdown failed:', error);
        process.exitCode = 1;
      }
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        db.close();
      } catch (dbError) {
        console.error('SQLite shutdown/checkpoint failed:', dbError);
        process.exitCode = 1;
      }
    });
  }

  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
  return server;
}

// Only start listening when executed directly (not when imported by integration tests)
const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
