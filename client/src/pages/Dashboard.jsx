import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Check,
  CircleDot,
  Copy,
  GitMerge,
  GitPullRequest,
  Play,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import { api } from '../api.js';

export default function Dashboard() {
  const navigate = useNavigate();
  const [repos, setRepos] = useState([]);
  const [stats, setStats] = useState(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState(null);
  const [togglingId, setTogglingId] = useState(null);

  const [showNew, setShowNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [newLang, setNewLang] = useState('javascript');
  const [newDiff, setNewDiff] = useState('beginner');
  const [newTopic, setNewTopic] = useState('');
  const [newOwnerRole, setNewOwnerRole] = useState('agent');
  const [activateNow, setActivateNow] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState('');

  const [showReset, setShowReset] = useState(false);
  const [resetting, setResetting] = useState(false);

  const load = async () => {
    try {
      const [r, s] = await Promise.all([api('/api/repos'), api('/api/stats')]);
      setRepos(r);
      setStats(s);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const filtered = repos.filter((r) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      `${r.owner}/${r.name}`.toLowerCase().includes(q) ||
      r.description.toLowerCase().includes(q) ||
      r.language.toLowerCase().includes(q) ||
      r.difficulty.toLowerCase().includes(q)
    );
  });

  const copyClone = (repo) => {
    navigator.clipboard?.writeText(`git clone ${repo.cloneUrl}`).catch(() => {});
    setCopiedId(repo.id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const toggleActive = async (repo) => {
    setTogglingId(repo.id);
    try {
      await api(`/api/repos/${repo.owner}/${repo.name}/active`, {
        method: 'POST',
        body: { active: !repo.isActive },
      });
      await load();
    } finally {
      setTogglingId(null);
    }
  };

  const submitCreate = async ({ autoGenerate }) => {
    setCreateErr('');
    setCreating(true);
    try {
      const created = await api('/api/repos/generate', {
        method: 'POST',
        body: {
          owner: newOwnerRole === 'user' ? 'you' : 'open-labs',
          name: autoGenerate ? '' : newName.trim().toLowerCase(),
          language: newLang,
          difficulty: newDiff,
          prompt: autoGenerate ? '' : newTopic,
          ownerRole: newOwnerRole,
          autoMerge: newOwnerRole === 'agent',
          autoGenerate,
          activateNow,
        },
      });
      setShowNew(false);
      setNewName('');
      setNewTopic('');
      navigate(`/${created.owner}/${created.name}`);
    } catch (err) {
      setCreateErr(err.message);
    } finally {
      setCreating(false);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    try {
      await api('/api/system/reset', { method: 'POST' });
      setShowReset(false);
      await load();
    } finally {
      setResetting(false);
    }
  };

  const activeCount = repos.filter((r) => r.isActive).length;

  return (
    <main className="container">
      <div className="two-col">
        <div>
          <div className="row-between row-wrap mb-4">
            <div>
              <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600 }}>Practice Repositories</h1>
              <p className="muted text-sm" style={{ margin: '2px 0 0' }}>
                Agents only run on repositories you mark <strong>Working on this</strong> ({activeCount} active).
              </p>
            </div>
            <div className="row">
              <button type="button" className="btn btn-danger" onClick={() => setShowReset(true)}>
                <RotateCcw size={14} />
                Reset seed
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setShowNew(true)}>
                <Plus size={15} />
                New practice repo
              </button>
            </div>
          </div>

          <div className="box mb-4" style={{ padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Search size={15} color="var(--text-subtle)" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a repository by name, difficulty, or language..."
              style={{ border: 'none', background: 'transparent', width: '100%', outline: 'none', fontSize: 13 }}
            />
          </div>

          <div className="box">
            {loading ? (
              <div className="empty-state">Loading repositories...</div>
            ) : filtered.length === 0 ? (
              <div className="empty-state">No repositories match "{query}".</div>
            ) : (
              filtered.map((repo) => (
                <div key={repo.id} className="list-row" style={{ padding: '18px 20px' }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="row row-wrap mb-2">
                      <Link
                        to={`/${repo.owner}/${repo.name}`}
                        style={{ fontSize: 16, fontWeight: 600 }}
                      >
                        {repo.owner}/{repo.name}
                      </Link>
                      <span className={`badge text-xs ${repo.ownerRole === 'user' ? 'badge-blue' : ''}`}>
                        {repo.ownerRole === 'user' ? 'You manage' : 'Agent maintained'}
                      </span>
                      <span
                        className={`badge text-xs ${
                          repo.difficulty === 'hard'
                            ? 'badge-red'
                            : repo.difficulty === 'intermediate'
                            ? 'badge-amber'
                            : 'badge-green'
                        }`}
                      >
                        {repo.difficulty}
                      </span>
                      {repo.isActive && (
                        <span className="badge badge-green text-xs">
                          <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--green)', display: 'inline-block' }} />
                          Agents live
                        </span>
                      )}
                    </div>
                    <p className="muted text-sm" style={{ margin: '0 0 10px' }}>
                      {repo.description}
                    </p>
                    <div className="row row-wrap text-xs muted" style={{ gap: 16 }}>
                      <span className="row" style={{ gap: 5 }}>
                        <span className={`lang-dot ${repo.language === 'python' ? 'lang-py' : 'lang-js'}`} />
                        {repo.language === 'python' ? 'Python' : 'JavaScript'}
                      </span>
                      <Link to={`/${repo.owner}/${repo.name}/issues`} className="row muted" style={{ gap: 4 }}>
                        <CircleDot size={13} />
                        {repo.stats.openIssues} open issues
                      </Link>
                      <Link to={`/${repo.owner}/${repo.name}/pulls`} className="row muted" style={{ gap: 4 }}>
                        <GitPullRequest size={13} />
                        {repo.stats.openPrs} open PRs
                      </Link>
                      <span className="row" style={{ gap: 4 }}>
                        <GitMerge size={13} />
                        {repo.stats.mergedPrs} merged
                      </span>
                    </div>
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className={`btn btn-sm ${repo.isActive ? 'btn-primary' : ''}`}
                      disabled={togglingId === repo.id}
                      onClick={() => toggleActive(repo)}
                    >
                      <Play size={12} />
                      {togglingId === repo.id
                        ? 'Updating...'
                        : repo.isActive
                        ? 'Working on'
                        : 'Start working'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => copyClone(repo)}
                      title={`Copy: git clone ${repo.cloneUrl}`}
                    >
                      {copiedId === repo.id ? <Check size={13} color="var(--green)" /> : <Copy size={13} />}
                      {copiedId === repo.id ? 'Copied' : 'Clone'}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <aside className="stack">
          <div className="box">
            <div className="box-header">
              <strong>Your Progress</strong>
            </div>
            <div className="box-body">
              <div className="stat-grid">
                <div className="stat-cell">
                  <div className="stat-value" style={{ color: 'var(--plum)' }}>{stats?.mergedPrs ?? 0}</div>
                  <div className="text-xs muted">Merged PRs</div>
                </div>
                <div className="stat-cell">
                  <div className="stat-value" style={{ color: 'var(--green)' }}>{stats?.closedIssues ?? 0}</div>
                  <div className="text-xs muted">Issues Solved</div>
                </div>
                <div className="stat-cell">
                  <div className="stat-value">{stats?.totalPrs ?? 0}</div>
                  <div className="text-xs muted">PRs Opened</div>
                </div>
                <div className="stat-cell">
                  <div className="stat-value" style={{ color: 'var(--red)' }}>{stats?.rejectedPrs ?? 0}</div>
                  <div className="text-xs muted">Rejected PRs</div>
                </div>
              </div>
            </div>
          </div>

          <div className="box">
            <div className="box-header">
              <span className="row" style={{ gap: 6 }}>
                <Terminal size={14} />
                <strong>Contribution Loop</strong>
              </span>
            </div>
            <div className="box-body text-sm stack-sm">
              <div><strong>1. Mark a repo "Start working"</strong></div>
              <p className="muted text-xs" style={{ margin: '0 0 6px' }}>
                Only active repos run agents so your Mac stays quiet and fast.
              </p>
              <div><strong>2. Clone &amp; branch</strong></div>
              <pre className="mono text-xs" style={{ margin: '0 0 6px', padding: 8, background: 'var(--bg-inset)', borderRadius: 6, overflowX: 'auto' }}>
{`git clone <url>
git checkout -b fix/issue-1`}
              </pre>
              <div><strong>3. Push, review &amp; merge</strong></div>
              <pre className="mono text-xs" style={{ margin: '0 0 6px', padding: 8, background: 'var(--bg-inset)', borderRadius: 6, overflowX: 'auto' }}>
{`git commit -am "fix: solve #1"
git push -u origin fix/issue-1`}
              </pre>
              <Link to="/guide" className="text-xs mt-2">Read full contributor guide →</Link>
            </div>
          </div>
        </aside>
      </div>

      {/* New Practice Repo Modal */}
      {showNew && (
        <div className="modal-backdrop" onClick={() => setShowNew(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="box-header">
              <strong>Create a new practice repository</strong>
              <button type="button" className="btn btn-icon btn-sm" onClick={() => setShowNew(false)}>
                <X size={14} />
              </button>
            </div>
            <div className="box-body stack">
              {createErr && <div className="banner banner-red">{createErr}</div>}
              <div>
                <label className="field-label">Mode</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <button
                    type="button"
                    className={`provider-card ${newOwnerRole === 'agent' ? 'selected' : ''}`}
                    onClick={() => setNewOwnerRole('agent')}
                  >
                    <div className="fw-600 text-sm">Agent Repo</div>
                    <div className="text-xs muted">You push PRs; AI reviews &amp; auto-merges.</div>
                  </button>
                  <button
                    type="button"
                    className={`provider-card ${newOwnerRole === 'user' ? 'selected' : ''}`}
                    onClick={() => setNewOwnerRole('user')}
                  >
                    <div className="fw-600 text-sm">Your Managed Repo</div>
                    <div className="text-xs muted">Agents collaborate, break things &amp; you review.</div>
                  </button>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label className="field-label">Language</label>
                  <select className="select" value={newLang} onChange={(e) => setNewLang(e.target.value)}>
                    <option value="javascript">JavaScript (node:test)</option>
                    <option value="python">Python (unittest)</option>
                  </select>
                </div>
                <div>
                  <label className="field-label">Difficulty</label>
                  <select className="select" value={newDiff} onChange={(e) => setNewDiff(e.target.value)}>
                    <option value="beginner">Beginner</option>
                    <option value="intermediate">Intermediate</option>
                    <option value="hard">Hard</option>
                  </select>
                </div>
              </div>

              <label className="row text-sm" style={{ cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={activateNow}
                  onChange={(e) => setActivateNow(e.target.checked)}
                />
                <span>Mark as <strong>Working on this</strong> (agents go live immediately)</span>
              </label>

              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%', padding: '9px 14px' }}
                disabled={creating}
                onClick={() => submitCreate({ autoGenerate: true })}
              >
                <Sparkles size={15} />
                {creating ? 'Generating unique project...' : `Auto-generate unique ${newDiff} project`}
              </button>

              <div style={{ borderTop: '1px solid var(--border-muted)', paddingTop: 12 }}>
                <div className="text-xs fw-600 muted mb-2">Or specify a custom name &amp; prompt</div>
                <div className="stack-sm">
                  <input
                    type="text"
                    className="input mono"
                    placeholder={`Custom name (e.g. budget-cli under ${newOwnerRole === 'user' ? 'you/' : 'open-labs/'})`}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                  <textarea
                    className="textarea"
                    style={{ minHeight: 68 }}
                    placeholder="e.g. A JS temperature converter library with unit tests and 2 starter bugs"
                    value={newTopic}
                    onChange={(e) => setNewTopic(e.target.value)}
                  />
                  <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
                    <button type="button" className="btn btn-sm" onClick={() => setShowNew(false)}>Cancel</button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={creating || !newName.trim()}
                      onClick={() => submitCreate({ autoGenerate: false })}
                    >
                      Create custom repo
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Seed Reset Confirmation Modal */}
      {showReset && (
        <div className="modal-backdrop" onClick={() => setShowReset(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="box-header">
              <strong>Reset workspace to default seed?</strong>
              <button type="button" className="btn btn-icon btn-sm" onClick={() => setShowReset(false)}>
                <X size={14} />
              </button>
            </div>
            <div className="box-body stack">
              <p className="text-sm" style={{ margin: 0 }}>
                This deletes all custom repositories, issues, pull requests, reviews, and activity logs, and restores the
                two clean starter repos (<code>open-labs/stringcraft</code> and <code>open-labs/pytask-cli</code>) with{' '}
                <strong>0 issues</strong> and sleeping agents. Your Ollama/LLM settings are kept.
              </p>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn" onClick={() => setShowReset(false)}>Cancel</button>
                <button type="button" className="btn btn-danger" disabled={resetting} onClick={handleReset}>
                  <RotateCcw size={13} />
                  {resetting ? 'Resetting...' : 'Yes, reset to default'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
