import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ALLOWED_TEST_COMMANDS, CI_TIMEOUT_MS, isSafeRelPath, isValidRef } from '../config.js';
import { getDb, getNextIssueNumber, getNextPrNumber, logAgentEvent } from '../db.js';
import { compareBranches, mergePullRequest, readBlob } from './../git/repoOps.js';
import { runCiChecks } from '../ci/runner.js';
import { callLlm, extractJson } from './llmClient.js';
import {
  TEAM_AGENTS,
  buildAgentPatchPrompt,
  buildRoastReviewPrompt,
  buildScaffoldRepoPrompt,
} from './roles.js';

const execFileAsync = promisify(execFile);

async function runGit(args, { cwd, env } = {}) {
  return execFileAsync('git', args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(env || {}) },
    maxBuffer: 4 * 1024 * 1024,
    timeout: 15_000,
  });
}

export async function runRepoTestsInDir(dir, testCommand) {
  const spec = ALLOWED_TEST_COMMANDS.get(testCommand);
  if (!spec) {
    return { ok: false, output: `Unsupported test command: ${testCommand}` };
  }
  const minimalEnv = {
    PATH: process.env.PATH || '/usr/bin:/bin:/opt/homebrew/bin',
    NODE_ENV: 'test',
    PYTHONDONTWRITEBYTECODE: '1',
  };
  try {
    const { stdout, stderr } = await execFileAsync(spec.cmd, spec.args, {
      cwd: dir,
      env: minimalEnv,
      timeout: CI_TIMEOUT_MS,
      maxBuffer: 512 * 1024,
    });
    return { ok: true, output: [stdout, stderr].filter(Boolean).join('\n').slice(-2000) };
  } catch (err) {
    return {
      ok: false,
      output: [err.stdout, err.stderr, err.message].filter(Boolean).join('\n').slice(-2000),
    };
  }
}

function writeSafeFiles(baseDir, filesObj) {
  const written = [];
  for (const [relPath, content] of Object.entries(filesObj || {})) {
    const clean = String(relPath).replace(/^\/+/, '');
    if (!clean || !isSafeRelPath(clean) || typeof content !== 'string') continue;
    if (clean === 'LICENSE' || clean === 'CODE_OF_CONDUCT.md') continue;
    const abs = path.resolve(baseDir, clean);
    if (!abs.startsWith(path.resolve(baseDir) + path.sep)) continue;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
    written.push(clean);
  }
  return written;
}

export async function scaffoldCustomRepoFiles({ name, prompt, language, difficulty }) {
  const isPy = language === 'python';
  const testCommand = isPy ? 'python3 -m unittest discover -s tests' : 'node --test';

  let lastFailure = '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const p = buildScaffoldRepoPrompt({ name, prompt, language, difficulty, testFailure: lastFailure });
    let res;
    try {
      res = await callLlm({
        systemPrompt: p.systemPrompt,
        userPrompt: p.userPrompt,
        jsonMode: true,
        maxTokens: p.maxTokens,
      });
    } catch {
      return null;
    }
    if (!res || !res.text) return null;

    const parsed = extractJson(res.text);
    if (!parsed || !parsed.files || typeof parsed.files !== 'object' || Object.keys(parsed.files).length < 2) {
      lastFailure = 'Invalid JSON structure or missing files object.';
      continue;
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localforge-scaffold-'));
    try {
      if (!isPy) {
        fs.writeFileSync(
          path.join(tmpDir, 'package.json'),
          JSON.stringify({ name, version: '0.1.0', type: 'module', scripts: { test: 'node --test' } }, null, 2) + '\n',
          'utf8'
        );
      }
      const written = writeSafeFiles(tmpDir, parsed.files);
      if (written.length < 2) {
        lastFailure = 'Too few valid source/test files generated.';
        continue;
      }
      const testRun = await runRepoTestsInDir(tmpDir, testCommand);
      if (testRun.ok) {
        const sanitizedFiles = {};
        for (const rel of written) {
          sanitizedFiles[rel] = fs.readFileSync(path.join(tmpDir, rel), 'utf8');
        }
        const issues = Array.isArray(parsed.issues) && parsed.issues.length > 0
          ? parsed.issues.slice(0, 4).map((iss) => ({
              title: String(iss.title || 'Add edge-case validation').slice(0, 120),
              labels: Array.isArray(iss.labels) ? iss.labels.map(String).slice(0, 3) : ['enhancement', 'good first issue'],
              body: String(iss.body || 'Improve input validation and add unit tests.'),
              hint: String(iss.hint || 'Check the main function in src/ and write a focused unit test.'),
            }))
          : [];
        return {
          description: String(parsed.description || prompt).slice(0, 260),
          files: sanitizedFiles,
          issues,
          provider: res.provider,
        };
      }
      lastFailure = testRun.output;
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
  return null;
}

function collectEditableFiles(repoDir) {
  const result = {};
  const scan = (sub) => {
    const abs = path.join(repoDir, sub);
    if (!fs.existsSync(abs)) return;
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const rel = path.join(sub, entry.name).replaceAll('\\', '/');
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '__pycache__' || entry.name === '.git') continue;
        scan(rel);
      } else if (/\.(js|mjs|cjs|py|md)$/.test(entry.name) && entry.name !== '__init__.py') {
        const full = path.join(repoDir, rel);
        if (fs.statSync(full).size < 20_000) {
          result[rel] = fs.readFileSync(full, 'utf8');
        }
      }
    }
  };
  scan('src');
  scan('test');
  scan('tests');
  return result;
}

function sanitizeBranchName(raw, fallback) {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9/_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return isValidRef(clean) && clean !== 'main' ? clean : fallback;
}

function applyDeterministicFallbackPatch(repoDir, repo, issue, agent, style) {
  const files = collectEditableFiles(repoDir);
  const srcPath = Object.keys(files).find((f) => f.startsWith('src/'));
  if (!srcPath) return null;

  const orig = files[srcPath];
  const isPy = repo.language === 'python';
  const commentLine = isPy
    ? `\n# Agent update by @${agent.handle}: note for issue #${issue ? issue.number : 0}\n`
    : `\n// Agent update by @${agent.handle}: note for issue #${issue ? issue.number : 0}\n`;

  const updated =
    style === 'sloppy'
      ? isPy
        ? `${orig}${commentLine}def _debug_check():\n    print("quick debug")\n`
        : `${orig}${commentLine}export function _debugCheck() {\n  console.log('quick debug');\n  return true;\n}\n`
      : isPy
        ? `${orig}${commentLine}def module_version():\n    return "0.2.0"\n`
        : `${orig}${commentLine}export function moduleVersion() {\n  return '0.2.0';\n}\n`;

  const edits = { [srcPath]: updated };
  const suffix = Date.now().toString(36).slice(-4);
  const branch =
    style === 'sloppy'
      ? `quick-fix-${suffix}`
      : `feat/${agent.handle.split('-')[0]}-issue-${issue ? issue.number : suffix}-${suffix}`;

  return {
    branch,
    commitMessage:
      style === 'sloppy'
        ? 'wip quick fix'
        : `feat: add helper update for #${issue ? issue.number : 'repo'}`,
    prTitle:
      style === 'sloppy'
        ? `quick update ${issue ? `for #${issue.number}` : ''}`.trim()
        : `feat: address ${issue ? `#${issue.number} - ${issue.title.slice(0, 48)}` : 'repo maintenance'}`,
    prBody:
      style === 'sloppy'
        ? 'pushed this fast, should work lol'
        : `## Summary\nAutomated PR from @${agent.handle}${issue ? ` addressing #${issue.number}` : ''}.\n\n${issue ? `Closes #${issue.number}` : ''}`,
    edits,
    replyComment:
      style === 'sloppy'
        ? 'Shipped this quickly between tasks — let me know if CI yells at me.'
        : 'Implemented the requested update and verified locally. Ready for review!',
    provider: 'builtin',
  };
}

async function generateRoastComment({ repo, pr, authorHandle, reviewerHandle, diff, ciChecks }) {
  const prompt = buildRoastReviewPrompt({ repo, pr, authorHandle, reviewerHandle, diff, ciChecks });
  try {
    const res = await callLlm({
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      jsonMode: false,
      maxTokens: prompt.maxTokens,
    });
    if (res && res.text.trim()) {
      return res.text.trim().slice(0, 700);
    }
  } catch {
    // fallback below
  }

  const failed = ciChecks.filter((c) => c.status === 'fail');
  if (failed.length > 0) {
    return `@${authorHandle} did you even glance at \`CONTRIBUTING.md\` before pushing \`${pr.head_branch}\`? ${failed.map((f) => f.name).join(' and ')} just went bright red. Clean it up before @maya-maintainer closes this on sight.`;
  }
  return `Surprised — @${authorHandle} actually pushed a clean branch this time (\`${pr.head_branch}\`). Still keeping an eye on those edge cases though.`;
}

export async function runAgentPrOnIssue({ repo, barePath, issue = null, agentKey = 'alex', style = 'clean' }) {
  const agent = TEAM_AGENTS[agentKey] || TEAM_AGENTS.alex;
  const peer = agentKey === 'priya' ? TEAM_AGENTS.alex : TEAM_AGENTS.priya;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localforge-agent-pr-'));

  try {
    await runGit(['clone', '--branch', repo.default_branch, barePath, tmpDir]);
    await runGit(['config', 'user.name', agent.name], { cwd: tmpDir });
    await runGit(['config', 'user.email', `${agent.handle}@localforge.local`], { cwd: tmpDir });

    const filesMap = collectEditableFiles(tmpDir);
    let patchPlan = null;
    let lastFailure = '';

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const p = buildAgentPatchPrompt({ repo, issue, filesMap, agent, style, testFailure: lastFailure });
      try {
        const res = await callLlm({
          systemPrompt: p.systemPrompt,
          userPrompt: p.userPrompt,
          jsonMode: true,
          maxTokens: p.maxTokens,
        });
        if (res && res.text) {
          const parsed = extractJson(res.text);
          if (parsed && parsed.edits && typeof parsed.edits === 'object' && Object.keys(parsed.edits).length > 0) {
            writeSafeFiles(tmpDir, parsed.edits);
            const testRun = await runRepoTestsInDir(tmpDir, repo.test_command);
            if (testRun.ok || style === 'sloppy') {
              patchPlan = {
                ...parsed,
                provider: res.provider,
              };
              break;
            }
            lastFailure = testRun.output;
            await runGit(['checkout', '--', '.'], { cwd: tmpDir });
          }
        } else {
          break;
        }
      } catch {
        break;
      }
    }

    if (!patchPlan) {
      patchPlan = applyDeterministicFallbackPatch(tmpDir, repo, issue, agent, style);
      if (!patchPlan) {
        throw new Error('Could not find editable files under src/ to prepare an agent PR.');
      }
      writeSafeFiles(tmpDir, patchPlan.edits);
    }

    const suffix = Date.now().toString(36).slice(-4);
    const defaultBranch = style === 'sloppy' ? `quick-fix-${suffix}` : `fix/${agentKey}-${suffix}`;
    let branchName = sanitizeBranchName(patchPlan.branch, defaultBranch);
    // Avoid colliding with existing branch names
    const { stdout: existingRefs } = await runGit(['ls-remote', '--heads', 'origin', branchName], { cwd: tmpDir });
    if (existingRefs.trim()) {
      branchName = `${branchName}-${suffix}`.slice(0, 48);
    }

    await runGit(['checkout', '-b', branchName], { cwd: tmpDir });
    await runGit(['add', '-A'], { cwd: tmpDir });
    const { stdout: statusOut } = await runGit(['status', '--porcelain'], { cwd: tmpDir });
    if (!statusOut.trim()) {
      const fallback = applyDeterministicFallbackPatch(tmpDir, repo, issue, agent, style);
      writeSafeFiles(tmpDir, fallback.edits);
      await runGit(['add', '-A'], { cwd: tmpDir });
      patchPlan = { ...patchPlan, ...fallback };
    }

    const commitMsg = String(patchPlan.commitMessage || (style === 'sloppy' ? 'quick update' : 'fix: update implementation')).trim().slice(0, 120);
    await runGit(['commit', '-m', commitMsg], { cwd: tmpDir });
    await runGit(['push', '-u', 'origin', branchName], { cwd: tmpDir });
    const { stdout: shaOut } = await runGit(['rev-parse', 'HEAD'], { cwd: tmpDir });
    const headSha = shaOut.trim();

    const db = getDb();
    const prNumber = getNextPrNumber(repo.id);
    const prTitle = String(patchPlan.prTitle || commitMsg).trim().slice(0, 120);
    const prBody = String(patchPlan.prBody || `Submitted by @${agent.handle}.`).trim();
    const linkedIssueNum = issue ? issue.number : null;

    const prRes = db
      .prepare(
        `INSERT INTO pull_requests (repo_id, number, title, body, head_branch, base_branch, head_sha, status, review_status, linked_issue_number, author, is_agent_pr)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', 'pending', ?, ?, 1)`
      )
      .run(repo.id, prNumber, prTitle, prBody, branchName, repo.default_branch, headSha, linkedIssueNum, agent.handle);

    const prRow = db.prepare('SELECT * FROM pull_requests WHERE id = ?').get(prRes.lastInsertRowid);
    const comparison = await compareBranches(barePath, repo.default_branch, branchName);
    const ciResult = await runCiChecks({ repo, barePath, pr: prRow, comparison });

    // Generate authentic peer roast / review comment
    const roast = await generateRoastComment({
      repo,
      pr: prRow,
      authorHandle: agent.handle,
      reviewerHandle: peer.handle,
      diff: comparison.diff,
      ciChecks: ciResult.checks,
    });

    db.prepare('INSERT INTO pr_comments (pr_id, author, is_agent, body) VALUES (?, ?, 1, ?)').run(
      prRow.id,
      peer.handle,
      roast
    );

    if (style === 'sloppy') {
      db.prepare('INSERT INTO pr_comments (pr_id, author, is_agent, body) VALUES (?, ?, 1, ?)').run(
        prRow.id,
        agent.handle,
        `Haha fair point @${peer.handle}, I rushed that branch. Waiting for maintainer review before I clean it up.`
      );
    }

    // Store initial CI check snapshot as review only if agent-owned repo; on user-owned repo keep status pending so user reviews!
    const hasCritical = ciResult.checks.some((c) => c.critical && c.status === 'fail');
    const hasFail = ciResult.checks.some((c) => c.status === 'fail');
    const autoVerdict = hasCritical ? 'rejected' : hasFail ? 'changes_requested' : 'approved';

    db.prepare(
      `INSERT INTO pr_reviews (pr_id, commit_sha, verdict, summary, inline_comments_json, learning_tips_json, checks_json, provider)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      prRow.id,
      headSha,
      autoVerdict,
      style === 'sloppy'
        ? `Automated CI caught issues on @${agent.handle}'s rushed PR. You can request changes or reject it!`
        : `Automated CI completed on @${agent.handle}'s PR. ${repo.owner_role === 'user' ? 'Waiting for your review and merge decision.' : 'Peer review posted below.'}`,
      '[]',
      JSON.stringify(['Notice how CI enforces the same branch naming, Conventional Commits, and test rules on teammates too.']),
      JSON.stringify(ciResult.checks),
      patchPlan.provider || 'builtin'
    );

    if (repo.owner_role !== 'user') {
      db.prepare("UPDATE pull_requests SET review_status = ?, updated_at = datetime('now') WHERE id = ?").run(
        autoVerdict,
        prRow.id
      );
    }

    logAgentEvent(
      repo.id,
      agent.handle,
      style === 'sloppy' ? 'sloppy_pr' : 'agent_pr',
      `Opened PR #${prNumber} (${branchName}): "${prTitle}" — @${peer.handle} jumped in to review.`,
      `/${repo.owner}/${repo.name}/pulls/${prNumber}`
    );

    return {
      prNumber,
      branch: branchName,
      author: agent.handle,
      reviewer: peer.handle,
      roast,
      style,
      provider: patchPlan.provider || 'builtin',
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function agentRespondToUserReview({ repo, barePath, pr, userFeedback, verdict }) {
  const agent = Object.values(TEAM_AGENTS).find((a) => a.handle === pr.author) || TEAM_AGENTS.alex;
  const db = getDb();

  if (verdict !== 'changes_requested') {
    const reply =
      verdict === 'approved'
        ? `Thanks for the approval! Ready to merge whenever you are.`
        : `Understood — fair rejection. I'll clean up my approach and open a fresh PR next time.`;
    db.prepare('INSERT INTO pr_comments (pr_id, author, is_agent, body) VALUES (?, ?, 1, ?)').run(
      pr.id,
      agent.handle,
      reply
    );
    logAgentEvent(
      repo.id,
      agent.handle,
      'user_review_response',
      `Responded to your ${verdict} review on PR #${pr.number}.`,
      `/${repo.owner}/${repo.name}/pulls/${pr.number}`
    );
    return { updated: false, reply };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localforge-agent-fix-'));
  try {
    await runGit(['clone', '--branch', pr.head_branch, barePath, tmpDir]);
    await runGit(['config', 'user.name', agent.name], { cwd: tmpDir });
    await runGit(['config', 'user.email', `${agent.handle}@localforge.local`], { cwd: tmpDir });

    const filesMap = collectEditableFiles(tmpDir);
    const issue = pr.linked_issue_number
      ? db.prepare('SELECT * FROM issues WHERE repo_id = ? AND number = ?').get(repo.id, pr.linked_issue_number)
      : null;

    let replyText = `Addressed your feedback on \`${pr.head_branch}\` and pushed an updated commit!`;
    let patched = false;

    const p = buildAgentPatchPrompt({ repo, issue, filesMap, agent, style: 'clean', userFeedback });
    try {
      const res = await callLlm({
        systemPrompt: p.systemPrompt,
        userPrompt: p.userPrompt,
        jsonMode: true,
        maxTokens: p.maxTokens,
      });
      if (res && res.text) {
        const parsed = extractJson(res.text);
        if (parsed && parsed.edits && typeof parsed.edits === 'object') {
          writeSafeFiles(tmpDir, parsed.edits);
          const testRun = await runRepoTestsInDir(tmpDir, repo.test_command);
          if (testRun.ok) {
            patched = true;
            if (parsed.replyComment) replyText = String(parsed.replyComment).slice(0, 600);
          } else {
            await runGit(['checkout', '--', '.'], { cwd: tmpDir });
          }
        }
      }
    } catch {
      // fall through
    }

    if (!patched) {
      // Deterministic cleanup: remove any _debugCheck / debug prints and push a clean commit
      for (const [rel, content] of Object.entries(filesMap)) {
        if (!rel.startsWith('src/')) continue;
        const cleaned = content
          .replace(/\nexport function _debugCheck\(\) \{[\s\S]*?\}\n?/g, '\n')
          .replace(/\ndef _debug_check\(\):[\s\S]*?print\(.*\)\n?/g, '\n')
          .replace(/^\s*console\.log\(.*\);\s*$/gm, '');
        if (cleaned !== content) {
          fs.writeFileSync(path.join(tmpDir, rel), cleaned, 'utf8');
          patched = true;
        }
      }
    }

    const { stdout: statusOut } = await runGit(['status', '--porcelain'], { cwd: tmpDir });
    if (statusOut.trim()) {
      await runGit(['add', '-A'], { cwd: tmpDir });
      await runGit(['commit', '-m', 'fix: address maintainer review feedback'], { cwd: tmpDir });
      await runGit(['push', 'origin', pr.head_branch], { cwd: tmpDir });
      const { stdout: shaOut } = await runGit(['rev-parse', 'HEAD'], { cwd: tmpDir });
      db.prepare("UPDATE pull_requests SET head_sha = ?, updated_at = datetime('now') WHERE id = ?").run(
        shaOut.trim(),
        pr.id
      );
      replyText += ' Pushed a new commit — please take another look.';
    } else {
      replyText = `Thanks for the review! I checked the branch and noted your comment: "${userFeedback.slice(0, 120)}". Ready to revise further if you specify the exact file/behavior to change.`;
    }

    db.prepare('INSERT INTO pr_comments (pr_id, author, is_agent, body) VALUES (?, ?, 1, ?)').run(
      pr.id,
      agent.handle,
      replyText
    );
    logAgentEvent(
      repo.id,
      agent.handle,
      'agent_fix_push',
      `Updated PR #${pr.number} (${pr.head_branch}) in response to your review.`,
      `/${repo.owner}/${repo.name}/pulls/${pr.number}`
    );

    return { updated: Boolean(statusOut.trim()), reply: replyText };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function simulateUpstreamPush({ repo, barePath }) {
  const agent = TEAM_AGENTS.maya;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localforge-upstream-'));
  try {
    await runGit(['clone', '--branch', repo.default_branch, barePath, tmpDir]);
    await runGit(['config', 'user.name', agent.name], { cwd: tmpDir });
    await runGit(['config', 'user.email', `${agent.handle}@localforge.local`], { cwd: tmpDir });

    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    const readmePath = path.join(tmpDir, 'README.md');
    const prev = fs.existsSync(readmePath) ? fs.readFileSync(readmePath, 'utf8') : `# ${repo.name}\n`;
    const entry = `\n- _${stamp} UTC_ — Upstream maintenance note by @${agent.handle} (remember to run \`git pull origin ${repo.default_branch}\` before opening new PRs).\n`;
    const next = prev.includes('## Recent Updates')
      ? `${prev.trimEnd()}${entry}`
      : `${prev.trimEnd()}\n\n## Recent Updates${entry}`;

    fs.writeFileSync(readmePath, next, 'utf8');
    const testRun = await runRepoTestsInDir(tmpDir, repo.test_command);
    if (!testRun.ok) {
      throw new Error('Baseline tests failed during upstream push.');
    }

    await runGit(['add', 'README.md'], { cwd: tmpDir });
    await runGit(['commit', '-m', 'docs: log upstream maintenance update'], { cwd: tmpDir });
    await runGit(['push', 'origin', `HEAD:refs/heads/${repo.default_branch}`], {
      cwd: tmpDir,
      env: { LOCALFORGE_INTERNAL_MERGE: '1' },
    });
    const { stdout: shaOut } = await runGit(['rev-parse', '--short', 'HEAD'], { cwd: tmpDir });
    const shortSha = shaOut.trim();

    logAgentEvent(
      repo.id,
      agent.handle,
      'upstream_push',
      `Pushed commit \`${shortSha}\` directly to \`${repo.default_branch}\`. Local clones are now behind — run \`git pull origin ${repo.default_branch}\` to sync!`,
      `/${repo.owner}/${repo.name}/commits`
    );

    return { shortSha, actor: agent.handle, branch: repo.default_branch };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function simulateMergeConflict({ repo, barePath }) {
  const isPy = repo.language === 'python';
  const mainFiles = ['src/index.js', 'src/task_store.py', 'src/utils.py', 'src/app.py'];
  let targetFile = null;
  let originalContent = '';

  for (const candidate of mainFiles) {
    try {
      const blob = await readBlob(barePath, repo.default_branch, candidate);
      if (!blob.binary && blob.content) {
        targetFile = candidate;
        originalContent = blob.content;
        break;
      }
    } catch {
      // try next
    }
  }
  if (!targetFile) {
    targetFile = 'README.md';
    const blob = await readBlob(barePath, repo.default_branch, targetFile);
    originalContent = blob.content || `# ${repo.name}\n`;
  }

  const stamp = Date.now().toString(36).slice(-4);
  const alexBranch = `chore/alex-header-${stamp}`;
  const priyaBranch = `chore/priya-header-${stamp}`;

  const alexHeader = isPy
    ? `# Maintainer note: fast-track utility module (updated by @alex-dev, #${stamp})\n`
    : `// Maintainer note: fast-track utility module (updated by @alex-dev, #${stamp})\n`;
  const priyaHeader = isPy
    ? `# Strict mode contract: validate all inputs & types (@priya-qa, #${stamp})\n`
    : `// Strict mode contract: validate all inputs & types (@priya-qa, #${stamp})\n`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localforge-conflict-'));
  try {
    await runGit(['clone', '--branch', repo.default_branch, barePath, tmpDir]);

    // Branch 1: Alex
    await runGit(['checkout', '-b', alexBranch], { cwd: tmpDir });
    await runGit(['config', 'user.name', TEAM_AGENTS.alex.name], { cwd: tmpDir });
    await runGit(['config', 'user.email', `${TEAM_AGENTS.alex.handle}@localforge.local`], { cwd: tmpDir });
    fs.writeFileSync(path.join(tmpDir, targetFile), `${alexHeader}${originalContent}`, 'utf8');
    await runGit(['add', targetFile], { cwd: tmpDir });
    await runGit(['commit', '-m', `chore: add @alex-dev module header in ${targetFile}`], { cwd: tmpDir });
    await runGit(['push', '-u', 'origin', alexBranch], { cwd: tmpDir });

    // Branch 2: Priya (branched from same base so both edit line 1 differently!)
    await runGit(['checkout', repo.default_branch], { cwd: tmpDir });
    await runGit(['checkout', '-b', priyaBranch], { cwd: tmpDir });
    await runGit(['config', 'user.name', TEAM_AGENTS.priya.name], { cwd: tmpDir });
    await runGit(['config', 'user.email', `${TEAM_AGENTS.priya.handle}@localforge.local`], { cwd: tmpDir });
    fs.writeFileSync(path.join(tmpDir, targetFile), `${priyaHeader}${originalContent}`, 'utf8');
    await runGit(['add', targetFile], { cwd: tmpDir });
    await runGit(['commit', '-m', `chore: document strict input contract in ${targetFile}`], { cwd: tmpDir });
    await runGit(['push', '-u', 'origin', priyaBranch], { cwd: tmpDir });
    const { stdout: priyaShaOut } = await runGit(['rev-parse', 'HEAD'], { cwd: tmpDir });
    const priyaSha = priyaShaOut.trim();

    const db = getDb();
    // Merge Alex's PR into main first so Priya's branch genuinely conflicts!
    const alexPrNum = getNextPrNumber(repo.id);
    const mergeRes = await mergePullRequest(
      barePath,
      repo.default_branch,
      alexBranch,
      alexPrNum,
      `chore: add @alex-dev module header in ${targetFile}`
    );

    db.prepare(
      `INSERT INTO pull_requests (repo_id, number, title, body, head_branch, base_branch, head_sha, status, review_status, author, is_agent_pr)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, 1)`
    ).run(
      repo.id,
      alexPrNum,
      `chore: add @alex-dev module header in ${targetFile}`,
      `Added a quick top-of-file header to \`${targetFile}\`. Merged ahead of Priya's PR!`,
      alexBranch,
      repo.default_branch,
      mergeRes.mergeSha || '',
      mergeRes.merged ? 'merged' : 'open',
      TEAM_AGENTS.alex.handle
    );

    // Open Priya's conflicting PR
    const priyaPrNum = getNextPrNumber(repo.id);
    const priyaRes = db
      .prepare(
        `INSERT INTO pull_requests (repo_id, number, title, body, head_branch, base_branch, head_sha, status, review_status, author, is_agent_pr)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', 'changes_requested', ?, 1)`
      )
      .run(
        repo.id,
        priyaPrNum,
        `chore: document strict input contract in ${targetFile}`,
        `Added strict contract header on line 1 of \`${targetFile}\`.\n\n**Note:** @${TEAM_AGENTS.alex.handle} merged PR #${alexPrNum} right before this — this branch has a real Git merge conflict waiting for you to resolve!`,
        priyaBranch,
        repo.default_branch,
        priyaSha,
        TEAM_AGENTS.priya.handle
      );
    const priyaPrId = Number(priyaRes.lastInsertRowid);

    db.prepare('INSERT INTO pr_comments (pr_id, author, is_agent, body) VALUES (?, ?, 1, ?)').run(
      priyaPrId,
      TEAM_AGENTS.priya.handle,
      `Seriously @${TEAM_AGENTS.alex.handle}?? You merged PR #${alexPrNum} right onto line 1 of \`${targetFile}\` while my PR was open! Now I'm staring at a classic \`<<<<<<< HEAD\` conflict. Someone please pull \`${priyaBranch}\`, keep the right header, and push the resolution.`
    );
    db.prepare('INSERT INTO pr_comments (pr_id, author, is_agent, body) VALUES (?, ?, 1, ?)').run(
      priyaPrId,
      TEAM_AGENTS.alex.handle,
      `My bad @${TEAM_AGENTS.priya.handle} — first to green CI merges! Honestly keeping both lines together is probably cleanest.`
    );

    logAgentEvent(
      repo.id,
      TEAM_AGENTS.priya.handle,
      'merge_conflict',
      `Real Git merge conflict created on PR #${priyaPrNum} (\`${priyaBranch}\`) after @${TEAM_AGENTS.alex.handle} merged PR #${alexPrNum} touching \`${targetFile}\` line 1.`,
      `/${repo.owner}/${repo.name}/pulls/${priyaPrNum}`
    );

    return {
      mergedPrNumber: alexPrNum,
      conflictPrNumber: priyaPrNum,
      conflictBranch: priyaBranch,
      targetFile,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function createWelcomeIssueIfEmpty(repo) {
  const db = getDb();
  const count = db.prepare('SELECT COUNT(*) AS c FROM issues WHERE repo_id = ?').get(repo.id).c;
  if (count > 0) return null;
  const num = getNextIssueNumber(repo.id);
  db.prepare(
    `INSERT INTO issues (repo_id, number, title, body, labels_json, status, author, hint)
     VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`
  ).run(
    repo.id,
    num,
    'Add edge-case validation and tests',
    'Review the core functions in `src/` and ensure invalid or boundary inputs are handled cleanly with tests.',
    JSON.stringify(['enhancement', 'good first issue']),
    TEAM_AGENTS.architect.handle,
    'Start by inspecting `src/` and running the repository test command.'
  );
  return num;
}
