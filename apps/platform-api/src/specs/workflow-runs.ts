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
 * before it is stored, at most 48 KB):
 * names a person or the agent chose and step names, never a document's text. Nothing is written in the activity or the audit log: the run
 * changes no document, and every document change of the workflow is a suggestion or a proposal with its own record.
 *
 * GRN-1.3: the web app reads a run with `specs.workflows.get` (anyone who may view the project; 404 while
 * `specs.agent_workflows` is off) for the drawer's progress strip: the step it is at (no names), with `offer`: whether the **Get started** button
 * shows for the person (no spec, no product or steering text of its own or, with `specs.full_depth`, a run under way, the right to suggest, Ask the agent with its
 * skills and writes on (`OFFER_FLAGS`), and a run that is not done), and with the chat in which its agent waits for their answer (`asks`, WLK-1)
 * and, before a run, the language of what was added when it is not that of the documents (`language`, WLK-1).
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_WORKFLOW_ROUTES, SpecWorkflowView } from '@nexgile/platform-client'
import { isSpecLanguage } from '@nexgile/spec-model/ears-languages'
import { WORKFLOW_STATE_SCHEMAS, type SpecAgentWorkflow, type SpecAgentWorkflowRun, type WorkflowState } from '@nexgile/platform-client/schemas/specs-workflows'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { allowedSpecsActions, findLiveProject } from './authz.ts'
import { actorOf, projectResource, READS } from './http.ts'
import { fullDepthOn } from './full-depth.ts'
import { hasFirstPage, needsProductOverview } from './project-home.ts'
import { projectWritingStandard } from './templates.ts'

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
  // a stored state this release cannot read (written by a later one), or one saved before a rule of saving (the epic
  // BRN, #615: a cooperative scope of several areas), is answered as it is stored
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

/**
 * Saves `state` as the project's run of `workflow` (the first save starts it), and answers the run. `messageId` is the
 * answer of a chat that saves it: RPO-13: the one that saves the step `done` is the run's last, which shows the offer to
 * keep its documents in step with the code (automations/code-drift-offer.ts); any other step forgets it.
 */
export async function saveWorkflowRun(
  tx: OrgTx,
  projectId: string,
  workflow: SpecAgentWorkflow,
  state: WorkflowState,
  userId: string,
  messageId: string | null = null,
): Promise<SpecAgentWorkflowRun> {
  // the workflow's own state (BRN-1.1: Get started's and Reverse engineering's differ)
  const checked = WORKFLOW_STATE_SCHEMAS[workflow].parse(state)
  const ended = checked.step === 'done' ? messageId : null
  await tx.named('specs.workflow_runs.save')`
    insert into spec_workflow_runs (org_id, project_id, workflow, state, started_by, updated_by, ended_message_id)
    values (${tx.orgId}, ${projectId}, ${workflow}, ${JSON.stringify(checked)}::text::jsonb, ${userId}, ${userId}, ${ended}::uuid)
    on conflict (org_id, project_id, workflow) do update
      set state = excluded.state, updated_by = excluded.updated_by, updated_at = now(), ended_message_id = excluded.ended_message_id`
  const run = await readWorkflowRun(tx, projectId, workflow)
  if (!run) throw new Error('saveWorkflowRun: the run was not found after its save')
  return run
}

/**
 * GRN-1.3: the switches Get started needs besides `specs.agent_workflows`: Ask the agent, its skills (the button
 * chooses the skill, and the workflow's tools come with it) and its writes (its suggestions and proposals).
 */
export const OFFER_FLAGS = ['specs.agent_chat', 'specs.agent_chat_skills', 'specs.agent_writes'] as const

/** WLK-1: the newest chat of the person's own with Get started whose last answer asks them something, as `needsInput` of the chat says it (agent-chat/store.ts). */
async function chatThatAsks(tx: OrgTx, projectId: string, userId: string): Promise<string | null> {
  const [chat] = await tx.named('specs.workflow_runs.asks')<{ id: string }>`
    select c.id from spec_agent_chats c
      cross join lateral (
        select l.role, l.status, l.questions from spec_agent_chat_messages l
        where l.org_id = c.org_id and l.chat_id = c.id and l.status not in ('queued', 'steering') order by l.created_at desc, l.id desc limit 1) m
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.user_id = ${userId} and c.deleted_at is null and c.archived_at is null
      and m.role = 'agent' and m.status = 'done' and jsonb_array_length(m.questions) > 0
      and exists (select 1 from spec_agent_chat_messages s join spec_documents d on d.org_id = s.org_id and d.id = any(s.skill_ids)
        where s.org_id = c.org_id and s.chat_id = c.id and d.project_id = ${projectId} and d.skill_source = 'builtin/get-started')
    order by c.updated_at desc, c.id desc limit 1`
  return chat?.id ?? null
}

/**
 * WLK-1: the language that most files of the project are in, when its documents are written in another one; null when they agree, and when nobody can tell. A brief in
 * German gave a product in English: nobody had said so before the pages were there.
 */
async function otherLanguage(tx: OrgTx, projectId: string): Promise<NonNullable<SpecWorkflowView['language']> | null> {
  const [most] = await tx.named('specs.workflow_runs.language')<{ language: string | null }>`
    select coalesce(f.language, f.languages[1]) as language from knowledge_files f
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.status = 'ready' and f.attached_to is null and f.deletion_id is null and f.withdrawn_at is null
    group by 1 order by count(*) desc, 1 limit 1`
  if (!isSpecLanguage(most?.language)) return null
  const { language: documents } = await projectWritingStandard(tx, projectId)
  return documents === most.language ? null : { sources: most.language, documents }
}

/** GRN-1.3: `specs.workflows.get`, the run and whether Get started is offered. */
export function workflowRunHandlers(deps: AppDeps): Handlers<typeof SPECS_WORKFLOW_ROUTES> {
  return {
    'specs.workflows.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const on = (key: 'specs.agent_workflows' | (typeof OFFER_FLAGS)[number]) => deps.flags.isEnabled(key, { orgId: tx.orgId, userId: actor.userId })
        if (!on('specs.agent_workflows')) throw new ApiError('not_found')
        const project = await findLiveProject(tx, params.projectId)
        if (!project) throw new ApiError('not_found')
        const { role, allowed } = await allowedSpecsActions(tx, actor, project)
        if (!role) throw new ApiError('not_found')
        const run = await readWorkflowRun(tx, project.id, params.workflow)
        const fullDepth = fullDepthOn(deps.flags, tx.orgId, actor.userId)
        const offer =
          params.workflow === 'get_started' &&
          OFFER_FLAGS.every(on) &&
          allowed.includes('document.suggest') &&
          run?.state.step !== 'done' &&
          !(await hasFirstPage(tx, project.id, fullDepth)) &&
          // WLK-1: with the product's own pages written, the features come next: a run that is under way is gone on with
          ((fullDepth && run !== null) || (await needsProductOverview(tx, project.id)))
        // the step only: the state's names (features, specs) stay with the chat's tools
        const asks = offer && run ? await chatThatAsks(tx, project.id, actor.userId) : null
        const language = offer && !run && fullDepth ? await otherLanguage(tx, project.id) : null
        return { run: run ? { step: run.state.step, updatedAt: run.updatedAt } : null, offer, ...(asks ? { asks } : {}), ...(language ? { language } : {}) }
      },
    },
  }
}
