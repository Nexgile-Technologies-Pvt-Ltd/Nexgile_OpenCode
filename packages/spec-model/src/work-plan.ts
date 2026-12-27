/**
 * The levels of a spec's plan (docs/specs/work-items.md, "Epic, story and task"): the spec is the epic, each of its
 * requirements a story, and each step of `tasks.md` that has no steps under it a task. Nobody writes them down a second
 * time: they are read from the documents each time, so the plan never says something else than the spec.
 *
 * A task belongs to the story of the first requirement it names, or of the first that a step above it names. One that
 * names none, or one that is not in the document, stands under the epic itself (`others`). A step with steps under it is
 * a heading of the plan and no task: its tasks name it (`under`). Pure and browser-safe.
 */
import { requirementIdOf } from './scope.ts';

export interface PlanStep {
  id: string;
  parentId: string | null;
  /** What its `_Requirements:_` lines name. */
  requirements: readonly string[];
}

export interface PlanRequirement {
  /** `3`, `REQ-CHK-003`; `E2` in a bug report. */
  id: string;
}

export interface PlanTask<S> {
  step: S;
  /** The step above it, whose heading it stands under; null for a step of the first level. */
  under: S | null;
}

export interface PlanStory<R, S> {
  requirement: R;
  tasks: Array<PlanTask<S>>;
}

export interface WorkPlan<R, S> {
  /** In the order of the requirements document, also those without a task. */
  stories: Array<PlanStory<R, S>>;
  /** The tasks that are for no requirement of the document, in the order of the plan. */
  others: Array<PlanTask<S>>;
}

/** The requirement of this spec that a reference names (`2`, `2.3`, `cart:2.3` in the spec `cart`), or null. */
function requirementNamed(ref: string, prefix: string, known: ReadonlySet<string>): string | null {
  const own = ref.startsWith(prefix) ? ref.slice(prefix.length) : ref;
  if (known.has(own)) return own;
  const id = requirementIdOf(own);
  return known.has(id) ? id : null;
}

export function workPlanOf<R extends PlanRequirement, S extends PlanStep>(requirements: readonly R[], steps: readonly S[], specName: string): WorkPlan<R, S> {
  const stories = new Map<string, PlanStory<R, S>>(requirements.map((requirement) => [requirement.id, { requirement, tasks: [] }]));
  const known = new Set(stories.keys());
  const byId = new Map(steps.map((step) => [step.id, step]));
  const above = new Set(steps.flatMap((step) => step.parentId ?? []));
  const others: Array<PlanTask<S>> = [];
  const prefix = `${specName}:`;
  for (const step of steps) {
    if (above.has(step.id)) continue;
    let story: string | null = null;
    // a step is in the list after the one it is under, so this ends
    for (let at: S | undefined = step; at && story === null; at = at.parentId === null ? undefined : byId.get(at.parentId)) {
      for (const ref of at.requirements) if ((story = requirementNamed(ref, prefix, known)) !== null) break;
    }
    const task = { step, under: (step.parentId !== null && byId.get(step.parentId)) || null };
    if (story === null) others.push(task);
    else stories.get(story)!.tasks.push(task);
  }
  return { stories: [...stories.values()], others };
}

export type PlanProgress = 'todo' | 'doing' | 'done';

/** Where a story or an epic stands, by the work items of its tasks: `done` once all of them are, canceled ones left out. */
export function progressOf(statuses: readonly string[]): { state: PlanProgress; done: number; of: number } {
  const counted = statuses.filter((status) => status !== 'canceled');
  const done = counted.filter((status) => status === 'done').length;
  const begun = done > 0 || counted.some((status) => status === 'in_progress' || status === 'in_review');
  return { state: counted.length > 0 && done === counted.length ? 'done' : begun ? 'doing' : 'todo', done, of: counted.length };
}
