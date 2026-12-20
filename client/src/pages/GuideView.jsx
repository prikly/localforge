import React from 'react';
import { Link } from 'react-router-dom';

export default function GuideView() {
  return (
    <main className="container" style={{ maxWidth: 880 }}>
      <div className="box">
        <div className="box-body markdown-body" style={{ padding: '24px 28px' }}>
          <h1>Open-Source Contribution Playbook</h1>
          <p>
            LocalForge mirrors real GitHub/GitLab workflows locally so you can build muscle memory
            for cloning, branching, testing, responding to code reviews, and merging cleanly — without
            needing to touch your live GitHub account.
          </p>

          <h2>1. Always work on a feature branch</h2>
          <p>
            Direct pushes to <code>main</code> are blocked by a real Git <code>pre-receive</code> hook.
            Pick an open issue, then branch using <code>&lt;type&gt;/&lt;description&gt;</code>:
          </p>
          <pre><code>{`git clone http://localhost:3141/open-labs/stringcraft.git
cd stringcraft
git checkout -b fix/issue-1`}</code></pre>
          <p>
            Valid prefixes: <code>feat/</code>, <code>fix/</code>, <code>docs/</code>,{' '}
            <code>refactor/</code>, <code>test/</code>, <code>chore/</code>, <code>ci/</code>.
          </p>

          <h2>2. Keep changes focused and run tests</h2>
          <p>
            Read <code>CONTRIBUTING.md</code> inside every repo first. Solve one issue per PR, avoid
            unrelated formatting changes, remove stray <code>console.log()</code> or{' '}
            <code>print()</code> statements, and add unit tests covering your fix.
          </p>

          <h2>3. Write Conventional Commits</h2>
          <pre><code>{`git add .
git commit -m "fix: trim leading and trailing hyphens in slugify"
git push -u origin fix/issue-1`}</code></pre>
          <p>
            Format: <code>type(optional-scope): short imperative summary</code>. Good commit messages
            help maintainers review faster and automate changelogs.
          </p>

          <h2>4. Handle review feedback &amp; rejections gracefully</h2>
          <ul>
            <li><strong>Approved:</strong> All CI checks passed and the code is clean. Click <em>Merge pull request</em>, then run <code>git checkout main &amp;&amp; git pull</code> locally.</li>
            <li><strong>Changes requested:</strong> Push new commits to the same branch and click <em>Re-run review</em>.</li>
            <li><strong>Rejected:</strong> Critical policy violation (such as committing a hardcoded secret or editing <code>LICENSE</code> / <code>CODE_OF_CONDUCT.md</code>). Fix it on a clean branch and open a new PR.</li>
          </ul>

          <h2>5. Practice checklist</h2>
          <ul>
            <li>Fix your first issue on <code>open-labs/stringcraft</code> (JavaScript) or <code>open-labs/pytask-cli</code> (Python).</li>
            <li>Intentionally try pushing directly to <code>main</code> once to see the branch protection hook in action.</li>
            <li>Try fixing a failing review by pushing a second commit to the same branch and clicking <em>Re-run review</em>.</li>
          </ul>

          <div className="mt-4">
            <Link to="/" className="btn btn-primary">Browse practice repositories →</Link>
          </div>
        </div>
      </div>
    </main>
  );
}
