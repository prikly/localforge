import { runCiChecks } from '../ci/runner.js';
import { getRawSettings } from '../db.js';
import { readBlob } from '../git/repoOps.js';
import { callLlm, extractJson } from './llmClient.js';
import {
  buildHintPrompt,
  buildMentorPrompt,
  buildNewIssuePrompt,
  buildReviewerPrompt,
} from './roles.js';

const LAZY_COMMIT_RE = /^(wip|fix|update|asdf|test|temp|changes|stuff|misc|final|idk|lol|\.+)$/i;

function runStaticDiffMentor({ repo, pr, comparison, ciResult, linkedIssue }) {
  const { checks, addedLines, secretHits, debugHits, badCommits, tamperedGov, changedPaths } = ciResult;
  const inlineComments = [];
  const learningTips = [];

  for (const hit of secretHits) {
    inlineComments.push({
      file: hit.file,
      line: hit.line,
      severity: 'critical',
      body: `Hardcoded credential detected (${hit.label}). Remove this immediately — once committed, secrets live forever in Git history.`,
      suggestion: 'Read secrets from environment variables (e.g. process.env.API_KEY) and keep .env in .gitignore.',
    });
  }

  for (const file of tamperedGov) {
    inlineComments.push({
      file,
      line: 1,
      severity: 'critical',
      body: `Protected governance file \`${file}\` was modified. Feature and bugfix PRs must not alter licensing or code of conduct.`,
      suggestion: `Restore with: git checkout main -- ${file}`,
    });
  }

  for (const hit of debugHits) {
    inlineComments.push({
      file: hit.file,
      line: hit.line,
      severity: 'warning',
      body: 'Remove stray debug output before merging. Library code should return values or throw errors instead of logging to stdout.',
      suggestion: 'Delete this debug line and verify behavior with a unit test.',
    });
  }

  for (const item of addedLines) {
    if (!item.file.startsWith('src/')) continue;
    const line = item.content;

    if (repo.language === 'javascript') {
      if (/\bvar\s+/.test(line)) {
        inlineComments.push({
          file: item.file,
          line: item.line,
          severity: 'warning',
          body: 'Prefer `const` (or `let` when reassigned) over `var`. Function-scoped `var` causes subtle hoisting bugs.',
          suggestion: line.trim().replace(/\bvar\b/, 'const'),
        });
      }
      if (/[^=!]==[^=]|[^!]!=[^=]/.test(line) && !/\/\/.*==/.test(line)) {
        inlineComments.push({
          file: item.file,
          line: item.line,
          severity: 'warning',
          body: 'Use strict equality (`===` / `!==`) instead of loose equality (`==` / `!=`).',
          suggestion: 'Replace == with === (or != with !==).',
        });
      }
      if (/\bTODO\b|\bFIXME\b/.test(line)) {
        inlineComments.push({
          file: item.file,
          line: item.line,
          severity: 'suggestion',
          body: 'Leftover `TODO`/`FIXME` comment. Resolve it now or open a follow-up issue.',
          suggestion: '',
        });
      }
    } else if (repo.language === 'python') {
      if (/^\s*except\s*:/.test(line)) {
        inlineComments.push({
          file: item.file,
          line: item.line,
          severity: 'warning',
          body: 'Avoid bare `except:` clauses — catch specific exceptions like `except ValueError:`.',
          suggestion: 'except ValueError:',
        });
      }
      if (/==\s*None|!=\s*None/.test(line)) {
        inlineComments.push({
          file: item.file,
          line: item.line,
          severity: 'suggestion',
          body: 'PEP 8 recommends comparing against `None` using `is None` / `is not None`.',
          suggestion: line.trim().replace(/==\s*None/, 'is None').replace(/!=\s*None/, 'is not None'),
        });
      }
    }
  }

  const hasCritical = checks.some((c) => c.critical && c.status === 'fail');
  const failedChecks = checks.filter((c) => c.status === 'fail');
  const warningComments = inlineComments.filter((c) => c.severity === 'warning');
  const warningChecks = checks.filter((c) => c.status === 'warn');

  // Detect blatantly lazy/low-effort PRs (e.g. "wip"/"asdf" commit WITH failing checks)
  const hasLazyCommit = (comparison?.commits || []).some((c) => LAZY_COMMIT_RE.test(c.subject.trim()));
  const testsFailed = checks.some((c) => c.id === 'test-suite' && c.status === 'fail');
  const isBlatantlySloppy = hasLazyCommit && (testsFailed || debugHits.length > 0);

  let verdict = 'approved';
  let summary = '';

  if (hasCritical) {
    verdict = 'rejected';
    const reasons = checks.filter((c) => c.critical && c.status === 'fail').map((c) => c.name);
    summary = `Rejected — critical policy violation(s): ${reasons.join(', ')}. Real maintainers close PRs like this immediately. Fix it on a fresh, clean branch following \`CONTRIBUTING.md\` and open a new PR.`;
    learningTips.push('Secrets in Git or editing LICENSE/CODE_OF_CONDUCT trigger immediate PR rejection in real OSS.');
  } else if (isBlatantlySloppy) {
    verdict = 'rejected';
    summary = `Rejected — this looks rushed. You pushed a vague commit message alongside ${testsFailed ? 'failing tests' : 'debug leftovers'}. Close the loop locally first: run \`${repo.test_command}\`, remove debug logs, write a Conventional Commit (\`fix: ...\`), and open a clean PR.`;
    learningTips.push('Maintainers spend unpaid time reviewing PRs — never push untested "wip"/"asdf" commits without running tests first.');
  } else if (failedChecks.length > 0 || warningComments.length > 0) {
    verdict = 'changes_requested';
    const failedNames = failedChecks.map((c) => c.name);
    summary = `Thanks for opening this PR${linkedIssue ? ` for #${linkedIssue.number}` : ''}. A few things need fixing before this can land:\n`;
    if (failedNames.length > 0) {
      summary += `- **Failing checks:** ${failedNames.join(', ')}.\n`;
    }
    if (warningComments.length > 0) {
      summary += `- **Code review comments:** ${warningComments.length} item(s) highlighted inline.\n`;
    }
    summary += `\nPush your updates to \`${pr.head_branch}\` and click **Re-run review**.`;
  } else {
    verdict = 'approved';
    summary = `Looks solid! All required CI checks passed, the diff is focused (${changedPaths.length} file(s)), and the code follows \`CONTRIBUTING.md\`.`;
    if (warningChecks.length > 0) {
      summary += ` A couple of optional tips are noted below.`;
    }
  }

  if (badCommits.length > 0) {
    learningTips.push('Conventional Commits (`fix:`, `feat:`, `docs:`) make git history readable across large teams.');
  }
  if (!checks.find((c) => c.id === 'branch-name' && c.status === 'pass')) {
    learningTips.push('Prefixing branch names (`fix/...`, `feat/...`) signals intent before maintainers open your diff.');
  }
  if (checks.find((c) => c.id === 'tests-updated' && c.status === 'warn')) {
    learningTips.push('Adding a regression test ensures your fix never silently breaks later.');
  }
  if (learningTips.length === 0) {
    learningTips.push('Small, tested, rule-compliant PRs get merged fast in real open-source projects.');
  }

  return {
    verdict,
    summary,
    inlineComments: inlineComments.slice(0, 10),
    learningTips: learningTips.slice(0, 4),
    provider: 'builtin',
  };
}

export async function reviewPullRequest({ repo, barePath, pr, comparison, linkedIssue }) {
  const ciResult = await runCiChecks({ repo, barePath, pr, comparison });
  const staticReview = runStaticDiffMentor({ repo, pr, comparison, ciResult, linkedIssue });

  // Read up to 2 changed src/ files at head for genuine code-level review
  const fileContexts = [];
  const srcChanged = (comparison.filesChanged || [])
    .map((f) => f.path)
    .filter((p) => p.startsWith('src/'))
    .slice(0, 2);

  for (const rel of srcChanged) {
    try {
      const blob = await readBlob(barePath, pr.head_branch, rel);
      if (!blob.binary && blob.content) {
        fileContexts.push({ path: rel, content: blob.content });
      }
    } catch {
      // skip deleted/missing file
    }
  }

  const settings = getRawSettings();
  const maxDiffChars = settings.provider === 'ollama' ? 4200 : 6000;
  const prompt = buildReviewerPrompt({
    repo,
    pr,
    comparison,
    ciChecks: ciResult.checks,
    linkedIssue,
    fileContexts,
    maxDiffChars,
  });

  let finalReview = staticReview;

  try {
    const llmRes = await callLlm({
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      jsonMode: true,
      maxTokens: prompt.maxTokens,
    });
    if (llmRes && llmRes.text) {
      const parsed = extractJson(llmRes.text);
      if (parsed && ['approved', 'changes_requested', 'rejected'].includes(parsed.verdict)) {
        const hasCriticalFail = ciResult.checks.some((c) => c.critical && c.status === 'fail');
        const hasAnyFail = ciResult.checks.some((c) => c.status === 'fail');

        // Hard CI safety gates: LLM can be stricter, never looser than CI
        let safeVerdict = parsed.verdict;
        if (hasCriticalFail || staticReview.verdict === 'rejected') safeVerdict = 'rejected';
        else if (hasAnyFail && safeVerdict === 'approved') safeVerdict = 'changes_requested';

        const mergedInline = [
          ...staticReview.inlineComments.filter((c) => c.severity === 'critical'),
          ...(Array.isArray(parsed.inlineComments) ? parsed.inlineComments : []).slice(0, 6),
        ];

        finalReview = {
          verdict: safeVerdict,
          summary: String(parsed.summary || staticReview.summary).slice(0, 2000),
          inlineComments: mergedInline,
          learningTips: Array.isArray(parsed.learningTips)
            ? parsed.learningTips.slice(0, 4).map(String)
            : staticReview.learningTips,
          provider: llmRes.provider,
        };
      }
    }
  } catch (err) {
    finalReview = {
      ...staticReview,
      summary: `${staticReview.summary}\n\n_(Reviewed with built-in local mentor — external provider unavailable: ${err.message.slice(0, 120)})_`,
      provider: 'builtin (fallback)',
    };
  }

  return {
    ...finalReview,
    checks: ciResult.checks,
    commitSha: comparison.headSha,
  };
}

export async function replyToPrComment({ repo, pr, latestReview, userMessage }) {
  const prompt = buildMentorPrompt({ repo, pr, latestReview, userMessage });
  try {
    const res = await callLlm({
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      jsonMode: false,
      maxTokens: prompt.maxTokens,
    });
    if (res && res.text.trim()) {
      return { body: res.text.trim().slice(0, 2000), provider: res.provider };
    }
  } catch {
    // fallback below
  }

  const lower = userMessage.toLowerCase();
  if (lower.includes('branch') || lower.includes('rename')) {
    return {
      body: `Rename your branch to follow \`CONTRIBUTING.md\`:\n\`\`\`bash\ngit branch -m fix/your-description\ngit push -u origin fix/your-description\n\`\`\``,
      provider: 'builtin',
    };
  }
  if (lower.includes('commit') || lower.includes('amend') || lower.includes('conventional')) {
    return {
      body: `Rewrite your latest commit message to Conventional Commits:\n\`\`\`bash\ngit commit --amend -m "fix: describe your change"\ngit push --force-with-lease\n\`\`\``,
      provider: 'builtin',
    };
  }
  if (lower.includes('conflict') || lower.includes('pull') || lower.includes('sync') || lower.includes('rebase')) {
    return {
      body: `Sync your branch with \`main\` and resolve any \`<<<<<<< HEAD\` markers:\n\`\`\`bash\ngit fetch origin\ngit merge origin/main\n# edit conflicting files, then:\ngit add .\ngit commit -m "chore: resolve merge conflict with main"\ngit push\n\`\`\``,
      provider: 'builtin',
    };
  }
  return {
    body: `Check the **Checks** panel and inline diff comments on PR #${pr.number}, run \`${repo.test_command}\` locally, push to \`${pr.head_branch}\`, and click **Re-run review**.`,
    provider: 'builtin',
  };
}

export async function generateIssueHint({ repo, issue }) {
  if (issue.hint && issue.hint.trim()) {
    return { hint: issue.hint.trim(), provider: 'builtin' };
  }
  const prompt = buildHintPrompt({ repo, issue });
  try {
    const res = await callLlm({
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      jsonMode: false,
      maxTokens: prompt.maxTokens,
    });
    if (res && res.text.trim()) {
      return { hint: res.text.trim(), provider: res.provider };
    }
  } catch {
    // fallback below
  }
  return {
    hint: `Run \`${repo.test_command}\` first, write a failing unit test for #${issue.number}, then implement the smallest clean fix under \`src/\`.`,
    provider: 'builtin',
  };
}

export async function generateNewIssueForRepo({ repo, sourcePath, sourceSnippet, existingTitles = [] }) {
  const prompt = buildNewIssuePrompt({ repo, sourcePath, sourceSnippet, existingTitles });
  try {
    const res = await callLlm({
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      jsonMode: true,
      maxTokens: prompt.maxTokens,
    });
    if (res && res.text) {
      const parsed = extractJson(res.text);
      if (parsed && typeof parsed.title === 'string' && parsed.title.trim().length >= 5) {
        const lowerExisting = new Set(existingTitles.map((t) => t.toLowerCase()));
        if (!lowerExisting.has(parsed.title.trim().toLowerCase())) {
          const labels = Array.isArray(parsed.labels)
            ? parsed.labels.map((l) => String(l).trim()).filter(Boolean).slice(0, 3)
            : ['enhancement', 'good first issue'];
          return {
            title: parsed.title.trim().slice(0, 120),
            labels: labels.length ? labels : ['enhancement'],
            body: String(parsed.body || '').trim() || `Review \`${sourcePath}\` and implement the improvement with tests.`,
            hint: String(parsed.hint || '').trim() || `Inspect \`${sourcePath}\` and add a focused unit test first.`,
            provider: res.provider,
          };
        }
      }
    }
  } catch {
    // fallback below
  }
  return {
    title: `Expand boundary test coverage for ${sourcePath} (#${existingTitles.length + 1})`,
    labels: ['enhancement', 'good first issue'],
    body: `### Problem\nBoundary inputs in \`${sourcePath}\` need explicit test coverage.\n\n### Acceptance Criteria\n- Add at least 2 edge-case tests.\n- Verify \`${repo.test_command}\` passes.`,
    hint: `Check exported functions in \`${sourcePath}\` for empty, null/None, or negative inputs.`,
    provider: 'builtin',
  };
}
