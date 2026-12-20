import React, { useEffect, useState } from 'react';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import { Check, CheckCircle2, CircleDot, Copy, Lightbulb, MessageSquare, Plus } from 'lucide-react';
import { api, formatRelativeDate, labelBadgeClass } from '../api.js';
import { renderSafeMarkdown } from '../components/markdown.js';

export default function IssuesView() {
  const { owner, name, number } = useParams();
  const { repo, refreshRepo } = useOutletContext();
  const [filter, setFilter] = useState('open');
  const [issues, setIssues] = useState([]);
  const [detail, setDetail] = useState(null);
  const [commentBody, setCommentBody] = useState('');
  const [askingHint, setAskingHint] = useState(false);
  const [generatingIssue, setGeneratingIssue] = useState(false);
  const [copiedBranch, setCopiedBranch] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (number) {
      setLoading(true);
      api(`/api/repos/${owner}/${name}/issues/${number}`)
        .then((d) => {
          setDetail(d);
          setLoading(false);
        })
        .catch(() => setLoading(false));
    } else {
      setDetail(null);
      setLoading(true);
      api(`/api/repos/${owner}/${name}/issues?status=${filter}`)
        .then((list) => {
          setIssues(list);
          setLoading(false);
        })
        .catch(() => setLoading(false));
    }
  }, [owner, name, number, filter]);

  const handleAddComment = async (e) => {
    e.preventDefault();
    if (!commentBody.trim()) return;
    const added = await api(`/api/repos/${owner}/${name}/issues/${number}/comments`, {
      method: 'POST',
      body: { body: commentBody },
    });
    setDetail((prev) => ({ ...prev, comments: [...(prev.comments || []), added] }));
    setCommentBody('');
  };

  const handleAskHint = async () => {
    setAskingHint(true);
    try {
      const added = await api(`/api/repos/${owner}/${name}/issues/${number}/hint`, {
        method: 'POST',
      });
      setDetail((prev) => ({ ...prev, comments: [...(prev.comments || []), added] }));
    } finally {
      setAskingHint(false);
    }
  };

  const handleGenerateIssue = async () => {
    setGeneratingIssue(true);
    try {
      const created = await api(`/api/repos/${owner}/${name}/issues/generate`, {
        method: 'POST',
      });
      setFilter('open');
      setIssues((prev) => [created, ...prev.filter((i) => i.id !== created.id)]);
      await refreshRepo?.();
    } finally {
      setGeneratingIssue(false);
    }
  };

  const copyBranchCmd = (cmd) => {
    navigator.clipboard?.writeText(cmd).catch(() => {});
    setCopiedBranch(true);
    setTimeout(() => setCopiedBranch(false), 1600);
  };

  if (number) {
    if (loading || !detail) {
      return <div className="muted">Loading issue...</div>;
    }
    const branchType = detail.labels.some((l) => l.includes('doc'))
      ? 'docs'
      : detail.labels.some((l) => l.includes('enhance'))
      ? 'feat'
      : 'fix';
    const branchCmd = `git checkout -b ${branchType}/issue-${detail.number}`;

    return (
      <div>
        <div className="mb-3">
          <Link to={`/${owner}/${name}/issues`} className="text-sm muted">← Back to issues</Link>
        </div>

        <div className="mb-4" style={{ borderBottom: '1px solid var(--border-muted)', paddingBottom: 14 }}>
          <h1 style={{ margin: '0 0 8px', fontSize: 24, fontWeight: 500 }}>
            {detail.title} <span className="subtle" style={{ fontWeight: 400 }}>#{detail.number}</span>
          </h1>
          <div className="row row-wrap">
            {detail.status === 'open' ? (
              <span className="badge badge-green"><CircleDot size={13} /> Open</span>
            ) : (
              <span className="badge badge-plum"><CheckCircle2 size={13} /> Closed</span>
            )}
            <span className="text-sm muted">
              <strong>@{detail.author}</strong> opened this issue {formatRelativeDate(detail.createdAt)}
            </span>
          </div>
        </div>

        <div className="two-col">
          <div className="stack">
            <div className="box">
              <div className="box-header">
                <span><strong>@{detail.author}</strong> <span className="muted">opened {formatRelativeDate(detail.createdAt)}</span></span>
                <span className="badge text-xs">Maintainer</span>
              </div>
              <div
                className="box-body markdown-body"
                dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(detail.body) }}
              />
            </div>

            {(detail.comments || []).map((c) => (
              <div key={c.id} className="box">
                <div className="box-header">
                  <span>
                    <strong>@{c.author}</strong>{' '}
                    <span className="muted">{formatRelativeDate(c.createdAt)}</span>
                  </span>
                  {c.isAgent && <span className="badge badge-blue text-xs">Maintainer Agent</span>}
                </div>
                <div
                  className="box-body markdown-body"
                  dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(c.body) }}
                />
              </div>
            ))}

            <form onSubmit={handleAddComment} className="box">
              <div className="box-header"><strong>Add a comment</strong></div>
              <div className="box-body stack">
                <textarea
                  className="textarea"
                  placeholder="Share your plan or ask a clarifying question..."
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                />
                <div className="row" style={{ justifyContent: 'flex-end' }}>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={!commentBody.trim()}>
                    Comment
                  </button>
                </div>
              </div>
            </form>
          </div>

          <aside className="stack">
            <div className="box">
              <div className="box-header"><strong>Labels</strong></div>
              <div className="box-body row row-wrap">
                {detail.labels.length ? detail.labels.map((l) => (
                  <span key={l} className={labelBadgeClass(l)}>{l}</span>
                )) : <span className="text-xs muted">None</span>}
              </div>
            </div>

            <div className="box">
              <div className="box-header"><strong>Start working on #{detail.number}</strong></div>
              <div className="box-body stack-sm">
                <div className="text-xs muted">Create a compliant branch locally:</div>
                <div className="copy-row">
                  <input readOnly value={branchCmd} className="input mono text-xs" />
                  <button type="button" className="btn btn-icon" onClick={() => copyBranchCmd(branchCmd)}>
                    {copiedBranch ? <Check size={14} color="var(--green)" /> : <Copy size={14} />}
                  </button>
                </div>
                <div className="text-xs subtle mt-2">
                  Include <code>Closes #{detail.number}</code> in your Pull Request description so it auto-closes on merge.
                </div>
                <button
                  type="button"
                  className="btn mt-3"
                  onClick={handleAskHint}
                  disabled={askingHint}
                >
                  <Lightbulb size={14} color="var(--amber)" />
                  {askingHint ? 'Thinking...' : 'Ask maintainer for a hint'}
                </button>
              </div>
            </div>
          </aside>
        </div>
      </div>
    );
  }

  return (
    <div className="box">
      <div className="box-header">
        <div className="row">
          <button
            type="button"
            className={`btn btn-sm ${filter === 'open' ? 'btn-primary' : ''}`}
            onClick={() => setFilter('open')}
          >
            <CircleDot size={13} /> Open
          </button>
          <button
            type="button"
            className={`btn btn-sm ${filter === 'closed' ? 'btn-primary' : ''}`}
            onClick={() => setFilter('closed')}
          >
            <CheckCircle2 size={13} /> Closed
          </button>
        </div>
        <div className="row">
          <span className="text-xs muted">{issues.length} {filter} issue(s) in {repo.name}</span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleGenerateIssue}
            disabled={generatingIssue}
          >
            <Plus size={13} />
            {generatingIssue ? 'Authoring issue...' : 'Generate issue with AI'}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="empty-state">Loading issues...</div>
      ) : issues.length === 0 ? (
        <div className="empty-state">No {filter} issues.</div>
      ) : (
        issues.map((issue) => (
          <div key={issue.id} className="list-row">
            <div className="row" style={{ alignItems: 'flex-start', flex: 1 }}>
              {issue.status === 'open' ? (
                <CircleDot size={16} color="var(--green)" style={{ marginTop: 3, flexShrink: 0 }} />
              ) : (
                <CheckCircle2 size={16} color="var(--plum)" style={{ marginTop: 3, flexShrink: 0 }} />
              )}
              <div>
                <div className="row row-wrap">
                  <Link to={`/${owner}/${name}/issues/${issue.number}`} className="fw-600" style={{ color: 'var(--text)', fontSize: 15 }}>
                    {issue.title}
                  </Link>
                  {issue.labels.map((l) => (
                    <span key={l} className={labelBadgeClass(l)}>{l}</span>
                  ))}
                </div>
                <div className="text-xs muted mt-2">
                  #{issue.number} opened {formatRelativeDate(issue.createdAt)} by @{issue.author}
                </div>
              </div>
            </div>
            {issue.commentCount > 0 && (
              <span className="row text-xs muted">
                <MessageSquare size={13} /> {issue.commentCount}
              </span>
            )}
          </div>
        ))
      )}
    </div>
  );
}
