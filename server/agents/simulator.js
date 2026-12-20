import { getDb, logAgentEvent } from '../db.js';
import { resolveRepoPath } from '../config.js';
import { isLlmBusy } from './llmClient.js';
import {
  createWelcomeIssueIfEmpty,
  runAgentPrOnIssue,
  simulateMergeConflict,
  simulateUpstreamPush,
} from './harness.js';
import { seedStarterIssuesIfEmpty } from '../seed/starterRepos.js';

let timer = null;
let enabled = false;
let runningTick = false;
let kickoffTimer = null;
const INTERVAL_MS = 50_000;

export function getSimulatorState() {
  const db = getDb();
  const activeRepos = db.prepare('SELECT COUNT(*) AS c FROM repos WHERE is_active = 1').get().c;
  return {
    enabled,
    activeRepos,
    intervalSeconds: INTERVAL_MS / 1000,
    runningTick,
  };
}

async function simulatorTick() {
  if (!enabled || runningTick || isLlmBusy()) return;
  const db = getDb();
  // STRICTLY only work on repos the user marked as "Working on this" (is_active = 1)
  const activeRepos = db.prepare('SELECT * FROM repos WHERE is_active = 1 ORDER BY id DESC').all();
  if (activeRepos.length === 0) {
    stopSimulator();
    return;
  }

  runningTick = true;
  try {
    const target = activeRepos[Math.floor(Math.random() * activeRepos.length)];
    const barePath = resolveRepoPath(target.owner, target.name);
    if (!barePath) return;

    const openIssues = db.prepare("SELECT COUNT(*) AS c FROM issues WHERE repo_id = ? AND status = 'open'").get(target.id).c;
    if (openIssues === 0) {
      const seeded = seedStarterIssuesIfEmpty(target);
      if (seeded === 0) createWelcomeIssueIfEmpty(target);
      return;
    }

    if (target.owner_role === 'user') {
      const openAgentPrs = db
        .prepare("SELECT COUNT(*) AS c FROM pull_requests WHERE repo_id = ? AND status = 'open' AND is_agent_pr = 1")
        .get(target.id).c;

      if (openAgentPrs < 2) {
        const openIssue = db
          .prepare("SELECT * FROM issues WHERE repo_id = ? AND status = 'open' ORDER BY RANDOM() LIMIT 1")
          .get(target.id);
        const agentKey = Math.random() < 0.55 ? 'alex' : 'priya';
        const style = Math.random() < 0.4 ? 'sloppy' : 'clean';
        await runAgentPrOnIssue({ repo: target, barePath, issue: openIssue || null, agentKey, style });
      } else if (Math.random() < 0.35) {
        await simulateMergeConflict({ repo: target, barePath });
      }
    } else {
      // Agent-maintained repo: occasionally push an upstream commit so user learns to pull/sync
      if (Math.random() < 0.3) {
        await simulateUpstreamPush({ repo: target, barePath });
      }
    }
  } catch (err) {
    console.error('[simulator tick]', err.message);
  } finally {
    runningTick = false;
  }
}

export function setSimulatorEnabled(nextEnabled) {
  enabled = Boolean(nextEnabled);
  if (enabled && !timer) {
    timer = setInterval(() => {
      simulatorTick().catch(() => {});
    }, INTERVAL_MS);
    timer.unref?.();
  } else if (!enabled && timer) {
    clearInterval(timer);
    timer = null;
  }
  return getSimulatorState();
}

export function wakeAgentsForRepo(repo, { scheduleKickoff = true } = {}) {
  const seeded = seedStarterIssuesIfEmpty(repo);
  if (seeded === 0) {
    createWelcomeIssueIfEmpty(repo);
  }
  logAgentEvent(
    repo.id,
    repo.maintainer_name,
    'agents_active',
    `You marked \`${repo.owner}/${repo.name}\` as active. Agents are now live on this repository!`,
    `/${repo.owner}/${repo.name}`
  );
  setSimulatorEnabled(true);

  if (scheduleKickoff && repo.owner_role === 'user') {
    const db = getDb();
    const openPrCount = db
      .prepare("SELECT COUNT(*) AS c FROM pull_requests WHERE repo_id = ? AND status = 'open'")
      .get(repo.id).c;
    if (openPrCount === 0 && !kickoffTimer) {
      kickoffTimer = setTimeout(() => {
        kickoffTimer = null;
        simulatorTick().catch(() => {});
      }, 1000);
      kickoffTimer.unref?.();
    }
  }
}

export function pauseAgentsIfNoneActive() {
  const db = getDb();
  const activeCount = db.prepare('SELECT COUNT(*) AS c FROM repos WHERE is_active = 1').get().c;
  if (activeCount === 0) {
    stopSimulator();
  }
}

export function stopSimulator() {
  enabled = false;
  if (kickoffTimer) {
    clearTimeout(kickoffTimer);
    kickoffTimer = null;
  }
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
