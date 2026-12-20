import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, Terminal } from 'lucide-react';

export default function CloneBox({ cloneUrl, repoName }) {
  const [open, setOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const wrapRef = useRef(null);

  useEffect(() => {
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const copy = (text, key) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1800);
  };

  const quickCmd = `git clone ${cloneUrl} && cd ${repoName}`;

  return (
    <div className="clone-wrap" ref={wrapRef}>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen((o) => !o)}>
        <Terminal size={13} />
        Code
        <ChevronDown size={13} />
      </button>

      {open && (
        <div className="clone-popover">
          <div className="fw-600 text-sm mb-2">Clone locally via Git HTTP</div>
          <div className="copy-row mb-3">
            <input type="text" readOnly value={cloneUrl} className="input mono text-xs" />
            <button type="button" className="btn btn-icon" onClick={() => copy(cloneUrl, 'url')} title="Copy clone URL">
              {copiedKey === 'url' ? <Check size={14} color="var(--green)" /> : <Copy size={14} />}
            </button>
          </div>
          <div className="text-xs muted mb-2">Quick start:</div>
          <div className="copy-row">
            <input type="text" readOnly value={quickCmd} className="input mono text-xs" />
            <button type="button" className="btn btn-icon" onClick={() => copy(quickCmd, 'cmd')} title="Copy clone command">
              {copiedKey === 'cmd' ? <Check size={14} color="var(--green)" /> : <Copy size={14} />}
            </button>
          </div>
          <div className="text-xs subtle mt-3">
            Direct pushes to <code>main</code> are blocked. Always create a branch like <code>fix/issue-1</code> and push it to open a PR.
          </div>
        </div>
      )}
    </div>
  );
}
