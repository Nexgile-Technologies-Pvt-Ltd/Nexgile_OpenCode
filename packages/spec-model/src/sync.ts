/**
 * "Sync Files" (E5-6, KR-72/KR-76): mark the tasks of `tasks.md` that are
 * already implemented as complete.
 *
 * A read-only agent turn checks every unfinished task against the project's
 * code and answers with a JSON verdict; the app (not the agent) then rewrites
 * the checkboxes, so the file's text is never reformatted. Parents whose
 * required sub-tasks are all done are rolled up to done as well. Pure.
 */
import { effectiveStatus, leafTasks, parseTasksMd, setTaskStatuses, taskLabel, type ParsedTasksMd, type SpecTaskStatus } from './tasks-md.ts';

export interface SyncFilesVerdict {
  /** Task ids the agent found fully implemented. */
  done: string[];
  /** Task ids it found partly implemented (left unchecked). */
  partial: string[];
  /** Per-task evidence or reason. */
  notes: Record<string, string>;
}

export function buildSyncFilesPrompt(opts: { specName: string; specDir: string; parsed: ParsedTasksMd; firstDocFile?: string }): string | null {
  const open = leafTasks(opts.parsed).filter((t) => t.status !== 'done');
  if (open.length === 0) return null;
  const list = open.map((t) => {
    const extra = [...t.details.slice(0, 6).map((d) => `    - ${d}`), ...(t.files.length ? [`    - Files: ${t.files.join(', ')}`] : [])];
    return [`- ${t.id}: ${taskLabel(t)}`, ...extra].join('\n');
  });
  return [
    `Sync the task list of the spec "${opts.specName}" with the code.`,
    '',
    `Read ${opts.specDir}/${opts.firstDocFile ?? 'requirements.md'} and ${opts.specDir}/design.md for context, then check the project's code for each unfinished task below and decide whether it is already fully implemented (code present and wired in; tests too when the task asks for them).`,
    'Only read files: do not change any file, and do not edit tasks.md yourself.',
    '',
    'Unfinished tasks:',
    ...list,
    '',
    'Answer with one fenced JSON block, and nothing after it, in exactly this shape:',
    '```json',
    '{"done": ["<task id>", ...], "partial": ["<task id>", ...], "notes": {"<task id>": "<file and evidence, or what is missing>"}}',
    '```',
    'List a task under "done" only when you found the implementation. When unsure, leave it out.',
  ].join('\n');
}

/**
 * Read an "implemented" verdict: the last fenced JSON block (or, without one, a bare object naming `done`) of the shape
 * `{"done": [...], "partial": [...], "notes": {...}}`. Ids `isKnownId` rejects are dropped, a trailing full stop is
 * trimmed, an id in both lists counts as done, and duplicates count once. Returns null when no verdict is found.
 * Sync Files (the task ids of tasks.md), SAG-08's Check against code (work item keys) and SAG-06 read it.
 */
export function parseImplementedVerdict(text: string, isKnownId: (id: string) => boolean): SyncFilesVerdict | null {
  const blocks = [...text.matchAll(/```(?:json)?\s*\n?([\s\S]*?)```/gi)].map((m) => m[1]!);
  if (blocks.length === 0) {
    const bare = /\{[\s\S]*"done"[\s\S]*\}/.exec(text);
    if (bare) blocks.push(bare[0]);
  }
  for (const block of blocks.reverse()) {
    let raw: unknown;
    try {
      raw = JSON.parse(block.trim());
    } catch {
      continue;
    }
    if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { done?: unknown }).done)) continue;
    const r = raw as { done: unknown[]; partial?: unknown; notes?: unknown };
    const known = (ids: unknown): string[] =>
      Array.isArray(ids) ? [...new Set(ids.map((x) => String(x).trim().replace(/\.$/, '')).filter((id) => isKnownId(id)))] : [];
    const notes: Record<string, string> = {};
    if (r.notes && typeof r.notes === 'object') {
      for (const [k, v] of Object.entries(r.notes as Record<string, unknown>)) {
        if (isKnownId(k) && typeof v === 'string') notes[k] = v;
      }
    }
    const done = known(r.done);
    return { done, partial: known(r.partial).filter((id) => !done.includes(id)), notes };
  }
  return null;
}

/** Read the agent's verdict. Unknown ids are dropped; returns null when no JSON verdict is found. */
export function parseSyncFilesReply(text: string, parsed: ParsedTasksMd): SyncFilesVerdict | null {
  return parseImplementedVerdict(text, (id) => parsed.byId.has(id));
}

export interface SyncFilesResult {
  markdown: string;
  /** Task ids newly marked done (leaves and rolled-up parents). */
  marked: string[];
}

/**
 * Mark `doneIds` (a parent id marks all its leaves) as done and roll parents
 * up. Already-done tasks are left alone, so a sync never un-checks anything.
 */
export function applySyncFiles(markdown: string, doneIds: string[]): SyncFilesResult {
  const before = parseTasksMd(markdown);
  const updates: Record<string, SpecTaskStatus> = {};
  for (const id of doneIds) {
    const t = before.byId.get(id);
    if (!t) continue;
    const ids = t.childIds.length ? leafTasks(before).filter((l) => isUnder(before, l.id, id)).map((l) => l.id) : [id];
    for (const leaf of ids) if (before.byId.get(leaf)!.status !== 'done') updates[leaf] = 'done';
  }
  // Roll up parents whose required children are already done, even with no new leaf.
  for (const t of before.tasks) {
    if (t.childIds.length && t.status !== 'done' && effectiveStatus(before, t.id) === 'done') updates[t.id] = 'done';
  }
  const md = Object.keys(updates).length ? setTaskStatuses(markdown, updates) : markdown;
  const after = parseTasksMd(md);
  const marked = after.tasks.filter((t) => t.status === 'done' && before.byId.get(t.id)?.status !== 'done').map((t) => t.id);
  return { markdown: md, marked };
}

function isUnder(parsed: ParsedTasksMd, id: string, ancestor: string): boolean {
  for (let cur = parsed.byId.get(id)?.parentId; cur; cur = parsed.byId.get(cur)?.parentId) if (cur === ancestor) return true;
  return false;
}
