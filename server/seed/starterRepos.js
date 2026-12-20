import fs from 'node:fs';
import { getDb, getRepoBySlug, logAgentEvent } from '../db.js';
import { REPOS_DIR, resolveRepoPath } from '../config.js';
import { createBareRepoWithFiles } from '../git/repoOps.js';

export function buildMitLicense(holder = 'Open Labs Contributors') {
  const year = new Date().getFullYear();
  return `MIT License

Copyright (c) ${year} ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;
}

export function buildCodeOfConduct() {
  return `# Contributor Covenant Code of Conduct

## Our Pledge

We pledge to make participation in our project a respectful, welcoming, and
harassment-free experience for everyone, regardless of experience level.

## Expected Behavior

- Give and gracefully accept constructive code review feedback.
- Focus on what is best for the codebase and learners.
- Explain reasoning clearly when opening issues or Pull Requests.
- Keep discussions technical, kind, and concise.

## Unacceptable Behavior

- Dismissive, insulting, or hostile comments during reviews.
- Intentionally committing secrets, malicious code, or tampered governance files.
- Ignoring reviewer feedback repeatedly without explanation.

## Governance

Do not modify \`CODE_OF_CONDUCT.md\` or \`LICENSE\` in feature or bugfix PRs.
`;
}

export function buildContributingMd({ repoName, testCommand, langRules }) {
  return `# Contributing to ${repoName}

Thank you for practicing open-source contributions here! Every Pull Request is
checked against the rules below by our automated CI runner and maintainer agent.

## 1. Local Workflow

\`\`\`bash
# 1. Clone the repository from LocalForge
git clone <clone-url>
cd ${repoName}

# 2. Never commit directly to main (pushes to main are blocked!)
git checkout -b fix/issue-1

# 3. Make your changes and run the tests locally
${testCommand}

# 4. Commit using Conventional Commits
git add .
git commit -m "fix: describe your change clearly"

# 5. Push your branch and open a Pull Request in LocalForge
git push -u origin fix/issue-1
\`\`\`

## 2. Branch Naming Rules

Branch names must match:

\`<type>/<short-kebab-description>\`

Allowed types: \`feat\`, \`fix\`, \`docs\`, \`refactor\`, \`test\`, \`chore\`, \`ci\`

Examples:
- \`fix/issue-1\`
- \`feat/word-count-helper\`
- \`docs/slugify-edge-cases\`

Invalid examples (CI will request changes):
- \`mybranch\`
- \`update\`
- \`patch-1\`

## 3. Conventional Commit Messages

Every commit on your branch must follow:

\`<type>(optional-scope): <imperative summary>\`

Examples:
- \`fix: trim leading and trailing hyphens in slugify\`
- \`feat(parser): add priority filter to list_tasks\`
- \`docs: clarify truncate behavior for short maxLen\`

## 4. Pull Request Requirements

- **Link the issue**: Include \`Closes #N\`, \`Fixes #N\`, or \`Refs #N\` in your PR description.
- **Include tests**: Any change under \`src/\` should add or update tests covering the behavior.
- **Keep diffs focused**: Solve one issue per PR. Do not reformat unrelated files.
- **No secrets or debug statements**: Remove temporary logs before pushing.
- **Do not edit governance files**: Leave \`LICENSE\` and \`CODE_OF_CONDUCT.md\` untouched.

## 5. Code Quality Guidelines

${langRules}
`;
}

const STRINGCRAFT_FILES = {
  'README.md': `# stringcraft

A lightweight, zero-dependency JavaScript string utility library designed for practicing real open-source workflows.

## Installation & Local Testing

Requires Node.js 22+ (uses the built-in \`node:test\` runner).

\`\`\`bash
node --test
\`\`\`

## Current API

### \`slugify(input)\`
Converts a string into a URL-friendly lowercase slug.

\`\`\`js
import { slugify } from './src/index.js';
slugify('Hello World'); // "hello-world"
\`\`\`

### \`truncate(str, maxLen, suffix = '...')\`
Truncates a string so its total length does not exceed \`maxLen\`.

\`\`\`js
import { truncate } from './src/index.js';
truncate('Hello Open Source', 10); // "Hello O..."
\`\`\`

### \`capitalize(str)\`
Uppercases the first character of a string and lowercases the rest.

## Contributing

Please read [CONTRIBUTING.md](./CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) before opening a Pull Request.
Direct pushes to \`main\` are protected — always work on a feature branch.
`,
  'CONTRIBUTING.md': buildContributingMd({
    repoName: 'stringcraft',
    testCommand: 'node --test',
    langRules: `- Use \`const\` / \`let\` (never \`var\`).
- Use strict equality (\`===\` / \`!==\`), never \`==\` or \`!=\`.
- Remove \`console.log()\` and \`debugger\` statements from \`src/\`.
- Guard against invalid or edge-case inputs (\`null\`, empty strings, negative lengths).
- Export clean ESM functions with clear, single responsibilities.`,
  }),
  'CODE_OF_CONDUCT.md': buildCodeOfConduct(),
  LICENSE: buildMitLicense('Open Labs Contributors'),
  '.gitignore': `node_modules/\n.env\n.DS_Store\ncoverage/\n*.log\n`,
  '.editorconfig': `root = true\n\n[*]\nindent_style = space\nindent_size = 2\nend_of_line = lf\ncharset = utf-8\ntrim_trailing_whitespace = true\ninsert_final_newline = true\n`,
  'package.json': JSON.stringify(
    {
      name: 'stringcraft',
      version: '0.3.0',
      description: 'Lightweight zero-dependency string utilities',
      type: 'module',
      main: 'src/index.js',
      scripts: {
        test: 'node --test',
      },
    },
    null,
    2
  ) + '\n',
  'src/index.js': `/**
 * Convert input text to a lowercase URL slug.
 * @param {string} input
 * @returns {string}
 */
export function slugify(input) {
  if (typeof input !== 'string') {
    throw new TypeError('Expected a string');
  }
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
}

/**
 * Truncate text to fit within maxLen characters, appending suffix when cut.
 * @param {string} str
 * @param {number} maxLen
 * @param {string} [suffix='...']
 * @returns {string}
 */
export function truncate(str, maxLen, suffix = '...') {
  if (typeof str !== 'string') {
    throw new TypeError('Expected a string');
  }
  if (str.length <= maxLen) {
    return str;
  }
  return str.slice(0, maxLen - suffix.length) + suffix;
}

/**
 * Capitalize the first character of a string and lowercase the remainder.
 * @param {string} str
 * @returns {string}
 */
export function capitalize(str) {
  if (typeof str !== 'string' || str.length === 0) {
    return '';
  }
  return str[0].toUpperCase() + str.slice(1).toLowerCase();
}
`,
  'test/index.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { slugify, truncate, capitalize } from '../src/index.js';

test('slugify converts basic words', () => {
  assert.equal(slugify('Hello World'), 'hello-world');
});

test('slugify rejects non-string input', () => {
  assert.throws(() => slugify(42), TypeError);
});

test('truncate leaves short strings untouched', () => {
  assert.equal(truncate('Hello', 10), 'Hello');
});

test('truncate cuts longer strings with suffix', () => {
  assert.equal(truncate('Hello Open Source', 10), 'Hello O...');
});

test('capitalize formats standard strings', () => {
  assert.equal(capitalize('lOCALFORGE'), 'Localforge');
  assert.equal(capitalize(''), '');
});
`,
};

const PYTASK_FILES = {
  'README.md': `# pytask-cli

A minimal in-memory task store written in pure Python standard library for practicing open-source contributions.

## Running Tests

Requires Python 3.10+.

\`\`\`bash
python3 -m unittest discover -s tests
\`\`\`

## Features

- \`TaskStore.add_task(title, priority="medium")\` — creates a new task with sequential ID
- \`TaskStore.complete_task(task_id)\` — marks an existing task as completed
- \`TaskStore.list_tasks(include_completed=True)\` — lists stored tasks

## Contributing

Read [CONTRIBUTING.md](./CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) before pushing branches or opening Pull Requests.
`,
  'CONTRIBUTING.md': buildContributingMd({
    repoName: 'pytask-cli',
    testCommand: 'python3 -m unittest discover -s tests',
    langRules: `- Validate function arguments and raise explicit exceptions (\`ValueError\`, \`KeyError\`).
- Avoid bare \`except:\` blocks — catch specific exceptions only.
- Remove stray \`print()\` and \`pdb.set_trace()\` calls from \`src/\`.
- Keep functions short, typed or clearly documented, and covered by \`unittest\` cases.
- Follow PEP 8 naming (\`snake_case\` for functions/variables, \`PascalCase\` for classes).`,
  }),
  'CODE_OF_CONDUCT.md': buildCodeOfConduct(),
  LICENSE: buildMitLicense('Open Labs Contributors'),
  '.gitignore': `__pycache__/\n*.py[cod]\n.venv/\n.env\n.DS_Store\n`,
  'src/__init__.py': `from .task_store import TaskStore

__all__ = ["TaskStore"]
`,
  'src/task_store.py': `"""Minimal in-memory task store."""

VALID_PRIORITIES = ("low", "medium", "high")


class TaskStore:
    def __init__(self):
        self._tasks = []
        self._next_id = 1

    def add_task(self, title, priority="medium"):
        if priority not in VALID_PRIORITIES:
            raise ValueError(f"Invalid priority: {priority}")
        task = {
            "id": self._next_id,
            "title": title,
            "priority": priority,
            "completed": False,
        }
        self._tasks.append(task)
        self._next_id += 1
        return task

    def complete_task(self, task_id):
        for task in self._tasks:
            if task["id"] == task_id:
                task["completed"] = True
                return task
        return None

    def list_tasks(self, include_completed=True):
        if include_completed:
            return list(self._tasks)
        return [t for t in self._tasks if not t["completed"]]
`,
  'tests/__init__.py': '',
  'tests/test_task_store.py': `import unittest
from src.task_store import TaskStore


class TestTaskStore(unittest.TestCase):
    def setUp(self):
        self.store = TaskStore()

    def test_add_task_assigns_incremental_ids(self):
        first = self.store.add_task("Read CONTRIBUTING.md")
        second = self.store.add_task("Fix first issue", priority="high")
        self.assertEqual(first["id"], 1)
        self.assertEqual(second["id"], 2)
        self.assertEqual(second["priority"], "high")

    def test_add_task_rejects_invalid_priority(self):
        with self.assertRaises(ValueError):
            self.store.add_task("Task", priority="urgent")

    def test_complete_task_marks_done(self):
        task = self.store.add_task("Ship PR")
        updated = self.store.complete_task(task["id"])
        self.assertTrue(updated["completed"])

    def test_list_tasks_filters_completed(self):
        t1 = self.store.add_task("Done task")
        self.store.add_task("Open task")
        self.store.complete_task(t1["id"])
        remaining = self.store.list_tasks(include_completed=False)
        self.assertEqual(len(remaining), 1)
        self.assertEqual(remaining[0]["title"], "Open task")


if __name__ == "__main__":
    unittest.main()
`,
};

const SEED_REPOS = [
  {
    owner: 'open-labs',
    name: 'stringcraft',
    description: 'Lightweight zero-dependency JavaScript string utility library for practicing open-source PR workflows.',
    language: 'javascript',
    difficulty: 'beginner',
    testCommand: 'node --test',
    maintainerName: 'maya-maintainer',
    maintainerPersona: 'Strict on edge cases, clean tests, and Conventional Commits; encouraging and clear in feedback.',
    initialCommitMsg: 'chore: initial stringcraft release v0.3.0',
    files: STRINGCRAFT_FILES,
    issues: [
      {
        number: 1,
        title: 'slugify() leaves leading and trailing hyphens',
        labels: ['bug', 'good first issue'],
        author: 'maya-maintainer',
        body: `### Problem
When \`slugify()\` receives leading/trailing spaces or punctuation, the output starts or ends with a stray hyphen:

\`\`\`js
slugify('  Hello World!  '); // actual: '-hello-world-'
slugify('---foo---');        // actual: '-foo-'
\`\`\`

### Expected Behavior
\`\`\`js
slugify('  Hello World!  '); // 'hello-world'
slugify('---foo---');        // 'foo'
slugify('!!!');              // ''
\`\`\`

### Acceptance Criteria
- Strip leading and trailing \`-\` characters from the generated slug.
- Add unit tests in \`test/index.test.js\` covering leading/trailing whitespace and punctuation.
- Follow the branch naming and Conventional Commit rules in \`CONTRIBUTING.md\`.`,
        hint: `Look at the regex inside \`src/index.js\` in \`slugify()\`. After \`.replace(/[^a-z0-9]+/g, '-')\`, chaining \`.replace(/^-+|-+$/g, '')\` cleanly removes leading and trailing hyphens without changing interior separators.`,
      },
      {
        number: 2,
        title: 'truncate() breaks when maxLen <= 0 or shorter than suffix',
        labels: ['bug'],
        author: 'maya-maintainer',
        body: `### Problem
Calling \`truncate('Hello World', 2)\` calls \`str.slice(0, -1)\` which produces a surprising output (\`'Hello Worl...'\` instead of a string of length <= 2). Calling with negative \`maxLen\` also returns unexpected output.

### Expected Behavior
- If \`maxLen <= 0\`, return \`''\`.
- If \`maxLen <= suffix.length\`, return \`str.slice(0, maxLen)\` (no suffix overflowing \`maxLen\`).
- Otherwise truncate cleanly with \`suffix\`.

### Acceptance Criteria
- Handle \`maxLen <= 0\` and \`maxLen <= suffix.length\` in \`src/index.js\`.
- Add unit tests in \`test/index.test.js\` verifying these boundary values.`,
        hint: `Add two guard clauses right after the \`if (str.length <= maxLen)\` check (or before it for \`maxLen <= 0\`): first return \`''\` when \`maxLen <= 0\`, then return \`str.slice(0, maxLen)\` when \`maxLen <= suffix.length\`.`,
      },
      {
        number: 3,
        title: 'Add wordCount(text) helper function',
        labels: ['enhancement', 'good first issue'],
        author: 'maya-maintainer',
        body: `### Proposal
Add and export a \`wordCount(text)\` function in \`src/index.js\` that counts whitespace-separated words accurately.

### Requirements
- Throw \`TypeError\` if \`text\` is not a string.
- Return \`0\` for empty or whitespace-only strings (\`''\`, \`'   \\n\\t  '\`).
- Handle multiple spaces, tabs, and newlines between words.
- Export \`wordCount\` from \`src/index.js\` and add unit tests in \`test/index.test.js\`.`,
        hint: `Use \`const trimmed = text.trim();\` first. If \`!trimmed\`, return \`0\`; otherwise return \`trimmed.split(/\\s+/).length\`.`,
      },
      {
        number: 4,
        title: 'Document edge cases for slugify and truncate in README.md',
        labels: ['documentation'],
        author: 'maya-maintainer',
        body: `### Details
Contributors have asked how \`slugify\` and \`truncate\` behave on empty strings, non-string inputs (\`TypeError\`), and punctuation.

### Acceptance Criteria
- Update \`README.md\` with parameter notes, thrown error types, and 2–3 edge-case examples for each function.
- Keep docs concise and accurate against \`src/index.js\`.`,
        hint: `Check \`src/index.js\` to verify the exact thrown error type (\`TypeError\`) and default parameter values (\`suffix = '...'\`), then add short code examples under each API heading in \`README.md\`.`,
      },
    ],
  },
  {
    owner: 'open-labs',
    name: 'pytask-cli',
    description: 'Minimal in-memory Python task store for practicing validation, error handling, and unittest PRs.',
    language: 'python',
    difficulty: 'intermediate',
    testCommand: 'python3 -m unittest discover -s tests',
    maintainerName: 'devon-py',
    maintainerPersona: 'Focuses on explicit exceptions, Pythonic style, clean docstrings, and thorough unittest coverage.',
    initialCommitMsg: 'chore: initial pytask-cli scaffold',
    files: PYTASK_FILES,
    issues: [
      {
        number: 1,
        title: 'add_task() accepts empty or whitespace-only titles',
        labels: ['bug', 'good first issue'],
        author: 'devon-py',
        body: `### Problem
Currently \`store.add_task("")\` and \`store.add_task("   ")\` create blank tasks instead of rejecting them.

### Expected Behavior
- Raise \`ValueError("Task title cannot be empty")\` when \`title\` is not a string or is blank after \`.strip()\`.
- Store the trimmed title.

### Acceptance Criteria
- Update \`add_task()\` in \`src/task_store.py\`.
- Add unit tests in \`tests/test_task_store.py\` for empty and whitespace-only titles.`,
        hint: `At the top of \`add_task\`, check \`if not isinstance(title, str) or not title.strip(): raise ValueError("Task title cannot be empty")\` and store \`title.strip()\`.`,
      },
      {
        number: 2,
        title: 'complete_task() returns None instead of raising KeyError on unknown ID',
        labels: ['bug'],
        author: 'devon-py',
        body: `### Problem
Calling \`store.complete_task(999)\` silently returns \`None\`, hiding bugs when callers pass invalid task IDs.

### Expected Behavior
Raise \`KeyError(f"Task {task_id} not found")\` when no task matches \`task_id\`.

### Acceptance Criteria
- Update \`complete_task()\` in \`src/task_store.py\`.
- Add a test using \`self.assertRaises(KeyError)\` in \`tests/test_task_store.py\`.`,
        hint: `Replace \`return None\` at the end of \`complete_task()\` with \`raise KeyError(f"Task {task_id} not found")\`.`,
      },
      {
        number: 3,
        title: 'Support optional priority filter in list_tasks()',
        labels: ['enhancement'],
        author: 'devon-py',
        body: `### Proposal
Extend \`list_tasks(include_completed=True, priority=None)\` so callers can filter tasks by priority.

### Requirements
- If \`priority\` is not \`None\` and not in \`VALID_PRIORITIES\`, raise \`ValueError\`.
- Return only tasks matching \`priority\` when provided, still respecting \`include_completed\`.
- Add unit tests covering valid filter, invalid filter, and combined \`include_completed=False\` + \`priority\`.`,
        hint: `Validate \`if priority is not None and priority not in VALID_PRIORITIES: raise ValueError(...)\` first, then filter with a list comprehension.`,
      },
    ],
  },
];

export function seedStarterIssuesIfEmpty(repo) {
  const seed = SEED_REPOS.find((s) => s.owner === repo.owner && s.name === repo.name);
  if (!seed) return 0;
  const db = getDb();
  const existingCount = db.prepare('SELECT COUNT(*) AS c FROM issues WHERE repo_id = ?').get(repo.id).c;
  if (existingCount > 0) return 0;

  const insertIssue = db.prepare(
    `INSERT INTO issues (repo_id, number, title, body, labels_json, status, author, hint)
     VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`
  );
  for (const issue of seed.issues) {
    insertIssue.run(
      repo.id,
      issue.number,
      issue.title,
      issue.body,
      JSON.stringify(issue.labels),
      issue.author,
      issue.hint
    );
  }
  logAgentEvent(
    repo.id,
    repo.maintainer_name,
    'issues_opened',
    `Opened ${seed.issues.length} starter issue(s) now that you marked this repo active.`,
    `/${repo.owner}/${repo.name}/issues`
  );
  return seed.issues.length;
}

export async function seedStarterRepos({ includeIssues = false } = {}) {
  const db = getDb();

  for (const seed of SEED_REPOS) {
    const existing = getRepoBySlug(seed.owner, seed.name);
    const barePath = resolveRepoPath(seed.owner, seed.name);

    if (existing && barePath && fs.existsSync(barePath)) {
      continue;
    }

    if (barePath && !fs.existsSync(barePath)) {
      await createBareRepoWithFiles(seed.owner, seed.name, seed.files, seed.initialCommitMsg);
    }

    if (!existing) {
      const result = db
        .prepare(
          `INSERT INTO repos (owner, name, description, language, difficulty, default_branch, test_command, maintainer_name, maintainer_persona, owner_role, auto_merge, is_active)
           VALUES (?, ?, ?, ?, ?, 'main', ?, ?, ?, 'agent', 1, 0)`
        )
        .run(
          seed.owner,
          seed.name,
          seed.description,
          seed.language,
          seed.difficulty,
          seed.testCommand,
          seed.maintainerName,
          seed.maintainerPersona
        );

      if (includeIssues) {
        const repoId = Number(result.lastInsertRowid);
        const createdRepo = db.prepare('SELECT * FROM repos WHERE id = ?').get(repoId);
        seedStarterIssuesIfEmpty(createdRepo);
      }
    }
  }
}

export async function resetToDefaultState(stopSimFn) {
  if (typeof stopSimFn === 'function') {
    stopSimFn();
  }
  const db = getDb();
  // Remove all bare repos on disk
  if (fs.existsSync(REPOS_DIR)) {
    fs.rmSync(REPOS_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(REPOS_DIR, { recursive: true });
  // Wipe all repo records (FK cascades to issues, PRs, reviews, comments, events)
  db.exec('DELETE FROM repos;');
  db.exec("DELETE FROM sqlite_sequence WHERE name IN ('repos','issues','issue_comments','pull_requests','pr_reviews','pr_comments','agent_events');");
  // Re-seed strictly the 2 clean starter repos with 0 issues & inactive agents
  await seedStarterRepos({ includeIssues: false });
  return db.prepare('SELECT * FROM repos ORDER BY id ASC').all();
}
