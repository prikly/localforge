import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_OLLAMA_VERSION,
  compareSemver,
  detectHardwareProfile,
  isVersionCompatible,
} from '../scripts/setupOllama.js';

test('compareSemver and isVersionCompatible check Ollama Qwen3 requirement', () => {
  assert.equal(compareSemver('0.6.5', MIN_OLLAMA_VERSION), -1);
  assert.equal(compareSemver('0.6.6', MIN_OLLAMA_VERSION), 0);
  assert.equal(compareSemver('ollama version is 0.40.25', MIN_OLLAMA_VERSION), 1);
  assert.equal(isVersionCompatible('0.5.12'), false);
  assert.equal(isVersionCompatible('0.6.6'), true);
  assert.equal(isVersionCompatible('0.40.25'), true);
  assert.equal(isVersionCompatible('unknown'), false);
});

test('detectHardwareProfile selects safe model and context window by RAM tier', () => {
  const prev = process.env.LOCALFORGE_OLLAMA_MODEL;
  delete process.env.LOCALFORGE_OLLAMA_MODEL;
  try {
    const low = detectHardwareProfile(4 * 1024 ** 3, 4);
    assert.equal(low.tier, 'ultra-light');
    assert.equal(low.model, 'qwen2.5-coder:1.5b');
    assert.equal(low.numCtx, 2048);

    const mid = detectHardwareProfile(8 * 1024 ** 3, 8);
    assert.equal(mid.tier, '8gb-balanced');
    assert.equal(mid.model, 'qwen3:4b');
    assert.equal(mid.numCtx, 4096);

    const pro = detectHardwareProfile(16 * 1024 ** 3, 10);
    assert.equal(pro.tier, '16gb-coder');
    assert.equal(pro.model, 'qwen2.5-coder:7b');
    assert.equal(pro.numCtx, 6144);

    const ws = detectHardwareProfile(32 * 1024 ** 3, 12);
    assert.equal(ws.tier, 'workstation');
    assert.equal(ws.model, 'qwen3:8b');
    assert.equal(ws.numCtx, 8192);
  } finally {
    if (prev !== undefined) process.env.LOCALFORGE_OLLAMA_MODEL = prev;
  }
});
