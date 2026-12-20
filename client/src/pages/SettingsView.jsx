import React, { useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, RotateCcw, XCircle } from 'lucide-react';
import { api } from '../api.js';

const PROVIDERS = [
  {
    id: 'builtin',
    title: 'Built-in Local Mentor',
    cost: 'Free · Offline',
    desc: 'Zero-setup deterministic static reviewer. Always works offline with zero API keys.',
    defaultModel: 'local-mentor-v1',
  },
  {
    id: 'ollama',
    title: 'Ollama (Local LLM)',
    cost: 'Free · Unlimited',
    desc: 'Runs qwen3:4b locally on Apple M1 (8GB RAM safe, 4096 ctx). Full privacy, zero rate limits.',
    defaultModel: 'qwen3:4b',
  },
  {
    id: 'gemini',
    title: 'Google Gemini (AI Studio)',
    cost: 'Free tier API',
    desc: 'Use a free Google AI Studio key with gemini-2.5-flash for semantic PR reviews.',
    defaultModel: 'gemini-2.5-flash',
  },
  {
    id: 'groq',
    title: 'Groq Cloud',
    cost: 'Free tier API',
    desc: 'Ultra-fast free inference tier for open-weights instruction models.',
    defaultModel: 'openai/gpt-oss-20b',
  },
  {
    id: 'openrouter',
    title: 'OpenRouter (:free)',
    cost: 'Free router',
    desc: 'Uses openrouter/free to automatically pick an active zero-cost model.',
    defaultModel: 'openrouter/free',
  },
];

export default function SettingsView({ onSaved }) {
  const [provider, setProvider] = useState('builtin');
  const [model, setModel] = useState('qwen3:4b');
  const [baseUrl, setBaseUrl] = useState('http://localhost:11434');
  const [apiKey, setApiKey] = useState('');
  const [hasApiKey, setHasApiKey] = useState(false);
  const [ollamaModels, setOllamaModels] = useState([]);
  const [agentsStatus, setAgentsStatus] = useState(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState(null);

  useEffect(() => {
    api('/api/settings/agents-status')
      .then((data) => {
        setAgentsStatus(data);
        const s = data.settings || {};
        setProvider(s.provider || 'builtin');
        setModel(s.model || 'local-mentor-v1');
        setBaseUrl(s.baseUrl || 'http://127.0.0.1:11434');
        setHasApiKey(Boolean(s.hasApiKey));
        if (data.ollama?.installedModels?.length) {
          setOllamaModels(data.ollama.installedModels.map((m) => m.name));
        }
      })
      .catch(() => {
        api('/api/settings').then((s) => {
          setProvider(s.provider || 'builtin');
          setModel(s.model || 'local-mentor-v1');
          setBaseUrl(s.baseUrl || 'http://127.0.0.1:11434');
          setHasApiKey(Boolean(s.hasApiKey));
        });
      });
  }, []);

  const selectProvider = (p) => {
    setProvider(p.id);
    setModel(p.defaultModel);
    setStatus(null);
    if (p.id === 'ollama') {
      api(`/api/settings/ollama-models?baseUrl=${encodeURIComponent(baseUrl)}`)
        .then((res) => setOllamaModels(res.models || []))
        .catch(() => setOllamaModels([]));
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setStatus(null);
    try {
      const updated = await api('/api/settings', {
        method: 'PUT',
        body: {
          provider,
          model,
          baseUrl,
          ...(apiKey ? { apiKey } : {}),
        },
      });
      setHasApiKey(updated.hasApiKey);
      setApiKey('');
      onSaved?.(updated);
      setStatus({ ok: true, message: 'Settings saved. Active maintainer agent updated.' });
    } catch (err) {
      setStatus({ ok: false, message: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    const updated = await api('/api/settings', { method: 'PUT', body: { clearApiKey: true } });
    setHasApiKey(updated.hasApiKey);
    setApiKey('');
    setStatus({ ok: true, message: 'Stored API key removed.' });
  };

  const handleTest = async () => {
    setTesting(true);
    setStatus(null);
    try {
      const res = await api('/api/settings/test', {
        method: 'POST',
        body: { provider, model, baseUrl, ...(apiKey ? { apiKey } : {}) },
      });
      setStatus({ ok: res.ok, message: res.message });
    } catch (err) {
      setStatus({ ok: false, message: err.message });
    } finally {
      setTesting(false);
    }
  };

  const needsApiKey = ['gemini', 'groq', 'openrouter'].includes(provider);

  return (
    <main className="container" style={{ maxWidth: 880 }}>
      <h1 style={{ margin: '0 0 6px', fontSize: 22, fontWeight: 600 }}>Maintainer Agent Settings</h1>
      <p className="muted text-sm mb-4">
        Choose the free reviewer powering PR feedback and hints. Even if an external free provider hits a rate limit,
        LocalForge falls back gracefully to the Built-in Local Mentor.
      </p>

      {agentsStatus && (
        <div className="box mb-4">
          <div className="box-header">
            <div className="row">
              <strong>Active Agent Team &amp; Resource Guardrails</strong>
              <span className={`badge text-xs ${agentsStatus.ollama?.online ? 'badge-green' : ''}`}>
                {agentsStatus.ollama?.online ? 'Ollama online' : 'Ollama offline'}
              </span>
            </div>
            <span className="text-xs muted mono">
              {agentsStatus.resourceProfile.maxLoadedModels} shared model ·{' '}
              {agentsStatus.resourceProfile.keepAlive} idle unload ·{' '}
              {agentsStatus.resourceProfile.numCtx} ctx
            </span>
          </div>
          <div className="box-body">
            <div className="provider-grid">
              {(agentsStatus.roles || []).map((role) => (
                <div
                  key={role.id}
                  style={{
                    border: '1px solid var(--border-muted)',
                    borderRadius: 6,
                    padding: '10px 12px',
                    background: 'var(--bg-subtle)',
                  }}
                >
                  <div className="row-between mb-2">
                    <strong className="text-sm">{role.name}</strong>
                    <span className="sha-pill text-xs">@{role.handle}</span>
                  </div>
                  <div className="text-xs muted">{role.responsibility}</div>
                </div>
              ))}
            </div>
            <div className="text-xs subtle mt-3">
              Loaded in RAM:{' '}
              {agentsStatus.ollama?.loadedModels?.length
                ? agentsStatus.ollama.loadedModels.map((m) => m.name).join(', ')
                : 'none (unloads automatically after 3m idle to keep your Mac fast)'}
            </div>
          </div>
        </div>
      )}

      <form onSubmit={handleSave} className="stack">
        <div className="provider-grid">
          {PROVIDERS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`provider-card ${provider === p.id ? 'selected' : ''}`}
              onClick={() => selectProvider(p)}
            >
              <div className="row-between mb-2">
                <strong className="text-sm">{p.title}</strong>
              </div>
              <span className="badge text-xs mb-2">{p.cost}</span>
              <div className="text-xs muted mt-2">{p.desc}</div>
            </button>
          ))}
        </div>

        <div className="box box-body stack">
          <div>
            <label className="field-label">Model identifier</label>
            <input
              type="text"
              className="input mono"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              disabled={provider === 'builtin'}
            />
            {provider === 'ollama' && ollamaModels.length > 0 && (
              <div className="row row-wrap mt-2">
                <span className="text-xs muted">Detected locally:</span>
                {ollamaModels.map((m) => (
                  <button key={m} type="button" className="btn btn-sm" onClick={() => setModel(m)}>
                    {m}
                  </button>
                ))}
              </div>
            )}
          </div>

          {provider === 'ollama' && (
            <div>
              <label className="field-label">Ollama base URL</label>
              <input
                type="text"
                className="input mono"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </div>
          )}

          {needsApiKey && (
            <div>
              <label className="field-label">API key</label>
              <input
                type="password"
                className="input mono"
                placeholder={hasApiKey ? '•••••••••••••••• (stored locally — paste to replace)' : 'Paste your free-tier API key'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                autoComplete="off"
              />
              <div className="row-between mt-2">
                <span className="text-xs muted">
                  Stored only in your local SQLite database and never returned in plaintext.
                </span>
                {hasApiKey && (
                  <button type="button" className="btn btn-sm btn-danger" onClick={handleClearKey}>
                    Remove saved key
                  </button>
                )}
              </div>
            </div>
          )}

          {status && (
            <div className={`banner ${status.ok ? 'banner-green' : 'banner-red'}`}>
              <span className="row">
                {status.ok ? <CheckCircle2 size={15} color="var(--green)" /> : <XCircle size={15} color="var(--red)" />}
                {status.message}
              </span>
            </div>
          )}

          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={handleTest} disabled={testing}>
              <RefreshCw size={13} />
              {testing ? 'Testing...' : 'Test connection'}
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save settings'}
            </button>
          </div>
        </div>
      </form>

      <div className="box mt-4">
        <div className="box-header">
          <strong>Workspace Maintenance</strong>
        </div>
        <div className="box-body row-between row-wrap">
          <div className="text-sm muted">
            Reset LocalForge back to the 2 default starter repos with 0 issues and sleeping agents. Your LLM settings stay saved.
          </div>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={async () => {
              if (!window.confirm('Reset all repositories, issues, PRs, and activity back to the clean default state?')) return;
              await api('/api/system/reset', { method: 'POST' });
              setStatus({ ok: true, message: 'Workspace reset to the 2 clean starter repos (0 issues).' });
            }}
          >
            <RotateCcw size={13} />
            Reset to default seed
          </button>
        </div>
      </div>
    </main>
  );
}
