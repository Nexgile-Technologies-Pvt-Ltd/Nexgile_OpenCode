/**
 * `/batch <description>` (MSH-09): plan a large change as independent tasks. After the user
 * approves the plan, each task runs in its own session in its own git worktree, and the agent
 * publishes its work as the repository allows: a draft pull request on GitHub, else a pushed branch,
 * else a commit on its branch (`BatchPublish`).
 *
 * Pure: the planning prompt, the plan parser and the per-task prompt.
 */

export interface BatchTask {
  id: string;
  title: string;
  /** What the task's agent should do (self-contained) */
  prompt: string;
  /** Branch for the task's worktree */
  branch: string;
}

/**
 * How a task's finished work leaves its worktree. The app decides it from the repository before the
 * tasks start, so a task never tries what cannot work (a pull request where origin is no GitHub
 * repository used to end every task with "gh pr create failed"):
 * - `pull-request`: origin is on GitHub and the GitHub CLI is signed in: push and open a draft PR
 * - `push`: origin is another remote, or `gh` is not ready: push the branch, no pull request
 * - `commit`: no origin: the commit stays on the task's branch
 */
export type BatchPublish =
  | { kind: 'pull-request' }
  | { kind: 'push'; reason: BatchNoPullRequestReason }
  | { kind: 'commit' };

export type BatchNoPullRequestReason = 'not-github' | 'gh-missing' | 'gh-signed-out';

export interface BatchPlan {
  description: string;
  tasks: BatchTask[];
  /** How the tasks will publish, for the card (Start decides again from the repository) */
  publish?: BatchPublish;
}

/** The host of a remote URL (`https://host/…`, `ssh://git@host/…`, `git@host:owner/repo`), lower-cased; null for a folder. */
export function remoteHost(url: string): string | null {
  const trimmed = url.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]+@)?([^/:]+)/i.exec(trimmed);
  if (withScheme) return /^file$/i.test(trimmed.split(':')[0]!) ? null : withScheme[1]!.toLowerCase();
  // scp-like `user@host:path` or `host:path` (a Windows drive `C:\…` or `C:/…` is a folder)
  const scp = /^(?:[^@/\\\s]+@)?([^/\\\s:]{2,}):(?!\/\/)/.exec(trimmed);
  return scp ? scp[1]!.toLowerCase() : null;
}

/** Whether `gh` can open pull requests on this remote: github.com, GitHub Enterprise Cloud (`*.ghe.com`) or a `github.` host. */
export function isGitHubRemote(url: string): boolean {
  const host = remoteHost(url);
  return !!host && (host === 'github.com' || host.endsWith('.github.com') || host.endsWith('.ghe.com') || /(^|\.)github\./.test(host));
}

const NO_PULL_REQUEST_BECAUSE: Record<BatchNoPullRequestReason, string> = {
  'not-github': 'origin is not a GitHub repository',
  'gh-missing': 'the GitHub CLI (gh) is not installed',
  'gh-signed-out': 'the GitHub CLI (gh) is not signed in',
};

/** The task prompt's line on publishing: exactly what to do for this repository. */
export function batchPublishLine(publish: BatchPublish, task: Pick<BatchTask, 'title' | 'branch'>): string {
  const never = 'Never look for, create or use another repository.';
  switch (publish.kind) {
    case 'pull-request':
      return `Then push the branch to origin and open a draft pull request with \`gh pr create --draft\` whose title is "${task.title}", and report its link. If the push or \`gh\` fails, leave the commit on the branch and report what happened. ${never}`;
    case 'push':
      return `Then push the branch to origin (\`git push -u origin ${task.branch}\`) and report it. Do not open a pull request: ${NO_PULL_REQUEST_BECAUSE[publish.reason]}. If the push fails, leave the commit on the branch and report what happened. ${never}`;
    case 'commit':
      return `This repository has no remote: leave the commit on the branch and report it. Do not push or open a pull request. ${never}`;
  }
}

/** Most tasks one batch may hold. */
export const MAX_BATCH_TASKS = 10;

/** Marker in the planner's system prompt. */
export const BATCH_PLANNER_MARKER = 'You plan batch changes';

export const BATCH_PLANNER_SYSTEM_PROMPT = [
  `${BATCH_PLANNER_MARKER} for a coding agent.`,
  'Split the requested change into independent tasks that can be done in parallel, each on its own branch,',
  'without touching the same code where possible. Each task must make sense on its own as one pull request.',
  `Use at most ${MAX_BATCH_TASKS} tasks; use one task when the change cannot be split.`,
  'Answer with JSON only: {"tasks": [{"title": "<short title>", "prompt": "<what to do, self-contained>", "branch": "<kebab-case-branch>"}]}.',
].join(' ');

export function buildBatchPlannerPrompt(description: string, context: { workingDirectory?: string; files?: string[] } = {}): string {
  return [
    `<change_request>\n${description}\n</change_request>`,
    context.workingDirectory ? `<project_folder>${context.workingDirectory}</project_folder>` : '',
    context.files?.length ? `<top_level_entries>\n${context.files.slice(0, 200).join('\n')}\n</top_level_entries>` : '',
    'Plan the tasks. Answer with the JSON object only.',
  ].filter(Boolean).join('\n\n');
}

export function batchBranchName(value: string, index: number): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9/._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-/.]+|[-/.]+$/g, '').slice(0, 60);
  return slug ? (slug.startsWith('batch/') ? slug : `batch/${slug}`) : `batch/task-${index + 1}`;
}

/** Read the planner's answer. Null when it holds no task. */
export function parseBatchPlan(description: string, text: string | null | undefined): BatchPlan | null {
  if (!text) return null;
  const trimmed = text.trim();
  const candidates = [trimmed, /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)?.[1], /\{[\s\S]*\}/.exec(trimmed)?.[0]];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const raw = JSON.parse(candidate) as { tasks?: unknown };
      if (!Array.isArray(raw.tasks)) continue;
      const branches = new Set<string>();
      const tasks: BatchTask[] = [];
      for (const [index, entry] of raw.tasks.slice(0, MAX_BATCH_TASKS).entries()) {
        if (!entry || typeof entry !== 'object') continue;
        const task = entry as Record<string, unknown>;
        const title = typeof task.title === 'string' ? task.title.trim() : '';
        const prompt = typeof task.prompt === 'string' ? task.prompt.trim() : '';
        if (!title || !prompt) continue;
        let branch = batchBranchName(typeof task.branch === 'string' && task.branch.trim() ? task.branch : title, index);
        while (branches.has(branch)) branch = `${branch}-${index + 1}`;
        branches.add(branch);
        tasks.push({ id: `task-${tasks.length + 1}`, title, prompt, branch });
      }
      if (tasks.length > 0) return { description, tasks };
    } catch {
      // try the next shape
    }
  }
  return null;
}

/** The first message of one task's session (it runs in the task's worktree). */
export function buildBatchTaskPrompt(plan: BatchPlan, task: BatchTask, worktree: string, publish: BatchPublish = { kind: 'pull-request' }): string {
  return [
    `<batch_task id="${task.id}" branch="${task.branch}">`,
    `This is one task of a batch change: ${plan.description}`,
    `You work in the git worktree ${worktree} on the branch ${task.branch}. Other tasks of the batch run in parallel on their own branches: change only what this task needs.`,
    'Check your change as the project checks its own: run its tests (or the build or linter it has) for what you changed, and fix what fails. Then commit it.',
    batchPublishLine(publish, task),
    '</batch_task>',
    '',
    `Task: ${task.title}`,
    '',
    task.prompt,
  ].join('\n');
}
