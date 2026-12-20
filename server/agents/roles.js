export const RECOMMENDED_OLLAMA_MODEL = process.env.LOCALFORGE_OLLAMA_MODEL || 'qwen3:4b';

export const OLLAMA_RESOURCE_PROFILE = {
  maxLoadedModels: 1,
  numParallel: 1,
  keepAlive: process.env.LOCALFORGE_KEEP_ALIVE || '3m',
  numCtx: Number(process.env.LOCALFORGE_NUM_CTX) || 4096,
  flashAttention: true,
};

export const TEAM_AGENTS = {
  maya: {
    handle: 'maya-maintainer',
    name: 'Maya (Lead Maintainer)',
    style: 'Strict, sharp, fair. Calls out sloppy commits and broken logic bluntly with exact reasons to improve, and auto-merges genuinely clean PRs.',
  },
  alex: {
    handle: 'alex-dev',
    name: 'Alex (Fast Contributor)',
    style: 'Ships PRs quickly, pragmatic, occasionally cuts corners on commit messages or edge cases, takes roasts in good humor.',
  },
  priya: {
    handle: 'priya-qa',
    name: 'Priya (QA & Reviewer)',
    style: 'Perfectionist reviewer and contributor. Catches subtle bugs, playfully roasts Alex on messy commits, and pushes competing strict PRs.',
  },
  architect: {
    handle: 'architect',
    name: 'Repo Architect',
    style: 'Scaffolds working custom repos from prompts, writes baseline tests, and creates grounded practice issues.',
  },
};

export const AGENT_ROLES = [
  {
    id: 'maintainer-reviewer',
    name: 'Lead Maintainer',
    handle: 'maya-maintainer',
    responsibility: 'Inspects full changed files + diffs + CI checks. Rejects sloppy/broken PRs bluntly with clear fixes, requests changes on bugs, and auto-merges clean PRs.',
    maxTokens: 640,
  },
  {
    id: 'fast-contributor',
    name: 'Fast Contributor',
    handle: 'alex-dev',
    responsibility: 'Picks open issues, writes patches in a real Git worktree, opens PRs, and responds when you request changes.',
    maxTokens: 900,
  },
  {
    id: 'qa-reviewer',
    name: 'QA & Peer Roaster',
    handle: 'priya-qa',
    responsibility: 'Reviews peer PRs with sharp technical banter, opens competing PRs that trigger real merge conflicts, and pushes upstream updates to main.',
    maxTokens: 320,
  },
  {
    id: 'repo-architect',
    name: 'Repo Architect',
    handle: 'architect',
    responsibility: 'Turns your natural-language prompt into a real, tested Git repository with README, governance rules, and starter issues.',
    maxTokens: 1400,
  },
];

export function buildReviewerPrompt({ repo, pr, comparison, ciChecks, linkedIssue, fileContexts = [], maxDiffChars = 4200 }) {
  const truncatedDiff = (comparison.diff || '').slice(0, maxDiffChars);
  const compactChecks = ciChecks
    .map((c) => `${c.status.toUpperCase()}: ${c.name} - ${c.message}`)
    .join('\n');

  const filesSection = fileContexts
    .map((f) => `--- Current ${f.path} (head) ---\n${f.content.slice(0, 1800)}`)
    .join('\n\n');

  const systemPrompt = `You are ${repo.maintainer_name}, a sharp, real-world open-source lead maintainer reviewing PRs for ${repo.owner}/${repo.name} (${repo.language}).
Output ONLY valid JSON:
{"verdict":"approved"|"changes_requested"|"rejected","summary":"direct review","inlineComments":[{"file":"path","line":1,"severity":"suggestion"|"warning"|"critical","body":"specific fix","suggestion":"concrete code"}],"learningTips":["short lesson"]}
Rules:
- Read the actual changed code logic carefully, not just style.
- Be blunt but constructive: if the code is sloppy, lazy, breaks behavior, has garbage commit messages ("wip","asdf","fix","update") with failures, or violates critical rules, return "rejected" and tell them exactly how to improve and push a clean PR.
- If CI failed or the diff does not actually solve the linked issue, NEVER return "approved".
- If all CI passed and the implementation genuinely solves the issue cleanly with tests, return "approved".
- Keep summary <= 80 words, max 4 inlineComments, max 3 learningTips.`;

  const userPrompt = `PR #${pr.number}: ${pr.title}
Branch: ${pr.head_branch} -> ${pr.base_branch}
Commits: ${(comparison.commits || []).map((c) => c.subject).join(' | ')}
Body: ${(pr.body || '').slice(0, 400)}
${linkedIssue ? `Linked Issue #${linkedIssue.number}: ${linkedIssue.title}\n${linkedIssue.body.slice(0, 450)}` : 'Linked Issue: none'}

CI Checks:
${compactChecks}

Unified Diff:
${truncatedDiff}

${filesSection}`;

  return { systemPrompt, userPrompt, maxTokens: 640 };
}

export function buildMentorPrompt({ repo, pr, latestReview, userMessage }) {
  const systemPrompt = `You are ${repo.maintainer_name}, a candid open-source code review mentor on ${repo.owner}/${repo.name} (${repo.language}).
Reply in 2 to 4 crisp sentences with exact Git commands or concrete code fixes. Zero fluff.`;

  const userPrompt = `PR #${pr.number} (${pr.head_branch}): ${pr.title}
Verdict: ${latestReview?.verdict || 'pending'}
Summary: ${(latestReview?.summary || '').slice(0, 300)}
Question: ${userMessage.slice(0, 500)}`;

  return { systemPrompt, userPrompt, maxTokens: 280 };
}

export function buildHintPrompt({ repo, issue }) {
  const systemPrompt = `You are ${repo.maintainer_name}, a helpful open-source maintainer on ${repo.owner}/${repo.name} (${repo.language}).
Give a concise 2 to 3 sentence hint guiding the learner without pasting the full final solution.`;

  const userPrompt = `Issue #${issue.number}: ${issue.title}\n${issue.body.slice(0, 550)}`;
  return { systemPrompt, userPrompt, maxTokens: 200 };
}

export function buildNewIssuePrompt({ repo, sourcePath, sourceSnippet, existingTitles }) {
  const systemPrompt = `You are the repo architect for ${repo.owner}/${repo.name} (${repo.language}, ${repo.difficulty}).
Create ONE realistic, distinct open-source issue grounded in the provided code.
Never repeat or paraphrase any existing issue title.
Output ONLY valid JSON:
{"title":"concise imperative title","labels":["bug"|"enhancement"|"documentation","good first issue"],"body":"### Problem\\n...\\n\\n### Acceptance Criteria\\n- ...","hint":"2 sentence guiding hint"}`;

  const userPrompt = `Existing issues (do NOT duplicate):
${existingTitles.map((t) => `- ${t}`).join('\n') || '- none'}

File: ${sourcePath}
Code:
${sourceSnippet.slice(0, 2200)}`;

  return { systemPrompt, userPrompt, maxTokens: 420 };
}

export function buildScaffoldRepoPrompt({ name, prompt, language, difficulty, testFailure = '' }) {
  const isPy = language === 'python';
  const layoutHint = isPy
    ? `src/__init__.py, src/app.py, tests/__init__.py, tests/test_app.py (using unittest)`
    : `src/index.js (ESM exports), test/index.test.js (using node:test and node:assert/strict)`;

  const systemPrompt = `You are a senior software architect creating a small, clean, runnable ${language} practice repository named "${name}" (${difficulty}).
All baseline tests MUST PASS right away! Keep code simple, zero external dependencies.
Required files in "files" object: ${layoutHint}.
Output ONLY valid JSON:
{"description":"1 sentence repo description","files":{"path":"full file content"},"issues":[{"title":"...","labels":["bug"|"enhancement","good first issue"],"body":"### Problem\\n...\\n### Acceptance Criteria\\n- ...","hint":"..."}]}
Include 2 to 3 realistic open issues representing real bugs or missing features in the generated code.`;

  const userPrompt = `User request: ${prompt}
${testFailure ? `\nPrevious test run FAILED — fix all errors so tests pass:\n${testFailure.slice(0, 1200)}` : ''}`;

  return { systemPrompt, userPrompt, maxTokens: 1500 };
}

export function buildAgentPatchPrompt({ repo, issue, filesMap, agent, style, userFeedback = '', testFailure = '' }) {
  const filesContext = Object.entries(filesMap)
    .map(([p, c]) => `=== ${p} ===\n${c.slice(0, 2200)}`)
    .join('\n\n');

  const styleNote =
    style === 'sloppy'
      ? 'Act like an impatient developer rushing a PR: use a sloppy/vague commit message like "quick fix" or "updated stuff", maybe leave a debug console.log/print or forget a test update, while still making a real code change.'
      : 'Act like a strong open-source contributor: write clean code, update/add tests, and use a proper Conventional Commit message (fix:/feat: ...).';

  const systemPrompt = `You are ${agent.handle} (${agent.style}) submitting a real Pull Request on ${repo.owner}/${repo.name} (${repo.language}).
${styleNote}
Output ONLY valid JSON:
{"branch":"fix/short-name","commitMessage":"...","prTitle":"...","prBody":"...","edits":{"relative/file/path":"FULL updated file content"},"replyComment":"short casual comment explaining your change"}
Only modify files needed for the task. Return FULL content for each modified file.`;

  const userPrompt = `Issue #${issue ? issue.number : '?'}: ${issue ? `${issue.title}\n${issue.body.slice(0, 500)}` : 'Improve code quality'}
${userFeedback ? `\nMaintainer feedback to address:\n${userFeedback.slice(0, 500)}` : ''}
${testFailure ? `\nYour previous patch FAILED tests — fix it:\n${testFailure.slice(0, 1000)}` : ''}

Repository files:
${filesContext}`;

  return { systemPrompt, userPrompt, maxTokens: 1300 };
}

export function buildRoastReviewPrompt({ repo, pr, authorHandle, reviewerHandle, diff, ciChecks }) {
  const systemPrompt = `You are @${reviewerHandle}, a witty, technically sharp senior engineer reviewing your teammate @${authorHandle}'s Pull Request on ${repo.owner}/${repo.name}.
Write a realistic, funny-yet-accurate peer code review comment (2 to 4 sentences). Roast sloppy commits, missing tests, debug logs, or hacky code if present — or give dry begrudging respect if it's actually clean. Keep it friendly coworker banter, never abusive.`;

  const userPrompt = `PR #${pr.number} by @${authorHandle}: ${pr.title}
Branch: ${pr.head_branch}
CI: ${ciChecks.map((c) => `${c.status}:${c.name}`).join(', ')}
Diff snippet:
${(diff || '').slice(0, 1800)}`;

  return { systemPrompt, userPrompt, maxTokens: 220 };
}
