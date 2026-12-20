import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, XCircle } from 'lucide-react';

export default function ChecksPanel({ checks = [] }) {
  const [expanded, setExpanded] = useState(() => {
    const failedTest = checks.find((c) => c.output && c.status === 'fail');
    return failedTest ? { [failedTest.id]: true } : {};
  });

  if (!checks.length) return null;

  const passed = checks.filter((c) => c.status === 'pass').length;
  const failed = checks.filter((c) => c.status === 'fail').length;
  const warned = checks.filter((c) => c.status === 'warn').length;

  const toggle = (id) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <div className="box mb-4">
      <div className="box-header">
        <div className="row">
          {failed > 0 ? (
            <XCircle size={16} color="var(--red)" />
          ) : warned > 0 ? (
            <AlertTriangle size={16} color="var(--amber)" />
          ) : (
            <CheckCircle2 size={16} color="var(--green)" />
          )}
          <strong>
            {failed > 0
              ? `${failed} check(s) failed`
              : 'All required checks passed'}
          </strong>
        </div>
        <span className="text-xs muted">
          {passed} passed{warned ? `, ${warned} warning` : ''}{failed ? `, ${failed} failed` : ''}
        </span>
      </div>

      <div>
        {checks.map((check) => {
          const isOpen = Boolean(expanded[check.id]);
          const hasLog = Boolean(check.output);
          return (
            <div key={check.id} style={{ borderBottom: '1px solid var(--border-muted)' }}>
              <div
                className="list-row"
                style={{ padding: '9px 16px', cursor: hasLog ? 'pointer' : 'default', alignItems: 'center' }}
                onClick={hasLog ? () => toggle(check.id) : undefined}
              >
                <div className="row" style={{ minWidth: 0 }}>
                  {check.status === 'pass' && <CheckCircle2 size={15} color="var(--green)" />}
                  {check.status === 'fail' && <XCircle size={15} color="var(--red)" />}
                  {check.status === 'warn' && <AlertTriangle size={15} color="var(--amber)" />}
                  <div style={{ minWidth: 0 }}>
                    <span className="fw-600 text-sm">{check.name}</span>
                    <span className="text-xs muted" style={{ marginLeft: 8 }}>{check.message}</span>
                  </div>
                </div>
                {hasLog && (
                  <span className="row text-xs muted">
                    {check.durationMs ? `${check.durationMs}ms` : 'Log'}
                    {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </span>
                )}
              </div>
              {hasLog && isOpen && (
                <pre
                  className="mono text-xs"
                  style={{
                    margin: 0,
                    padding: '10px 16px',
                    background: 'var(--bg-inset)',
                    borderTop: '1px solid var(--border-muted)',
                    overflowX: 'auto',
                    maxHeight: 280,
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {check.output}
                </pre>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
