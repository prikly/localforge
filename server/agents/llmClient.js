import { getRawSettings } from '../db.js';
import { OLLAMA_RESOURCE_PROFILE, RECOMMENDED_OLLAMA_MODEL } from './roles.js';

const REQUEST_TIMEOUT_MS = 25_000;
const OLLAMA_TIMEOUT_MS = 60_000;

// Serial promise queue so concurrent UI/simulator actions never overload an 8GB M1
let ollamaQueue = Promise.resolve();
let activeOllamaCount = 0;

export function isLlmBusy() {
  return activeOllamaCount > 0;
}

function enqueueOllama(task) {
  const wrapped = async () => {
    activeOllamaCount += 1;
    try {
      return await task();
    } finally {
      activeOllamaCount -= 1;
    }
  };
  const run = ollamaQueue.then(wrapped, wrapped);
  ollamaQueue = run.catch(() => {});
  return run;
}

export async function callLlm({
  systemPrompt,
  userPrompt,
  jsonMode = false,
  maxTokens = 512,
  think = false,
  settingsOverride = null,
}) {
  const settings = settingsOverride || getRawSettings();
  const provider = settings.provider || 'builtin';

  if (provider === 'builtin') {
    return null;
  }

  if (provider === 'ollama') {
    return enqueueOllama(async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), OLLAMA_TIMEOUT_MS);
      try {
        const base = (settings.baseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
        const model = settings.model || RECOMMENDED_OLLAMA_MODEL;
        const useJsonEnvelope = !jsonMode && model.startsWith('qwen3');
        const finalMessages = useJsonEnvelope
          ? [
              {
                role: 'system',
                content: `${systemPrompt}\n\nRespond ONLY with valid JSON: {"reply": "your concise response"}`,
              },
              { role: 'user', content: userPrompt },
            ]
          : [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ];
        const payload = {
          model,
          stream: false,
          think: false,
          keep_alive: OLLAMA_RESOURCE_PROFILE.keepAlive,
          format: 'json',
          options: {
            num_ctx: OLLAMA_RESOURCE_PROFILE.numCtx,
            num_predict: maxTokens,
            temperature: 0.25,
          },
          messages: finalMessages,
        };
        const res = await fetch(`${base}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error(`Ollama HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const data = await res.json();
        const raw = data.message?.content || '';
        if (useJsonEnvelope) {
          const parsed = extractJson(raw);
          return {
            text: parsed && typeof parsed.reply === 'string' ? parsed.reply : raw,
            provider: `ollama:${model}`,
          };
        }
        return { text: raw, provider: `ollama:${model}` };
      } finally {
        clearTimeout(timer);
      }
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    if (provider === 'gemini') {
      if (!settings.apiKey) throw new Error('Gemini API key not configured');
      const model = settings.model || 'gemini-2.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': settings.apiKey,
        },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.25,
            maxOutputTokens: Math.max(maxTokens, 512),
            ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
          },
        }),
      });
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 240)}`);
      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
      return { text, provider: `gemini:${model}` };
    }

    if (provider === 'groq' || provider === 'openrouter') {
      if (!settings.apiKey) throw new Error(`${provider} API key not configured`);
      const endpoint =
        provider === 'groq'
          ? 'https://api.groq.com/openai/v1/chat/completions'
          : 'https://openrouter.ai/api/v1/chat/completions';
      const model = settings.model || (provider === 'groq' ? 'openai/gpt-oss-20b' : 'openrouter/free');
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.apiKey}`,
      };
      if (provider === 'openrouter') {
        headers['HTTP-Referer'] = 'http://localhost:3141';
        headers['X-Title'] = 'LocalForge';
      }
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature: 0.25,
          max_tokens: Math.max(maxTokens, 512),
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
        }),
      });
      if (!res.ok) throw new Error(`${provider} HTTP ${res.status}: ${(await res.text()).slice(0, 240)}`);
      const data = await res.json();
      return { text: data.choices?.[0]?.message?.content || '', provider: `${provider}:${model}` };
    }

    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function listOllamaModels(baseUrl = 'http://127.0.0.1:11434') {
  const clean = baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${clean}/api/tags`, { signal: controller.signal });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.models || []).map((m) => m.name).filter(Boolean);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function getOllamaHealth(baseUrl = 'http://127.0.0.1:11434') {
  const clean = baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const tagsRes = await fetch(`${clean}/api/tags`, { signal: controller.signal });
    if (!tagsRes.ok) {
      return { online: false, installedModels: [], loadedModels: [] };
    }
    const tagsData = await tagsRes.json();
    const installedModels = (tagsData.models || []).map((m) => ({
      name: m.name,
      sizeBytes: m.size || 0,
    }));

    let loadedModels = [];
    try {
      const psRes = await fetch(`${clean}/api/ps`, { signal: controller.signal });
      if (psRes.ok) {
        const psData = await psRes.json();
        loadedModels = (psData.models || []).map((m) => ({
          name: m.name,
          sizeVram: m.size_vram || 0,
          expiresAt: m.expires_at || null,
        }));
      }
    } catch {
      // optional
    }

    return { online: true, installedModels, loadedModels };
  } catch {
    return { online: false, installedModels: [], loadedModels: [] };
  } finally {
    clearTimeout(timer);
  }
}

export function extractJson(rawText) {
  if (!rawText) return null;
  // Strip any accidental <think>...</think> blocks
  const cleaned = String(rawText).replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fence) {
      try {
        return JSON.parse(fence[1].trim());
      } catch {
        return null;
      }
    }
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}
