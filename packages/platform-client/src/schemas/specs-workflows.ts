/**
 * GRN-1.1: the progress of a guided workflow of the Specs agent in a project (GRN-1's Get started), kept per project
 * and workflow (`spec_workflow_runs`, migration 0120) so that a later chat resumes it. The Ask the agent chat reads and
 * saves it with the Specs tools `get_workflow_state` and `set_workflow_state` (`mcp-tools.ts`). Imported as
 * `@nexgile/platform-client/schemas/specs-workflows` until GRN-1.3's progress strip needs it in the main entry. The
 * state holds step names, the features' names and the names of what was made for them, never a document's text; a
 * save replaces it whole.
 */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'

/** The guided workflows (GRN-1). */
export const SPEC_AGENT_WORKFLOWS = ['get_started'] as const
export type SpecAgentWorkflow = (typeof SPEC_AGENT_WORKFLOWS)[number]
export const SpecAgentWorkflowSchema = z.enum(SPEC_AGENT_WORKFLOWS)

/**
 * Get started's steps, in order (GRN-1): read the knowledge base, interview for the product documents, choose the
 * features, then per feature its requirements, design and work items; `done` once every chosen feature is done.
 */
export const GET_STARTED_STEPS = ['knowledge', 'product', 'features', 'requirements', 'design', 'work_items', 'done'] as const
export type GetStartedStep = (typeof GET_STARTED_STEPS)[number]
/** How far one chosen feature got. */
export const GET_STARTED_FEATURE_STEPS = ['requirements', 'design', 'work_items', 'done'] as const
export type GetStartedFeatureStep = (typeof GET_STARTED_FEATURE_STEPS)[number]

export const WORKFLOW_STATE_LIMITS = {
  /** Features of one run. */
  features: 50,
  /** A feature's name, a spec's slug or a feature document's name. */
  nameChars: 200,
  /** The note left for the next chat. */
  noteChars: 2000,
  /** The whole state as JSON, in UTF-8 bytes (the table checks it too). */
  bytes: 16_384,
} as const

const CONTROL = /[\u0000-\u001f\u007f]/
const CONTROL_BUT_BREAKS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
const OneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !CONTROL.test(v), { message: 'must not contain control characters' })

export const GetStartedFeature = z.strictObject({
  name: OneLine(WORKFLOW_STATE_LIMITS.nameChars).describe("The feature's name, as people say it"),
  step: z.enum(GET_STARTED_FEATURE_STEPS).describe('How far the feature got: requirements, design, work_items or done'),
  spec: OneLine(WORKFLOW_STATE_LIMITS.nameChars).optional().describe("The slug of the feature's spec, once it exists"),
  featureDocument: OneLine(WORKFLOW_STATE_LIMITS.nameChars).optional().describe("The name of the feature's document, once it exists"),
})
export type GetStartedFeature = z.infer<typeof GetStartedFeature>

const sameName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0

export const GetStartedState = z
  .strictObject({
    step: z.enum(GET_STARTED_STEPS).describe('The step the workflow is at: knowledge, product, features, requirements, design, work_items or done'),
    product: z.enum(['new', 'existing']).optional().describe('What the person said they have: a new product, or an existing one'),
    scope: z.enum(['one', 'all']).optional().describe('One feature first, or all of them, as the person chose'),
    features: z
      .array(GetStartedFeature)
      .max(WORKFLOW_STATE_LIMITS.features)
      .optional()
      .describe('The features chosen for the first release, each with how far it got'),
    note: z
      .string()
      .trim()
      .min(1)
      .max(WORKFLOW_STATE_LIMITS.noteChars)
      .refine((v) => !CONTROL_BUT_BREAKS.test(v), { message: 'must not contain control characters other than line breaks and tabs' })
      .optional()
      .describe('What the next chat should know to carry on, for people to read too'),
  })
  .refine((s) => (s.features ?? []).every((f, i, all) => all.findIndex((g) => sameName(g.name, f.name)) === i), { message: 'each feature is named once', path: ['features'] })
  .refine((s) => new TextEncoder().encode(JSON.stringify(s)).length <= WORKFLOW_STATE_LIMITS.bytes, { message: `is over ${WORKFLOW_STATE_LIMITS.bytes} bytes as JSON` })
export type GetStartedState = z.infer<typeof GetStartedState>

/** A workflow's state (one workflow so far: Get started's). */
export const WorkflowState = GetStartedState
export type WorkflowState = GetStartedState

/** A person named on a run: null once they are deleted. */
const RunPerson = z.strictObject({ id: Id, name: z.string().max(200) }).nullable()

/** A project's run of a workflow. */
export const SpecAgentWorkflowRun = z.strictObject({
  workflow: SpecAgentWorkflowSchema,
  state: WorkflowState,
  startedBy: RunPerson,
  startedAt: Timestamp,
  updatedBy: RunPerson,
  updatedAt: Timestamp,
})
export type SpecAgentWorkflowRun = z.infer<typeof SpecAgentWorkflowRun>
