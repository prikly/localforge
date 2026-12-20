import { marked } from 'marked';
import DOMPurify from 'dompurify';

marked.setOptions({
  breaks: true,
  gfm: true,
});

export function renderSafeMarkdown(text, repoContext = null) {
  const raw = marked.parse(String(text || ''));
  const clean = DOMPurify.sanitize(raw);
  if (!repoContext) return clean;

  const { owner, name, ref } = repoContext;
  return clean.replace(/href="(?:\.\/)?([^":#]+)"/g, (match, relPath) => {
    if (relPath.startsWith('/')) return match;
    const target = `/${owner}/${name}/blob/${encodeURIComponent(ref)}/${relPath}`;
    return `href="${target}"`;
  });
}
