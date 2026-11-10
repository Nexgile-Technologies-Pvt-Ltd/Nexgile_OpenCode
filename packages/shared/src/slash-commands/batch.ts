/**
 * `/batch <description>` (MSH-09): plan a large change as independent tasks. After the user
 * approves the plan, each task runs in its own session in its own git worktree, and the agent
 * publishes its work as a draft pull request.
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

export interface BatchPlan {
  description: string;
  tasks: BatchTask[];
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
export function buildBatchTaskPrompt(plan: BatchPlan, task: BatchTask, worktree: string): string {
  return [
    `<batch_task id="${task.id}" branch="${task.branch}">`,
    `This is one task of a batch change: ${plan.description}`,
    `You work in the git worktree ${worktree} on the branch ${task.branch}. Other tasks of the batch run in parallel on their own branches: change only what this task needs.`,
    'When the work is done and checked, commit it, push the branch, and open a draft pull request (for example with `gh pr create --draft`) whose title is the task title. Report the pull request link.',
    '</batch_task>',
    '',
    `Task: ${task.title}`,
    '',
    task.prompt,
  ].join('\n');
}
