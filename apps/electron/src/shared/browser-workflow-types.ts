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
  | { type: 'navigate'; url: string; at: number }
  | { type: 'click'; target: RecordedTarget; at: number }
  | { type: 'fill'; target: RecordedTarget; value: string; secret?: boolean; at: number }
  | { type: 'select'; target: RecordedTarget; value: string; at: number }
  | { type: 'check'; target: RecordedTarget; checked: boolean; at: number }
  | { type: 'key'; key: string; target?: RecordedTarget; at: number }

export interface WorkflowRecordingStatus {
  recording: boolean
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

export interface SaveWorkflowResult {
  /** The skill's folder name; mention it in chat as [skill:<slug>] */
  slug: string
  name: string
  /** SKILL.md on disk */
  path: string
}
