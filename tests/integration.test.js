import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localforge-test-data-'));
const tmpCloneRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'localforge-test-clone-'));
process.env.LOCALFORGE_DATA_DIR = tmpDataDir;

const { startServer } = await import('../server/index.js');
const { closeDb } = await import('../server/db.js');
const { stopSimulator } = await import('../server/agents/simulator.js');

let server;
let port;
let baseUrl;

async function git(args, cwd) {
  return execFileAsync('git', args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
}

async function apiJson(route, opts = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

test('LocalForge end-to-end Git contribution lifecycle & security', async (t) => {
  const started = await startServer(0);
  server = started.server;
  port = started.port;
  baseUrl = `http://127.0.0.1:${port}`;

  t.after(() => {
    stopSimulator();
    server.close();
    closeDb();
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
    fs.rmSync(tmpCloneRoot, { recursive: true, force: true });
  });

  // 1. Fresh boot starts with 2 clean starter repos (0 issues, agents inactive)
  const { status: reposStatus, data: repos } = await apiJson('/api/repos');
  assert.equal(reposStatus, 200);
  assert.equal(repos.length, 2);
  const sc = repos.find((r) => r.owner === 'open-labs' && r.name === 'stringcraft');
  const pt = repos.find((r) => r.owner === 'open-labs' && r.name === 'pytask-cli');
  assert.ok(sc && pt);
  assert.equal(sc.stats.openIssues, 0);
  assert.equal(pt.stats.openIssues, 0);
  assert.equal(sc.isActive, false);
  assert.equal(pt.isActive, false);

  // Mark stringcraft as "Working on this" -> wakes agents & seeds starter issues
  const { status: activeStatus, data: activeRepo } = await apiJson('/api/repos/open-labs/stringcraft/active', {
    method: 'POST',
    body: { active: true },
  });
  assert.equal(activeStatus, 200);
  assert.equal(activeRepo.isActive, true);
  assert.ok(activeRepo.stats.openIssues >= 4);

  const { status: detailStatus, data: detailRepo } = await apiJson('/api/repos/open-labs/stringcraft');
  assert.equal(detailStatus, 200);
  assert.ok(detailRepo.branches.some((b) => b.name === 'main' && b.sha.length >= 7));

  // 2. Real git clone via Smart HTTP
  const cloneUrl = `${baseUrl}/open-labs/stringcraft.git`;
  await git(['clone', cloneUrl, 'stringcraft'], tmpCloneRoot);
  const repoDir = path.join(tmpCloneRoot, 'stringcraft');
  await git(['config', 'user.name', 'Test Learner'], repoDir);
  await git(['config', 'user.email', 'learner@local.test'], repoDir);

  assert.ok(fs.existsSync(path.join(repoDir, 'README.md')));
  assert.ok(fs.existsSync(path.join(repoDir, 'CONTRIBUTING.md')));
  assert.ok(fs.existsSync(path.join(repoDir, 'CODE_OF_CONDUCT.md')));

  // 3. Direct push to main MUST be rejected by pre-receive hook
  fs.appendFileSync(path.join(repoDir, 'README.md'), '\nDirect edit test\n');
  await git(['add', 'README.md'], repoDir);
  await git(['commit', '-m', 'chore: direct push attempt'], repoDir);
  await assert.rejects(
    () => git(['push', 'origin', 'main'], repoDir),
    (err) => err.stderr.includes("direct pushes to 'main' are blocked")
  );
  // Reset local main back to origin/main
  await git(['reset', '--hard', 'origin/main'], repoDir);

  // 4. Bad branch with console.log and non-conventional commit -> changes_requested
  await git(['checkout', '-b', 'badbranch'], repoDir);
  const srcPath = path.join(repoDir, 'src/index.js');
  const origSrc = fs.readFileSync(srcPath, 'utf8');
  fs.writeFileSync(srcPath, origSrc.replace("return input", "console.log('debug');\n  return input"));
  await git(['add', 'src/index.js'], repoDir);
  await git(['commit', '-m', 'updated code'], repoDir);
  await git(['push', '-u', 'origin', 'badbranch'], repoDir);

  const { status: badPrStatus, data: badPr } = await apiJson('/api/repos/open-labs/stringcraft/pulls', {
    method: 'POST',
    body: { title: 'try fix', body: 'did something', headBranch: 'badbranch', baseBranch: 'main' },
  });
  assert.equal(badPrStatus, 201, `Expected 201, got ${badPrStatus}: ${JSON.stringify(badPr)}`);
  assert.equal(badPr.reviewStatus, 'changes_requested');
  assert.ok(badPr.reviews[0].inlineComments.length >= 1);
  const mergeBlocked = await apiJson(`/api/repos/open-labs/stringcraft/pulls/${badPr.number}/merge`, { method: 'POST' });
  assert.equal(mergeBlocked.status, 400);

  // 5. Critical policy violation (secret committed) -> rejected & PR closed
  await git(['checkout', '-b', 'fix/secret-leak', 'origin/main'], repoDir);
  fs.appendFileSync(path.join(repoDir, 'src/index.js'), "\nconst leaked = 'sk-1234567890abcdefghijklmnop';\n");
  await git(['add', 'src/index.js'], repoDir);
  await git(['commit', '-m', 'fix: add config'], repoDir);
  await git(['push', '-u', 'origin', 'fix/secret-leak'], repoDir);

  const { data: secPr } = await apiJson('/api/repos/open-labs/stringcraft/pulls', {
    method: 'POST',
    body: { title: 'fix: config', body: 'test', headBranch: 'fix/secret-leak', baseBranch: 'main' },
  });
  assert.equal(secPr.reviewStatus, 'rejected');
  assert.equal(secPr.status, 'closed');

  // 6. Proper fix branch for issue #1 with test -> approved -> merge -> git pull
  await git(['checkout', '-b', 'fix/issue-1', 'origin/main'], repoDir);
  const fixedSrc = origSrc.replace(
    ".replace(/[^a-z0-9]+/g, '-');",
    ".replace(/[^a-z0-9]+/g, '-')\n    .replace(/^-+|-+$/g, '');"
  );
  fs.writeFileSync(srcPath, fixedSrc);
  const testPath = path.join(repoDir, 'test/index.test.js');
  const origTest = fs.readFileSync(testPath, 'utf8');
  fs.writeFileSync(
    testPath,
    origTest + "\ntest('slugify trims outer hyphens', () => {\n  assert.equal(slugify('  Hello World!  '), 'hello-world');\n});\n"
  );
  await git(['add', 'src/index.js', 'test/index.test.js'], repoDir);
  await git(['commit', '-m', 'fix: trim leading and trailing hyphens in slugify'], repoDir);
  await git(['push', '-u', 'origin', 'fix/issue-1'], repoDir);

  const { status: goodPrStatus, data: goodPr } = await apiJson('/api/repos/open-labs/stringcraft/pulls', {
    method: 'POST',
    body: {
      title: 'fix: trim leading and trailing hyphens in slugify',
      body: 'Strips outer hyphens and adds regression tests.\n\nCloses #1',
      headBranch: 'fix/issue-1',
      baseBranch: 'main',
      linkedIssueNumber: 1,
    },
  });
  assert.equal(goodPrStatus, 201);
  assert.equal(goodPr.reviewStatus, 'approved');
  assert.equal(goodPr.status, 'merged'); // auto-merged by lead maintainer agent!

  const testCheck = goodPr.reviews[0].checks.find((c) => c.id === 'test-suite');
  assert.equal(testCheck.status, 'pass');

  // Pull main in cloned repo and confirm auto-merged fix arrived
  await git(['checkout', 'main'], repoDir);
  await git(['pull', 'origin', 'main'], repoDir);
  const pulledSrc = fs.readFileSync(srcPath, 'utf8');
  assert.ok(pulledSrc.includes(".replace(/^-+|-+$/g, '')"));

  // Confirm linked issue #1 was automatically closed
  const { data: issue1 } = await apiJson('/api/repos/open-labs/stringcraft/issues/1');
  assert.equal(issue1.status, 'closed');

  // 7. Security checks: path traversal & invalid ref rejected
  const trav = await apiJson('/api/repos/open-labs/stringcraft/blob?ref=main&path=../../etc/passwd');
  assert.equal(trav.status, 400);
  const badRef = await apiJson('/api/repos/open-labs/stringcraft/tree?ref=--upload-pack=evil');
  assert.equal(badRef.status, 400);

  // 8. Practice repo generator creates a user-owned repo
  const { status: genStatus, data: genRepo } = await apiJson('/api/repos/generate', {
    method: 'POST',
    body: {
      owner: 'you',
      name: 'date-helpers',
      language: 'javascript',
      difficulty: 'beginner',
      prompt: 'duration formatting',
      ownerRole: 'user',
    },
  });
  assert.equal(genStatus, 201);
  assert.equal(genRepo.name, 'date-helpers');
  assert.equal(genRepo.ownerRole, 'user');
  assert.equal(genRepo.autoMerge, false);

  // 9. Agent opens sloppy PR on user-owned repo -> user requests changes -> agent responds
  const { status: agentPrStatus, data: agentPr } = await apiJson('/api/repos/you/date-helpers/simulate/agent-pr', {
    method: 'POST',
    body: { style: 'sloppy' },
  });
  assert.equal(agentPrStatus, 201);
  assert.ok(agentPr.prNumber >= 1);

  const { status: urStatus, data: urRes } = await apiJson(
    `/api/repos/you/date-helpers/pulls/${agentPr.prNumber}/user-review`,
    {
      method: 'POST',
      body: { verdict: 'changes_requested', comment: 'Remove the debug console.log please.' },
    }
  );
  assert.equal(urStatus, 200);
  assert.equal(urRes.reviewStatus, 'changes_requested');
  assert.ok(urRes.agentResponse);

  // 10. Upstream push advances main
  const { status: upStatus, data: upRes } = await apiJson('/api/repos/you/date-helpers/simulate/upstream-push', {
    method: 'POST',
  });
  assert.equal(upStatus, 201);
  assert.ok(upRes.shortSha);

  // 11. Merge conflict simulation creates a REAL git merge conflict detected by merge-tree
  const { status: confStatus, data: confRes } = await apiJson('/api/repos/you/date-helpers/simulate/conflict', {
    method: 'POST',
  });
  assert.equal(confStatus, 201);
  const { data: conflictPr } = await apiJson(`/api/repos/you/date-helpers/pulls/${confRes.conflictPrNumber}`);
  assert.equal(conflictPr.hasConflict, true);

  // Activity feed records agent events
  const { data: activity } = await apiJson('/api/repos/you/date-helpers/activity');
  assert.ok(activity.some((e) => e.eventType === 'merge_conflict'));
  assert.ok(activity.some((e) => e.eventType === 'upstream_push'));

  // 12. One-click auto-generator by difficulty (no name or prompt required!)
  const { status: autoGenStatus, data: autoRepo } = await apiJson('/api/repos/generate', {
    method: 'POST',
    body: { autoGenerate: true, difficulty: 'hard', language: 'javascript', ownerRole: 'user', activateNow: false },
  });
  assert.equal(autoGenStatus, 201);
  assert.equal(autoRepo.difficulty, 'hard');
  assert.equal(autoRepo.ownerRole, 'user');
  assert.equal(autoRepo.isActive, false);
  assert.ok(autoRepo.name.length > 0);

  // 13. Seed Reset wipes custom repos/issues/PRs/activity & restores 2 clean starter repos (0 issues, inactive)
  const { status: resetStatus, data: resetData } = await apiJson('/api/system/reset', { method: 'POST' });
  assert.equal(resetStatus, 200);
  assert.equal(resetData.ok, true);
  assert.equal(resetData.reposCount, 2);

  const { data: afterRepos } = await apiJson('/api/repos');
  assert.equal(afterRepos.length, 2);
  assert.ok(afterRepos.every((r) => r.stats.openIssues === 0 && r.stats.openPrs === 0 && r.isActive === false));
});
