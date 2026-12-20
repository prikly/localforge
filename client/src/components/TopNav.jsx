import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { BookOpen, GitBranch, Moon, Settings, Sun } from 'lucide-react';

const PROVIDER_LABELS = {
  builtin: 'Local Mentor',
  ollama: 'Ollama',
  gemini: 'Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
};

export default function TopNav({ theme, onToggleTheme, agentSettings }) {
  const location = useLocation();
  const segments = location.pathname.split('/').filter(Boolean);
  const isSpecial = ['guide', 'settings'].includes(segments[0]);
  const repoOwner = !isSpecial && segments.length >= 2 ? segments[0] : null;
  const repoName = !isSpecial && segments.length >= 2 ? segments[1] : null;

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="topbar-left">
          <Link to="/" className="brand">
            <GitBranch size={18} strokeWidth={2.2} />
            <span>LocalForge</span>
          </Link>
          {repoOwner && repoName && (
            <>
              <span className="breadcrumb-sep">/</span>
              <Link to={`/${repoOwner}/${repoName}`} className="text-sm fw-600" style={{ color: 'var(--text)' }}>
                {repoOwner} / {repoName}
              </Link>
            </>
          )}
        </div>

        <nav className="topbar-right">
          <Link to="/" className={`nav-link ${location.pathname === '/' ? 'active' : ''}`}>
            Repositories
          </Link>
          <Link to="/guide" className={`nav-link ${location.pathname === '/guide' ? 'active' : ''}`}>
            <BookOpen size={14} />
            Guide
          </Link>
          <Link to="/settings" className={`nav-link ${location.pathname === '/settings' ? 'active' : ''}`}>
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: agentSettings?.provider === 'ollama' ? 'var(--green)' : 'var(--text-subtle)',
                display: 'inline-block',
              }}
            />
            <Settings size={14} />
            <span>
              Agent:{' '}
              {agentSettings?.provider === 'ollama'
                ? `Ollama (${String(agentSettings.model || '3b').split(':').pop()})`
                : PROVIDER_LABELS[agentSettings?.provider] || 'Local Mentor'}
            </span>
          </Link>
          <button
            type="button"
            className="btn btn-icon"
            onClick={onToggleTheme}
            title={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            aria-label="Toggle color theme"
          >
            {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
          </button>
        </nav>
      </div>
    </header>
  );
}
