import fs from 'node:fs';
import path from 'node:path';

const PRE_RECEIVE_SCRIPT = `#!/bin/sh
# LocalForge branch protection hook
# Mirrors real open-source repositories where direct pushes to main are blocked.

while read oldrev newrev refname; do
  if [ "$refname" = "refs/heads/main" ] && [ "$LOCALFORGE_INTERNAL_MERGE" != "1" ]; then
    echo "================================================================" >&2
    echo "[LocalForge] Protected branch: direct pushes to 'main' are blocked." >&2
    echo "" >&2
    echo "In real open-source projects, you contribute via a feature branch" >&2
    echo "and open a Pull Request for maintainer review:" >&2
    echo "" >&2
    echo "  git checkout -b fix/your-change" >&2
    echo "  git push -u origin fix/your-change" >&2
    echo "" >&2
    echo "Then open a Pull Request in the LocalForge web UI." >&2
    echo "================================================================" >&2
    exit 1
  fi
done

exit 0
`;

export function installPreReceiveHook(bareRepoPath) {
  const hooksDir = path.join(bareRepoPath, 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  const hookPath = path.join(hooksDir, 'pre-receive');
  fs.writeFileSync(hookPath, PRE_RECEIVE_SCRIPT, { mode: 0o755 });
  fs.chmodSync(hookPath, 0o755);
}
