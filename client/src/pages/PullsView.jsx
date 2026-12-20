import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { GitMerge, GitPullRequest, GitPullRequestClosed, Plus } from 'lucide-react';
import { api, formatRelativeDate, prStatusMeta, reviewVerdictMeta } from '../api.js';
import DiffViewer from '../components/DiffViewer.jsx';

export default function PullsView() {
  const { owner, name } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { repo, refreshRepo } = useOutletContext();

  const isNewMode = searchParams.get('new') === '1';
  const [filter, setFilter] = useState('open');
  const [pulls, setPulls] = useState([]);
  const [issues, setIssues] = useState([]);
  const [loading, setLoading] = useState(true);

  const nonDefaultBranches = (repo.branches || []).filter((b) => b.name !== repo.defaultBranch);
  const [headBranch, setHeadBranch] = useState(searchParams.get('head') || nonDefaultBranches[0]?.name || '');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('## Summary\n\n## Changes\n- \n\n## Testing\n- Ran local tests\n');
  const [linkedIssue, setLinkedIssue] = useState('');
  const [comparison, setComparison] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [errMsg, setErrMsg] = useState('');

  useEffect(() => {
    if (isNewMode) {
      api(`/api/repos/${owner}/${name}/issues?status=open`).then(setIssues).catch(() => {});
      const paramHead = searchParams.get('head');
      if (paramHead) setHeadBranch(paramHead);
      else if (!headBranch && nonDefaultBranches[0]?.name) setHeadBranch(nonDefaultBranches[0].name);
    } else {
      setLoading(true);
      api(`/api/repos/${owner}/${name}/pulls?status=${filter}`)
        .then((list) => {
          setPulls(list);
          setLoading(false);
        })
        .catch(() => setLoading(false));
    }
  }, [owner, name, isNewMode, filter]);

  useEffect(() => {
    if (!isNewMode || !headBranch) {
      setComparison(null);
      return;
    }
    api(`/api/repos/${owner}/${name}/compare?base=${encodeURIComponent(repo.defaultBranch)}&head=${encodeURIComponent(headBranch)}`)
      .then((cmp) => {
        setComparison(cmp);
        if (!title && cmp.commits?.[0]?.subject) {
          setTitle(cmp.commits[0].subject);
        }
      })
      .catch(() => setComparison(null));
  }, [owner, name, isNewMode, headBranch, repo.defaultBranch]);

  const handleIssueSelect = (val) => {
    setLinkedIssue(val);
    if (val && !new RegExp(`#${val}\\b`).test(body)) {
      setBody((prev) => `${prev.trim()}\n\nCloses #${val}\n`);
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setErrMsg('');
    setSubmitting(true);
    try {
      const created = await api(`/api/repos/${owner}/${name}/pulls`, {
        method: 'POST',
        body: {
          title,
          body,
          headBranch,
          baseBranch: repo.defaultBranch,
          linkedIssueNumber: linkedIssue ? Number(linkedIssue) : null,
        },
      });
      await refreshRepo();
      navigate(`/${owner}/${name}/pulls/${created.number}`);
    } catch (err) {
      setErrMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (isNewMode) {
    return (
      <div>
        <div className="row-between mb-3">
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>Open a Pull Request</h2>
          <button type="button" className="btn btn-sm" onClick={() => setSearchParams({})}>
            Cancel
          </button>
        </div>

        {nonDefaultBranches.length === 0 ? (
          <div className="box">
            <div className="empty-state">
              <p className="fw-600" style={{ color: 'var(--text)' }}>No feature branches pushed yet</p>
              <p className="text-sm">Push a branch from your local clone first:</p>
              <pre className="mono text-xs" style={{ display: 'inline-block', textAlign: 'left', padding: 12, background: 'var(--bg-inset)', borderRadius: 6 }}>
{`git clone ${repo.cloneUrl}
cd ${repo.name}
git checkout -b fix/issue-1
# make edits and run: ${repo.testCommand}
git commit -am "fix: describe your change"
git push -u origin fix/issue-1`}
              </pre>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCreate} className="stack">
            {errMsg && <div className="banner banner-red">{errMsg}</div>}

            <div className="box box-body row row-wrap" style={{ background: 'var(--bg-subtle)' }}>
              <span className="text-sm muted">base:</span>
              <span className="sha-pill">{repo.defaultBranch}</span>
              <span className="muted">←</span>
              <span className="text-sm muted">compare:</span>
              <select
                className="select mono"
                style={{ width: 'auto', minWidth: 180 }}
                value={headBranch}
                onChange={(e) => setHeadBranch(e.target.value)}
              >
                {nonDefaultBranches.map((b) => (
                  <option key={b.name} value={b.name}>{b.name}</option>
                ))}
              </select>
              {comparison && (
                <span className="text-xs muted" style={{ marginLeft: 'auto' }}>
                  {comparison.ahead} commit(s) ahead · {comparison.filesChanged.length} file(s) changed
                </span>
              )}
            </div>

            <div className="box box-body stack">
              <div>
                <label className="field-label">Title</label>
                <input
                  required
                  type="text"
                  className="input"
                  placeholder="e.g. fix: trim leading and trailing hyphens in slugify"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              <div>
                <label className="field-label">Link an open issue (optional)</label>
                <select className="select" value={linkedIssue} onChange={(e) => handleIssueSelect(e.target.value)}>
                  <option value="">— No linked issue —</option>
                  {issues.map((iss) => (
                    <option key={iss.id} value={iss.number}>#{iss.number} — {iss.title}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="field-label">Description</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 140 }}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              </div>

              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-primary" disabled={submitting || !headBranch}>
                  {submitting ? 'Running CI & maintainer review...' : 'Create pull request'}
                </button>
              </div>
            </div>

            {comparison && (
              <div>
                <h3 style={{ fontSize: 15, margin: '8px 0 10px' }}>Diff preview</h3>
                <DiffViewer diff={comparison.diff} />
              </div>
            )}
          </form>
        )}
      </div>
    );
  }

  return (
    <div className="box">
      <div className="box-header">
        <div className="row">
          <button type="button" className={`btn btn-sm ${filter === 'open' ? 'btn-primary' : ''}`} onClick={() => setFilter('open')}>
            Open
          </button>
          <button type="button" className={`btn btn-sm ${filter === 'merged' ? 'btn-primary' : ''}`} onClick={() => setFilter('merged')}>
            Merged
          </button>
          <button type="button" className={`btn btn-sm ${filter === 'closed' ? 'btn-primary' : ''}`} onClick={() => setFilter('closed')}>
            Closed
          </button>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setSearchParams({ new: '1' })}>
          <Plus size={14} /> New pull request
        </button>
      </div>

      {loading ? (
        <div className="empty-state">Loading pull requests...</div>
      ) : pulls.length === 0 ? (
        <div className="empty-state">No {filter} pull requests yet.</div>
      ) : (
        pulls.map((pr) => {
          const verdict = reviewVerdictMeta(pr.reviewStatus);
          const status = prStatusMeta(pr.status);
          return (
            <div key={pr.id} className="list-row">
              <div className="row" style={{ alignItems: 'flex-start', flex: 1 }}>
                {pr.status === 'merged' ? (
                  <GitMerge size={16} color="var(--plum)" style={{ marginTop: 3 }} />
                ) : pr.status === 'closed' ? (
                  <GitPullRequestClosed size={16} color="var(--red)" style={{ marginTop: 3 }} />
                ) : (
                  <GitPullRequest size={16} color="var(--green)" style={{ marginTop: 3 }} />
                )}
                <div>
                  <div className="row row-wrap">
                    <Link to={`/${owner}/${name}/pulls/${pr.number}`} className="fw-600" style={{ color: 'var(--text)', fontSize: 15 }}>
                      {pr.title}
                    </Link>
                    <span className={status.cls}>{status.label}</span>
                    {pr.status === 'open' && <span className={verdict.cls}>{verdict.label}</span>}
                  </div>
                  <div className="text-xs muted mt-2">
                    #{pr.number} · <span className="sha-pill">{pr.headBranch}</span> → <span className="sha-pill">{pr.baseBranch}</span> · updated {formatRelativeDate(pr.updatedAt)}
                  </div>
                </div>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
