import { Router } from 'express';
import { getDb, getNextPrNumber, getRepoBySlug, logAgentEvent } from '../db.js';
import { isValidRef, isValidSlug, resolveRepoPath } from '../config.js';
import { checkMergeConflict, compareBranches, mergePullRequest } from '../git/repoOps.js';
import { replyToPrComment, reviewPullRequest } from '../agents/reviewer.js';
import { agentRespondToUserReview } from '../agents/harness.js';

const router = Router({ mergeParams: true });

function formatPr(row) {
  return {
    id: row.id,
    repoId: row.repo_id,
    number: row.number,
    title: row.title,
    body: row.body,
    headBranch: row.head_branch,
    baseBranch: row.base_branch,
    headSha: row.head_sha,
    status: row.status,
    reviewStatus: row.review_status,
    linkedIssueNumber: row.linked_issue_number,
    author: row.author,
    isAgentPr: Boolean(row.is_agent_pr),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function formatReview(row) {
  return {
    id: row.id,
    prId: row.pr_id,
    commitSha: row.commit_sha,
    verdict: row.verdict,
    summary: row.summary,
    inlineComments: JSON.parse(row.inline_comments_json || '[]'),
    learningTips: JSON.parse(row.learning_tips_json || '[]'),
    checks: JSON.parse(row.checks_json || '[]'),
    provider: row.provider,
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
  const barePath = resolveRepoPath(owner, name);
  if (!repo || !barePath) {
    res.status(404).json({ error: 'Repository not found' });
    return null;
  }
  return { repo, barePath };
}

function extractIssueNumber(body, explicit) {
  if (Number.isInteger(Number(explicit)) && Number(explicit) > 0) return Number(explicit);
  const match = String(body || '').match(/(?:closes|fixes|resolves|refs)\s+#(\d+)/i);
  return match ? Number(match[1]) : null;
}

async function runAndPersistReview(db, repo, barePath, prRow) {
  const comparison = await compareBranches(barePath, prRow.base_branch, prRow.head_branch);
  const linkedIssue = prRow.linked_issue_number
    ? db.prepare('SELECT * FROM issues WHERE repo_id = ? AND number = ?').get(repo.id, prRow.linked_issue_number)
    : null;

  const review = await reviewPullRequest({ repo, barePath, pr: prRow, comparison, linkedIssue });

  db.prepare(
    `INSERT INTO pr_reviews (pr_id, commit_sha, verdict, summary, inline_comments_json, learning_tips_json, checks_json, provider)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    prRow.id,
    review.commitSha || comparison.headSha,
    review.verdict,
    review.summary,
    JSON.stringify(review.inlineComments || []),
    JSON.stringify(review.learningTips || []),
    JSON.stringify(review.checks || []),
    review.provider || 'builtin'
  );

  const nextStatus = review.verdict === 'rejected' ? 'closed' : prRow.status;
  db.prepare(
    "UPDATE pull_requests SET head_sha = ?, review_status = ?, status = ?, updated_at = datetime('now') WHERE id = ?"
  ).run(comparison.headSha, review.verdict, nextStatus, prRow.id);

  // Auto-merge clean, approved user PRs on agent-maintained repos!
  let autoMergedSha = null;
  if (
    review.verdict === 'approved' &&
    nextStatus === 'open' &&
    repo.owner_role !== 'user' &&
    Boolean(repo.auto_merge) &&
    !prRow.is_agent_pr
  ) {
    const mergeRes = await mergePullRequest(barePath, prRow.base_branch, prRow.head_branch, prRow.number, prRow.title);
    if (mergeRes.merged) {
      autoMergedSha = mergeRes.mergeSha;
      db.prepare("UPDATE pull_requests SET status = 'merged', updated_at = datetime('now') WHERE id = ?").run(prRow.id);
      if (prRow.linked_issue_number) {
        const issue = db
          .prepare('SELECT id FROM issues WHERE repo_id = ? AND number = ?')
          .get(repo.id, prRow.linked_issue_number);
        if (issue) {
          db.prepare("UPDATE issues SET status = 'closed' WHERE id = ?").run(issue.id);
          db.prepare('INSERT INTO issue_comments (issue_id, author, is_agent, body) VALUES (?, ?, 1, ?)').run(
            issue.id,
            repo.maintainer_name,
            `Closed automatically via auto-merged PR #${prRow.number} (\`${mergeRes.mergeSha.slice(0, 7)}\`).`
          );
        }
      }
      db.prepare('INSERT INTO pr_comments (pr_id, author, is_agent, body) VALUES (?, ?, 1, ?)').run(
        prRow.id,
        repo.maintainer_name,
        `All checks passed and the fix looks clean — auto-merged into \`${prRow.base_branch}\` as \`${mergeRes.mergeSha.slice(0, 7)}\`! Run \`git checkout ${prRow.base_branch} && git pull origin ${prRow.base_branch}\` locally.`
      );
      logAgentEvent(
        repo.id,
        repo.maintainer_name,
        'auto_merge',
        `Approved and auto-merged PR #${prRow.number} (\`${prRow.head_branch}\`) into \`${prRow.base_branch}\`.`,
        `/${repo.owner}/${repo.name}/pulls/${prRow.number}`
      );
    }
  } else {
    logAgentEvent(
      repo.id,
      repo.maintainer_name,
      review.verdict,
      `Reviewed PR #${prRow.number} (${prRow.head_branch}) → ${review.verdict}.`,
      `/${repo.owner}/${repo.name}/pulls/${prRow.number}`
    );
  }

  return { ...review, autoMergedSha };
}

router.get('/', (req, res) => {
  const ctx = resolveRepo(req, res);
  if (!ctx) return;
  const db = getDb();
  const status = req.query.status;
  let rows;
  if (status === 'open' || status === 'closed' || status === 'merged') {
    rows = db.prepare('SELECT * FROM pull_requests WHERE repo_id = ? AND status = ? ORDER BY number DESC').all(ctx.repo.id, status);
  } else {
    rows = db.prepare('SELECT * FROM pull_requests WHERE repo_id = ? ORDER BY number DESC').all(ctx.repo.id);
  }
  res.json(rows.map(formatPr));
});

router.post('/', async (req, res) => {
  const ctx = resolveRepo(req, res);
  if (!ctx) return;
  const { title, body = '', headBranch, baseBranch = ctx.repo.default_branch, linkedIssueNumber = null } = req.body || {};
  if (!title || String(title).trim().length < 3) {
    return res.status(400).json({ error: 'PR title must be at least 3 characters.' });
  }
  if (!isValidRef(headBranch) || !isValidRef(baseBranch)) {
    return res.status(400).json({ error: 'Invalid head or base branch name.' });
  }
  if (headBranch === baseBranch) {
    return res.status(400).json({ error: 'Head branch must differ from base branch.' });
  }

  let comparison;
  try {
    comparison = await compareBranches(ctx.barePath, baseBranch, headBranch);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const db = getDb();
  const number = getNextPrNumber(ctx.repo.id);
  const issueNum = extractIssueNumber(body, linkedIssueNumber);

  const insertRes = db
    .prepare(
      `INSERT INTO pull_requests (repo_id, number, title, body, head_branch, base_branch, head_sha, status, review_status, linked_issue_number, author)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open', 'pending', ?, 'contributor')`
    )
    .run(ctx.repo.id, number, String(title).trim(), String(body).trim(), headBranch, baseBranch, comparison.headSha, issueNum);

  const prRow = db.prepare('SELECT * FROM pull_requests WHERE id = ?').get(insertRes.lastInsertRowid);

  try {
    await runAndPersistReview(db, ctx.repo, ctx.barePath, prRow);
  } catch (err) {
    console.error('[auto-review error]', err.message);
  }

  const updated = db.prepare('SELECT * FROM pull_requests WHERE id = ?').get(prRow.id);
  const reviews = db.prepare('SELECT * FROM pr_reviews WHERE pr_id = ? ORDER BY id DESC').all(prRow.id).map(formatReview);
  res.status(201).json({ ...formatPr(updated), reviews });
});

router.get('/:number', async (req, res) => {
  const ctx = resolveRepo(req, res);
  if (!ctx) return;
  const num = Number(req.params.number);
  if (!Number.isInteger(num) || num <= 0) return res.status(400).json({ error: 'Invalid PR number' });

  const db = getDb();
  const row = db.prepare('SELECT * FROM pull_requests WHERE repo_id = ? AND number = ?').get(ctx.repo.id, num);
  if (!row) return res.status(404).json({ error: 'Pull Request not found' });

  const reviews = db.prepare('SELECT * FROM pr_reviews WHERE pr_id = ? ORDER BY id DESC').all(row.id).map(formatReview);
  const comments = db
    .prepare('SELECT id, author, is_agent AS isAgent, body, created_at AS createdAt FROM pr_comments WHERE pr_id = ? ORDER BY id ASC')
    .all(row.id)
    .map((c) => ({ ...c, isAgent: Boolean(c.isAgent) }));

  let comparison = null;
  let hasConflict = false;
  try {
    comparison = await compareBranches(ctx.barePath, row.base_branch, row.head_branch);
    if (row.status === 'open') {
      hasConflict = await checkMergeConflict(ctx.barePath, row.base_branch, row.head_branch);
    }
  } catch {
    comparison = null;
  }

  const linkedIssue = row.linked_issue_number
    ? db
        .prepare('SELECT number, title, status FROM issues WHERE repo_id = ? AND number = ?')
        .get(ctx.repo.id, row.linked_issue_number) || null
    : null;

  res.json({
    ...formatPr(row),
    reviews,
    comments,
    comparison,
    hasConflict,
    linkedIssue,
  });
});

router.post('/:number/review', async (req, res) => {
  const ctx = resolveRepo(req, res);
  if (!ctx) return;
  const num = Number(req.params.number);
  const db = getDb();
  const row = db.prepare('SELECT * FROM pull_requests WHERE repo_id = ? AND number = ?').get(ctx.repo.id, num);
  if (!row) return res.status(404).json({ error: 'Pull Request not found' });
  if (row.status === 'merged') {
    return res.status(400).json({ error: 'Cannot re-review a merged Pull Request.' });
  }

  try {
    const review = await runAndPersistReview(db, ctx.repo, ctx.barePath, row);
    const updated = db.prepare('SELECT * FROM pull_requests WHERE id = ?').get(row.id);
    const reviews = db.prepare('SELECT * FROM pr_reviews WHERE pr_id = ? ORDER BY id DESC').all(row.id).map(formatReview);
    res.json({ ...formatPr(updated), latestReview: review, reviews });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:number/comments', async (req, res) => {
  const ctx = resolveRepo(req, res);
  if (!ctx) return;
  const num = Number(req.params.number);
  const body = String(req.body?.body || '').trim();
  const askMaintainer = Boolean(req.body?.askMaintainer);
  if (!body) return res.status(400).json({ error: 'Comment cannot be empty.' });

  const db = getDb();
  const pr = db.prepare('SELECT * FROM pull_requests WHERE repo_id = ? AND number = ?').get(ctx.repo.id, num);
  if (!pr) return res.status(404).json({ error: 'Pull Request not found' });

  const userRes = db
    .prepare('INSERT INTO pr_comments (pr_id, author, is_agent, body) VALUES (?, ?, 0, ?)')
    .run(pr.id, 'contributor', body);
  const userComment = db
    .prepare('SELECT id, author, is_agent AS isAgent, body, created_at AS createdAt FROM pr_comments WHERE id = ?')
    .get(userRes.lastInsertRowid);

  const created = [{ ...userComment, isAgent: false }];

  if (askMaintainer || body.includes(`@${ctx.repo.maintainer_name}`) || /@maintainer/i.test(body)) {
    const latestReview = db.prepare('SELECT * FROM pr_reviews WHERE pr_id = ? ORDER BY id DESC LIMIT 1').get(pr.id);
    const reply = await replyToPrComment({ repo: ctx.repo, pr, latestReview, userMessage: body });
    const agentRes = db
      .prepare('INSERT INTO pr_comments (pr_id, author, is_agent, body) VALUES (?, ?, 1, ?)')
      .run(pr.id, ctx.repo.maintainer_name, reply.body);
    const agentComment = db
      .prepare('SELECT id, author, is_agent AS isAgent, body, created_at AS createdAt FROM pr_comments WHERE id = ?')
      .get(agentRes.lastInsertRowid);
    created.push({ ...agentComment, isAgent: true });
  }

  res.status(201).json({ comments: created });
});

router.post('/:number/merge', async (req, res) => {
  const ctx = resolveRepo(req, res);
  if (!ctx) return;
  const num = Number(req.params.number);
  const db = getDb();
  const pr = db.prepare('SELECT * FROM pull_requests WHERE repo_id = ? AND number = ?').get(ctx.repo.id, num);
  if (!pr) return res.status(404).json({ error: 'Pull Request not found' });
  if (pr.status !== 'open') {
    return res.status(400).json({ error: `Pull Request is already ${pr.status}.` });
  }
  if (pr.review_status !== 'approved') {
    return res.status(400).json({
      error: 'Pull Request must be approved by the maintainer agent before merging.',
    });
  }

  const result = await mergePullRequest(ctx.barePath, pr.base_branch, pr.head_branch, pr.number, pr.title);
  if (!result.merged) {
    return res.status(409).json(result);
  }

  db.prepare("UPDATE pull_requests SET status = 'merged', updated_at = datetime('now') WHERE id = ?").run(pr.id);

  // Close linked issue automatically like GitHub does
  if (pr.linked_issue_number) {
    const issue = db
      .prepare('SELECT id FROM issues WHERE repo_id = ? AND number = ?')
      .get(ctx.repo.id, pr.linked_issue_number);
    if (issue) {
      db.prepare("UPDATE issues SET status = 'closed' WHERE id = ?").run(issue.id);
      db.prepare('INSERT INTO issue_comments (issue_id, author, is_agent, body) VALUES (?, ?, 1, ?)').run(
        issue.id,
        ctx.repo.maintainer_name,
        `Closed automatically via merged PR #${pr.number} (\`${result.mergeSha.slice(0, 7)}\`). Nice contribution!`
      );
    }
  }

  db.prepare('INSERT INTO pr_comments (pr_id, author, is_agent, body) VALUES (?, ?, 1, ?)').run(
    pr.id,
    ctx.repo.maintainer_name,
    `Merged into \`${pr.base_branch}\` as \`${result.mergeSha.slice(0, 7)}\`. Run \`git checkout ${pr.base_branch} && git pull origin ${pr.base_branch}\` locally to sync your clone.`
  );

  const updated = db.prepare('SELECT * FROM pull_requests WHERE id = ?').get(pr.id);
  res.json({ ...formatPr(updated), mergeSha: result.mergeSha });
});

router.post('/:number/user-review', async (req, res) => {
  const ctx = resolveRepo(req, res);
  if (!ctx) return;
  const num = Number(req.params.number);
  const verdict = req.body?.verdict;
  const comment = String(req.body?.comment || '').trim();
  if (!['approved', 'changes_requested', 'rejected'].includes(verdict)) {
    return res.status(400).json({ error: 'Verdict must be approved, changes_requested, or rejected.' });
  }
  const db = getDb();
  const pr = db.prepare('SELECT * FROM pull_requests WHERE repo_id = ? AND number = ?').get(ctx.repo.id, num);
  if (!pr) return res.status(404).json({ error: 'Pull Request not found' });
  if (pr.status === 'merged') {
    return res.status(400).json({ error: 'Cannot review a merged PR.' });
  }

  const nextStatus = verdict === 'rejected' ? 'closed' : 'open';
  db.prepare("UPDATE pull_requests SET review_status = ?, status = ?, updated_at = datetime('now') WHERE id = ?").run(
    verdict,
    nextStatus,
    pr.id
  );

  const label = verdict === 'approved' ? 'Approved' : verdict === 'rejected' ? 'Rejected' : 'Requested changes';
  db.prepare('INSERT INTO pr_comments (pr_id, author, is_agent, body) VALUES (?, ?, 0, ?)').run(
    pr.id,
    'you',
    `**${label}:** ${comment || (verdict === 'approved' ? 'LGTM!' : 'Please address feedback.')}`
  );

  let agentResponse = null;
  if (pr.is_agent_pr) {
    agentResponse = await agentRespondToUserReview({
      repo: ctx.repo,
      barePath: ctx.barePath,
      pr,
      userFeedback: comment || label,
      verdict,
    });
  }

  const updated = db.prepare('SELECT * FROM pull_requests WHERE id = ?').get(pr.id);
  res.json({ ...formatPr(updated), agentResponse });
});

router.post('/:number/state', (req, res) => {
  const ctx = resolveRepo(req, res);
  if (!ctx) return;
  const num = Number(req.params.number);
  const nextStatus = req.body?.status;
  if (nextStatus !== 'open' && nextStatus !== 'closed') {
    return res.status(400).json({ error: 'Status must be open or closed.' });
  }
  const db = getDb();
  const pr = db.prepare('SELECT * FROM pull_requests WHERE repo_id = ? AND number = ?').get(ctx.repo.id, num);
  if (!pr) return res.status(404).json({ error: 'Pull Request not found' });
  if (pr.status === 'merged') {
    return res.status(400).json({ error: 'Cannot change state of a merged PR.' });
  }
  db.prepare("UPDATE pull_requests SET status = ?, updated_at = datetime('now') WHERE id = ?").run(nextStatus, pr.id);
  const updated = db.prepare('SELECT * FROM pull_requests WHERE id = ?').get(pr.id);
  res.json(formatPr(updated));
});

export default router;
