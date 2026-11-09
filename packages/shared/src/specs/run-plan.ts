/**
 * Turn a spec's `tasks.md` into a Tasks Conductor graph (E5-7, KR-74/KR-75).
 *
 * Each runnable (leaf) task becomes a `session` node; `_Depends:` (or file
 * order, see tasks-md.ts) becomes `depends_on`, so the Conductor runs
 * independent tasks in parallel waves bounded by `max_parallel`. The node
 * prompt carries the task, its details and the spec documents to read. Pure.
 */
import type { TaskSpec, TaskNode } from '../tasks/schema.ts';
import {
  computeWaves,
  leafDependencies,
  selectRunnableTasks,
  taskLabel,
  taskNodeId,
  type ParsedTasksMd,
  type SpecTask,
} from './tasks-md.ts';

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
    .replace(/^-+|-+$/g, '');
  return `spec-${s || 'x'}`.slice(0, 64).replace(/-+$/, '');
}

function nodePrompt(input: SpecRunPlanInput, task: SpecTask): string {
  const first = input.firstDocFile ?? 'requirements.md';
  const lines = [
    `Implement task ${taskLabel(task)} of the spec "${input.specName}".`,
    '',
    `Spec documents (read them before you start): ${input.specDir}/${first}, ${input.specDir}/design.md and ${input.specDir}/tasks.md.`,
  ];
  if (task.details.length) lines.push('', 'Task details:', ...task.details.map((d) => `- ${d}`));
  if (task.requirements.length) lines.push('', `Acceptance criteria it covers: ${task.requirements.join(', ')} in ${first}.`);
  if (task.files.length) lines.push('', `Files: ${task.files.join(', ')}`);
  lines.push(
    '',
    'Only do this task: other tasks run in parallel sessions, so do not implement them and do not edit tasks.md (its status is updated for you).',
    'Write or update tests for what you change and run them. Finish with a short summary of what you changed and how you verified it.',
  );
  return lines.join('\n');
}

/** Build the Conductor graph. Throws when nothing is left to run. */
export function buildSpecRunPlan(input: SpecRunPlanInput): SpecRunPlan {
  const tasks = selectRunnableTasks(input.parsed, { taskId: input.taskId, includeOptional: input.includeOptional });
  if (tasks.length === 0) {
    throw new Error(input.taskId ? `Task ${input.taskId} is already done.` : 'Every task in tasks.md is already done.');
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
  const spec: TaskSpec = {
    id: specRunSlug(input.specName),
    title,
    goal: `Implement ${input.taskId ? `task ${input.taskId}` : 'the tasks'} of the spec "${input.specName}" (${input.specDir}/tasks.md).`,
    acceptance_criteria: `Every task run here is implemented as described in ${input.specDir}/tasks.md, meets the acceptance criteria it references in ${input.specDir}/${input.firstDocFile ?? 'requirements.md'}, follows ${input.specDir}/design.md, and its tests pass.`,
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
