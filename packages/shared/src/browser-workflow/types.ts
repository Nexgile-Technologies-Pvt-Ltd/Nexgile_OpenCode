/**
 * Workflow recording in the browser (issue #76, CW-55): the user does a task once in the built-in
 * browser while it records, then saves the steps as a skill the agent can repeat.
 *
 * No imports, so the e2e tests can use these types too.
 */

/** The element a step acted on, as the user would describe it */
export interface RecordedTarget {
  /** button, link, text box, checkbox, list, ... */
  role: string
  /** Its visible label (text, aria-label, label, placeholder, ...); may be empty */
  name: string
  /** A CSS selector that found it while recording (a hint; pages change) */
  selector?: string
}

export type RecordedStep =
  /**
   * `caused`: the page a click or Enter led to, kept only by Record test (BRW-09).
   * `withheld`: the parameters whose values were left out of the address, because they hold a password, code or token.
   */
  | { type: 'navigate'; url: string; caused?: boolean; withheld?: string[]; at: number }
  | { type: 'click'; target: RecordedTarget; at: number }
  | { type: 'fill'; target: RecordedTarget; value: string; secret?: boolean; at: number }
  | { type: 'select'; target: RecordedTarget; value: string; at: number }
  | { type: 'check'; target: RecordedTarget; checked: boolean; at: number }
  | { type: 'key'; key: string; target?: RecordedTarget; at: number }
  /**
   * The answer to a question the page asked (#1257): OK or Cancel of `alert`, `confirm` and `prompt`
   * (`value`: the text given to a prompt), Leave or Stay of "Leave this page?". It follows the step
   * that made the page ask. Without it a rerun answers "no", whatever the person pressed.
   */
  | { type: 'dialog'; kind: RecordedDialogKind; accept: boolean; value?: string; at: number }

/** The questions a page can ask that hold it until somebody answers. */
export type RecordedDialogKind = 'alert' | 'confirm' | 'prompt' | 'beforeunload'

export const RECORDED_DIALOG_KINDS: readonly RecordedDialogKind[] = ['alert', 'confirm', 'prompt', 'beforeunload']

/**
 * The event a tab gives its recorder when a page's question was answered: `(event, { kind, accept, text })`.
 * The desktop sends it from the panel's card, the cloud from the browser's own report of the answer.
 */
export const PAGE_DIALOG_ANSWERED_EVENT = 'page-dialog-answered'

/** What a recording is for: a workflow saved as a skill, or a test saved as a journey (BRW-09) */
export type RecordingMode = 'workflow' | 'test'

export interface WorkflowRecordingStatus {
  recording: boolean
  /** Record workflow or Record test; missing means workflow */
  mode?: RecordingMode
  /** The browser tab being recorded */
  instanceId: string | null
  steps: RecordedStep[]
}

export interface SaveWorkflowRequest {
  name: string
  /** What the workflow is for, in the user's words */
  description?: string
  steps: RecordedStep[]
}

export interface SaveJourneyTestRequest {
  /** The chat whose folder the test goes in */
  sessionId: string
  name: string
  steps: RecordedStep[]
}

export interface SaveJourneyTestResult {
  /** The file on disk */
  path: string
  /** The file relative to the chat's folder, with `/` (what run_journeys takes) */
  relative: string
  /** The `E2E_` variables the test reads */
  variables: string[]
  stepCount: number
}

export interface SaveWorkflowResult {
  /** The skill's folder name; mention it in chat as [skill:<slug>] */
  slug: string
  name: string
  /** SKILL.md on disk */
  path: string
}
