import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  MAX_BLOB_BYTES,
  isSafeRelPath,
  isValidRef,
  isValidSha,
  resolveRepoPath,
} from '../config.js';
import { installPreReceiveHook } from './hooks.js';

const execFileAsync = promisify(execFile);

const GIT_ENV_BASE = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
};

async function runGit(args, { cwd, env, maxBuffer = 8 * 1024 * 1024 } = {}) {
  const { stdout, stderr } = await execFileAsync('git', args, {
    cwd,
    env: env ? { ...GIT_ENV_BASE, ...env } : GIT_ENV_BASE,
    maxBuffer,
    timeout: 15_000,
  });
  return { stdout, stderr };
}

export async function createBareRepoWithFiles(owner, name, filesMap, initialCommitMsg = 'chore: initial project setup') {
  const barePath = resolveRepoPath(owner, name);
  if (!barePath) {
    throw new Error('Invalid repository owner or name');
  }
  if (fs.existsSync(barePath)) {
    throw new Error(`Repository ${owner}/${name} already exists`);
  }

  fs.mkdirSync(path.dirname(barePath), { recursive: true });
  await runGit(['init', '--bare', '-b', 'main', barePath]);
  await runGit(['config', 'http.receivepack', 'true'], { cwd: barePath });
  installPreReceiveHook(barePath);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localforge-init-'));
  try {
    await runGit(['init', '-b', 'main'], { cwd: tmpDir });
    await runGit(['config', 'user.name', 'LocalForge Bot'], { cwd: tmpDir });
    await runGit(['config', 'user.email', 'bot@localforge.local'], { cwd: tmpDir });

    for (const [relPath, content] of Object.entries(filesMap)) {
      if (!isSafeRelPath(relPath) || relPath === '') {
        throw new Error(`Unsafe file path in repo seed: ${relPath}`);
      }
      const absTarget = path.resolve(tmpDir, relPath);
      if (!absTarget.startsWith(path.resolve(tmpDir) + path.sep)) {
        throw new Error(`Path escapes temp directory: ${relPath}`);
      }
      fs.mkdirSync(path.dirname(absTarget), { recursive: true });
      fs.writeFileSync(absTarget, content, 'utf8');
    }

    await runGit(['add', '-A'], { cwd: tmpDir });
    await runGit(['commit', '-m', initialCommitMsg], { cwd: tmpDir });
    await runGit(['remote', 'add', 'origin', barePath], { cwd: tmpDir });
    await runGit(['push', '-u', 'origin', 'main'], {
      cwd: tmpDir,
      env: { LOCALFORGE_INTERNAL_MERGE: '1' },
    });
    // Ensure bare HEAD points to main
    await runGit(['symbolic-ref', 'HEAD', 'refs/heads/main'], { cwd: barePath });
  } catch (err) {
    fs.rmSync(barePath, { recursive: true, force: true });
    throw err;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return barePath;
}

export async function listBranches(barePath) {
  try {
    const { stdout } = await runGit([
      'for-each-ref',
      '--sort=-committerdate',
      '--format=%(refname:short)%00%(objectname)%00%(committerdate:iso-strict)%00%(subject)',
      'refs/heads',
    ], { cwd: barePath });

    return stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [name, sha = '', date = '', subject = ''] = line.split('\x00');
        return { name, sha, shortSha: sha.slice(0, 7), date, subject };
      });
  } catch {
    return [];
  }
}

export async function getBranchSha(barePath, branch) {
  if (!isValidRef(branch)) return null;
  try {
    const { stdout } = await runGit(['rev-parse', '--verify', `refs/heads/${branch}`], { cwd: barePath });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

export async function listTree(barePath, ref = 'main', subpath = '') {
  if (!isValidRef(ref)) throw new Error('Invalid git ref');
  const cleanSub = subpath.replace(/^\/+|\/+$/g, '');
  if (!isSafeRelPath(cleanSub)) throw new Error('Invalid path');

  const target = cleanSub ? `${ref}:${cleanSub}` : ref;
  let stdout;
  try {
    ({ stdout } = await runGit(['ls-tree', '-l', target], { cwd: barePath }));
  } catch {
    return [];
  }

  const entries = stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const tabIdx = line.indexOf('\t');
      const meta = line.slice(0, tabIdx).trim().split(/\s+/);
      const name = line.slice(tabIdx + 1);
      const type = meta[1];
      const size = meta[3] === '-' ? null : Number(meta[3]);
      const fullPath = cleanSub ? `${cleanSub}/${name}` : name;
      return { name, path: fullPath, type, size };
    });

  entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'tree' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  // Fetch latest commit message/date per entry in parallel (capped cleanly)
  const enriched = await Promise.all(
    entries.map(async (entry) => {
      try {
        const { stdout: logOut } = await runGit([
          'log',
          '-1',
          '--format=%h%x00%s%x00%cI',
          ref,
          '--',
          entry.path,
        ], { cwd: barePath });
        const line = logOut.trim();
        if (line) {
          const [shortSha, subject, date] = line.split('\x00');
          return { ...entry, lastCommit: { shortSha, subject, date } };
        }
      } catch {
        // leave empty
      }
      return { ...entry, lastCommit: null };
    })
  );

  return enriched;
}

export async function readBlob(barePath, ref = 'main', filePath) {
  if (!isValidRef(ref)) throw new Error('Invalid git ref');
  const cleanPath = filePath.replace(/^\/+/, '');
  if (!cleanPath || !isSafeRelPath(cleanPath)) throw new Error('Invalid file path');

  const { stdout: sizeOut } = await runGit(['cat-file', '-s', `${ref}:${cleanPath}`], { cwd: barePath });
  const size = Number(sizeOut.trim());
  if (size > MAX_BLOB_BYTES) {
    return { path: cleanPath, ref, size, binary: false, truncated: true, content: '' };
  }

  const { stdout: buf } = await execFileAsync('git', ['show', `${ref}:${cleanPath}`], {
    cwd: barePath,
    env: GIT_ENV_BASE,
    encoding: 'buffer',
    maxBuffer: MAX_BLOB_BYTES + 4096,
    timeout: 10_000,
  });

  const binary = buf.includes(0);
  if (binary) {
    return { path: cleanPath, ref, size, binary: true, truncated: false, content: '' };
  }

  return {
    path: cleanPath,
    ref,
    size,
    binary: false,
    truncated: false,
    content: buf.toString('utf8'),
  };
}

export async function listCommits(barePath, ref = 'main', limit = 30) {
  if (!isValidRef(ref)) throw new Error('Invalid git ref');
  const safeLimit = Math.max(1, Math.min(Number(limit) || 30, 100));
  const sep = '\x1e';
  const { stdout } = await runGit([
    'log',
    `-n`,
    String(safeLimit),
    '--format=%H%x00%h%x00%an%x00%ae%x00%cI%x00%s%x00%b%x1e',
    ref,
  ], { cwd: barePath });

  return stdout
    .split(sep)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((record) => {
      const [sha, shortSha, author, email, date, subject, body = ''] = record.split('\x00');
      return { sha, shortSha, author, email, date, subject, body: body.trim() };
    });
}

export async function getCommitDiff(barePath, sha) {
  if (!isValidSha(sha)) throw new Error('Invalid commit SHA');
  const { stdout: infoOut } = await runGit([
    'show',
    '--stat',
    '--format=%H%x00%h%x00%an%x00%cI%x00%s%x00%b',
    '--no-color',
    sha,
  ], { cwd: barePath });
  const headerEnd = infoOut.indexOf('\n');
  const firstLine = headerEnd === -1 ? infoOut : infoOut.slice(0, headerEnd);
  const [fullSha, shortSha, author, date, subject, body = ''] = firstLine.split('\x00');

  const { stdout: diff } = await runGit(['show', '--format=', '--no-color', sha], { cwd: barePath });
  return {
    sha: fullSha,
    shortSha,
    author,
    date,
    subject,
    body: body.trim(),
    diff,
  };
}

export async function compareBranches(barePath, base = 'main', head) {
  if (!isValidRef(base) || !isValidRef(head)) {
    throw new Error('Invalid branch reference');
  }

  const baseSha = await getBranchSha(barePath, base);
  const headSha = await getBranchSha(barePath, head);
  if (!baseSha || !headSha) {
    throw new Error(`Branch not found (${!baseSha ? base : head})`);
  }

  const { stdout: revListOut } = await runGit(['rev-list', '--left-right', '--count', `${base}...${head}`], {
    cwd: barePath,
  });
  const [behindStr, aheadStr] = revListOut.trim().split(/\s+/);
  const behind = Number(behindStr) || 0;
  const ahead = Number(aheadStr) || 0;

  let mergeBase = baseSha;
  try {
    const { stdout: mbOut } = await runGit(['merge-base', base, head], { cwd: barePath });
    mergeBase = mbOut.trim();
  } catch {
    // unrelated histories
  }

  const sep = '\x1e';
  const { stdout: logOut } = await runGit([
    'log',
    '--format=%H%x00%h%x00%an%x00%cI%x00%s%x00%b%x1e',
    `${base}..${head}`,
  ], { cwd: barePath });

  const commits = logOut
    .split(sep)
    .map((c) => c.trim())
    .filter(Boolean)
    .map((record) => {
      const [sha, shortSha, author, date, subject, body = ''] = record.split('\x00');
      return { sha, shortSha, author, date, subject, body: body.trim() };
    });

  const { stdout: diff } = await runGit(['diff', '--no-color', `${base}...${head}`], { cwd: barePath });
  const { stdout: filesOut } = await runGit(['diff', '--name-status', `${base}...${head}`], { cwd: barePath });

  const filesChanged = filesOut
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const parts = line.split('\t');
      return { status: parts[0], path: parts[parts.length - 1] };
    });

  return { base, head, baseSha, headSha, mergeBase, ahead, behind, commits, diff, filesChanged };
}

export async function mergePullRequest(barePath, base, head, prNumber, prTitle) {
  if (!isValidRef(base) || !isValidRef(head)) {
    throw new Error('Invalid branch reference');
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localforge-merge-'));
  try {
    await runGit(['clone', '--branch', base, barePath, tmpDir]);
    await runGit(['config', 'user.name', 'LocalForge Maintainer'], { cwd: tmpDir });
    await runGit(['config', 'user.email', 'maintainer@localforge.local'], { cwd: tmpDir });
    await runGit(['fetch', 'origin', `refs/heads/${head}:refs/remotes/origin/${head}`], { cwd: tmpDir });

    try {
      await runGit([
        'merge',
        '--no-ff',
        `origin/${head}`,
        '-m',
        `Merge pull request #${prNumber} from ${head}\n\n${prTitle}`,
      ], { cwd: tmpDir });
    } catch (mergeErr) {
      return {
        merged: false,
        conflict: true,
        message: 'Merge conflict detected. Pull main into your branch, resolve conflicts locally, and push again.',
        details: mergeErr.stderr || mergeErr.stdout || mergeErr.message,
      };
    }

    const { stdout: shaOut } = await runGit(['rev-parse', 'HEAD'], { cwd: tmpDir });
    const mergeSha = shaOut.trim();

    await runGit(['push', 'origin', `HEAD:refs/heads/${base}`], {
      cwd: tmpDir,
      env: { LOCALFORGE_INTERNAL_MERGE: '1' },
    });

    return { merged: true, mergeSha };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function checkoutBranchToTemp(barePath, branch) {
  if (!isValidRef(branch)) throw new Error('Invalid branch reference');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localforge-ci-'));
  try {
    await runGit(['clone', '--depth', '20', '--branch', branch, barePath, tmpDir]);
    return tmpDir;
  } catch (err) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw err;
  }
}

export async function checkMergeConflict(barePath, base, head) {
  if (!isValidRef(base) || !isValidRef(head)) return false;
  try {
    await runGit(['merge-tree', '--write-tree', `refs/heads/${base}`, `refs/heads/${head}`], {
      cwd: barePath,
    });
    return false;
  } catch (err) {
    // Exit code 1 with CONFLICT text means real merge conflict
    const combined = `${err.stdout || ''}\n${err.stderr || ''}`;
    return combined.includes('CONFLICT') || err.code === 1;
  }
}
