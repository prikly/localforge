# Contributing to LocalForge

Thanks for helping improve LocalForge!

## Local Setup

```bash
git clone https://github.com/prikly/localforge.git
cd localforge
npm install
npm run dev
```

## Workflow

1. Create a branch following `<type>/<short-description>`:
   - `feat/my-feature`
   - `fix/my-bugfix`
   - `docs/clarify-setup`
2. Keep changes focused and minimal.
3. Run the build and full test suite before opening a PR:

```bash
npm run build
npm test
```

4. Write commit messages using [Conventional Commits](https://www.conventionalcommits.org/):
   - `feat: add support for ...`
   - `fix: handle edge case in ...`
   - `docs: update README ...`
5. Never commit `data/`, `.env`, `.localforge-ollama/`, or API keys.

## Reporting Issues

Include your OS, Node.js version (`node -v`), Git version (`git --version`), and Ollama version (`ollama --version`) when filing bugs.
