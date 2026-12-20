import React, { useEffect, useState } from 'react';
import { useOutletContext, useParams } from 'react-router-dom';
import { GitBranch, GitCommitHorizontal } from 'lucide-react';
import { api, formatRelativeDate } from '../api.js';
import DiffViewer from '../components/DiffViewer.jsx';

export default function CommitsView() {
  const { owner, name } = useParams();
  const { repo } = useOutletContext();
  const [branch, setBranch] = useState(repo.defaultBranch);
  const [commits, setCommits] = useState([]);
  const [selectedSha, setSelectedSha] = useState(null);
  const [commitDetail, setCommitDetail] = useState(null);

  useEffect(() => {
    api(`/api/repos/${owner}/${name}/commits?ref=${encodeURIComponent(branch)}`)
      .then((data) => {
        setCommits(data.commits || []);
        setSelectedSha(null);
        setCommitDetail(null);
      })
      .catch(() => {});
  }, [owner, name, branch]);

  const toggleCommit = async (sha) => {
    if (selectedSha === sha) {
      setSelectedSha(null);
      setCommitDetail(null);
      return;
    }
    setSelectedSha(sha);
    try {
      const detail = await api(`/api/repos/${owner}/${name}/commits/${sha}`);
      setCommitDetail(detail);
    } catch {
      setCommitDetail(null);
    }
  };

  return (
    <div>
      <div className="row-between mb-3">
        <div className="row">
          <div className="row" style={{ border: '1px solid var(--border)', borderRadius: 6, padding: '2px 8px', background: 'var(--btn-bg)' }}>
            <GitBranch size={13} color="var(--text-muted)" />
            <select
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              style={{ border: 'none', background: 'transparent', fontSize: 13, fontWeight: 500, outline: 'none' }}
            >
              {repo.branches.map((b) => (
                <option key={b.name} value={b.name}>{b.name}</option>
              ))}
            </select>
          </div>
          <span className="text-xs muted">{commits.length} commit(s)</span>
        </div>
      </div>

      <div className="box">
        {commits.map((c) => (
          <div key={c.sha} style={{ borderBottom: '1px solid var(--border-muted)' }}>
            <div
              className="list-row"
              style={{ cursor: 'pointer', alignItems: 'center' }}
              onClick={() => toggleCommit(c.sha)}
            >
              <div className="row" style={{ minWidth: 0 }}>
                <GitCommitHorizontal size={16} color="var(--text-subtle)" />
                <div style={{ minWidth: 0 }}>
                  <div className="fw-600 text-sm">{c.subject}</div>
                  <div className="text-xs muted">
                    {c.author} committed {formatRelativeDate(c.date)}
                  </div>
                </div>
              </div>
              <span className="sha-pill">{c.shortSha}</span>
            </div>
            {selectedSha === c.sha && commitDetail && (
              <div style={{ padding: 14, background: 'var(--bg-subtle)', borderTop: '1px solid var(--border-muted)' }}>
                {commitDetail.body && (
                  <pre className="text-xs muted" style={{ margin: '0 0 12px', whiteSpace: 'pre-wrap' }}>
                    {commitDetail.body}
                  </pre>
                )}
                <DiffViewer diff={commitDetail.diff} />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
