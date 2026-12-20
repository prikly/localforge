import React, { useCallback, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CircleDot,
  Code2,
  GitCommitHorizontal,
  GitPullRequest,
  Lock,
  Play,
  Zap,
} from 'lucide-react';
import { api } from '../api.js';
import CloneBox from '../components/CloneBox.jsx';

export default function RepoLayout() {
  const { owner, name } = useParams();
  const navigate = useNavigate();
  const [repo, setRepo] = useState(null);
  const [error, setError] = useState('');
  const [simEnabled, setSimEnabled] = useState(false);
  const [simBusy, setSimBusy] = useState('');
  const [simNotice, setSimNotice] = useState(null);

  const refreshRepo = useCallback(async () => {
    try {
      const data = await api(`/api/repos/${owner}/${name}`);
      setRepo(data);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, [owner, name]);

  useEffect(() => {
    refreshRepo();
    api('/api/simulator')
      .then((s) => setSimEnabled(Boolean(s.enabled)))
      .catch(() => {});
  }, [refreshRepo]);

  const runSim = async (actionKey, endpoint, body = {}) => {
    setSimBusy(actionKey);
    setSimNotice(null);
    try {
      const res = await api(`/api/repos/${owner}/${name}${endpoint}`, {
        method: 'POST',
        body,
      });
      await refreshRepo();
      if (actionKey === 'agent-pr' || actionKey === 'sloppy-pr') {
        setSimNotice({
          type: 'green',
          text: `@${res.author} opened PR #${res.prNumber} (${res.branch}) — @${res.reviewer} posted a review!`,
          link: `/${owner}/${name}/pulls/${res.prNumber}`,
        });
      } else if (actionKey === 'conflict') {
        setSimNotice({
          type: 'amber',
          text: `Real merge conflict created on PR #${res.conflictPrNumber} (${res.conflictBranch}) touching ${res.targetFile}!`,
          link: `/${owner}/${name}/pulls/${res.conflictPrNumber}`,
        });
      } else if (actionKey === 'upstream') {
        setSimNotice({
          type: 'blue',
          text: `@${res.actor} pushed ${res.shortSha} to ${res.branch}. Run git pull origin ${res.branch} locally!`,
          link: `/${owner}/${name}/commits`,
        });
      }
    } catch (err) {
      setSimNotice({ type: 'red', text: err.message });
    } finally {
      setSimBusy('');
    }
  };

  const toggleAutoSim = async () => {
    const res = await api('/api/simulator', {
      method: 'POST',
      body: { enabled: !simEnabled },
    });
    setSimEnabled(Boolean(res.enabled));
  };

  if (error) {
    return (
      <main className="container">
        <div className="banner banner-red">
          <span>{error}</span>
          <Link to="/" className="btn btn-sm">Back to repositories</Link>
        </div>
      </main>
    );
  }

  if (!repo) {
    return (
      <main className="container">
        <div className="muted">Loading repository...</div>
      </main>
    );
  }

  return (
    <>
      <div className="repo-header-wrap">
        <div className="repo-header-inner">
          <div className="repo-title-row">
            <div className="repo-title">
              <Lock size={15} color="var(--text-subtle)" />
              <Link to="/" className="muted">{repo.owner}</Link>
              <span className="muted">/</span>
              <strong>
                <Link to={`/${repo.owner}/${repo.name}`} style={{ color: 'var(--text)' }}>
                  {repo.name}
                </Link>
              </strong>
              <span className={`badge text-xs ${repo.ownerRole === 'user' ? 'badge-blue' : ''}`}>
                {repo.ownerRole === 'user' ? 'You own' : 'Agent maintained'}
              </span>
              <span className="badge text-xs">Protected main</span>
            </div>
            <div className="row">
              <button
                type="button"
                className={`btn btn-sm ${repo.isActive ? 'btn-primary' : ''}`}
                onClick={async () => {
                  await api(`/api/repos/${owner}/${name}/active`, {
                    method: 'POST',
                    body: { active: !repo.isActive },
                  });
                  await refreshRepo();
                }}
              >
                <Play size={12} />
                {repo.isActive ? 'Working on (Agents Live)' : 'Start working on this'}
              </button>
              <CloneBox cloneUrl={repo.cloneUrl} repoName={repo.name} />
            </div>
          </div>

          <nav className="underline-tabs">
            <NavLink
              to={`/${repo.owner}/${repo.name}`}
              end
              className={({ isActive }) => `tab-item ${isActive ? 'active' : ''}`}
            >
              <Code2 size={15} />
              Code
            </NavLink>
            <NavLink
              to={`/${repo.owner}/${repo.name}/issues`}
              className={({ isActive }) => `tab-item ${isActive ? 'active' : ''}`}
            >
              <CircleDot size={15} />
              Issues
              <span className="counter-pill">{repo.stats.openIssues}</span>
            </NavLink>
            <NavLink
              to={`/${repo.owner}/${repo.name}/pulls`}
              className={({ isActive }) => `tab-item ${isActive ? 'active' : ''}`}
            >
              <GitPullRequest size={15} />
              Pull requests
              <span className="counter-pill">{repo.stats.openPrs}</span>
            </NavLink>
            <NavLink
              to={`/${repo.owner}/${repo.name}/commits`}
              className={({ isActive }) => `tab-item ${isActive ? 'active' : ''}`}
            >
              <GitCommitHorizontal size={15} />
              Commits
            </NavLink>
            <NavLink
              to={`/${repo.owner}/${repo.name}/activity`}
              className={({ isActive }) => `tab-item ${isActive ? 'active' : ''}`}
            >
              <Activity size={15} />
              Activity
            </NavLink>
          </nav>
        </div>
      </div>

      <main className="container">
        {!repo.isActive && (
          <div className="banner banner-blue mb-4">
            <span>
              Agents are sleeping on <strong>{repo.owner}/{repo.name}</strong> to save resources. Mark it active to wake up the team and generate issues/activity.
            </span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={async () => {
                await api(`/api/repos/${owner}/${name}/active`, {
                  method: 'POST',
                  body: { active: true },
                });
                await refreshRepo();
              }}
            >
              <Play size={12} />
              Start working on this repo
            </button>
          </div>
        )}

        {/* Compact Agent Team Simulation Bar */}
        <div
          className="box mb-4"
          style={{
            padding: '8px 12px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
            background: 'var(--bg-subtle)',
          }}
        >
          <div className="row row-wrap" style={{ gap: 6 }}>
            <span className="text-xs fw-600 muted" style={{ marginRight: 4 }}>Team Sim:</span>
            <button
              type="button"
              className="btn btn-sm"
              disabled={Boolean(simBusy)}
              onClick={() => runSim('agent-pr', '/simulate/agent-pr', { style: 'clean' })}
            >
              <GitPullRequest size={13} />
              {simBusy === 'agent-pr' ? 'Working...' : 'Agent PR'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={Boolean(simBusy)}
              onClick={() => runSim('sloppy-pr', '/simulate/agent-pr', { style: 'sloppy' })}
              title="Have @alex-dev rush a sloppy PR so @priya-qa roasts it"
            >
              <Zap size={13} color="var(--amber)" />
              {simBusy === 'sloppy-pr' ? 'Rushing...' : 'Sloppy PR (Roast)'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={Boolean(simBusy)}
              onClick={() => runSim('conflict', '/simulate/conflict')}
              title="Two agents edit the same lines creating a real Git merge conflict"
            >
              <AlertTriangle size={13} color="var(--amber)" />
              {simBusy === 'conflict' ? 'Creating...' : 'Merge conflict'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={Boolean(simBusy)}
              onClick={() => runSim('upstream', '/simulate/upstream-push')}
              title="Advance main ahead of your local clone"
            >
              <GitCommitHorizontal size={13} />
              {simBusy === 'upstream' ? 'Pushing...' : 'Upstream push'}
            </button>
          </div>
          <button
            type="button"
            className={`btn btn-sm ${simEnabled ? 'btn-primary' : ''}`}
            onClick={toggleAutoSim}
            title="Calm autonomous mode: occasionally opens agent PRs or upstream commits when idle"
          >
            <Play size={12} />
            Auto-Sim: {simEnabled ? 'On' : 'Off'}
          </button>
        </div>

        {simNotice && (
          <div className={`banner banner-${simNotice.type} mb-4`}>
            <span>{simNotice.text}</span>
            {simNotice.link && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => navigate(simNotice.link)}
              >
                Open →
              </button>
            )}
          </div>
        )}

        {repo.recentPushedBranches?.length > 0 && (
          <div className="banner banner-amber mb-4">
            <span>
              <strong>{repo.recentPushedBranches[0].name}</strong> has recent pushes waiting for a Pull Request.
            </span>
            <Link
              to={`/${repo.owner}/${repo.name}/pulls?new=1&head=${encodeURIComponent(repo.recentPushedBranches[0].name)}`}
              className="btn btn-primary btn-sm"
            >
              Compare &amp; pull request
            </Link>
          </div>
        )}

        <Outlet context={{ repo, refreshRepo }} />
      </main>
    </>
  );
}
