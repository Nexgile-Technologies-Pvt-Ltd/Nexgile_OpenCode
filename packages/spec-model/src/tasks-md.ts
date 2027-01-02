/**
 * `tasks.md` — the implementation plan of a spec (Kiro-style).
 *
 * A task is a markdown checkbox line, optionally numbered, with indented
 * detail bullets and metadata lines underneath:
 *
 *   # Implementation Plan
 *
 *   - [ ] 1. Set up the project structure
 *     - Create the folders for models and services
 *     - _Requirements: 1.1, 2.3_
 *   - [ ] 2. Implement the data models
 *     - [x] 2.1 Create the User model
 *       - _Requirements: 1.2_
 *     - [ ]* 2.2 Write unit tests for the User model     (`*` = optional)
 *       - _Depends: 2.1_
 *
 * Status markers:  `[ ]` not started · `[~]` queued · `[-]` in progress · `[x]` done.
 *
 * This module parses that format, rewrites status markers in place (leaving
 * every other byte of the file alone), and derives the dependency graph and
 * the parallel waves the Tasks Conductor runs (E5-7).
 *
 * Dependencies: a task's `_Depends: 1, 2.1_` line names the tasks it waits for
 * (a parent id stands for all of its sub-tasks). When no task in the file
 * declares any dependency, the plan is read as sequential: each runnable task
 * depends on the one before it, which is what a hand-written ordered list
 * means. Pure: no filesystem access.
 */

import { saysNone } from './grammar/spec/tasks.ts';

export type SpecTaskStatus = 'not_started' | 'queued' | 'in_progress' | 'done';

const STATUS_TO_MARK: Record<SpecTaskStatus, string> = {
  not_started: ' ',
  queued: '~',
  in_progress: '-',
  done: 'x',
};

function markToStatus(mark: string): SpecTaskStatus {
  switch (mark) {
    case 'x':
    case 'X':
      return 'done';
    case '-':
      return 'in_progress';
    case '~':
      return 'queued';
    default:
      return 'not_started';
  }
}

export interface SpecTask {
  /** Task number as written (`2.1`), or a generated `t<line>` when the line has none. */
  id: string;
  /** Title text after the number. */
  title: string;
  status: SpecTaskStatus;
  /** Marked with `*` after the checkbox: skipped by "Run all Tasks" unless asked for. */
  optional: boolean;
  /** 0-based line of the checkbox in the file. */
  line: number;
  /** Indentation width (spaces; a tab counts as 2) of the checkbox line. */
  indent: number;
  /** Parent task id (nearest less-indented task, or the numeric prefix `2` of `2.1`). */
  parentId?: string;
  childIds: string[];
  /** Detail bullets / prose under the task, metadata lines excluded. */
  details: string[];
  /** Requirement ids from `_Requirements: …_`. */
  requirements: string[];
  /** Task ids from `_Depends: …_` / `_Depends on: …_`. */
  dependsOn: string[];
  /** Paths from `_Files: …_` (used by Sync Files as evidence). */
  files: string[];
}

export interface ParsedTasksMd {
  tasks: SpecTask[];
  /** Lookup by id. */
  byId: Map<string, SpecTask>;
  /** True when at least one task declares `_Depends:`. */
  hasExplicitDeps: boolean;
}

// `- [ ]` / `* [x]` / `1. [-]`, optional `*` (optional task), optional number, then the title.
const TASK_LINE_RE = /^(\s*)(?:[-*+]|\d+[.)])\s+\[([ xX~-])\](\*)?\s+(?!\s)(?:(\d+(?:\.\d+)*)\.?\s+(?!\s))?(|.*?\S)\s*$/;
const META_RE = /^\s*(?:[-*+]\s+)?(?:_\s*)?(requirements?|depends(?:\s+on)?|files?)\s*:/i;

/** A metadata line someone put in backticks: "- `_Requirements: 1.1_`". */
const CODED_META_RE = /^(\s*(?:[-*+]\s+)?)(`+)\s*(_\s*[a-z]+(?:\s+on)?\s*:[^`]*_)\s*\2\s*$/i;

/** A metadata line of a task and nothing else: "_Requirements: 1.1, 2.3_", with or without a bullet. */
const TASK_META_LINE_RE = /^(\s*)(?:[-*+]\s+)?(_\s*(?:requirements?|depends(?:\s+on)?|files?|verify|mode|item|validates?)\s*:.*_)\s*$/i;

/**
 * An agent's `tasks.md` with its metadata lines as the format has them. Two things that models do take a line away from
 * its task for every reader of the document, so the task would silently lose its requirements and what it waits for:
 * - they copy the backticks that instructions put around `_Requirements: 1.1_`, and the line is code;
 * - they write it at the margin, below the task's list instead of in it, and the line is a paragraph of nobody's. It
 *   goes under the task before it, as a bullet.
 *
 * Lines inside fenced blocks, and code inside other text, stay as written; so does a line that a task has already.
 */
export function plainTaskMetaLines(markdown: string): string {
  let inFence = false;
  /** The last task, and the one at the left of it that it stands under: a line further left than both is under neither. */
  let task: { indent: string; margin: number } | undefined;
  return markdown
    .split('\n')
    .map((written) => {
      if (/^\s*(```|~~~)/.test(written)) inFence = !inFence;
      if (inFence) return written;
      const line = written.replace(CODED_META_RE, '$1$3');
      const indent = indentWidth(/^\s*/.exec(line)![0]);
      if (TASK_LINE_RE.test(line)) {
        const own = /^\s*/.exec(line)![0];
        task = { indent: own, margin: task ? Math.min(task.margin, indent) : indent };
        return line;
      }
      if (!task || line.trim() === '' || indent > task.margin) return line;
      const meta = TASK_META_LINE_RE.exec(line);
      if (meta) return `${task.indent}  - ${meta[2]!}`;
      // a heading or a paragraph at the margin ends the list; a bullet there is still one of its lines
      if (!/^\s*[-*+]\s/.test(line)) task = undefined;
      return line;
    })
    .join('\n');
}

function indentWidth(ws: string): number {
  let w = 0;
  for (const ch of ws) w += ch === '\t' ? 2 : 1;
  return w;
}

function splitList(value: string): string[] {
  return value
    .replace(/[_`*]/g, ' ')
    .split(/[,;]|(?<!\s)\s+and\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Normalize a dependency reference: `Task 2.1` / `#2.1` / `2.1.` → `2.1`. */
function normalizeRef(ref: string): string {
  return ref.replace(/^(?:task\s+)?#?/i, '').replace(/\.$/, '').trim();
}

export function parseTasksMd(markdown: string): ParsedTasksMd {
  const lines = markdown.split(/\r?\n/);
  const tasks: SpecTask[] = [];
  const byId = new Map<string, SpecTask>();
  let hasExplicitDeps = false;
  const stack: SpecTask[] = [];
  let current: SpecTask | undefined;
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    if (/^\s*(```|~~~)/.test(raw)) {
      inFence = !inFence;
      if (current) current.details.push(raw.trim());
      continue;
    }
    if (inFence) {
      if (current) current.details.push(raw.trim());
      continue;
    }
    const m = TASK_LINE_RE.exec(raw);
    if (m) {
      const indent = indentWidth(m[1] ?? '');
      let id = m[4] ?? `t${i + 1}`;
      // A duplicate number would make the graph ambiguous: keep it unique and addressable.
      if (byId.has(id)) id = `${id}@${i + 1}`;
      const task: SpecTask = {
        id,
        title: (m[5] ?? '').trim(),
        status: markToStatus(m[2] ?? ' '),
        optional: m[3] === '*',
        line: i,
        indent,
        childIds: [],
        details: [],
        requirements: [],
        dependsOn: [],
        files: [],
      };
      while (stack.length && stack[stack.length - 1]!.indent >= indent) stack.pop();
      let parent: SpecTask | undefined = stack[stack.length - 1];
      // Flat numbering (`- [ ] 2.1` at the same indent as `- [ ] 2.`) still nests by number.
      if (!parent && m[4] && m[4].includes('.')) {
        parent = byId.get(m[4].split('.').slice(0, -1).join('.'));
      }
      if (parent) {
        task.parentId = parent.id;
        parent.childIds.push(task.id);
        // A sub-task of an optional task is optional too: Quick Spec's "- [ ]* 4. Update the
        // README" had "- [ ] 4.1 …", which "Run all Tasks" counted and ran as required
        if (parent.optional) task.optional = true;
      }
      tasks.push(task);
      byId.set(task.id, task);
      stack.push(task);
      current = task;
      continue;
    }
    if (!current) continue;
    if (raw.trim() === '') continue;
    // A heading or a non-indented paragraph ends the current task's body.
    if (/^#{1,6}\s/.test(raw) || (indentWidth(/^\s*/.exec(raw)![0]) === 0 && !/^\s*[-*+]\s/.test(raw))) {
      current = undefined;
      stack.length = 0;
      continue;
    }
    // A detail or metadata line belongs to the innermost task it is indented under, as the spec
    // grammar reads it (grammar/spec/tasks.ts): `  - _Depends: 1_` after sub-tasks 2.1 and 2.2 is
    // task 2's. Given to the last sub-task, it ran 2.1 beside task 1 (Quick Spec's plan put 2.1
    // and 3.1 in wave 1, editing the same file as 1.1). A line under no task keeps to the one before.
    const lineIndent = indentWidth(/^\s*/.exec(raw)![0]);
    while (stack.length && stack[stack.length - 1]!.indent >= lineIndent) stack.pop();
    const owner = stack[stack.length - 1] ?? current;
    const meta = META_RE.exec(raw);
    if (meta) {
      const key = meta[1]!.toLowerCase();
      const value = raw.slice(meta[0].length).trim().replace(/_$/, '').trim();
      const values = saysNone(value) ? [] : splitList(value);
      if (key.startsWith('req')) owner.requirements.push(...values);
      else if (key.startsWith('dep')) {
        hasExplicitDeps ||= values.length > 0 || saysNone(value);
        owner.dependsOn.push(...values.map(normalizeRef));
      } else owner.files.push(...values);
      continue;
    }
    owner.details.push(raw.trim().replace(/^[-*+]\s+/, ''));
  }

  return { tasks, byId, hasExplicitDeps };
}

/** Tasks with no sub-tasks: the units the Conductor runs. */
export function leafTasks(parsed: ParsedTasksMd): SpecTask[] {
  return parsed.tasks.filter((t) => t.childIds.length === 0);
}

/** Every leaf under `id` (the task itself when it is a leaf). */
export function leavesOf(parsed: ParsedTasksMd, id: string): SpecTask[] {
  const task = parsed.byId.get(id);
  if (!task) return [];
  if (task.childIds.length === 0) return [task];
  return task.childIds.flatMap((c) => leavesOf(parsed, c));
}

/** Derived status of a task: a parent is done when all its children are, in progress when any child is. */
export function effectiveStatus(parsed: ParsedTasksMd, id: string): SpecTaskStatus {
  const task = parsed.byId.get(id);
  if (!task) return 'not_started';
  if (task.childIds.length === 0) return task.status;
  const required = task.childIds.map((c) => parsed.byId.get(c)!).filter((c) => !c.optional);
  const kids = (required.length ? required : task.childIds.map((c) => parsed.byId.get(c)!)).map((c) => effectiveStatus(parsed, c.id));
  if (kids.every((s) => s === 'done')) return 'done';
  if (kids.some((s) => s === 'in_progress')) return 'in_progress';
  if (kids.some((s) => s === 'queued')) return 'queued';
  if (kids.some((s) => s === 'done')) return 'in_progress';
  return 'not_started';
}

export interface TaskProgress {
  total: number;
  done: number;
  inProgress: number;
  queued: number;
  optional: number;
}

/** Progress over runnable (leaf) tasks; optional tasks are counted separately. */
export function tasksProgress(parsed: ParsedTasksMd): TaskProgress {
  const leaves = leafTasks(parsed);
  const required = leaves.filter((t) => !t.optional);
  return {
    total: required.length,
    done: required.filter((t) => t.status === 'done').length,
    inProgress: required.filter((t) => t.status === 'in_progress').length,
    queued: required.filter((t) => t.status === 'queued').length,
    optional: leaves.length - required.length,
  };
}

/**
 * Dependencies of each leaf task, as leaf ids. Explicit `_Depends:` refs expand
 * parents to their leaves; a dependency declared on a parent applies to each of
 * its leaves. Without any explicit dependency in the file, leaves run in file
 * order (each depends on the previous one).
 */
export function leafDependencies(parsed: ParsedTasksMd): Map<string, string[]> {
  const leaves = leafTasks(parsed);
  const deps = new Map<string, string[]>();
  if (!parsed.hasExplicitDeps) {
    leaves.forEach((t, i) => deps.set(t.id, i > 0 ? [leaves[i - 1]!.id] : []));
    return deps;
  }
  for (const leaf of leaves) {
    const refs = new Set<string>();
    // Inherit dependencies declared on ancestors.
    for (let cur: SpecTask | undefined = leaf; cur; cur = cur.parentId ? parsed.byId.get(cur.parentId) : undefined) {
      for (const r of cur.dependsOn) refs.add(r);
    }
    const out = new Set<string>();
    for (const ref of refs) {
      for (const l of leavesOf(parsed, ref)) if (l.id !== leaf.id) out.add(l.id);
    }
    deps.set(leaf.id, [...out]);
  }
  return deps;
}

export interface DependencyProblem {
  taskId: string;
  message: string;
}

/** Unknown dependency refs and cycles. */
export function checkTaskDependencies(parsed: ParsedTasksMd): DependencyProblem[] {
  const problems: DependencyProblem[] = [];
  for (const t of parsed.tasks) {
    for (const ref of t.dependsOn) {
      if (!parsed.byId.has(ref)) problems.push({ taskId: t.id, message: `Task ${t.id} depends on unknown task "${ref}"` });
    }
  }
  const deps = leafDependencies(parsed);
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (id: string, path: string[]): void => {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'visiting') {
      problems.push({ taskId: id, message: `Dependency cycle: ${[...path.slice(path.indexOf(id)), id].join(' → ')}` });
      return;
    }
    state.set(id, 'visiting');
    for (const d of deps.get(id) ?? []) visit(d, [...path, id]);
    state.set(id, 'done');
  };
  for (const id of deps.keys()) visit(id, []);
  return problems;
}

/**
 * Parallel waves over `ids` (leaf ids to run): wave N holds the tasks whose
 * dependencies inside the selection all sit in earlier waves. Dependencies
 * outside the selection (already done, or not selected) are ignored. Tasks in
 * a cycle end up in a final wave, so nothing is silently dropped.
 */
export function computeWaves(parsed: ParsedTasksMd, ids?: string[]): string[][] {
  const all = leafDependencies(parsed);
  const selected = new Set(ids ?? [...all.keys()]);
  const remaining = new Set(selected);
  const placed = new Set<string>();
  const waves: string[][] = [];
  while (remaining.size) {
    const wave = [...remaining].filter((id) => (all.get(id) ?? []).every((d) => !selected.has(d) || placed.has(d)));
    if (wave.length === 0) {
      waves.push([...remaining]);
      break;
    }
    // Keep file order inside a wave.
    wave.sort((a, b) => parsed.byId.get(a)!.line - parsed.byId.get(b)!.line);
    for (const id of wave) {
      remaining.delete(id);
      placed.add(id);
    }
    waves.push(wave);
  }
  return waves;
}

/**
 * Rewrite the status markers of the given tasks, and recompute their parents'
 * markers from the children. Every other character of the file is preserved.
 */
export function setTaskStatuses(markdown: string, updates: Record<string, SpecTaskStatus>): string {
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n';
  const lines = markdown.split(/\r?\n/);
  let parsed = parseTasksMd(markdown);
  const write = (task: SpecTask, status: SpecTaskStatus) => {
    const line = lines[task.line]!;
    lines[task.line] = line.replace(/\[[ xX~-]\]/, `[${STATUS_TO_MARK[status]}]`);
  };
  for (const [id, status] of Object.entries(updates)) {
    const task = parsed.byId.get(id);
    if (task) write(task, status);
  }
  // Re-derive the markers of the updated tasks' ancestors, deepest first.
  parsed = parseTasksMd(lines.join('\n'));
  const ancestors = new Set<string>();
  for (const id of Object.keys(updates)) {
    for (let p = parsed.byId.get(id)?.parentId; p; p = parsed.byId.get(p)?.parentId) ancestors.add(p);
  }
  const parents = [...ancestors].map((id) => parsed.byId.get(id)!).sort((a, b) => b.indent - a.indent || b.line - a.line);
  for (const p of parents) {
    const status = effectiveStatus(parsed, p.id);
    if (status !== p.status) {
      write(p, status);
      p.status = status;
    }
  }
  return lines.join(eol);
}

/** Reset queued / in-progress markers to not started (after a crash or a stopped run). */
export function clearTransientStatuses(markdown: string): string {
  const parsed = parseTasksMd(markdown);
  const updates: Record<string, SpecTaskStatus> = {};
  for (const t of leafTasks(parsed)) {
    if (t.status === 'queued' || t.status === 'in_progress') updates[t.id] = 'not_started';
  }
  return Object.keys(updates).length ? setTaskStatuses(markdown, updates) : markdown;
}

/**
 * The leaf tasks a run should execute. `taskId` = one task (a parent runs all
 * its unfinished leaves); omitted = "Run all Tasks" (every unfinished leaf,
 * optional ones only when `includeOptional`).
 */
export function selectRunnableTasks(
  parsed: ParsedTasksMd,
  opts: { taskId?: string; includeOptional?: boolean } = {},
): SpecTask[] {
  const pool = opts.taskId ? leavesOf(parsed, opts.taskId) : leafTasks(parsed);
  return pool.filter((t) => t.status !== 'done' && (opts.taskId ? true : opts.includeOptional || !t.optional));
}

/** A conductor-safe node id for a task id (`2.1` → `task-2-1`). */
export function taskNodeId(taskId: string): string {
  const slug = taskId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|(?<!-)-+$/g, '');
  return `task-${slug || 'x'}`;
}

/** One-line label: `2.1 Create the User model`. */
export function taskLabel(task: SpecTask): string {
  return /^t\d+/.test(task.id) ? task.title : `${task.id} ${task.title}`;
}
