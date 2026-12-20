import { getDb, getRepoBySlug, logAgentEvent } from '../db.js';
import { isValidSlug } from '../config.js';
import { createBareRepoWithFiles } from '../git/repoOps.js';
import { buildCodeOfConduct, buildContributingMd, buildMitLicense } from '../seed/starterRepos.js';
import { scaffoldCustomRepoFiles } from './harness.js';

const IDEA_BANK = {
  beginner: [
    { slug: 'unit-convert', prompt: 'A tiny temperature and distance unit converter (Celsius/Fahrenheit, km/miles) with clear error handling and unit tests.' },
    { slug: 'slug-lab', prompt: 'A URL slug and title formatter library that cleans punctuation, trims spaces, and has starter edge-case bugs.' },
    { slug: 'pass-check', prompt: 'A password strength checker returning score and improvement hints with unit tests.' },
    { slug: 'grade-calc', prompt: 'A student grade calculator computing weighted averages, letter grades, and GPA with tests.' },
    { slug: 'tip-split', prompt: 'A restaurant bill and tip splitter supporting group rounding and validation with unit tests.' },
    { slug: 'word-lens', prompt: 'A text stats helper computing word count, reading time, and sentence count with tests.' },
  ],
  intermediate: [
    { slug: 'tiny-kv', prompt: 'An in-memory key-value store supporting TTL expiration, namespaced keys, and unit tests.' },
    { slug: 'cron-parse', prompt: 'A lightweight cron expression validator and human-readable describer with unit tests.' },
    { slug: 'csv-clean', prompt: 'A CSV row parser and sanitizer handling quoted fields, trimming, and schema checks with tests.' },
    { slug: 'rate-limit', prompt: 'A token-bucket / sliding-window rate limiter class with injectable clock for deterministic unit tests.' },
    { slug: 'url-query', prompt: 'A query-string parser and serializer handling arrays, encoding, and duplicate keys with tests.' },
    { slug: 'ledger-mini', prompt: 'A personal expense ledger tracking categories, balances, and monthly totals with unit tests.' },
  ],
  hard: [
    { slug: 'mini-router', prompt: 'A lightweight HTTP-style path router supporting dynamic :params, wildcards, and method matching with tests.' },
    { slug: 'diff-patch', prompt: 'A simple line-based diff utility computing added, removed, and unchanged hunks with unit tests.' },
    { slug: 'expr-eval', prompt: 'A safe arithmetic expression parser and evaluator (no eval!) handling precedence and parentheses with tests.' },
    { slug: 'dag-runner', prompt: 'A dependency task scheduler performing topological sort and cycle detection with unit tests.' },
    { slug: 'cache-lru', prompt: 'An LRU cache with bounded capacity, hit/miss stats, and eviction callbacks with unit tests.' },
    { slug: 'schema-guard', prompt: 'A declarative object/dict validator supporting nested rules, enums, types, and detailed error paths with tests.' },
  ],
};

function normalizeDifficulty(diff) {
  if (diff === 'hard') return 'hard';
  if (diff === 'intermediate') return 'intermediate';
  return 'beginner';
}

export function pickUniqueProjectIdea(owner, difficulty = 'beginner') {
  const tier = normalizeDifficulty(difficulty);
  const ideas = IDEA_BANK[tier];
  const unused = ideas.filter((idea) => !getRepoBySlug(owner, idea.slug));
  if (unused.length > 0) {
    return unused[Math.floor(Math.random() * unused.length)];
  }
  const base = ideas[Math.floor(Math.random() * ideas.length)];
  for (let i = 2; i < 100; i += 1) {
    const candidate = `${base.slug}-${i}`;
    if (!getRepoBySlug(owner, candidate)) {
      return { slug: candidate, prompt: base.prompt };
    }
  }
  return { slug: `${base.slug}-${Date.now().toString(36).slice(-4)}`, prompt: base.prompt };
}

const JS_FALLBACKS = {
  beginner: {
    description: 'Zero-dependency input validation helpers for practicing clean error handling and tests.',
    src: `export function isValidEmail(email) {
  if (typeof email !== 'string') return false;
  return email.includes('@') && email.includes('.');
}

export function isValidPort(port) {
  return Number.isInteger(port) && port >= 0 && port <= 65535;
}
`,
    test: `import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidEmail, isValidPort } from '../src/index.js';

test('isValidEmail accepts standard emails', () => {
  assert.equal(isValidEmail('dev@example.com'), true);
  assert.equal(isValidEmail('not-an-email'), false);
});

test('isValidPort checks integer ports', () => {
  assert.equal(isValidPort(3000), true);
  assert.equal(isValidPort(70000), false);
});
`,
    issues: [
      {
        title: 'isValidPort() wrongly accepts port 0',
        labels: ['bug', 'good first issue'],
        body: 'Port `0` should be rejected because valid user-facing ports start at `1` (`1..65535`). Update `isValidPort()` and add a unit test.',
        hint: 'Change `port >= 0` to `port >= 1` in `src/index.js` and add `assert.equal(isValidPort(0), false)`.',
      },
      {
        title: 'isValidEmail() accepts whitespace and missing local part',
        labels: ['bug'],
        body: '`isValidEmail("@.")` and `"a b@c.com"` currently return `true`. Reject whitespace and require valid local, domain, and TLD segments.',
        hint: 'Match `/^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/`.',
      },
    ],
  },
  intermediate: {
    description: 'In-memory key-value store with TTL support for practicing realistic state logic and unit tests.',
    src: `export class MiniStore {
  constructor() {
    this._data = new Map();
  }

  set(key, value) {
    this._data.set(key, { value, expiresAt: null });
  }

  get(key) {
    const entry = this._data.get(key);
    return entry ? entry.value : undefined;
  }

  delete(key) {
    return this._data.delete(key);
  }
}
`,
    test: `import test from 'node:test';
import assert from 'node:assert/strict';
import { MiniStore } from '../src/index.js';

test('MiniStore sets and retrieves values', () => {
  const store = new MiniStore();
  store.set('token', 'abc');
  assert.equal(store.get('token'), 'abc');
});

test('MiniStore deletes keys', () => {
  const store = new MiniStore();
  store.set('k', 1);
  assert.equal(store.delete('k'), true);
  assert.equal(store.get('k'), undefined);
});
`,
    issues: [
      {
        title: 'Add optional ttlMs expiration support to MiniStore.set()',
        labels: ['enhancement'],
        body: 'Allow `set(key, value, ttlMs)` so expired keys return `undefined` and are cleaned up on `get()`.',
        hint: 'Store `expiresAt: ttlMs > 0 ? Date.now() + ttlMs : null` and check `Date.now() >= entry.expiresAt` in `get()`.',
      },
      {
        title: 'Reject empty or non-string keys in MiniStore',
        labels: ['bug', 'good first issue'],
        body: 'Throw `TypeError` when `key` is not a non-empty string in `set()`.',
        hint: 'Guard with `if (typeof key !== "string" || !key.trim()) throw new TypeError(...)`.',
      },
    ],
  },
  hard: {
    description: 'Bounded LRU cache skeleton with hit/miss tracking for practicing algorithmic edge cases and strict reviews.',
    src: `export class LruCache {
  constructor(capacity = 3) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new RangeError('Capacity must be a positive integer');
    }
    this.capacity = capacity;
    this.map = new Map();
    this.hits = 0;
    this.misses = 0;
  }

  get(key) {
    if (!this.map.has(key)) {
      this.misses += 1;
      return undefined;
    }
    const val = this.map.get(key);
    this.map.delete(key);
    this.map.set(key, val);
    this.hits += 1;
    return val;
  }

  set(key, value) {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.capacity) {
      const oldest = this.map.keys().next().value;
      this.map.delete(oldest);
    }
  }
}
`,
    test: `import test from 'node:test';
import assert from 'node:assert/strict';
import { LruCache } from '../src/index.js';

test('LruCache evicts least recently used entry', () => {
  const cache = new LruCache(2);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.get('a');
  cache.set('c', 3);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 1);
});
`,
    issues: [
      {
        title: 'Add stats() method returning hits, misses, size, and hitRate',
        labels: ['enhancement'],
        body: 'Expose `stats()` returning `{ hits, misses, size, hitRate }` with `hitRate` rounded safely to 0 when total accesses are 0.',
        hint: 'Compute `const total = this.hits + this.misses; const hitRate = total ? this.hits / total : 0;`.',
      },
      {
        title: 'Support optional onEvict(key, value) callback on capacity eviction',
        labels: ['enhancement'],
        body: 'Accept `{ onEvict }` in constructor options and invoke it only when an entry is evicted due to capacity overflow (not overwrite).',
        hint: 'Capture `const evictedVal = this.map.get(oldest)` right before `this.map.delete(oldest)` and call `this.onEvict?.(oldest, evictedVal)`.',
      },
    ],
  },
};

const PY_FALLBACKS = {
  beginner: {
    description: 'Pure Python text statistics utility for practicing clean functions and unittest PRs.',
    src: `def count_words(text):
    if not isinstance(text, str):
        raise TypeError("text must be a string")
    return len(text.split())


def reading_time_minutes(text, wpm=200):
    words = count_words(text)
    if words == 0:
        return 0
    return max(1, round(words / wpm))
`,
    test: `import unittest
from src.utils import count_words, reading_time_minutes


class TestUtils(unittest.TestCase):
    def test_count_words_basic(self):
        self.assertEqual(count_words("hello open source"), 3)

    def test_reading_time_zero_for_empty(self):
        self.assertEqual(reading_time_minutes(""), 0)


if __name__ == "__main__":
    unittest.main()
`,
    issues: [
      {
        title: 'reading_time_minutes() allows wpm <= 0',
        labels: ['bug', 'good first issue'],
        body: 'Passing `wpm=0` causes a `ZeroDivisionError`. Raise `ValueError("wpm must be positive")` when `wpm <= 0`.',
        hint: 'Validate `if wpm <= 0: raise ValueError(...)` before dividing.',
      },
      {
        title: 'Add unique_words(text) helper returning sorted lowercase words',
        labels: ['enhancement', 'good first issue'],
        body: 'Add `unique_words(text)` in `src/utils.py` returning sorted unique lowercase words with unittest coverage.',
        hint: 'Lowercase, split, deduplicate with `set()`, and return `sorted(...)`.',
      },
    ],
  },
  intermediate: {
    description: 'In-memory Python expense ledger for practicing validation, aggregation, and clean unit tests.',
    src: `class Ledger:
    def __init__(self):
        self._entries = []

    def add(self, category, amount):
        if amount <= 0:
            raise ValueError("amount must be positive")
        self._entries.append({"category": category, "amount": float(amount)})

    def total(self, category=None):
        items = self._entries if category is None else [e for e in self._entries if e["category"] == category]
        return round(sum(e["amount"] for e in items), 2)
`,
    test: `import unittest
from src.utils import Ledger


class TestLedger(unittest.TestCase):
    def test_total_by_category(self):
        ledger = Ledger()
        ledger.add("food", 12.5)
        ledger.add("travel", 30)
        self.assertEqual(ledger.total("food"), 12.5)
        self.assertEqual(ledger.total(), 42.5)


if __name__ == "__main__":
    unittest.main()
`,
    issues: [
      {
        title: 'Reject empty category names in Ledger.add()',
        labels: ['bug', 'good first issue'],
        body: 'Normalize and reject blank category strings with `ValueError`.',
        hint: 'Check `if not isinstance(category, str) or not category.strip(): raise ValueError(...)`.',
      },
      {
        title: 'Add summary_by_category() returning totals dict',
        labels: ['enhancement'],
        body: 'Return a dict mapping each category name to its rounded sum.',
        hint: 'Accumulate amounts into a dict and round each total to 2 decimals.',
      },
    ],
  },
  hard: {
    description: 'Topological dependency scheduler in pure Python for practicing graph algorithms and cycle checks.',
    src: `def topo_sort(dependencies):
    result = []
    visited = set()

    def visit(node):
        if node in visited:
            return
        for dep in dependencies.get(node, []):
            visit(dep)
        visited.add(node)
        result.append(node)

    for node in dependencies:
        visit(node)
    return result
`,
    test: `import unittest
from src.utils import topo_sort


class TestTopoSort(unittest.TestCase):
    def test_orders_dependencies_first(self):
        order = topo_sort({"app": ["db", "cache"], "db": [], "cache": []})
        self.assertLess(order.index("db"), order.index("app"))
        self.assertLess(order.index("cache"), order.index("app"))


if __name__ == "__main__":
    unittest.main()
`,
    issues: [
      {
        title: 'Detect dependency cycles and raise ValueError',
        labels: ['bug'],
        body: 'Currently `topo_sort({"a": ["b"], "b": ["a"]})` hits `RecursionError`. Track an `in_stack` set and raise `ValueError("Cycle detected")`.',
        hint: 'Maintain a `visiting` set during DFS; if a node is already in `visiting`, raise `ValueError`.',
      },
      {
        title: 'Return deterministic ordering across sibling tasks',
        labels: ['enhancement'],
        body: 'Sort node traversal order so equal-depth dependencies always return the same execution sequence.',
        hint: 'Iterate `sorted(dependencies)` and `sorted(dependencies.get(node, []))`.',
      },
    ],
  },
};

export async function generatePracticeRepo({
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
}) {
  const safeOwnerRole = ownerRole === 'user' ? 'user' : 'agent';
  const safeDifficulty = normalizeDifficulty(difficulty);
  const cleanOwner = (safeOwnerRole === 'user' && owner === 'open-labs' ? 'you' : owner).trim().toLowerCase();

  let chosenName = String(name || '').trim().toLowerCase();
  let userRequest = String(prompt || topic || '').trim();

  if (autoGenerate || !chosenName) {
    const idea = pickUniqueProjectIdea(cleanOwner, safeDifficulty);
    if (!chosenName) chosenName = idea.slug;
    if (!userRequest) userRequest = idea.prompt;
  }

  if (!isValidSlug(cleanOwner) || !isValidSlug(chosenName)) {
    throw new Error('Owner and repo name must be lowercase alphanumeric slugs (hyphens allowed).');
  }
  if (getRepoBySlug(cleanOwner, chosenName)) {
    throw new Error(`Repository ${cleanOwner}/${chosenName} already exists.`);
  }

  const isPy = language === 'python';
  const testCommand = isPy ? 'python3 -m unittest discover -s tests' : 'node --test';
  const maintainerName = safeOwnerRole === 'user' ? 'maya-maintainer' : isPy ? 'devon-py' : 'maya-maintainer';

  let files = {};
  let issues = [];
  let description = '';
  let scaffoldedBy = 'template';

  if (userRequest.length >= 6) {
    const aiScaffold = await scaffoldCustomRepoFiles({
      name: chosenName,
      prompt: `${userRequest} (Difficulty: ${safeDifficulty})`,
      language: isPy ? 'python' : 'javascript',
      difficulty: safeDifficulty,
    });
    if (aiScaffold) {
      description = aiScaffold.description;
      files = { ...aiScaffold.files };
      issues = aiScaffold.issues;
      scaffoldedBy = aiScaffold.provider;
    }
  }

  if (Object.keys(files).length === 0) {
    if (isPy) {
      const tpl = PY_FALLBACKS[safeDifficulty];
      description = tpl.description;
      issues = tpl.issues;
      files = {
        'src/__init__.py': '',
        'src/utils.py': tpl.src,
        'tests/__init__.py': '',
        'tests/test_utils.py': tpl.test,
      };
    } else {
      const tpl = JS_FALLBACKS[safeDifficulty];
      description = tpl.description;
      issues = tpl.issues;
      files = {
        'src/index.js': tpl.src,
        'test/index.test.js': tpl.test,
      };
    }
  }

  if (!files['README.md']) {
    files['README.md'] = `# ${chosenName}\n\n${description}\n\n## Run Tests\n\n\`\`\`bash\n${testCommand}\n\`\`\`\n\nRead [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a Pull Request.\n`;
  }
  files['CONTRIBUTING.md'] = buildContributingMd({
    repoName: chosenName,
    testCommand,
    langRules: isPy
      ? '- Raise explicit exceptions (`ValueError`, `TypeError`).\n- Avoid bare `except:` and stray `print()` calls.\n- Add `unittest` coverage for every fix.'
      : '- Use `const`/`let` and strict equality (`===`).\n- Remove `console.log()` from `src/`.\n- Add `node:test` coverage for every change.',
  });
  files['CODE_OF_CONDUCT.md'] = buildCodeOfConduct();
  files['LICENSE'] = buildMitLicense(safeOwnerRole === 'user' ? 'Project Owner & Contributors' : 'Open Labs Contributors');
  files['.gitignore'] = isPy ? '__pycache__/\n*.py[cod]\n.venv/\n.env\n.DS_Store\n' : 'node_modules/\n.env\n.DS_Store\n*.log\n';
  if (!isPy && !files['package.json']) {
    files['package.json'] =
      JSON.stringify({ name: chosenName, version: '0.1.0', type: 'module', scripts: { test: 'node --test' } }, null, 2) + '\n';
  }

  await createBareRepoWithFiles(cleanOwner, chosenName, files, `chore: initial ${chosenName} repository`);

  const db = getDb();
  const result = db
    .prepare(
      `INSERT INTO repos (owner, name, description, language, difficulty, default_branch, test_command, maintainer_name, maintainer_persona, owner_role, auto_merge, is_active)
       VALUES (?, ?, ?, ?, ?, 'main', ?, ?, ?, ?, ?, ?)`
    )
    .run(
      cleanOwner,
      chosenName,
      description,
      isPy ? 'python' : 'javascript',
      safeDifficulty,
      testCommand,
      maintainerName,
      'Clear, candid open-source maintainer focused on real correctness, tests, and readable diffs.',
      safeOwnerRole,
      safeOwnerRole === 'user' ? 0 : autoMerge ? 1 : 0,
      activateNow ? 1 : 0
    );

  const repoId = Number(result.lastInsertRowid);
  const insertIssue = db.prepare(
    `INSERT INTO issues (repo_id, number, title, body, labels_json, status, author, hint)
     VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`
  );
  issues.forEach((issue, idx) => {
    insertIssue.run(repoId, idx + 1, issue.title, issue.body, JSON.stringify(issue.labels), maintainerName, issue.hint);
  });

  logAgentEvent(
    repoId,
    scaffoldedBy === 'template' ? 'architect' : scaffoldedBy,
    'repo_created',
    safeOwnerRole === 'user'
      ? `Created your ${safeDifficulty} repo \`${cleanOwner}/${chosenName}\` (${scaffoldedBy}). AI teammates will collaborate here while marked active!`
      : `Created ${safeDifficulty} agent-maintained repo \`${cleanOwner}/${chosenName}\` (${scaffoldedBy}) with ${issues.length} starter issues.`,
    `/${cleanOwner}/${chosenName}`
  );

  return db.prepare('SELECT * FROM repos WHERE id = ?').get(repoId);
}
