import React from 'react';
import { MessageSquare } from 'lucide-react';

function parseUnifiedDiff(diffText) {
  if (!diffText) return [];
  const files = [];
  let current = null;
  let oldLine = 0;
  let newLine = 0;

  for (const rawLine of diffText.split('\n')) {
    if (rawLine.startsWith('diff --git ')) {
      if (current) files.push(current);
      const match = rawLine.match(/ b\/(.+)$/);
      current = {
        path: match ? match[1] : rawLine,
        additions: 0,
        deletions: 0,
        rows: [],
      };
      continue;
    }
    if (!current) continue;
    if (
      rawLine.startsWith('index ') ||
      rawLine.startsWith('--- ') ||
      rawLine.startsWith('+++ ') ||
      rawLine.startsWith('new file mode') ||
      rawLine.startsWith('deleted file mode')
    ) {
      continue;
    }
    if (rawLine.startsWith('@@ ')) {
      const m = rawLine.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      oldLine = m ? parseInt(m[1], 10) : 1;
      newLine = m ? parseInt(m[2], 10) : 1;
      current.rows.push({ type: 'hunk', oldNum: '', newNum: '', text: rawLine });
      continue;
    }
    if (rawLine.startsWith('+')) {
      current.additions += 1;
      current.rows.push({ type: 'add', oldNum: '', newNum: newLine, text: rawLine });
      newLine += 1;
    } else if (rawLine.startsWith('-')) {
      current.deletions += 1;
      current.rows.push({ type: 'del', oldNum: oldLine, newNum: '', text: rawLine });
      oldLine += 1;
    } else {
      current.rows.push({ type: 'ctx', oldNum: oldLine, newNum: newLine, text: rawLine });
      oldLine += 1;
      newLine += 1;
    }
  }
  if (current) files.push(current);
  return files;
}

export default function DiffViewer({ diff, inlineComments = [], maintainerName = 'maintainer' }) {
  const files = parseUnifiedDiff(diff);

  if (files.length === 0) {
    return (
      <div className="box">
        <div className="empty-state">No file differences to display.</div>
      </div>
    );
  }

  const commentsByFileLine = new Map();
  for (const c of inlineComments) {
    const key = `${c.file}:${c.line}`;
    if (!commentsByFileLine.has(key)) commentsByFileLine.set(key, []);
    commentsByFileLine.get(key).push(c);
  }

  return (
    <div>
      {files.map((file) => {
        const fileUnmatched = inlineComments.filter(
          (c) =>
            c.file === file.path &&
            !file.rows.some((r) => r.newNum === c.line)
        );
        return (
          <div key={file.path} className="diff-file">
            <div className="diff-file-header">
              <span className="mono">{file.path}</span>
              <span className="text-xs mono">
                <span style={{ color: 'var(--green)', marginRight: 8 }}>+{file.additions}</span>
                <span style={{ color: 'var(--red)' }}>-{file.deletions}</span>
              </span>
            </div>

            {fileUnmatched.length > 0 && (
              <div style={{ padding: '10px 14px', background: 'var(--bg-subtle)', borderBottom: '1px solid var(--border)' }}>
                {fileUnmatched.map((c, i) => (
                  <div key={i} className={`inline-comment-card ${c.severity || 'warning'}`} style={{ marginBottom: i < fileUnmatched.length - 1 ? 8 : 0 }}>
                    <div className="row mb-2">
                      <MessageSquare size={13} />
                      <strong className="text-xs">@{maintainerName}</strong>
                      <span className="badge text-xs">{c.severity || 'review'}</span>
                    </div>
                    <div>{c.body}</div>
                    {c.suggestion && (
                      <pre className="mono text-xs mt-2" style={{ margin: '6px 0 0', background: 'var(--bg-inset)', padding: '6px 8px', borderRadius: 4, overflowX: 'auto' }}>
                        Suggested: {c.suggestion}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="diff-scroll">
              <table className="diff-table mono">
                <tbody>
                  {file.rows.map((row, idx) => {
                    const rowClass =
                      row.type === 'add'
                        ? 'diff-row-add'
                        : row.type === 'del'
                        ? 'diff-row-del'
                        : row.type === 'hunk'
                        ? 'diff-row-hunk'
                        : '';
                    const lineComments = row.newNum ? commentsByFileLine.get(`${file.path}:${row.newNum}`) : null;

                    return (
                      <React.Fragment key={idx}>
                        <tr className={rowClass}>
                          <td className="diff-num">{row.oldNum}</td>
                          <td className="diff-num">{row.newNum}</td>
                          <td className="diff-code">{row.text}</td>
                        </tr>
                        {lineComments && (
                          <tr className="inline-comment-row">
                            <td colSpan={3}>
                              <div className="stack-sm">
                                {lineComments.map((c, ci) => (
                                  <div key={ci} className={`inline-comment-card ${c.severity || 'warning'}`}>
                                    <div className="row mb-2">
                                      <MessageSquare size={13} />
                                      <strong className="text-xs">@{maintainerName}</strong>
                                      <span className="text-xs subtle">Line {c.line}</span>
                                      <span className="badge text-xs">{c.severity || 'review'}</span>
                                    </div>
                                    <div style={{ fontFamily: 'sans-serif' }}>{c.body}</div>
                                    {c.suggestion && (
                                      <pre className="mono text-xs" style={{ margin: '8px 0 0', background: 'var(--bg-inset)', padding: '6px 10px', borderRadius: 4, overflowX: 'auto' }}>
                                        Suggested: {c.suggestion}
                                      </pre>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}
