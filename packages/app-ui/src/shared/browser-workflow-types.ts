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
  /** `caused`: the page a click or Enter led to, kept only by Record test (BRW-09) */
  | { type: 'navigate'; url: string; caused?: boolean; at: number }
  | { type: 'click'; target: RecordedTarget; at: number }
  | { type: 'fill'; target: RecordedTarget; value: string; secret?: boolean; at: number }
  | { type: 'select'; target: RecordedTarget; value: string; at: number }
  | { type: 'check'; target: RecordedTarget; checked: boolean; at: number }
  | { type: 'key'; key: string; target?: RecordedTarget; at: number }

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
