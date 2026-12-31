/**
 * GRN-1.3: what the web app shows of a guided workflow in a project (`specs.workflows.get`): the step its run is at,
 * for the agent drawer's progress strip, and whether the **Get started** button shows for the person. Kept apart from
 * `specs-workflows.ts`, whose run state schemas stay out of the main entry; the view holds no name a person or the
 * agent chose (no feature names), only the step.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** The guided workflows (`SPEC_AGENT_WORKFLOWS` of `specs-workflows.ts`; a test keeps the two lists equal). */
export const SPEC_WORKFLOW_VIEW_NAMES = ['get_started', 'reverse_engineering'] as const

/**
 * The run's step and when it was last saved (null before it started), and, for Get started, whether its button shows
 * for the person: the project has no spec, none of its product or steering documents holds text of its own (the
 * starter text only, or none; with `specs.full_depth` a run that is under way goes on after them, WLK-1), the person may suggest (Commenters and above) and use the agent there (Ask the agent,
 * its skills and its writes on), and the run is not done.
 */
export const SpecWorkflowView = z.strictObject({
  run: z.strictObject({ step: z.string().min(1).max(40), updatedAt: Timestamp }).nullable(),
  offer: z.boolean(),
})
export type SpecWorkflowView = z.infer<typeof SpecWorkflowView>

/**
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/workflows/:workflow   specs.workflows.get   specs.project.view
 * Anyone who may view the project reads it; 404 while `specs.agent_workflows` is off for the organisation.
 */
export const SPECS_WORKFLOW_ROUTES = {
  'specs.workflows.get': defineRoute({
    id: 'specs.workflows.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/workflows/:workflow',
    params: z.strictObject({ orgId: Id, projectId: Id, workflow: z.enum(SPEC_WORKFLOW_VIEW_NAMES) }),
    response: SpecWorkflowView,
    auth: 'session',
    scope: 'org',
  }),
} as const
