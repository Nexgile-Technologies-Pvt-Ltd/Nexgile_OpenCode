/**
 * Turn a spec's `tasks.md` into a Tasks Conductor graph (E5-7, KR-74/KR-75).
 *
 * Each runnable (leaf) task becomes a `session` node; `_Depends:` (or file
 * order, see tasks-md.ts) becomes `depends_on`, so the Conductor runs
 * independent tasks in parallel waves bounded by `max_parallel`. The node
 * prompt carries the task, its details and the spec documents to read. Pure.
 */
import { posix, win32 } from 'path';
import type { TaskSpec, TaskNode } from '../tasks/schema.ts';
import {
  computeWaves,
  leafDependencies,
  leafTasks,
  selectRunnableTasks,
  taskLabel,
  taskNodeId,
  type ParsedTasksMd,
  type SpecTask,
} from '@nexgile/spec-model/tasks-md';

export interface SpecRunPlanInput {
  /** Spec folder name (`sign-in`). */
  specName: string;
  /** Spec folder, absolute (`<project>/.nexgile/specs/sign-in`). */
  specDir: string;
  /** Project root: the children's working directory. */
  projectRoot: string;
  parsed: ParsedTasksMd;
  /** Run one task (a parent runs its unfinished sub-tasks); omitted = "Run all Tasks". */
  taskId?: string;
  includeOptional?: boolean;
  maxParallel?: number;
  /** First document of the spec (requirements.md or bugfix.md). */
  firstDocFile?: string;
  permissionMode?: 'safe' | 'ask' | 'allow-all';
  model?: string;
  llmConnection?: string;
}

export interface SpecRunPlan {
  spec: TaskSpec;
  /** Node id → task id. */
  nodeToTask: Record<string, string>;
  /** Waves of task ids, for display. */
  waves: string[][];
}

/** Conductor task slug of a spec (`spec-sign-in`). */
export function specRunSlug(specName: string): string {
  const s = specName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|(?<!-)-+$/g, '');
  return `spec-${s || 'x'}`.slice(0, 64).replace(/(?<!-)-+$/, '');
}

/** A Windows path (`C:\…`, `C:/…` or `\\server\…`), whatever platform builds the prompt. */
function isWindowsPath(path: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith('\\\\');
}

/**
 * How a prompt names a spec document: relative to the project root (the task session's working
 * directory) with `/` separators, e.g. `.nexgile/specs/sign-in/tasks.md`. A spec outside the
 * project keeps its absolute path, with `/` separators on Windows too.
 *
 * Never a raw Windows path: chat bubbles render prompts as Markdown, where `\.` is an escape,
 * so `C:\p\.nexgile\specs` was shown (and copied) as `C:\p.nexgile\specs` (QA 2026-11-10).
 */
export function specDocPath(projectRoot: string, specDir: string, file: string): string {
  const p = isWindowsPath(projectRoot) || isWindowsPath(specDir) ? win32 : posix;
  const full = p.join(specDir, file);
  const rel = p.relative(projectRoot, full);
  if (rel && !rel.startsWith('..') && !p.isAbsolute(rel)) return rel.split(p.sep).join('/');
  return p === win32 ? full.split('\\').join('/') : full;
}

function nodePrompt(input: SpecRunPlanInput, task: SpecTask): string {
  const first = input.firstDocFile ?? 'requirements.md';
  const doc = (file: string) => `\`${specDocPath(input.projectRoot, input.specDir, file)}\``;
  const relative = !specDocPath(input.projectRoot, input.specDir, 'tasks.md').startsWith('/') && !isWindowsPath(specDocPath(input.projectRoot, input.specDir, 'tasks.md'));
  const lines = [
    `Implement task ${taskLabel(task)} of the spec "${input.specName}".`,
    '',
    `Spec documents (read them before you start): ${doc(first)}, ${doc('design.md')} and ${doc('tasks.md')}${relative ? ' (relative to your working directory, the project root)' : ''}.`,
  ];
  if (task.details.length) lines.push('', 'Task details:', ...task.details.map((d) => `- ${d}`));
  if (task.requirements.length) lines.push('', `Acceptance criteria it covers: ${task.requirements.join(', ')} in ${doc(first)}.`);
  if (task.files.length) lines.push('', `Files: ${task.files.join(', ')}`);
  lines.push(
    '',
    'Only do this task: other tasks run in parallel sessions, so do not implement them and do not edit tasks.md (its status is updated for you).',
    // Permanent deletion asks in every permission mode, so one `rm -rf "$tmp"` stopped a run until somebody looked
    'Nobody may be watching this run. Deleting a file asks a person and the run waits for the answer, so do not delete the temporary files you make: put them in the system\'s temp folder and leave them there.',
    'Write or update tests for what you change and run them. Finish with a short summary of what you changed and how you verified it.',
  );
  return lines.join('\n');
}

/** Why a run has no task: a new spec's tasks.md, an unknown task and a list with optional tasks left are not "done". */
function nothingToRun(input: SpecRunPlanInput): string {
  if (input.taskId) {
    return input.parsed.byId.has(input.taskId) ? `Task ${input.taskId} is already done.` : `tasks.md has no task ${input.taskId}.`;
  }
  if (leafTasks(input.parsed).length === 0) return 'tasks.md has no tasks yet.';
  if (selectRunnableTasks(input.parsed, { includeOptional: true }).length > 0) return 'Only optional tasks in tasks.md are left.';
  return 'Every task in tasks.md is already done.';
}

/** Build the Conductor graph. Throws when nothing is left to run. */
export function buildSpecRunPlan(input: SpecRunPlanInput): SpecRunPlan {
  const tasks = selectRunnableTasks(input.parsed, { taskId: input.taskId, includeOptional: input.includeOptional });
  if (tasks.length === 0) {
    throw new Error(nothingToRun(input));
  }
  const selected = new Set(tasks.map((t) => t.id));
  const deps = leafDependencies(input.parsed);
  const waves = computeWaves(input.parsed, [...selected]);
  // Inside a cycle the dependency can never be met: drop the edges of the final (cyclic) wave.
  const cyclic = new Set<string>();
  if (waves.length) {
    const last = waves[waves.length - 1]!;
    const lastDeps = last.flatMap((id) => deps.get(id) ?? []);
    if (lastDeps.some((d) => last.includes(d))) for (const id of last) cyclic.add(id);
  }
  const nodeToTask: Record<string, string> = {};
  const nodes: TaskNode[] = tasks.map((task) => {
    const id = taskNodeId(task.id);
    nodeToTask[id] = task.id;
    const dependsOn = cyclic.has(task.id)
      ? []
      : (deps.get(task.id) ?? []).filter((d) => selected.has(d)).map(taskNodeId);
    return {
      id,
      title: taskLabel(task).slice(0, 120),
      kind: 'session',
      prompt: nodePrompt(input, task),
      ...(dependsOn.length ? { depends_on: dependsOn } : {}),
    } as TaskNode;
  });
  const title = input.taskId ? `${input.specName}: task ${input.taskId}` : `${input.specName}: all tasks`;
  const doc = (file: string) => specDocPath(input.projectRoot, input.specDir, file);
  const spec: TaskSpec = {
    id: specRunSlug(input.specName),
    title,
    goal: `Implement ${input.taskId ? `task ${input.taskId}` : 'the tasks'} of the spec "${input.specName}" (\`${doc('tasks.md')}\`).`,
    acceptance_criteria: `Every task run here is implemented as described in \`${doc('tasks.md')}\`, meets the acceptance criteria it references in \`${doc(input.firstDocFile ?? 'requirements.md')}\`, follows \`${doc('design.md')}\`, and its tests pass.`,
    cwd: input.projectRoot,
    runner: 'conduct',
    max_parallel: Math.max(1, Math.min(input.maxParallel ?? 3, 8)),
    max_iterations: 1,
    defaults: {
      permissionMode: input.permissionMode ?? 'allow-all',
      ...(input.model ? { model: input.model } : {}),
      ...(input.llmConnection ? { llmConnection: input.llmConnection } : {}),
    },
    nodes,
  } as TaskSpec;
  return { spec, nodeToTask, waves };
}
