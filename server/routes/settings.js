import { Router } from 'express';
import { getPublicSettings, getRawSettings, updateSettings } from '../db.js';
import { callLlm, getOllamaHealth, listOllamaModels } from '../agents/llmClient.js';
import { AGENT_ROLES, OLLAMA_RESOURCE_PROFILE, RECOMMENDED_OLLAMA_MODEL } from '../agents/roles.js';

const router = Router();
const VALID_PROVIDERS = new Set(['builtin', 'ollama', 'gemini', 'groq', 'openrouter']);

router.get('/', (_req, res) => {
  res.json(getPublicSettings());
});

router.put('/', (req, res) => {
  const { provider, model, baseUrl, apiKey, clearApiKey } = req.body || {};
  if (provider !== undefined && !VALID_PROVIDERS.has(provider)) {
    return res.status(400).json({ error: 'Unsupported provider.' });
  }
  if (baseUrl !== undefined) {
    try {
      const parsed = new URL(String(baseUrl));
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        return res.status(400).json({ error: 'Base URL must use http:// or https://' });
      }
    } catch {
      return res.status(400).json({ error: 'Invalid base URL.' });
    }
  }
  const next = updateSettings({
    provider,
    model,
    baseUrl,
    apiKey: clearApiKey ? '' : apiKey !== undefined && apiKey !== '' ? apiKey : undefined,
  });
  res.json(next);
});

router.get('/ollama-models', async (req, res) => {
  const baseUrl = String(req.query.baseUrl || getRawSettings().baseUrl || 'http://127.0.0.1:11434');
  const models = await listOllamaModels(baseUrl);
  res.json({ models });
});

router.get('/agents-status', async (_req, res) => {
  const raw = getRawSettings();
  const baseUrl = raw.baseUrl || 'http://127.0.0.1:11434';
  const ollama = await getOllamaHealth(baseUrl);
  res.json({
    settings: getPublicSettings(),
    recommendedModel: RECOMMENDED_OLLAMA_MODEL,
    roles: AGENT_ROLES,
    ollama,
    resourceProfile: OLLAMA_RESOURCE_PROFILE,
  });
});

router.post('/test', async (req, res) => {
  const raw = getRawSettings();
  const override = {
    provider: req.body?.provider || raw.provider,
    model: req.body?.model || raw.model,
    baseUrl: req.body?.baseUrl || raw.baseUrl,
    apiKey: req.body?.apiKey || raw.apiKey,
  };
  if (override.provider === 'builtin') {
    return res.json({ ok: true, provider: 'builtin', message: 'Built-in local mentor engine is ready (offline, zero setup).' });
  }
  try {
    const out = await callLlm({
      systemPrompt: 'Reply with a single short greeting.',
      userPrompt: 'Say OK.',
      settingsOverride: override,
    });
    if (!out) {
      return res.status(400).json({ ok: false, message: 'No response returned from provider.' });
    }
    res.json({ ok: true, provider: out.provider, message: `Connected: "${out.text.trim().slice(0, 80)}"` });
  } catch (err) {
    res.status(400).json({ ok: false, message: err.message });
  }
});

export default router;
