/**
 * How a task line's checkbox and its work item's status follow each other (SPC-10 step 5). Pure; sync.ts applies it.
 *
 * | Checkbox | Status set from the document | Statuses that keep this checkbox |
 * |---|---|---|
 * | `[ ]` | `ready` when it was `in_progress`, `in_review` or `done`; else unchanged | `backlog`, `ready`, `blocked` |
 * | `[~]` (written by the Conductor) | unchanged | any (transient) |
 * | `[-]` | `in_progress` | `in_progress`, `in_review` |
 * | `[x]` / `[X]` | `done` | `done` |
 *
 * A checkbox changed in the document sets the status by the second column; a status changed on the record rewrites
 * the checkbox only when the status does not keep the one there (the third column), so the two never loop: the mark a
 * status writes is always one that status keeps, and the status a mark sets always keeps that mark.
 */
import type { WorkItemStatus } from '@nexgile/platform-client'
import type { TaskStateChar } from '@nexgile/spec-editor'

/** The status a checkbox the document changed to sets, or null when the item keeps the status it has. */
export function statusFromMark(mark: TaskStateChar, current: WorkItemStatus): WorkItemStatus | null {
  if (current === 'canceled') return null
  if (keepsMark(current, mark)) return null
  switch (mark) {
    case ' ':
      return 'ready'
    case '-':
      return 'in_progress'
    case 'x':
    case 'X':
      return 'done'
    default:
      return null
  }
}

/** Whether an item of this status leaves this checkbox as it is (a canceled item has no line, so it keeps any). */
export function keepsMark(status: WorkItemStatus, mark: TaskStateChar): boolean {
  if (mark === '~' || status === 'canceled') return true
  switch (status) {
    case 'backlog':
    case 'ready':
    case 'blocked':
      return mark === ' '
    case 'in_progress':
    case 'in_review':
      return mark === '-'
    case 'done':
      return mark === 'x' || mark === 'X'
  }
}

/** The checkbox a status writes on its line (`[ ]`, `[-]` or `[x]`). */
export function markForStatus(status: WorkItemStatus): TaskStateChar {
  if (status === 'in_progress' || status === 'in_review') return '-'
  if (status === 'done') return 'x'
  return ' '
}

/** The status a new item made from a line starts with: what its checkbox says (`[ ]` and `[~]` are Ready). */
export function initialStatusOf(mark: TaskStateChar): Exclude<WorkItemStatus, 'canceled'> {
  if (mark === '-') return 'in_progress'
  if (mark === 'x' || mark === 'X') return 'done'
  return 'ready'
}
