import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ALLOWED_TEST_COMMANDS, CI_TIMEOUT_MS } from '../config.js';
import { checkoutBranchToTemp } from '../git/repoOps.js';

const execFileAsync = promisify(execFile);

const BRANCH_RE = /^(feat|fix|docs|refactor|test|chore|ci)\/[a-z0-9][a-z0-9._-]*$/;
const COMMIT_RE = /^(feat|fix|docs|style|refactor|test|chore|ci)(\([a-z0-9-]+\))?!?: .{3,}/;
const ISSUE_LINK_RE = /(closes|fixes|resolves|refs)\s+#\d+/i;

const SECRET_PATTERNS = [
  { label: 'OpenAI / API secret key', re: /\bsk-[A-Za-z0-9_-]{16,}\b/ },
  { label: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{20,}\b/ },
  { label: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { label: 'Hardcoded secret/API key assignment', re: /(?:api[_-]?key|secret|password|token)\s*[:=]\s*['"][A-Za-z0-9/+_=.-]{12,}['"]/i },
  { label: 'Private key header', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

const PROTECTED_FILES = new Set(['CODE_OF_CONDUCT.md', 'LICENSE']);

export function parseAddedLines(diffText) {
  const results = [];
  let currentFile = null;
  let newLine = 0;

  for (const line of diffText.split('\n')) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6).trim();
      continue;
    }
    if (line.startsWith('@@ ')) {
      const m = line.match(/\+(\d+)/);
      newLine = m ? parseInt(m[1], 10) : 1;
      continue;
    }
    if (!currentFile) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) {
      results.push({ file: currentFile, line: newLine, content: line.slice(1) });
      newLine += 1;
    } else if (!line.startsWith('-')) {
      newLine += 1;
    }
  }
  return results;
}

export async function runCiChecks({ repo, barePath, pr, comparison }) {
  const checks = [];
  const addedLines = parseAddedLines(comparison.diff || '');
  const changedPaths = (comparison.filesChanged || []).map((f) => f.path);

  // 1. Diff presence check
  const hasChanges = comparison.ahead > 0 && changedPaths.length > 0;
  checks.push({
    id: 'diff-present',
    name: 'Branch has changes',
    status: hasChanges ? 'pass' : 'fail',
    critical: !hasChanges,
    message: hasChanges
      ? `${comparison.ahead} commit(s) touching ${changedPaths.length} file(s).`
      : 'No commits or file changes found compared to base branch.',
  });

  // 2. Branch naming convention
  const branchOk = BRANCH_RE.test(pr.head_branch);
  checks.push({
    id: 'branch-name',
    name: 'Branch naming convention',
    status: branchOk ? 'pass' : 'fail',
    critical: false,
    message: branchOk
      ? `Branch \`${pr.head_branch}\` follows <type>/<description>.`
      : `Branch \`${pr.head_branch}\` does not match \`<type>/<kebab-name>\` (e.g. \`fix/issue-1\`).`,
  });

  // 3. Conventional Commits
  const badCommits = (comparison.commits || []).filter((c) => !COMMIT_RE.test(c.subject));
  checks.push({
    id: 'conventional-commits',
    name: 'Conventional Commits',
    status: badCommits.length === 0 ? 'pass' : 'fail',
    critical: false,
    message:
      badCommits.length === 0
        ? `All ${comparison.commits.length} commit(s) follow Conventional Commits.`
        : `${badCommits.length} commit(s) do not follow \`type(scope): summary\`: "${badCommits[0].subject}"`,
  });

  // 4. Issue link check
  const hasIssueRef = ISSUE_LINK_RE.test(pr.body || '') || Boolean(pr.linked_issue_number);
  checks.push({
    id: 'issue-link',
    name: 'Issue reference in PR body',
    status: hasIssueRef ? 'pass' : 'warn',
    critical: false,
    message: hasIssueRef
      ? 'Pull Request references a tracked issue.'
      : 'Consider adding `Closes #N` or `Refs #N` in the PR description for traceability.',
  });

  // 5. Governance file protection
  const tamperedGov = changedPaths.filter((p) => PROTECTED_FILES.has(p));
  checks.push({
    id: 'governance-files',
    name: 'Governance files intact',
    status: tamperedGov.length === 0 ? 'pass' : 'fail',
    critical: tamperedGov.length > 0,
    message:
      tamperedGov.length === 0
        ? 'LICENSE and CODE_OF_CONDUCT.md are untouched.'
        : `Unauthorized modification of protected file(s): ${tamperedGov.join(', ')}.`,
  });

  // 6. Secret leak scan
  const secretHits = [];
  for (const item of addedLines) {
    for (const pat of SECRET_PATTERNS) {
      if (pat.re.test(item.content)) {
        secretHits.push({ file: item.file, line: item.line, label: pat.label });
        break;
      }
    }
  }
  checks.push({
    id: 'secret-scan',
    name: 'Secret & credential scan',
    status: secretHits.length === 0 ? 'pass' : 'fail',
    critical: secretHits.length > 0,
    message:
      secretHits.length === 0
        ? 'No hardcoded credentials or API keys detected in added lines.'
        : `Potential secret detected: ${secretHits[0].label} in ${secretHits[0].file}:${secretHits[0].line}.`,
    details: secretHits,
  });

  // 7. Debug statement hygiene
  const debugHits = addedLines.filter((item) => {
    if (!item.file.startsWith('src/')) return false;
    return /\bconsole\.log\s*\(|\bdebugger\b|\bprint\s*\(|\bpdb\.set_trace\s*\(/.test(item.content);
  });
  checks.push({
    id: 'debug-hygiene',
    name: 'No debug statements in src/',
    status: debugHits.length === 0 ? 'pass' : 'fail',
    critical: false,
    message:
      debugHits.length === 0
        ? 'Clean diff — no stray debug logs detected in src/.'
        : `Found ${debugHits.length} debug statement(s) in src/ (e.g. ${debugHits[0].file}:${debugHits[0].line}).`,
    details: debugHits,
  });

  // 8. Test coverage reminder for src/ changes
  const touchesSrc = changedPaths.some((p) => p.startsWith('src/'));
  const touchesTests = changedPaths.some((p) => p.startsWith('test/') || p.startsWith('tests/') || /\.test\./.test(p));
  if (touchesSrc) {
    checks.push({
      id: 'tests-updated',
      name: 'Tests updated for src/ changes',
      status: touchesTests ? 'pass' : 'warn',
      critical: false,
      message: touchesTests
        ? 'Source changes include matching test updates.'
        : 'Source files under src/ changed without updating tests. Adding a regression test is strongly recommended.',
    });
  }

  // 9. Automated test suite execution (strictly whitelisted command, stripped env)
  const testSpec = ALLOWED_TEST_COMMANDS.get(repo.test_command);
  if (testSpec) {
    const startMs = Date.now();
    let tmpDir = null;
    try {
      tmpDir = await checkoutBranchToTemp(barePath, pr.head_branch);
      const minimalEnv = {
        PATH: process.env.PATH || '/usr/bin:/bin:/opt/homebrew/bin',
        NODE_ENV: 'test',
        PYTHONDONTWRITEBYTECODE: '1',
      };
      const { stdout, stderr } = await execFileAsync(testSpec.cmd, testSpec.args, {
        cwd: tmpDir,
        env: minimalEnv,
        timeout: CI_TIMEOUT_MS,
        maxBuffer: 512 * 1024,
      });
      const durationMs = Date.now() - startMs;
      checks.push({
        id: 'test-suite',
        name: `Test suite (${repo.test_command})`,
        status: 'pass',
        critical: false,
        durationMs,
        message: `All tests passed in ${durationMs}ms.`,
        output: [stdout, stderr].filter(Boolean).join('\n').slice(-3500),
      });
    } catch (err) {
      const durationMs = Date.now() - startMs;
      checks.push({
        id: 'test-suite',
        name: `Test suite (${repo.test_command})`,
        status: 'fail',
        critical: false,
        durationMs,
        message: err.killed ? `Test suite timed out after ${CI_TIMEOUT_MS}ms.` : `Tests failed (exit ${err.code ?? 'error'}).`,
        output: [err.stdout, err.stderr, err.message].filter(Boolean).join('\n').slice(-3500),
      });
    } finally {
      if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  return { checks, addedLines, changedPaths, secretHits, debugHits, badCommits, tamperedGov };
}
