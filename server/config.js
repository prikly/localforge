import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

export const PORT = Number(process.env.PORT) || 3141;
export const DATA_DIR = path.resolve(process.env.LOCALFORGE_DATA_DIR || path.join(ROOT_DIR, 'data'));
export const REPOS_DIR = path.join(DATA_DIR, 'repos');
export const DB_PATH = path.join(DATA_DIR, 'localforge.db');
export const CLIENT_DIST = path.join(ROOT_DIR, 'client', 'dist');

export const GIT_EXEC_PATH = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim();
const exeSuffix = process.platform === 'win32' ? '.exe' : '';
const backendCandidate = path.join(GIT_EXEC_PATH, `git-http-backend${exeSuffix}`);
export const GIT_HTTP_BACKEND = fs.existsSync(backendCandidate)
  ? backendCandidate
  : path.join(GIT_EXEC_PATH, 'git-http-backend');

export const MAX_BLOB_BYTES = 512 * 1024;
export const CI_TIMEOUT_MS = 10_000;

function detectPythonCmd() {
  for (const bin of ['python3', 'python']) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // try next
    }
  }
  return 'python3';
}

const PYTHON_CMD = detectPythonCmd();

export const ALLOWED_TEST_COMMANDS = new Map([
  ['node --test', { cmd: process.execPath, args: ['--test'] }],
  ['python3 -m unittest discover -s tests', { cmd: PYTHON_CMD, args: ['-m', 'unittest', 'discover', '-s', 'tests'] }],
]);

export function ensureDataDirs() {
  fs.mkdirSync(REPOS_DIR, { recursive: true });
}

export function isValidSlug(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,38}$/.test(value);
}

export function isValidRef(ref) {
  if (typeof ref !== 'string' || ref.length === 0 || ref.length > 120) return false;
  if (ref.startsWith('-') || ref.startsWith('/') || ref.endsWith('/')) return false;
  if (ref.includes('..') || ref.includes('@{') || ref.includes('//') || ref.endsWith('.lock')) return false;
  return /^[A-Za-z0-9._/-]+$/.test(ref);
}

export function isSafeRelPath(relPath) {
  if (typeof relPath !== 'string') return false;
  if (relPath === '') return true;
  if (relPath.includes('\0') || relPath.startsWith('/') || relPath.startsWith('\\')) return false;
  const normalized = relPath.replaceAll('\\', '/');
  const segments = normalized.split('/');
  if (segments.some((seg) => seg === '..' || seg === '.')) return false;
  return true;
}

export function resolveRepoPath(owner, name) {
  if (!isValidSlug(owner) || !isValidSlug(name)) {
    return null;
  }
  const target = path.resolve(REPOS_DIR, owner, `${name}.git`);
  const base = path.resolve(REPOS_DIR) + path.sep;
  if (!target.startsWith(base)) {
    return null;
  }
  return target;
}

export function isValidSha(sha) {
  return typeof sha === 'string' && /^[0-9a-f]{7,40}$/i.test(sha);
}
