import { Router } from 'express';
import { getDb, getNextIssueNumber, getRepoBySlug } from '../db.js';
import { isValidSlug, resolveRepoPath } from '../config.js';
import { listTree, readBlob } from '../git/repoOps.js';
import { generateIssueHint, generateNewIssueForRepo } from '../agents/reviewer.js';

const router = Router({ mergeParams: true });

function formatIssue(row) {
  return {
    id: row.id,
    repoId: row.repo_id,
    number: row.number,
    title: row.title,
    body: row.body,
    labels: JSON.parse(row.labels_json || '[]'),
    status: row.status,
    author: row.author,
    createdAt: row.created_at,
  };
}

function resolveRepo(req, res) {
  const { owner, name } = req.params;
  if (!isValidSlug(owner) || !isValidSlug(name)) {
    res.status(400).json({ error: 'Invalid repository slug' });
    return null;
  }
  const repo = getRepoBySlug(owner, name);
  if (!repo) {
    res.status(404).json({ error: 'Repository not found' });
    return null;
  }
  return repo;
}

router.get('/', (req, res) => {
  const repo = resolveRepo(req, res);
  if (!repo) return;
  const db = getDb();
  const statusFilter = req.query.status;
  let rows;
  if (statusFilter === 'open' || statusFilter === 'closed') {
    rows = db.prepare('SELECT * FROM issues WHERE repo_id = ? AND status = ? ORDER BY number DESC').all(repo.id, statusFilter);
  } else {
    rows = db.prepare('SELECT * FROM issues WHERE repo_id = ? ORDER BY number DESC').all(repo.id);
  }
  const commentCounts = db
    .prepare(
      `SELECT issue_id, COUNT(*) AS c FROM issue_comments
       WHERE issue_id IN (SELECT id FROM issues WHERE repo_id = ?)
       GROUP BY issue_id`
    )
    .all(repo.id);
  const countMap = new Map(commentCounts.map((r) => [r.issue_id, r.c]));
  res.json(rows.map((r) => ({ ...formatIssue(r), commentCount: countMap.get(r.id) || 0 })));
});

router.post('/', (req, res) => {
  const repo = resolveRepo(req, res);
  if (!repo) return;
  const { title, body = '', labels = [] } = req.body || {};
  if (!title || String(title).trim().length < 3) {
    return res.status(400).json({ error: 'Issue title must be at least 3 characters.' });
  }
  const db = getDb();
  const number = getNextIssueNumber(repo.id);
  const safeLabels = Array.isArray(labels) ? labels.map((l) => String(l).trim()).filter(Boolean).slice(0, 6) : [];
  const result = db
    .prepare(
      `INSERT INTO issues (repo_id, number, title, body, labels_json, status, author, hint)
       VALUES (?, ?, ?, ?, ?, 'open', 'contributor', '')`
    )
    .run(repo.id, number, String(title).trim(), String(body).trim(), JSON.stringify(safeLabels));
  const row = db.prepare('SELECT * FROM issues WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json({ ...formatIssue(row), comments: [] });
});

router.post('/generate', async (req, res) => {
  const repo = resolveRepo(req, res);
  if (!repo) return;
  const barePath = resolveRepoPath(repo.owner, repo.name);
  if (!barePath) return res.status(404).json({ error: 'Repository not found' });

  let sourcePath = '';
  let sourceSnippet = '';
  try {
    const srcEntries = await listTree(barePath, repo.default_branch, 'src');
    const codeFile =
      srcEntries.find((e) => e.type === 'blob' && !e.name.startsWith('__init__') && /\.(js|mjs|cjs|ts|py)$/.test(e.name)) ||
      srcEntries.find((e) => e.type === 'blob');
    if (codeFile) {
      sourcePath = codeFile.path;
      const blob = await readBlob(barePath, repo.default_branch, codeFile.path);
      sourceSnippet = blob.content || '';
    }
  } catch {
    sourcePath = 'README.md';
    try {
      const readme = await readBlob(barePath, repo.default_branch, 'README.md');
      sourceSnippet = readme.content || '';
    } catch {
      sourceSnippet = '';
    }
  }

  const db = getDb();
  const existingTitles = db
    .prepare('SELECT title FROM issues WHERE repo_id = ? ORDER BY number ASC')
    .all(repo.id)
    .map((r) => r.title);

  const generated = await generateNewIssueForRepo({ repo, sourcePath: sourcePath || 'src/', sourceSnippet, existingTitles });
  const number = getNextIssueNumber(repo.id);
  const result = db
    .prepare(
      `INSERT INTO issues (repo_id, number, title, body, labels_json, status, author, hint)
       VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`
    )
    .run(
      repo.id,
      number,
      generated.title,
      generated.body,
      JSON.stringify(generated.labels),
      repo.maintainer_name,
      generated.hint
    );
  const row = db.prepare('SELECT * FROM issues WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json({ ...formatIssue(row), commentCount: 0, provider: generated.provider });
});

router.get('/:number', (req, res) => {
  const repo = resolveRepo(req, res);
  if (!repo) return;
  const num = Number(req.params.number);
  if (!Number.isInteger(num) || num <= 0) return res.status(400).json({ error: 'Invalid issue number' });
  const db = getDb();
  const row = db.prepare('SELECT * FROM issues WHERE repo_id = ? AND number = ?').get(repo.id, num);
  if (!row) return res.status(404).json({ error: 'Issue not found' });
  const comments = db
    .prepare('SELECT id, author, is_agent AS isAgent, body, created_at AS createdAt FROM issue_comments WHERE issue_id = ? ORDER BY id ASC')
    .all(row.id)
    .map((c) => ({ ...c, isAgent: Boolean(c.isAgent) }));
  res.json({ ...formatIssue(row), comments });
});

router.post('/:number/comments', (req, res) => {
  const repo = resolveRepo(req, res);
  if (!repo) return;
  const num = Number(req.params.number);
  const body = String(req.body?.body || '').trim();
  if (!body) return res.status(400).json({ error: 'Comment cannot be empty.' });
  const db = getDb();
  const issue = db.prepare('SELECT * FROM issues WHERE repo_id = ? AND number = ?').get(repo.id, num);
  if (!issue) return res.status(404).json({ error: 'Issue not found' });

  const result = db
    .prepare('INSERT INTO issue_comments (issue_id, author, is_agent, body) VALUES (?, ?, 0, ?)')
    .run(issue.id, 'contributor', body);
  const comment = db
    .prepare('SELECT id, author, is_agent AS isAgent, body, created_at AS createdAt FROM issue_comments WHERE id = ?')
    .get(result.lastInsertRowid);
  res.status(201).json({ ...comment, isAgent: false });
});

router.post('/:number/hint', async (req, res) => {
  const repo = resolveRepo(req, res);
  if (!repo) return;
  const num = Number(req.params.number);
  const db = getDb();
  const issue = db.prepare('SELECT * FROM issues WHERE repo_id = ? AND number = ?').get(repo.id, num);
  if (!issue) return res.status(404).json({ error: 'Issue not found' });

  const { hint, provider } = await generateIssueHint({ repo, issue });
  const body = `**Hint from @${repo.maintainer_name}:**\n\n${hint}`;
  const result = db
    .prepare('INSERT INTO issue_comments (issue_id, author, is_agent, body) VALUES (?, ?, 1, ?)')
    .run(issue.id, repo.maintainer_name, body);
  const comment = db
    .prepare('SELECT id, author, is_agent AS isAgent, body, created_at AS createdAt FROM issue_comments WHERE id = ?')
    .get(result.lastInsertRowid);
  res.status(201).json({ ...comment, isAgent: true, provider });
});

export default router;
