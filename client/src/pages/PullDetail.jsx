import React, { useCallback, useEffect, useState } from 'react';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import {
  CheckCircle2,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { api, formatRelativeDate, prStatusMeta, reviewVerdictMeta } from '../api.js';
import { renderSafeMarkdown } from '../components/markdown.js';
import ChecksPanel from '../components/ChecksPanel.jsx';
import DiffViewer from '../components/DiffViewer.jsx';

export default function PullDetail() {
  const { owner, name, number } = useParams();
  const { repo, refreshRepo } = useOutletContext();
  const [pr, setPr] = useState(null);
  const [tab, setTab] = useState('conversation');
  const [loading, setLoading] = useState(true);
  const [reviewing, setReviewing] = useState(false);
  const [merging, setMerging] = useState(false);
  const [commentBody, setCommentBody] = useState('');
  const [askMaintainer, setAskMaintainer] = useState(true);
  const [sendingComment, setSendingComment] = useState(false);
  const [userReviewBody, setUserReviewBody] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [actionError, setActionError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api(`/api/repos/${owner}/${name}/pulls/${number}`);
      setPr(data);
    } finally {
      setLoading(false);
    }
  }, [owner, name, number]);

  useEffect(() => {
    load();
  }, [load]);

  const handleRerunReview = async () => {
    setActionError('');
    setReviewing(true);
    try {
      await api(`/api/repos/${owner}/${name}/pulls/${number}/review`, { method: 'POST' });
      await load();
      await refreshRepo();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setReviewing(false);
    }
  };

  const handleMerge = async () => {
    setActionError('');
    setMerging(true);
    try {
      await api(`/api/repos/${owner}/${name}/pulls/${number}/merge`, { method: 'POST' });
      await load();
      await refreshRepo();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setMerging(false);
    }
  };

  const handleState = async (nextStatus) => {
    setActionError('');
    try {
      await api(`/api/repos/${owner}/${name}/pulls/${number}/state`, {
        method: 'POST',
        body: { status: nextStatus },
      });
      await load();
      await refreshRepo();
    } catch (err) {
      setActionError(err.message);
    }
  };

  const handleUserReview = async (verdict) => {
    setActionError('');
    setSubmittingReview(true);
    try {
      await api(`/api/repos/${owner}/${name}/pulls/${number}/user-review`, {
        method: 'POST',
        body: { verdict, comment: userReviewBody },
      });
      setUserReviewBody('');
      await load();
      await refreshRepo();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleComment = async (e) => {
    e.preventDefault();
    if (!commentBody.trim()) return;
    setSendingComment(true);
    try {
      await api(`/api/repos/${owner}/${name}/pulls/${number}/comments`, {
        method: 'POST',
        body: { body: commentBody, askMaintainer },
      });
      setCommentBody('');
      await load();
    } finally {
      setSendingComment(false);
    }
  };

  if (loading || !pr) {
    return <div className="muted">Loading Pull Request...</div>;
  }

  const latestReview = pr.reviews?.[0] || null;
  const statusMeta = prStatusMeta(pr.status);
  const verdictMeta = reviewVerdictMeta(pr.reviewStatus);

  return (
    <div>
      <div className="mb-3">
        <Link to={`/${owner}/${name}/pulls`} className="text-sm muted">← Back to pull requests</Link>
      </div>

      <div className="mb-4" style={{ borderBottom: '1px solid var(--border-muted)', paddingBottom: 14 }}>
        <div className="row-between row-wrap">
          <h1 style={{ margin: '0 0 6px', fontSize: 23, fontWeight: 500 }}>
            {pr.title} <span className="subtle" style={{ fontWeight: 400 }}>#{pr.number}</span>
          </h1>
          <div className="row">
            {pr.status !== 'merged' && (
              <button type="button" className="btn btn-sm" onClick={handleRerunReview} disabled={reviewing}>
                <RefreshCw size={13} />
                {reviewing ? 'Reviewing...' : 'Re-run review'}
              </button>
            )}
            {pr.status === 'open' && (
              <button type="button" className="btn btn-sm btn-danger" onClick={() => handleState('closed')}>
                Close PR
              </button>
            )}
            {pr.status === 'closed' && pr.reviewStatus !== 'rejected' && (
              <button type="button" className="btn btn-sm" onClick={() => handleState('open')}>
                Reopen PR
              </button>
            )}
          </div>
        </div>

        <div className="row row-wrap text-sm muted">
          <span className={statusMeta.cls}>
            {pr.status === 'merged' ? <GitMerge size={12} /> : pr.status === 'closed' ? <GitPullRequestClosed size={12} /> : <GitPullRequest size={12} />}
            {statusMeta.label}
          </span>
          <span className={verdictMeta.cls}>{verdictMeta.label}</span>
          <span>
            <strong>@{pr.author}</strong> wants to merge <span className="sha-pill">{pr.headBranch}</span> into{' '}
            <span className="sha-pill">{pr.baseBranch}</span>
          </span>
        </div>
      </div>

      {actionError && <div className="banner banner-red mb-4">{actionError}</div>}

      {pr.status === 'open' && pr.hasConflict && (
        <div className="banner banner-amber mb-4" style={{ display: 'block' }}>
          <div className="fw-600 mb-2">This branch has real Git merge conflicts with <code>{pr.baseBranch}</code></div>
          <div className="text-xs muted mb-2">
            Resolve the <code>&lt;&lt;&lt;&lt;&lt;&lt;&lt; HEAD</code> markers locally, push, then merge:
          </div>
          <pre className="mono text-xs" style={{ margin: 0, padding: 8, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 6, overflowX: 'auto' }}>
{`git fetch origin
git checkout ${pr.headBranch}
git merge origin/${pr.baseBranch}
# edit conflicting files, then:
git add .
git commit -m "chore: resolve merge conflict with ${pr.baseBranch}"
git push origin ${pr.headBranch}`}
          </pre>
        </div>
      )}

      <div className="underline-tabs mb-4" style={{ borderBottom: '1px solid var(--border)' }}>
        <button type="button" className={`tab-item ${tab === 'conversation' ? 'active' : ''}`} style={{ background: 'none', borderTop: 'none', borderLeft: 'none', borderRight: 'none' }} onClick={() => setTab('conversation')}>
          Conversation
        </button>
        <button type="button" className={`tab-item ${tab === 'commits' ? 'active' : ''}`} style={{ background: 'none', borderTop: 'none', borderLeft: 'none', borderRight: 'none' }} onClick={() => setTab('commits')}>
          Commits <span className="counter-pill">{pr.comparison?.commits?.length || 0}</span>
        </button>
        <button type="button" className={`tab-item ${tab === 'files' ? 'active' : ''}`} style={{ background: 'none', borderTop: 'none', borderLeft: 'none', borderRight: 'none' }} onClick={() => setTab('files')}>
          Files changed <span className="counter-pill">{pr.comparison?.filesChanged?.length || 0}</span>
        </button>
      </div>

      {tab === 'conversation' && (
        <div className="two-col">
          <div className="stack">
            <div className="box">
              <div className="box-header">
                <span><strong>@{pr.author}</strong> <span className="muted">opened {formatRelativeDate(pr.createdAt)}</span></span>
                {pr.linkedIssue && (
                  <Link to={`/${owner}/${name}/issues/${pr.linkedIssue.number}`} className="badge badge-blue text-xs">
                    Issue #{pr.linkedIssue.number}
                  </Link>
                )}
              </div>
              <div
                className="box-body markdown-body"
                dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(pr.body || '_No description provided._') }}
              />
            </div>

            {latestReview && <ChecksPanel checks={latestReview.checks} />}

            {latestReview && (
              <div className="box">
                <div className="box-header">
                  <div className="row">
                    {latestReview.verdict === 'approved' ? (
                      <CheckCircle2 size={15} color="var(--green)" />
                    ) : latestReview.verdict === 'rejected' ? (
                      <XCircle size={15} color="var(--red)" />
                    ) : (
                      <RefreshCw size={14} color="var(--amber)" />
                    )}
                    <strong>@{repo.maintainerName}</strong>
                    <span className={reviewVerdictMeta(latestReview.verdict).cls}>
                      {reviewVerdictMeta(latestReview.verdict).label}
                    </span>
                  </div>
                  <span className="text-xs subtle mono">
                    {latestReview.provider} · {latestReview.commitSha?.slice(0, 7)}
                  </span>
                </div>
                <div className="box-body">
                  <div
                    className="markdown-body"
                    dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(latestReview.summary) }}
                  />
                  {latestReview.inlineComments?.length > 0 && (
                    <div className="mt-3">
                      <button type="button" className="btn btn-sm" onClick={() => setTab('files')}>
                        View {latestReview.inlineComments.length} inline comment(s) on diff →
                      </button>
                    </div>
                  )}
                  {latestReview.learningTips?.length > 0 && (
                    <div className="banner banner-blue mt-3" style={{ display: 'block' }}>
                      <div className="fw-600 text-xs mb-2">Best-practice takeaways</div>
                      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5 }}>
                        {latestReview.learningTips.map((tip, i) => (
                          <li key={i}>{tip}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Your Maintainer Review Box for Agent PRs */}
            {pr.status === 'open' && pr.isAgentPr && (
              <div className="box">
                <div className="box-header">
                  <strong>Your Maintainer Review</strong>
                  <span className="badge badge-blue text-xs">Agent PR</span>
                </div>
                <div className="box-body stack">
                  <textarea
                    className="textarea"
                    style={{ minHeight: 72 }}
                    placeholder="Write feedback for @alex-dev / @priya-qa (e.g. 'Remove the console.log and add tests')..."
                    value={userReviewBody}
                    onChange={(e) => setUserReviewBody(e.target.value)}
                  />
                  <div className="row row-wrap" style={{ justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      disabled={submittingReview}
                      onClick={() => handleUserReview('rejected')}
                    >
                      Reject &amp; close
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={submittingReview}
                      onClick={() => handleUserReview('changes_requested')}
                    >
                      {submittingReview ? 'Agent updating...' : 'Request changes'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={submittingReview}
                      onClick={() => handleUserReview('approved')}
                    >
                      Approve
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Merge Action Box */}
            {pr.status === 'open' && (
              <div className="box">
                <div className="box-body row-between row-wrap">
                  <div>
                    <div className="fw-600 text-sm">
                      {pr.hasConflict
                        ? 'Resolve merge conflicts before merging'
                        : pr.reviewStatus === 'approved'
                        ? 'Ready to merge'
                        : 'Merging is blocked until review is approved'}
                    </div>
                    <div className="text-xs muted">
                      {pr.hasConflict
                        ? `Pull '${pr.headBranch}', resolve conflicts, and push.`
                        : pr.reviewStatus === 'approved'
                        ? `All checks passed. Merging updates '${pr.baseBranch}' and closes any linked issue.`
                        : `Fix the requested items on '${pr.headBranch}', push, then click Re-run review.`}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={pr.reviewStatus !== 'approved' || pr.hasConflict || merging}
                    onClick={handleMerge}
                  >
                    <GitMerge size={15} />
                    {merging ? 'Merging...' : 'Merge pull request'}
                  </button>
                </div>
              </div>
            )}

            {pr.status === 'merged' && (
              <div className="banner banner-green">
                <span>
                  Merged into <strong>{pr.baseBranch}</strong>. Sync locally with{' '}
                  <code>git checkout {pr.baseBranch} &amp;&amp; git pull origin {pr.baseBranch}</code>
                </span>
              </div>
            )}

            {/* Discussion Comments */}
            {(pr.comments || []).map((c) => (
              <div key={c.id} className="box">
                <div className="box-header">
                  <span><strong>@{c.author}</strong> <span className="muted">{formatRelativeDate(c.createdAt)}</span></span>
                  {c.isAgent && <span className="badge badge-blue text-xs">Maintainer Agent</span>}
                </div>
                <div
                  className="box-body markdown-body"
                  dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(c.body) }}
                />
              </div>
            ))}

            <form onSubmit={handleComment} className="box">
              <div className="box-header">
                <strong>Reply to review</strong>
              </div>
              <div className="box-body stack">
                <textarea
                  className="textarea"
                  placeholder="Ask how to fix a check, rename a branch, or clarify feedback..."
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                />
                <div className="row-between row-wrap">
                  <label className="row text-xs muted" style={{ cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={askMaintainer}
                      onChange={(e) => setAskMaintainer(e.target.checked)}
                    />
                    Ask @{repo.maintainerName} to reply
                  </label>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={sendingComment || !commentBody.trim()}>
                    {sendingComment ? 'Sending...' : 'Comment'}
                  </button>
                </div>
              </div>
            </form>
          </div>

          <aside className="stack">
            <div className="box">
              <div className="box-header"><strong>Reviewers</strong></div>
              <div className="box-body row-between text-sm">
                <span>@{repo.maintainerName}</span>
                <span className={verdictMeta.cls}>{verdictMeta.label}</span>
              </div>
            </div>

            <div className="box">
              <div className="box-header"><strong>Updating this PR</strong></div>
              <div className="box-body text-xs muted">
                <pre className="mono" style={{ margin: 0, padding: 8, background: 'var(--bg-inset)', borderRadius: 6, overflowX: 'auto' }}>
{`git add .
git commit -m "fix: address review"
git push origin ${pr.headBranch}`}
                </pre>
                <div className="mt-2">Then click <strong>Re-run review</strong> above.</div>
              </div>
            </div>
          </aside>
        </div>
      )}

      {tab === 'commits' && (
        <div className="box">
          {(pr.comparison?.commits || []).length === 0 ? (
            <div className="empty-state">No commits ahead of {pr.baseBranch}.</div>
          ) : (
            pr.comparison.commits.map((c) => (
              <div key={c.sha} className="list-row" style={{ alignItems: 'center' }}>
                <div className="row">
                  <GitCommitHorizontal size={16} color="var(--text-subtle)" />
                  <div>
                    <div className="fw-600 text-sm">{c.subject}</div>
                    <div className="text-xs muted">{c.author} committed {formatRelativeDate(c.date)}</div>
                  </div>
                </div>
                <span className="sha-pill">{c.shortSha}</span>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'files' && (
        <DiffViewer
          diff={pr.comparison?.diff || ''}
          inlineComments={latestReview?.inlineComments || []}
          maintainerName={repo.maintainerName}
        />
      )}
    </div>
  );
}
