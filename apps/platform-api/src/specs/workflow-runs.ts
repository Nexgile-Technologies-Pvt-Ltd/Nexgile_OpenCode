/**
 * GRN-1.1: the progress of a guided workflow of the Specs agent in a project (GRN-1's Get started; BRN-1.1 adds
 * Reverse engineering's, `reverse_engineering`, migration 0129), one
 * `spec_workflow_runs` row per project and workflow (migration 0120), so that a later chat resumes it. The Ask the
 * agent chat reads it with `get_workflow_state` and replaces it with `set_workflow_state`
 * (mcp/tools/workflow-state.ts); both need the person's right to suggest in the project (`document.suggest`:
 * Commenters and above), as the workflow writes only suggestions and proposals.
 *
 * A save replaces the state whole and keeps who started the run and when; the last save wins. The state is
 * the workflow's own `WORKFLOW_STATE_SCHEMAS` entry (`@nexgile/platform-client/schemas/specs-workflows`; checked
 * before it is stored, at most 16 KB):
 * names a person or the agent chose and step names, never a document's text. Nothing is written in the activity or the audit log: the run
 * changes no document, and every document change of the workflow is a suggestion or a proposal with its own record.
 */
import type { OrgTx } from '@nexgile/db'
import { WORKFLOW_STATE_SCHEMAS, type SpecAgentWorkflow, type SpecAgentWorkflowRun, type WorkflowState } from '@nexgile/platform-client/schemas/specs-workflows'

interface RunRow {
  state: unknown
  startedBy: string | null
  startedByName: string | null
  startedAt: Date
  updatedBy: string | null
  updatedByName: string | null
  updatedAt: Date
}

const person = (id: string | null, name: string | null) => (id === null ? null : { id, name: name ?? '' })

function runOf(workflow: SpecAgentWorkflow, row: RunRow): SpecAgentWorkflowRun {
  // a stored state this release cannot read (written by a later one) is answered as it is stored
  const parsed = WORKFLOW_STATE_SCHEMAS[workflow].safeParse(row.state)
  return {
    workflow,
    state: (parsed.success ? parsed.data : row.state) as SpecAgentWorkflowRun['state'],
    startedBy: person(row.startedBy, row.startedByName),
    startedAt: row.startedAt.toISOString(),
    updatedBy: person(row.updatedBy, row.updatedByName),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** The project's run of `workflow`, or null when it was never started. */
export async function readWorkflowRun(tx: OrgTx, projectId: string, workflow: SpecAgentWorkflow): Promise<SpecAgentWorkflowRun | null> {
  const rows = await tx.named('specs.workflow_runs.read')<RunRow>`
    select r.state, r.started_by::text as "startedBy", coalesce(s.display_name, s.primary_email) as "startedByName", r.started_at as "startedAt",
      r.updated_by::text as "updatedBy", coalesce(u.display_name, u.primary_email) as "updatedByName", r.updated_at as "updatedAt"
    from spec_workflow_runs r
    left join users s on s.id = r.started_by
    left join users u on u.id = r.updated_by
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.workflow = ${workflow}`
  return rows[0] ? runOf(workflow, rows[0]) : null
}

/** Saves `state` as the project's run of `workflow` (the first save starts it), and answers the run. */
export async function saveWorkflowRun(tx: OrgTx, projectId: string, workflow: SpecAgentWorkflow, state: WorkflowState, userId: string): Promise<SpecAgentWorkflowRun> {
  // the workflow's own state (BRN-1.1: Get started's and Reverse engineering's differ)
  const checked = WORKFLOW_STATE_SCHEMAS[workflow].parse(state)
  await tx.named('specs.workflow_runs.save')`
    insert into spec_workflow_runs (org_id, project_id, workflow, state, started_by, updated_by)
    values (${tx.orgId}, ${projectId}, ${workflow}, ${JSON.stringify(checked)}::text::jsonb, ${userId}, ${userId})
    on conflict (org_id, project_id, workflow) do update set state = excluded.state, updated_by = excluded.updated_by, updated_at = now()`
  const run = await readWorkflowRun(tx, projectId, workflow)
  if (!run) throw new Error('saveWorkflowRun: the run was not found after its save')
  return run
}
