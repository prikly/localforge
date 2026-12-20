import { Router } from 'express';
import { getDb, getRepoBySlug } from '../db.js';
import { isSafeRelPath, isValidRef, isValidSha, isValidSlug, resolveRepoPath } from '../config.js';
import {
  compareBranches,
  getCommitDiff,
  listBranches,
  listCommits,
  listTree,
  readBlob,
} from '../git/repoOps.js';
import { generatePracticeRepo } from '../agents/repoGenerator.js';
import {
  runAgentPrOnIssue,
  simulateMergeConflict,
  simulateUpstreamPush,
} from '../agents/harness.js';
import { pauseAgentsIfNoneActive, wakeAgentsForRepo } from '../agents/simulator.js';
import { logAgentEvent } from '../db.js';

const router = Router();

function formatRepo(repo, req) {
  const db = getDb();
  const openIssues = db.prepare("SELECT COUNT(*) AS c FROM issues WHERE repo_id = ? AND status = 'open'").get(repo.id).c;
  const openPrs = db.prepare("SELECT COUNT(*) AS c FROM pull_requests WHERE repo_id = ? AND status = 'open'").get(repo.id).c;
  const mergedPrs = db.prepare("SELECT COUNT(*) AS c FROM pull_requests WHERE repo_id = ? AND status = 'merged'").get(repo.id).c;
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  return {
    id: repo.id,
    owner: repo.owner,
    name: repo.name,
    description: repo.description,
    language: repo.language,
    difficulty: repo.difficulty,
    defaultBranch: repo.default_branch,
    testCommand: repo.test_command,
    maintainerName: repo.maintainer_name,
    maintainerPersona: repo.maintainer_persona,
    ownerRole: repo.owner_role || 'agent',
    autoMerge: Boolean(repo.auto_merge),
    isActive: Boolean(repo.is_active),
    createdAt: repo.created_at,
    cloneUrl: `${baseUrl}/${repo.owner}/${repo.name}.git`,
    stats: { openIssues, openPrs, mergedPrs },
  };
}

function resolveRepoOr404(req, res) {
  const { owner, name } = req.params;
  if (!isValidSlug(owner) || !isValidSlug(name)) {
    res.status(400).json({ error: 'Invalid repository slug' });
    return null;
  }
  const repo = getRepoBySlug(owner, name);
  const barePath = resolveRepoPath(owner, name);
  if (!repo || !barePath) {
    res.status(404).json({ error: 'Repository not found' });
    return null;
  }
  return { repo, barePath };
}

router.get('/', (req, res) => {
  const db = getDb();
  const repos = db.prepare('SELECT * FROM repos ORDER BY created_at DESC, id DESC').all();
  res.json(repos.map((r) => formatRepo(r, req)));
});

router.post('/generate', async (req, res) => {
  try {
    const {
      owner = 'open-labs',
      name = '',
      language = 'javascript',
      difficulty = 'beginner',
      topic = '',
      prompt = '',
      ownerRole = 'agent',
      autoMerge = true,
      autoGenerate = false,
      activateNow = true,
    } = req.body || {};
    const trimmedName = String(name || '').trim().toLowerCase();
    if (!autoGenerate && trimmedName && !isValidSlug(trimmedName)) {
      return res.status(400).json({ error: 'Please provide a valid lowercase repo name (letters, numbers, hyphens).' });
    }
    const created = await generatePracticeRepo({
      owner,
      name: trimmedName,
      language,
      difficulty,
      topic,
      prompt,
      ownerRole,
      autoMerge,
      autoGenerate: Boolean(autoGenerate) || !trimmedName,
      activateNow: Boolean(activateNow),
    });
    if (created.is_active) {
      wakeAgentsForRepo(created, { scheduleKickoff: false });
    }
    res.status(201).json(formatRepo(created, req));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/:owner/:name/active', (req, res) => {
  const ctx = resolveRepoOr404(req, res);
  if (!ctx) return;
  const active = Boolean(req.body?.active);
  const db = getDb();
  db.prepare('UPDATE repos SET is_active = ? WHERE id = ?').run(active ? 1 : 0, ctx.repo.id);
  const updated = db.prepare('SELECT * FROM repos WHERE id = ?').get(ctx.repo.id);
  if (active) {
    wakeAgentsForRepo(updated, { scheduleKickoff: true });
  } else {
    logAgentEvent(
      updated.id,
      'you',
      'agents_paused',
      `Paused agents on \`${updated.owner}/${updated.name}\`.`,
      `/${updated.owner}/${updated.name}`
    );
    pauseAgentsIfNoneActive();
  }
  res.json(formatRepo(updated, req));
});

router.get('/:owner/:name', async (req, res) => {
  const ctx = resolveRepoOr404(req, res);
  if (!ctx) return;
  try {
    const branches = await listBranches(ctx.barePath);
    const db = getDb();
    const openPrBranches = new Set(
      db
        .prepare("SELECT head_branch FROM pull_requests WHERE repo_id = ? AND status = 'open'")
        .all(ctx.repo.id)
        .map((r) => r.head_branch)
    );
    const unprBranches = branches.filter(
      (b) => b.name !== ctx.repo.default_branch && !openPrBranches.has(b.name)
    );
    res.json({
      ...formatRepo(ctx.repo, req),
      branches,
      recentPushedBranches: unprBranches,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/:owner/:name/branches', async (req, res) => {
  const ctx = resolveRepoOr404(req, res);
  if (!ctx) return;
  const branches = await listBranches(ctx.barePath);
  res.json(branches);
});

router.get('/:owner/:name/tree', async (req, res) => {
  const ctx = resolveRepoOr404(req, res);
  if (!ctx) return;
  const ref = String(req.query.ref || ctx.repo.default_branch);
  const subpath = String(req.query.path || '');
  if (!isValidRef(ref) || !isSafeRelPath(subpath)) {
    return res.status(400).json({ error: 'Invalid ref or path' });
  }
  try {
    const entries = await listTree(ctx.barePath, ref, subpath);
    res.json({ ref, path: subpath, entries });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/:owner/:name/blob', async (req, res) => {
  const ctx = resolveRepoOr404(req, res);
  if (!ctx) return;
  const ref = String(req.query.ref || ctx.repo.default_branch);
  const filePath = String(req.query.path || '');
  if (!isValidRef(ref) || !filePath || !isSafeRelPath(filePath)) {
    return res.status(400).json({ error: 'Invalid ref or file path' });
  }
  try {
    const blob = await readBlob(ctx.barePath, ref, filePath);
    res.json(blob);
  } catch {
    res.status(404).json({ error: 'File not found' });
  }
});

router.get('/:owner/:name/commits', async (req, res) => {
  const ctx = resolveRepoOr404(req, res);
  if (!ctx) return;
  const ref = String(req.query.ref || ctx.repo.default_branch);
  if (!isValidRef(ref)) return res.status(400).json({ error: 'Invalid ref' });
  try {
    const commits = await listCommits(ctx.barePath, ref, req.query.limit || 40);
    res.json({ ref, commits });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/:owner/:name/commits/:sha', async (req, res) => {
  const ctx = resolveRepoOr404(req, res);
  if (!ctx) return;
  if (!isValidSha(req.params.sha)) return res.status(400).json({ error: 'Invalid commit SHA' });
  try {
    const commit = await getCommitDiff(ctx.barePath, req.params.sha);
    res.json(commit);
  } catch {
    res.status(404).json({ error: 'Commit not found' });
  }
});

router.get('/:owner/:name/compare', async (req, res) => {
  const ctx = resolveRepoOr404(req, res);
  if (!ctx) return;
  const base = String(req.query.base || ctx.repo.default_branch);
  const head = String(req.query.head || '');
  if (!isValidRef(base) || !isValidRef(head)) {
    return res.status(400).json({ error: 'Invalid base or head branch' });
  }
  try {
    const comparison = await compareBranches(ctx.barePath, base, head);
    res.json(comparison);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/:owner/:name/activity', (req, res) => {
  const ctx = resolveRepoOr404(req, res);
  if (!ctx) return;
  const db = getDb();
  const events = db
    .prepare(
      'SELECT id, actor, event_type AS eventType, summary, target_url AS targetUrl, created_at AS createdAt FROM agent_events WHERE repo_id = ? ORDER BY id DESC LIMIT 50'
    )
    .all(ctx.repo.id);
  res.json(events);
});

router.post('/:owner/:name/simulate/agent-pr', async (req, res) => {
  const ctx = resolveRepoOr404(req, res);
  if (!ctx) return;
  const db = getDb();
  const { issueNumber = null, style = 'clean', agentKey } = req.body || {};
  const issue = issueNumber
    ? db.prepare('SELECT * FROM issues WHERE repo_id = ? AND number = ?').get(ctx.repo.id, Number(issueNumber))
    : db.prepare("SELECT * FROM issues WHERE repo_id = ? AND status = 'open' ORDER BY RANDOM() LIMIT 1").get(ctx.repo.id);

  const chosenAgent = agentKey === 'priya' || agentKey === 'alex'
    ? agentKey
    : style === 'sloppy'
    ? 'alex'
    : Math.random() < 0.5
    ? 'alex'
    : 'priya';

  try {
    const result = await runAgentPrOnIssue({
      repo: ctx.repo,
      barePath: ctx.barePath,
      issue: issue || null,
      agentKey: chosenAgent,
      style: style === 'sloppy' ? 'sloppy' : 'clean',
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:owner/:name/simulate/conflict', async (req, res) => {
  const ctx = resolveRepoOr404(req, res);
  if (!ctx) return;
  try {
    const result = await simulateMergeConflict({ repo: ctx.repo, barePath: ctx.barePath });
    res.status(201).json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:owner/:name/simulate/upstream-push', async (req, res) => {
  const ctx = resolveRepoOr404(req, res);
  if (!ctx) return;
  try {
    const result = await simulateUpstreamPush({ repo: ctx.repo, barePath: ctx.barePath });
    res.status(201).json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
