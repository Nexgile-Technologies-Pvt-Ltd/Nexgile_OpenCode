/** The words of requests between projects (SGN-5) that a work item's page needs too: states, sides, warnings and keys. */

/** `sent` and `accepted` are open: the asking item waits. */
export const PROJECT_REQUEST_STATES = ['sent', 'accepted', 'refused', 'done', 'withdrawn'] as const
export type ProjectRequestState = (typeof PROJECT_REQUEST_STATES)[number]

/** A request's key: the asking project's key, `-R` and its number (`NEX-R4`), as `_Request:_` lines of `tasks.md` name it. */
export const PROJECT_REQUEST_KEY_PATTERN = /^[A-Z][A-Z0-9]{1,5}-R[1-9][0-9]{0,8}$/
export function projectRequestKey(projectKey: string, number: number): string {
  return `${projectKey}-R${number}`
}

/** The side of a request the caller stands on. */
export const PROJECT_REQUEST_SIDES = ['asked', 'received'] as const
export type ProjectRequestSide = (typeof PROJECT_REQUEST_SIDES)[number]

/**
 * What somebody should look at now. `late`: the promised date is after the one it is needed by; `unanswered`: no answer
 * after five working days; `item_canceled`: the item that answers was canceled or deleted; `asking_canceled`: the item it
 * was sent for was; `project_gone`: the other project is archived or deleted.
 */
export const PROJECT_REQUEST_WARNINGS = ['late', 'unanswered', 'item_canceled', 'asking_canceled', 'project_gone'] as const
export type ProjectRequestWarning = (typeof PROJECT_REQUEST_WARNINGS)[number]
