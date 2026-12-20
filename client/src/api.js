export async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : await res.text();
  if (!res.ok) {
    throw new Error((isJson && data?.error) || (typeof data === 'string' && data) || `HTTP ${res.status}`);
  }
  return data;
}

export function formatRelativeDate(isoStr) {
  if (!isoStr) return '';
  const date = new Date(isoStr.includes('T') ? isoStr : isoStr.replace(' ', 'T') + 'Z');
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (Number.isNaN(diffSec) || diffSec < 0) return 'just now';
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 2592000) return `${Math.floor(diffSec / 86400)}d ago`;
  return date.toLocaleDateString();
}

export function labelBadgeClass(label) {
  const l = String(label || '').toLowerCase();
  if (l.includes('good first')) return 'badge badge-green';
  if (l.includes('bug')) return 'badge badge-red';
  if (l.includes('doc')) return 'badge badge-blue';
  if (l.includes('enhance')) return 'badge badge-plum';
  return 'badge';
}

export function reviewVerdictMeta(status) {
  switch (status) {
    case 'approved':
      return { label: 'Approved', cls: 'badge badge-green' };
    case 'changes_requested':
      return { label: 'Changes requested', cls: 'badge badge-amber' };
    case 'rejected':
      return { label: 'Rejected', cls: 'badge badge-red' };
    default:
      return { label: 'Pending review', cls: 'badge' };
  }
}

export function prStatusMeta(status) {
  switch (status) {
    case 'merged':
      return { label: 'Merged', cls: 'badge badge-plum' };
    case 'closed':
      return { label: 'Closed', cls: 'badge badge-red' };
    default:
      return { label: 'Open', cls: 'badge badge-green' };
  }
}
