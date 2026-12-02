/**
 * Traceability of a spec (SPC-08 step 7): for each acceptance criterion of `requirements.md` or `bugfix.md` (from
 * `specCriteria`), the tasks of `tasks.md` whose `_Requirements:_` name it, with their state. A criterion no task
 * names is uncovered: exactly the criteria `lintSpec` reports as `SPEC104` (a bugfix's current behaviour, `C1`, is
 * not one to cover). `runSpecChecks` gives it with the findings, so the Checks tab, the checks routes and the
 * traceability route read one answer. SPC-10's work items join each task when they exist. Pure and browser-safe.
 */
import { specCriteria, specOwnCriterionId } from './grammar/spec/criteria.ts';
import type { SpecDocument, SpecTaskState } from './grammar/spec/schema.ts';
import { specIdList } from './grammar/spec/tasks.ts';

/** A task that names a criterion. */
export interface SpecTraceTask {
  /** As written: `1`, `1.2`. */
  id: string;
  title: string;
  state: SpecTaskState;
  /** Its line in `tasks.md`. */
  line: number;
}

export interface SpecTraceCriterion {
  /** `2.3`, or a bugfix's `E1`. */
  id: string;
  file: 'requirements' | 'bugfix';
  line: number;
  /** The tasks that name it, in the order of `tasks.md`; none: uncovered (`SPEC104`). */
  tasks: SpecTraceTask[];
}

export interface SpecTraceability {
  /** The criteria to cover, in document order. */
  criteria: SpecTraceCriterion[];
  /** Criteria at least one task names. */
  covered: number;
  /** The tasks of `tasks.md` (0: no tasks yet, so nothing is reported as uncovered). */
  tasks: number;
}

/**
 * The criteria of `doc` and the tasks that name them, or null when the spec has no `requirements.md` or `bugfix.md`
 * (a design-first spec before its requirements).
 */
export function traceSpec(doc: SpecDocument): SpecTraceability | null {
  if (!doc.requirements && !doc.bugfix) return null;
  const tasks = doc.tasks?.tasks ?? [];
  const byCriterion = new Map<string, SpecTraceTask[]>();
  for (const task of tasks) {
    const named = new Set<string>();
    for (const meta of task.metaLines) {
      if (!meta.key.toLowerCase().startsWith('requirement')) continue;
      for (const entry of specIdList(meta.value)) named.add(specOwnCriterionId(doc, entry));
    }
    for (const id of named) {
      let list = byCriterion.get(id);
      if (!list) byCriterion.set(id, (list = []));
      list.push({ id: task.id, title: task.title, state: task.state, line: task.line });
    }
  }
  const criteria: SpecTraceCriterion[] = [];
  let covered = 0;
  for (const { criterion, file } of specCriteria(doc)) {
    if (criterion.kind === 'current') continue;
    const naming = byCriterion.get(criterion.id) ?? [];
    if (naming.length) covered++;
    criteria.push({ id: criterion.id, file, line: criterion.line, tasks: naming });
  }
  return { criteria, covered, tasks: tasks.length };
}
