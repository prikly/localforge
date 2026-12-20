import { DatabaseSync } from 'node:sqlite';
import { DB_PATH, ensureDataDirs } from './config.js';

let dbInstance = null;

export function getDb() {
  if (dbInstance) return dbInstance;
  ensureDataDirs();
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  dbInstance = db;
  return db;
}

export function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

function ensureColumn(db, table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS repos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      language TEXT NOT NULL,
      difficulty TEXT NOT NULL DEFAULT 'beginner',
      default_branch TEXT NOT NULL DEFAULT 'main',
      test_command TEXT NOT NULL,
      maintainer_name TEXT NOT NULL,
      maintainer_persona TEXT NOT NULL DEFAULT '',
      owner_role TEXT NOT NULL DEFAULT 'agent',
      auto_merge INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(owner, name)
    );

    CREATE TABLE IF NOT EXISTS issues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
      number INTEGER NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      labels_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'closed')),
      author TEXT NOT NULL,
      hint TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(repo_id, number)
    );

    CREATE TABLE IF NOT EXISTS issue_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
      author TEXT NOT NULL,
      is_agent INTEGER NOT NULL DEFAULT 0,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS pull_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
      number INTEGER NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      head_branch TEXT NOT NULL,
      base_branch TEXT NOT NULL DEFAULT 'main',
      head_sha TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'merged', 'closed')),
      review_status TEXT NOT NULL DEFAULT 'pending' CHECK(review_status IN ('pending', 'approved', 'changes_requested', 'rejected')),
      linked_issue_number INTEGER,
      author TEXT NOT NULL DEFAULT 'contributor',
      is_agent_pr INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(repo_id, number)
    );

    CREATE TABLE IF NOT EXISTS pr_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pr_id INTEGER NOT NULL REFERENCES pull_requests(id) ON DELETE CASCADE,
      commit_sha TEXT NOT NULL DEFAULT '',
      verdict TEXT NOT NULL CHECK(verdict IN ('approved', 'changes_requested', 'rejected')),
      summary TEXT NOT NULL,
      inline_comments_json TEXT NOT NULL DEFAULT '[]',
      learning_tips_json TEXT NOT NULL DEFAULT '[]',
      checks_json TEXT NOT NULL DEFAULT '[]',
      provider TEXT NOT NULL DEFAULT 'builtin',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS pr_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pr_id INTEGER NOT NULL REFERENCES pull_requests(id) ON DELETE CASCADE,
      author TEXT NOT NULL,
      is_agent INTEGER NOT NULL DEFAULT 0,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS agent_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
      actor TEXT NOT NULL,
      event_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      target_url TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // Idempotent migrations for existing databases
  ensureColumn(db, 'repos', 'owner_role', "TEXT NOT NULL DEFAULT 'agent'");
  ensureColumn(db, 'repos', 'auto_merge', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'repos', 'is_active', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'pull_requests', 'is_agent_pr', 'INTEGER NOT NULL DEFAULT 0');

  const defaults = [
    ['provider', 'builtin'],
    ['model', 'local-mentor-v1'],
    ['base_url', 'http://127.0.0.1:11434'],
    ['api_key', ''],
  ];
  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of defaults) {
    insertSetting.run(k, v);
  }
}

export function logAgentEvent(repoId, actor, eventType, summary, targetUrl = '') {
  try {
    const db = getDb();
    db.prepare(
      'INSERT INTO agent_events (repo_id, actor, event_type, summary, target_url) VALUES (?, ?, ?, ?, ?)'
    ).run(repoId, String(actor), String(eventType), String(summary).slice(0, 600), String(targetUrl));
  } catch (err) {
    console.error('[logAgentEvent]', err.message);
  }
}

export function getRawSettings() {
  const db = getDb();
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const map = {};
  for (const row of rows) map[row.key] = row.value;
  return {
    provider: map.provider || 'builtin',
    model: map.model || 'local-mentor-v1',
    baseUrl: map.base_url || 'http://127.0.0.1:11434',
    apiKey: map.api_key || '',
  };
}

export function getPublicSettings() {
  const raw = getRawSettings();
  return {
    provider: raw.provider,
    model: raw.model,
    baseUrl: raw.baseUrl,
    hasApiKey: Boolean(raw.apiKey),
  };
}

export function updateSettings({ provider, model, baseUrl, apiKey }) {
  const db = getDb();
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  if (provider !== undefined) upsert.run('provider', String(provider));
  if (model !== undefined) upsert.run('model', String(model));
  if (baseUrl !== undefined) upsert.run('base_url', String(baseUrl));
  if (apiKey !== undefined && apiKey !== null) upsert.run('api_key', String(apiKey));
  return getPublicSettings();
}

export function getRepoBySlug(owner, name) {
  const db = getDb();
  return db.prepare('SELECT * FROM repos WHERE owner = ? AND name = ?').get(owner, name) || null;
}

export function getNextIssueNumber(repoId) {
  const db = getDb();
  const row = db.prepare('SELECT COALESCE(MAX(number), 0) AS max_num FROM issues WHERE repo_id = ?').get(repoId);
  return (row?.max_num || 0) + 1;
}

export function getNextPrNumber(repoId) {
  const db = getDb();
  const row = db.prepare('SELECT COALESCE(MAX(number), 0) AS max_num FROM pull_requests WHERE repo_id = ?').get(repoId);
  return (row?.max_num || 0) + 1;
}
