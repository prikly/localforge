import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { GIT_HTTP_BACKEND, REPOS_DIR, isValidSlug, resolveRepoPath } from '../config.js';
import { getDb, getRepoBySlug } from '../db.js';
import { listBranches } from './repoOps.js';

const GIT_ROUTE_RE = /^\/([a-z0-9-]+)\/([a-z0-9-]+)\.git(\/.*)?$/i;

export function gitHttpBackendMiddleware(req, res, next) {
  const rawPath = req.path || '';
  const match = rawPath.match(GIT_ROUTE_RE);
  if (!match) return next();

  const owner = match[1];
  const name = match[2];
  const suffix = match[3] || '';

  if (!isValidSlug(owner) || !isValidSlug(name)) {
    return res.status(400).send('Invalid repository identifier');
  }

  const repoPath = resolveRepoPath(owner, name);
  if (!repoPath || !fs.existsSync(repoPath)) {
    return res.status(404).send('Repository not found');
  }

  // Only expose documented Smart HTTP endpoints
  const isReceivePack = suffix === '/git-receive-pack' || (req.query?.service === 'git-receive-pack');
  const queryString = req.originalUrl.includes('?') ? req.originalUrl.split('?').slice(1).join('?') : '';

  const env = {
    PATH: process.env.PATH || '/usr/bin:/bin:/opt/homebrew/bin',
    GIT_PROJECT_ROOT: REPOS_DIR,
    GIT_HTTP_EXPORT_ALL: '1',
    PATH_INFO: `/${owner}/${name}.git${suffix}`,
    REQUEST_METHOD: req.method,
    QUERY_STRING: queryString,
    CONTENT_TYPE: req.headers['content-type'] || '',
    CONTENT_LENGTH: req.headers['content-length'] || '',
    HTTP_CONTENT_ENCODING: req.headers['content-encoding'] || '',
    HTTP_USER_AGENT: req.headers['user-agent'] || '',
    HTTP_ACCEPT: req.headers['accept'] || '',
    REMOTE_USER: 'contributor',
    REMOTE_ADDR: req.socket?.remoteAddress || '127.0.0.1',
  };

  const gitProc = spawn(GIT_HTTP_BACKEND, [], { env });

  req.on('aborted', () => {
    if (!gitProc.killed) gitProc.kill('SIGTERM');
  });

  req.pipe(gitProc.stdin);
  gitProc.stdin.on('error', () => {
    // Client may close early on auth/info probes
  });

  let headerBuf = Buffer.alloc(0);
  let headersSent = false;
  let statusCode = 200;

  gitProc.stdout.on('data', (chunk) => {
    if (headersSent) {
      res.write(chunk);
      return;
    }
    headerBuf = Buffer.concat([headerBuf, chunk]);
    let sepIdx = headerBuf.indexOf('\r\n\r\n');
    let sepLen = 4;
    if (sepIdx === -1) {
      sepIdx = headerBuf.indexOf('\n\n');
      sepLen = 2;
    }
    if (sepIdx === -1) return;

    const rawHeaders = headerBuf.subarray(0, sepIdx).toString('utf8');
    const remainder = headerBuf.subarray(sepIdx + sepLen);
    headerBuf = Buffer.alloc(0);

    for (const line of rawHeaders.split(/\r?\n/)) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const key = line.slice(0, colonIdx).trim();
      const val = line.slice(colonIdx + 1).trim();
      if (key.toLowerCase() === 'status') {
        const parsed = parseInt(val.split(/\s+/)[0], 10);
        if (!Number.isNaN(parsed)) statusCode = parsed;
      } else {
        res.setHeader(key, val);
      }
    }

    res.status(statusCode);
    headersSent = true;
    if (remainder.length > 0) {
      res.write(remainder);
    }
  });

  gitProc.stderr.on('data', (data) => {
    console.error(`[git-http-backend] ${data.toString().trim()}`);
  });

  gitProc.on('error', (err) => {
    console.error('[git-http-backend spawn error]', err);
    if (!res.headersSent) {
      res.status(500).send('Git HTTP backend error');
    } else {
      res.end();
    }
  });

  gitProc.on('close', (code) => {
    if (!headersSent) {
      res.status(code === 0 ? 200 : 500).end();
    } else {
      res.end();
    }

    if (isReceivePack && req.method === 'POST' && statusCode < 400) {
      syncOpenPrHeads(owner, name, repoPath).catch((err) => {
        console.error('[syncOpenPrHeads]', err.message);
      });
    }
  });
}

async function syncOpenPrHeads(owner, name, repoPath) {
  const repo = getRepoBySlug(owner, name);
  if (!repo) return;
  const branches = await listBranches(repoPath);
  const shaByBranch = new Map(branches.map((b) => [b.name, b.sha]));
  const db = getDb();
  const openPrs = db
    .prepare("SELECT id, head_branch, head_sha FROM pull_requests WHERE repo_id = ? AND status = 'open'")
    .all(repo.id);
  const update = db.prepare(
    "UPDATE pull_requests SET head_sha = ?, updated_at = datetime('now') WHERE id = ?"
  );
  for (const pr of openPrs) {
    const newSha = shaByBranch.get(pr.head_branch);
    if (newSha && newSha !== pr.head_sha) {
      update.run(newSha, pr.id);
    }
  }
}
