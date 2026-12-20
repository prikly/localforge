import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectHardwareProfile, ensureOllamaReady } from './setupOllama.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const childProcesses = [];
let ollamaSpawnedByUs = false;
let shuttingDown = false;

function trackChild(label, proc) {
  childProcesses.push({ label, proc });
  proc.on('exit', (code, signal) => {
    if (!shuttingDown && label !== 'ollama' && code !== 0 && signal !== 'SIGTERM' && signal !== 'SIGINT') {
      console.error(`[dev] ${label} exited unexpectedly (code=${code}, signal=${signal})`);
    }
  });
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n[LocalForge] Shutting down dev stack cleanly...');

  for (const { label, proc } of childProcesses) {
    if (label === 'ollama' && !ollamaSpawnedByUs) continue;
    if (!proc.killed) {
      proc.kill('SIGTERM');
    }
  }

  setTimeout(() => {
    for (const { label, proc } of childProcesses) {
      if (label === 'ollama' && !ollamaSpawnedByUs) continue;
      if (!proc.killed) {
        try {
          proc.kill('SIGKILL');
        } catch {
          // already exited
        }
      }
    }
    process.exit(exitCode);
  }, 1200).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

async function main() {
  const profile = detectHardwareProfile();
  console.log('────────────────────────────────────────────────────────────');
  console.log(' LocalForge Dev Orchestrator');
  console.log(` Hardware: ${profile.platform}/${profile.arch} · ${profile.ramGb} GB RAM · ${profile.cpuCores} cores → ${profile.label}`);
  console.log('────────────────────────────────────────────────────────────');

  let ollamaResult = { online: false, host: 'http://127.0.0.1:11434', model: null, version: null, source: 'none' };
  try {
    ollamaResult = await ensureOllamaReady({
      profile,
      onSpawn: (proc) => {
        ollamaSpawnedByUs = true;
        trackChild('ollama', proc);
      },
    });
  } catch (err) {
    console.warn(`[Ollama] Auto-setup skipped (${err.message}). Continuing with Built-in Local Mentor fallback.`);
  }

  // Start Express Git Forge + API server pointed directly at the compatible Ollama instance
  const serverProc = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    env: {
      ...process.env,
      LOCALFORGE_AUTO_OLLAMA: ollamaResult.online ? '1' : '0',
      LOCALFORGE_OLLAMA_URL: ollamaResult.host,
      LOCALFORGE_OLLAMA_MODEL: ollamaResult.model || profile.model,
      LOCALFORGE_NUM_CTX: String(profile.numCtx),
      LOCALFORGE_KEEP_ALIVE: profile.keepAlive,
    },
  });
  trackChild('server', serverProc);

  // Launch Vite via node entrypoint so it works identically on macOS, Linux, and Windows
  const viteEntry = path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
  const viteProc = spawn(process.execPath, [viteEntry, '--config', 'client/vite.config.js'], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    env: process.env,
  });
  trackChild('vite', viteProc);

  console.log('');
  console.log('  Web UI (dev):      http://localhost:5173');
  console.log('  API & Git HTTP:    http://localhost:3141/<owner>/<repo>.git');
  console.log(
    `  Shared Agent LLM:  ${
      ollamaResult.online && ollamaResult.model
        ? `${ollamaResult.model} (Ollama v${ollamaResult.version} · ${ollamaResult.source} @ ${ollamaResult.host})`
        : 'Built-in Local Mentor (offline fallback)'
    }`
  );
  console.log('  Agent Team Roles:  @maya-maintainer · @alex-dev · @priya-qa · @architect');
  console.log(`  RAM Guardrails:    max_loaded=1 · parallel=1 · keep_alive=${profile.keepAlive} · num_ctx=${profile.numCtx}`);
  console.log('  Press Ctrl+C to stop everything cleanly.');
  console.log('────────────────────────────────────────────────────────────\n');
}

main().catch((err) => {
  console.error('[dev] Failed to launch:', err);
  shutdown(1);
});
