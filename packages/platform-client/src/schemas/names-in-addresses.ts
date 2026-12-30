/**
 * What an address of the Specs area, or a line of the inbox, names: lists and patterns apart from the schemas that use them. The bell is on
 * every page and needs these alone. Beside a schema, each would bring the schemas of its whole area there (`api-routes.test.ts` of the web app).
 */
import type { WorkItemStatus } from './specs-work-items.ts'

/** QAL: of the work items that nobody has, those that somebody could take now. */
export const UNTAKEN_ITEM_STATUSES = ['backlog', 'ready'] as const satisfies readonly WorkItemStatus[]

/** The numbers of the project home with a list of their own. */
export const PROJECT_STAGE_LISTS = ['requirements', 'designs', 'tests'] as const
export type ProjectStageList = (typeof PROJECT_STAGE_LISTS)[number]

/** SHL-3: work that is late when its last day is over, beside what is blocked: that waits for something else. */
export const LATE_ITEM_STATUSES = ['backlog', 'ready', 'in_progress', 'in_review'] as const satisfies readonly WorkItemStatus[]

/** In the order of their weight, the heaviest first; the list "Waits for you" of the home has the same order. */
export const PAGE_ALERT_KINDS = ['difference', 'contradiction', 'flags', 'value_elsewhere', 'untested', 'source_changed', 'summary_behind', 'design_behind', 'work_behind', 'ready'] as const
export type PageAlertKind = (typeof PAGE_ALERT_KINDS)[number]

/** The keys people read: `FB-12`, `THM-3`. */
export const FEEDBACK_KEY_PATTERN = /^FB-[1-9][0-9]{0,8}$/
export const THEME_KEY_PATTERN = /^THM-[1-9][0-9]{0,8}$/

/** The spec name rule (`@nexgile/spec-model/project-docs` `PROJECT_DOC_NAME_PATTERN`; a test keeps them equal). */
export const PROJECT_DOC_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/

/** A block's name (`@nexgile/spec-model/design-blocks` `DESIGN_BLOCK_NAME_PATTERN`; a test keeps them equal). */
export const DESIGN_BLOCK_NAME_PATTERN = /^\p{L}[\p{L}\p{N}_.-]{0,63}$/u

/** Why an automation is paused: its run-as person lost access or was deleted, or five refusals in a row. */
export const AUTOMATION_PAUSED_REASONS = ['run_as_no_access', 'run_as_left', 'failing'] as const
export type AutomationPausedReason = (typeof AUTOMATION_PAUSED_REASONS)[number]
