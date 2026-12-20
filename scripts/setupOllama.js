import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
export const LOCAL_OLLAMA_DIR = path.join(ROOT_DIR, '.localforge-ollama');
export const MIN_OLLAMA_VERSION = '0.6.6'; // Minimum version with Qwen3 architecture support

export function parseSemver(raw) {
  const match = String(raw || '').match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareSemver(a, b) {
  const pa = Array.isArray(a) ? a : parseSemver(a);
  const pb = Array.isArray(b) ? b : parseSemver(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

export function isVersionCompatible(rawVersion, minVersion = MIN_OLLAMA_VERSION) {
  const cmp = compareSemver(rawVersion, minVersion);
  return cmp !== null && cmp >= 0;
}

export function detectHardwareProfile(totalMemBytes = os.totalmem(), cpuCores = os.cpus().length) {
  const ramGb = totalMemBytes / (1024 ** 3);
  const platform = os.platform();
  const arch = os.arch();
  const overrideModel = process.env.LOCALFORGE_OLLAMA_MODEL?.trim() || null;

  let tier;
  let model;
  let numCtx;
  let keepAlive;
  let label;

  if (ramGb < 6) {
    tier = 'ultra-light';
    model = 'qwen2.5-coder:1.5b';
    numCtx = 2048;
    keepAlive = '2m';
    label = 'Ultra-light (<6 GB RAM)';
  } else if (ramGb < 10) {
    tier = '8gb-balanced';
    model = 'qwen3:4b';
    numCtx = 4096;
    keepAlive = '3m';
    label = 'Balanced (8 GB RAM)';
  } else if (ramGb < 20) {
    tier = '16gb-coder';
    model = 'qwen2.5-coder:7b';
    numCtx = 6144;
    keepAlive = '5m';
    label = 'Pro Coder (16 GB RAM)';
  } else {
    tier = 'workstation';
    model = 'qwen3:8b';
    numCtx = 8192;
    keepAlive = '5m';
    label = 'Workstation (24+ GB RAM)';
  }

  return {
    platform,
    arch,
    ramGb: Number(ramGb.toFixed(1)),
    cpuCores,
    tier,
    label,
    model: overrideModel || model,
    numCtx: Number(process.env.LOCALFORGE_NUM_CTX) || numCtx,
    keepAlive: process.env.LOCALFORGE_KEEP_ALIVE || keepAlive,
  };
}

function getBinaryVersion(binPath) {
  try {
    const out = execFileSync(binPath, ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5000,
    });
    const parsed = parseSemver(out);
    return parsed ? parsed.join('.') : null;
  } catch {
    return null;
  }
}

function getLocalBinaryCandidates() {
  const isWin = os.platform() === 'win32';
  const exe = isWin ? 'ollama.exe' : 'ollama';
  return [
    path.join(LOCAL_OLLAMA_DIR, 'bin', exe),
    path.join(LOCAL_OLLAMA_DIR, exe),
  ];
}

function getDownloadAsset() {
  const platform = os.platform();
  const arch = os.arch();
  if (platform === 'darwin') {
    return { asset: 'ollama-darwin.tgz', format: 'tgz' };
  }
  if (platform === 'linux') {
    if (arch === 'arm64') return { asset: 'ollama-linux-arm64.tar.zst', format: 'tar.zst' };
    return { asset: 'ollama-linux-amd64.tar.zst', format: 'tar.zst' };
  }
  if (platform === 'win32') {
    if (arch === 'arm64') return { asset: 'ollama-windows-arm64.zip', format: 'zip' };
    return { asset: 'ollama-windows-amd64.zip', format: 'zip' };
  }
  return null;
}

async function downloadFile(url, destPath) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`Download failed (${res.status}) from ${url}`);
  }
  const totalBytes = Number(res.headers.get('content-length')) || 0;
  let downloaded = 0;
  let lastPct = -1;

  const nodeStream = Readable.fromWeb(res.body);
  nodeStream.on('data', (chunk) => {
    downloaded += chunk.length;
    if (totalBytes > 0) {
      const pct = Math.floor((downloaded / totalBytes) * 100);
      if (pct >= lastPct + 10 || pct === 100) {
        lastPct = pct;
        process.stdout.write(`\r[Ollama] Downloading standalone binary... ${pct}% (${(downloaded / 1e6).toFixed(1)} MB)`);
      }
    }
  });

  await pipeline(nodeStream, fs.createWriteStream(destPath));
  if (totalBytes > 0) process.stdout.write('\n');
}

export async function installLocalOllama() {
  const spec = getDownloadAsset();
  if (!spec) {
    throw new Error(`Unsupported platform for automatic Ollama install: ${os.platform()}/${os.arch()}`);
  }

  fs.mkdirSync(LOCAL_OLLAMA_DIR, { recursive: true });
  const archivePath = path.join(LOCAL_OLLAMA_DIR, spec.asset);
  const url = `https://github.com/ollama/ollama/releases/latest/download/${spec.asset}`;

  console.log(`[Ollama] Installing project-local Ollama into .localforge-ollama/ (${spec.asset})...`);
  await downloadFile(url, archivePath);

  console.log('[Ollama] Extracting archive...');
  try {
    if (spec.format === 'tgz') {
      execFileSync('tar', ['-xzf', archivePath, '-C', LOCAL_OLLAMA_DIR], { stdio: 'inherit' });
    } else if (spec.format === 'tar.zst') {
      execFileSync('tar', ['--zstd', '-xf', archivePath, '-C', LOCAL_OLLAMA_DIR], { stdio: 'inherit' });
    } else if (spec.format === 'zip') {
      execFileSync(
        'powershell',
        ['-NoProfile', '-Command', `Expand-Archive -Path '${archivePath}' -DestinationPath '${LOCAL_OLLAMA_DIR}' -Force`],
        { stdio: 'inherit' }
      );
    }
  } finally {
    fs.rmSync(archivePath, { force: true });
  }

  for (const candidate of getLocalBinaryCandidates()) {
    if (fs.existsSync(candidate)) {
      if (os.platform() !== 'win32') {
        fs.chmodSync(candidate, 0o755);
      }
      const version = getBinaryVersion(candidate);
      if (version && isVersionCompatible(version)) {
        console.log(`[Ollama] Local install ready: v${version} (${candidate})`);
        return { bin: candidate, version, source: 'local' };
      }
    }
  }

  throw new Error('Extracted Ollama archive, but could not locate a compatible executable.');
}

export async function findCompatibleOllamaBinary({ autoInstall = true } = {}) {
  // 1. Check existing project-local install first
  for (const candidate of getLocalBinaryCandidates()) {
    if (fs.existsSync(candidate)) {
      const version = getBinaryVersion(candidate);
      if (version && isVersionCompatible(version)) {
        return { bin: candidate, version, source: 'local' };
      }
    }
  }

  // 2. Check system Ollama on PATH
  const systemVersion = getBinaryVersion('ollama');
  if (systemVersion) {
    if (isVersionCompatible(systemVersion)) {
      return { bin: 'ollama', version: systemVersion, source: 'system' };
    }
    console.warn(
      `[Ollama] System Ollama v${systemVersion} is older than required v${MIN_OLLAMA_VERSION} (needed for Qwen3 architecture).`
    );
  } else {
    console.log('[Ollama] System Ollama not found.');
  }

  if (!autoInstall) return null;
  return installLocalOllama();
}

async function probeOllamaServer(baseUrl) {
  try {
    const verRes = await fetch(`${baseUrl}/api/version`, { signal: AbortSignal.timeout(1500) });
    if (!verRes.ok) return { online: false, version: null, models: [] };
    const verData = await verRes.json();
    const version = verData.version || null;

    const tagsRes = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(2000) });
    const tagsData = tagsRes.ok ? await tagsRes.json() : { models: [] };
    const models = (tagsData.models || []).map((m) => m.name).filter(Boolean);

    return { online: true, version, models };
  } catch {
    return { online: false, version: null, models: [] };
  }
}

async function waitForServer(baseUrl, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const state = await probeOllamaServer(baseUrl);
    if (state.online) return state;
    await new Promise((r) => setTimeout(r, 400));
  }
  return { online: false, version: null, models: [] };
}

function pullModelWithBin(bin, host, model) {
  return new Promise((resolve) => {
    console.log(`[Ollama] Pulling recommended model "${model}" for your hardware...`);
    const pullProc = spawn(bin, ['pull', model], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      env: { ...process.env, OLLAMA_HOST: host.replace(/^https?:\/\//, '') },
    });
    pullProc.on('close', (code) => resolve(code === 0));
    pullProc.on('error', () => resolve(false));
  });
}

export async function ensureOllamaReady({ profile, onSpawn, autoInstall = true, autoPull = true } = {}) {
  const hw = profile || detectHardwareProfile();
  const primaryHost = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const isolatedHost = 'http://127.0.0.1:11435';

  // Step 1: Check if an already-running Ollama server is compatible
  const existing = await probeOllamaServer(primaryHost);
  let host = primaryHost;
  let binaryInfo = null;
  let state = existing;
  let spawned = false;

  if (existing.online && existing.version && isVersionCompatible(existing.version)) {
    console.log(`[Ollama] Reusing running system server v${existing.version} at ${primaryHost}`);
    binaryInfo = { bin: 'ollama', version: existing.version, source: 'system-running' };
  } else {
    if (existing.online) {
      console.warn(
        `[Ollama] Running server at ${primaryHost} is v${existing.version || 'unknown'} (< v${MIN_OLLAMA_VERSION}). Launching isolated local copy on ${isolatedHost} without modifying your system install.`
      );
      host = isolatedHost;
    }

    binaryInfo = await findCompatibleOllamaBinary({ autoInstall });
    if (!binaryInfo) {
      return { online: false, host, bin: null, version: null, source: 'none', model: null, profile: hw, spawned: false };
    }

    const hostAddr = host.replace(/^https?:\/\//, '');
    console.log(`[Ollama] Starting ${binaryInfo.source} v${binaryInfo.version} on ${host} (${hw.label})...`);
    const proc = spawn(binaryInfo.bin, ['serve'], {
      cwd: ROOT_DIR,
      stdio: 'ignore',
      env: {
        ...process.env,
        OLLAMA_HOST: hostAddr,
        OLLAMA_MAX_LOADED_MODELS: '1',
        OLLAMA_NUM_PARALLEL: '1',
        OLLAMA_KEEP_ALIVE: hw.keepAlive,
        OLLAMA_FLASH_ATTENTION: '1',
        OLLAMA_KV_CACHE_TYPE: 'q8_0',
      },
    });
    spawned = true;
    onSpawn?.(proc);
    state = await waitForServer(host, 20_000);
    if (!state.online) {
      console.warn('[Ollama] Server did not respond in time — continuing with Built-in Local Mentor fallback.');
      return { online: false, host, ...binaryInfo, model: null, profile: hw, spawned };
    }
  }

  // Step 2: Ensure hardware-matched model is pulled
  const hasTarget = state.models.some((m) => m === hw.model || m.startsWith(`${hw.model}:`));
  let activeModel = hasTarget ? hw.model : null;

  if (!activeModel && autoPull) {
    // If reusing a running server without local binary path, still pull via compatible binary or PATH
    const pullBin = binaryInfo?.bin === 'ollama' || (binaryInfo?.bin && fs.existsSync(binaryInfo.bin))
      ? binaryInfo.bin
      : 'ollama';
    const pulled = await pullModelWithBin(pullBin, host, hw.model);
    if (pulled) {
      activeModel = hw.model;
    } else if (state.models.length > 0) {
      activeModel = state.models[0];
      console.warn(`[Ollama] Could not pull ${hw.model}; falling back to installed model ${activeModel}.`);
    }
  } else if (!activeModel && state.models.length > 0) {
    activeModel = state.models[0];
  }

  return {
    online: state.online,
    host,
    bin: binaryInfo?.bin || 'ollama',
    version: binaryInfo?.version || state.version,
    source: binaryInfo?.source || 'unknown',
    model: activeModel,
    profile: hw,
    spawned,
  };
}
