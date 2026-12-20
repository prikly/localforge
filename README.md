# LocalForge

A local-first Git forge and open-source contribution simulator powered by real Git Smart HTTP, automated CI checks, and local AI maintainer agents via [Ollama](https://ollama.com).

Practice cloning, branching, pushing, Pull Request reviews, rejections, auto-merges, upstream syncs, and real Git merge conflicts **entirely on your machine** — no GitHub account risk, no API bills.

---

## Features

- **Real Git Smart HTTP server** (`git-http-backend`) — `git clone`, `git checkout -b`, `git push`, and `git pull` work directly from your terminal.
- **Real branch protection** — a Git `pre-receive` hook blocks direct pushes to `main` and teaches the branch-and-PR workflow.
- **Zero-config local AI setup** — `npm run dev` checks your hardware, verifies your Ollama version supports Qwen3 (`>= 0.6.6`), installs a project-local Ollama binary into `.localforge-ollama/` if missing or outdated (never overwrites your system install), and downloads the right model for your RAM.
- **Multi-role AI engineering team** (1 shared model in RAM, serialized inference, auto-unloads when idle):
  - **`@maya-maintainer`** — Strict lead maintainer. Reviews full changed files, diffs, and CI results; rejects sloppy/broken PRs with clear fixes; auto-merges clean approved PRs on agent-maintained repos.
  - **`@alex-dev`** — Fast contributor who opens clean or rushed/sloppy PRs and responds with follow-up commits when you request changes.
  - **`@priya-qa`** — Perfectionist reviewer who catches bugs, roasts sloppy commits in PR threads, and triggers real merge conflicts.
  - **`@architect`** — Scaffolds new repositories from your prompt or one-click difficulty selector and verifies baseline tests pass.
- **Two practice modes**:
  - **Agent Repo (`open-labs/...`)**: You contribute PRs; AI reviews, roasts, rejects sloppy pushes, and auto-merges clean PRs.
  - **Your Managed Repo (`you/...`)**: AI teammates open PRs, roast each other, and create conflicts; you review, request changes, reject, resolve conflicts, and merge.
- **Active-repo scoping**: Agents only run on repositories you mark **Working on this**. Inactive repos stay asleep and use zero resources.
- **One-click auto-generator** (`Beginner` / `Intermediate` / `Hard`) plus **custom prompt-to-repo** scaffolding.
- **Seed reset**: Restore the workspace back to the 2 clean starter repos (`open-labs/stringcraft`, `open-labs/pytask-cli`) with 0 issues anytime while preserving your LLM settings.
- **Optional free cloud providers**: Switch in **Settings** to Google Gemini (AI Studio free tier), Groq, OpenRouter (`:free`), or the offline Built-in Local Mentor.

---

## Quick Start

### Prerequisites
- **Node.js** `>= 22` (uses built-in `node:sqlite`)
- **Git** `>= 2.38`
- **Python 3** (optional, for running Python practice repo tests)

### Run locally (macOS, Linux, Windows)

```bash
git clone https://github.com/prikly/localforge.git
cd localforge
npm install
npm run dev
```

That's it. On first launch, `npm run dev` automatically:
1. Detects your OS, CPU cores, and system RAM.
2. Checks if a compatible Ollama (`>= 0.6.6`) is already installed or running — if so, reuses it cleanly.
3. If Ollama is missing or outdated, downloads the official standalone binary into `.localforge-ollama/` (no `sudo`, does not touch your system install) and points the backend directly to it (using port `11435` if an incompatible older server occupies `11434`).
4. Pulls the recommended local model for your RAM tier.
5. Starts the Express Git Forge & API (`http://localhost:3141`) and Vite Web UI (`http://localhost:5173`).

Press **Ctrl+C** to shut everything down cleanly (including Ollama if `npm run dev` launched it).

---

## Hardware Auto-Selection

All four agent roles share **one loaded model** with `OLLAMA_MAX_LOADED_MODELS=1`, `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_FLASH_ATTENTION=1`, and `OLLAMA_KV_CACHE_TYPE=q8_0` so your laptop stays responsive:

| System RAM | Profile | Auto-selected Model | Context (`num_ctx`) | Idle Unload |
| :--- | :--- | :--- | :--- | :--- |
| `< 6 GB` | Ultra-light | `qwen2.5-coder:1.5b` | `2048` | `2m` |
| `6 – 10 GB` | Balanced (8 GB) | `qwen3:4b` | `4096` | `3m` |
| `10 – 20 GB` | Pro Coder (16 GB) | `qwen2.5-coder:7b` | `6144` | `5m` |
| `>= 20 GB` | Workstation | `qwen3:8b` | `8192` | `5m` |

Override the chosen model anytime via `LOCALFORGE_OLLAMA_MODEL=<tag> npm run dev`.

---

## Practicing Your First Contribution

1. Open `http://localhost:5173`.
2. Click **Start working** on `open-labs/stringcraft` to wake up the agents and open its starter issues.
3. In a terminal:

```bash
git clone http://localhost:3141/open-labs/stringcraft.git
cd stringcraft
git checkout -b fix/issue-1
# Fix slugify() in src/index.js and add a unit test in test/index.test.js
node --test
git add .
git commit -m "fix: trim leading and trailing hyphens in slugify"
git push -u origin fix/issue-1
```

4. Back in LocalForge, click **Compare & pull request** to watch CI, tests, and your AI maintainer review run in real time.

---

## Project Structure

```text
localforge/
├── client/                 # React + Vite frontend (neutral light/dark Git forge UI)
│   └── src/
│       ├── components/     # TopNav, CloneBox, ChecksPanel, DiffViewer, safe Markdown
│       └── pages/          # Dashboard, RepoLayout, Code, Issues, Pulls, Activity, Guide, Settings
├── server/                 # Node.js + Express backend (built-in node:sqlite)
│   ├── agents/             # roles, llmClient, harness, reviewer, repoGenerator, simulator
│   ├── ci/                 # Sandboxed rules, secret scan, and test runner
│   ├── git/                # Smart HTTP middleware, pre-receive hook, safe Git ops
│   ├── routes/             # REST endpoints for repos, issues, pulls, settings, reset
│   └── seed/               # Starter repos (stringcraft, pytask-cli) & reset logic
├── scripts/
│   ├── setupOllama.js      # Cross-platform version-checked local Ollama provisioner
│   └── dev.js              # Single-command orchestrator (Ollama + Express + Vite)
└── tests/                  # End-to-end Git lifecycle, security, and setup tests
```

---

## Security & Safety

- All Git and test commands execute via `execFile` argument arrays (never shell string interpolation).
- Strict slug, branch ref, SHA, and relative path validation prevents path traversal and Git flag injection.
- Sandboxed CI checks run inside isolated temp clones with stripped environment variables and whitelisted test commands only.
- Hard CI gates prevent any LLM from approving failing tests, tampered governance files (`LICENSE` / `CODE_OF_CONDUCT.md`), or leaked credentials.
- API keys (if configured for optional cloud providers) are stored locally in SQLite and never returned in plaintext.
- Markdown is sanitized with `DOMPurify` alongside strict Content Security Policy headers.

---

## Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Auto-provision Ollama/model + start backend (`:3141`) & Vite UI (`:5173`) |
| `npm run build` | Build production frontend into `client/dist/` |
| `npm start` | Serve API, Git Smart HTTP, and built frontend on `:3141` |
| `npm test` | Run end-to-end Git lifecycle, security, and hardware-provisioner tests |

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) before opening a Pull Request.

## License

[MIT](./LICENSE)
