import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { BookOpen, FileCode2, FileText, Folder, GitBranch, ShieldAlert } from 'lucide-react';
import { api, formatRelativeDate } from '../api.js';
import { renderSafeMarkdown } from '../components/markdown.js';

export default function CodeView() {
  const { owner, name } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { repo } = useOutletContext();

  const prefix = `/${owner}/${name}`;
  const rest = location.pathname.slice(prefix.length);

  let mode = 'tree';
  let ref = repo.defaultBranch;
  let itemPath = '';

  if (rest.startsWith('/blob/')) {
    mode = 'blob';
    const parts = rest.slice('/blob/'.length).split('/');
    ref = decodeURIComponent(parts[0]);
    itemPath = parts.slice(1).map(decodeURIComponent).join('/');
  } else if (rest.startsWith('/tree/')) {
    mode = 'tree';
    const parts = rest.slice('/tree/'.length).split('/');
    ref = decodeURIComponent(parts[0]);
    itemPath = parts.slice(1).map(decodeURIComponent).join('/');
  }

  const [entries, setEntries] = useState([]);
  const [readme, setReadme] = useState('');
  const [blob, setBlob] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    setError('');
    if (mode === 'blob') {
      api(`/api/repos/${owner}/${name}/blob?ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(itemPath)}`)
        .then((data) => {
          setBlob(data);
          setLoading(false);
        })
        .catch((err) => {
          setError(err.message);
          setLoading(false);
        });
    } else {
      setBlob(null);
      api(`/api/repos/${owner}/${name}/tree?ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(itemPath)}`)
        .then(async (data) => {
          setEntries(data.entries || []);
          const hasReadme = (data.entries || []).find((e) => e.type === 'blob' && e.name.toLowerCase() === 'readme.md');
          if (hasReadme && itemPath === '') {
            try {
              const r = await api(`/api/repos/${owner}/${name}/blob?ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(hasReadme.path)}`);
              setReadme(r.content || '');
            } catch {
              setReadme('');
            }
          } else {
            setReadme('');
          }
          setLoading(false);
        })
        .catch((err) => {
          setError(err.message);
          setLoading(false);
        });
    }
  }, [owner, name, mode, ref, itemPath]);

  const pathParts = itemPath ? itemPath.split('/') : [];

  const handleBranchChange = (e) => {
    const nextRef = e.target.value;
    navigate(`${prefix}/tree/${encodeURIComponent(nextRef)}`);
  };

  return (
    <div className="two-col">
      <div>
        <div className="row-between row-wrap mb-3">
          <div className="row">
            <div className="row" style={{ border: '1px solid var(--border)', borderRadius: 6, padding: '2px 8px', background: 'var(--btn-bg)' }}>
              <GitBranch size={13} color="var(--text-muted)" />
              <select
                value={ref}
                onChange={handleBranchChange}
                aria-label="Select branch"
                style={{ border: 'none', background: 'transparent', fontSize: 13, fontWeight: 500, outline: 'none', cursor: 'pointer' }}
              >
                {repo.branches.map((b) => (
                  <option key={b.name} value={b.name}>{b.name}</option>
                ))}
              </select>
            </div>
            <span className="text-xs muted">{repo.branches.length} branch(es)</span>
          </div>

          {pathParts.length > 0 && (
            <div className="row text-sm mono">
              <Link to={`${prefix}/tree/${encodeURIComponent(ref)}`}>{repo.name}</Link>
              {pathParts.map((part, idx) => {
                const segPath = pathParts.slice(0, idx + 1).join('/');
                const isLast = idx === pathParts.length - 1;
                return (
                  <React.Fragment key={segPath}>
                    <span className="subtle">/</span>
                    {isLast ? (
                      <strong>{part}</strong>
                    ) : (
                      <Link to={`${prefix}/tree/${encodeURIComponent(ref)}/${segPath}`}>{part}</Link>
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </div>

        {error && <div className="banner banner-red mb-3">{error}</div>}

        {loading ? (
          <div className="box"><div className="empty-state">Loading files...</div></div>
        ) : mode === 'blob' && blob ? (
          <div className="box">
            <div className="box-header">
              <span className="row mono text-xs">
                <FileCode2 size={14} />
                <strong>{blob.path}</strong>
              </span>
              <span className="text-xs muted">{blob.size} bytes</span>
            </div>
            {blob.binary ? (
              <div className="empty-state">Binary file cannot be previewed.</div>
            ) : blob.truncated ? (
              <div className="empty-state">File exceeds preview limit.</div>
            ) : blob.path.toLowerCase().endsWith('.md') ? (
              <div
                className="box-body markdown-body"
                dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(blob.content, { owner, name, ref }) }}
              />
            ) : (
              <div className="code-viewer">
                <table className="code-table mono">
                  <tbody>
                    {blob.content.split('\n').map((line, i) => (
                      <tr key={i}>
                        <td className="code-line-num">{i + 1}</td>
                        <td className="code-line-content">{line}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="box">
              <div className="box-header">
                <span className="text-xs muted">
                  Latest commit on <strong>{ref}</strong>
                </span>
                <Link to={`${prefix}/commits`} className="text-xs">View commit history</Link>
              </div>
              <table className="tree-table">
                <tbody>
                  {itemPath && (
                    <tr>
                      <td colSpan={3}>
                        <Link
                          to={
                            pathParts.length > 1
                              ? `${prefix}/tree/${encodeURIComponent(ref)}/${pathParts.slice(0, -1).join('/')}`
                              : `${prefix}/tree/${encodeURIComponent(ref)}`
                          }
                          className="mono text-sm"
                        >
                          ..
                        </Link>
                      </td>
                    </tr>
                  )}
                  {entries.map((entry) => (
                    <tr key={entry.path}>
                      <td style={{ width: '38%' }}>
                        <Link
                          to={`${prefix}/${entry.type === 'tree' ? 'tree' : 'blob'}/${encodeURIComponent(ref)}/${entry.path}`}
                          className="tree-name-cell"
                          style={{ color: 'var(--text)' }}
                        >
                          {entry.type === 'tree' ? (
                            <Folder size={15} color="var(--blue)" />
                          ) : (
                            <FileText size={15} color="var(--text-subtle)" />
                          )}
                          <span>{entry.name}</span>
                        </Link>
                      </td>
                      <td className="muted text-xs" style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {entry.lastCommit?.subject || ''}
                      </td>
                      <td className="subtle text-xs" style={{ textAlign: 'right', whiteSpace: 'nowrap', width: 100 }}>
                        {formatRelativeDate(entry.lastCommit?.date)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {readme && (
              <div className="box mt-4">
                <div className="box-header">
                  <span className="row text-xs fw-600">
                    <BookOpen size={14} />
                    README.md
                  </span>
                </div>
                <div
                  className="box-body markdown-body"
                  dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(readme, { owner, name, ref }) }}
                />
              </div>
            )}
          </>
        )}
      </div>

      <aside className="stack">
        <div className="box">
          <div className="box-header"><strong>About</strong></div>
          <div className="box-body stack-sm text-sm">
            <p style={{ margin: 0 }}>{repo.description}</p>
            <div className="row mt-2">
              <span className={`lang-dot ${repo.language === 'python' ? 'lang-py' : 'lang-js'}`} />
              <span>{repo.language === 'python' ? 'Python' : 'JavaScript'}</span>
              <span className="badge text-xs" style={{ marginLeft: 'auto' }}>{repo.difficulty}</span>
            </div>
            <div className="text-xs muted mt-2">
              Test command:
              <div className="mono" style={{ marginTop: 4, padding: '5px 8px', background: 'var(--bg-inset)', borderRadius: 4 }}>
                {repo.testCommand}
              </div>
            </div>
            <div className="text-xs muted mt-2">
              Maintainer agent: <strong>@{repo.maintainerName}</strong>
            </div>
          </div>
        </div>

        <div className="box">
          <div className="box-header">
            <span className="row" style={{ gap: 6 }}>
              <ShieldAlert size={14} />
              <strong>Rules &amp; Governance</strong>
            </span>
          </div>
          <div className="box-body stack-sm text-sm">
            <Link to={`${prefix}/blob/${encodeURIComponent(repo.defaultBranch)}/CONTRIBUTING.md`}>
              CONTRIBUTING.md
            </Link>
            <Link to={`${prefix}/blob/${encodeURIComponent(repo.defaultBranch)}/CODE_OF_CONDUCT.md`}>
              CODE_OF_CONDUCT.md
            </Link>
            <Link to={`${prefix}/blob/${encodeURIComponent(repo.defaultBranch)}/LICENSE`}>
              LICENSE
            </Link>
          </div>
        </div>
      </aside>
    </div>
  );
}
