import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { CLIENT_DIST, PORT, ensureDataDirs } from './config.js';
import { getDb, getRawSettings, updateSettings } from './db.js';
import { getOllamaHealth } from './agents/llmClient.js';
import { RECOMMENDED_OLLAMA_MODEL } from './agents/roles.js';
import { gitHttpBackendMiddleware } from './git/httpBackend.js';
import { resetToDefaultState, seedStarterRepos } from './seed/starterRepos.js';
import reposRouter from './routes/repos.js';
import issuesRouter from './routes/issues.js';
import pullsRouter from './routes/pulls.js';
import settingsRouter from './routes/settings.js';
import { getSimulatorState, setSimulatorEnabled, stopSimulator } from './agents/simulator.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self' data:;"
    );
    next();
  });

  // Mount real Git Smart HTTP BEFORE body parsers so git streams raw packfiles untouched
  app.use(gitHttpBackendMiddleware);

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'localforge' });
  });

  app.get('/api/stats', (_req, res) => {
    const db = getDb();
    const totalRepos = db.prepare('SELECT COUNT(*) AS c FROM repos').get().c;
    const openIssues = db.prepare("SELECT COUNT(*) AS c FROM issues WHERE status = 'open'").get().c;
    const closedIssues = db.prepare("SELECT COUNT(*) AS c FROM issues WHERE status = 'closed'").get().c;
    const totalPrs = db.prepare('SELECT COUNT(*) AS c FROM pull_requests').get().c;
    const mergedPrs = db.prepare("SELECT COUNT(*) AS c FROM pull_requests WHERE status = 'merged'").get().c;
    const approvedPrs = db.prepare("SELECT COUNT(*) AS c FROM pull_requests WHERE review_status = 'approved'").get().c;
    const rejectedPrs = db.prepare("SELECT COUNT(*) AS c FROM pull_requests WHERE review_status = 'rejected'").get().c;
    res.json({ totalRepos, openIssues, closedIssues, totalPrs, mergedPrs, approvedPrs, rejectedPrs });
  });

  app.use('/api/repos', reposRouter);
  app.use('/api/repos/:owner/:name/issues', issuesRouter);
  app.use('/api/repos/:owner/:name/pulls', pullsRouter);
  app.use('/api/settings', settingsRouter);

  app.get('/api/simulator', (_req, res) => {
    res.json(getSimulatorState());
  });

  app.post('/api/simulator', (req, res) => {
    res.json(setSimulatorEnabled(Boolean(req.body?.enabled)));
  });

  app.post('/api/system/reset', async (_req, res) => {
    try {
      const seeded = await resetToDefaultState(stopSimulator);
      res.json({ ok: true, reposCount: seeded.length });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  // Serve built React frontend in production
  if (fs.existsSync(CLIENT_DIST)) {
    app.use(express.static(CLIENT_DIST));
    app.get('*', (req, res, next) => {
      if (req.path.includes('.git')) return next();
      res.sendFile(path.join(CLIENT_DIST, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.type('text/plain').send('LocalForge API is running. Run `npm run build` to serve the web UI.');
    });
  }

  // Global error handler
  app.use((err, _req, res, _next) => {
    console.error('[server error]', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  return app;
}

export async function startServer(port = PORT) {
  ensureDataDirs();
  getDb();
  await seedStarterRepos();

  if (process.env.LOCALFORGE_AUTO_OLLAMA === '1') {
    const raw = getRawSettings();
    const targetUrl = (process.env.LOCALFORGE_OLLAMA_URL || raw.baseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    const targetModel = process.env.LOCALFORGE_OLLAMA_MODEL || RECOMMENDED_OLLAMA_MODEL;
    const urlChanged = Boolean(process.env.LOCALFORGE_OLLAMA_URL) && raw.baseUrl !== targetUrl;
    const shouldUpgrade =
      raw.provider === 'builtin' ||
      urlChanged ||
      (raw.provider === 'ollama' && raw.model !== targetModel && Boolean(process.env.LOCALFORGE_OLLAMA_MODEL));

    if (shouldUpgrade) {
      const health = await getOllamaHealth(targetUrl);
      const hasTarget = health.installedModels.some(
        (m) => m.name === targetModel || m.name.startsWith(`${targetModel}:`)
      );
      if (health.online && hasTarget) {
        updateSettings({ provider: 'ollama', model: targetModel, baseUrl: targetUrl });
        console.log(`[LocalForge] Auto-activated local Ollama agent team (${targetModel} @ ${targetUrl})`);
      } else if (raw.provider === 'builtin' && health.online && health.installedModels.length > 0) {
        const fallback = health.installedModels[0].name;
        updateSettings({ provider: 'ollama', model: fallback, baseUrl: targetUrl });
        console.log(`[LocalForge] Auto-activated local Ollama agent team (${fallback} @ ${targetUrl})`);
      }
    }
  }

  const app = createApp();
  return new Promise((resolve) => {
    const server = app.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      console.log(`LocalForge running at http://localhost:${addr.port}`);
      resolve({ server, port: addr.port });
    });
  });
}

// Run when invoked directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  startServer().catch((err) => {
    console.error('Failed to start LocalForge:', err);
    process.exit(1);
  });
}
