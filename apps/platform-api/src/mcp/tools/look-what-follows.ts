/**
 * `look_what_follows` (NXT-1, docs/specs/outside-actions.md): "what follows from this in our other systems?". An agent of the project
 * looks and fills a list, as after a press on the page **Actions in other systems**; the tool answers with the address of the list and
 * does not wait for it.
 *
 * - There is no tool that says yes. The routes that do take a browser's session only, so nothing of the list is written anywhere before
 *   its person read it there, whatever the agent that started it says.
 * - It costs a run of a model, so it needs what the page's button needs: `specs.workItem.write` in the project and `specs:write`. In a
 *   chat only in the chat's project, from a coding agent while `specs.coding_agent_writes` is on. No automation has it: nobody would
 *   read the list.
 * - `question` is text that an agent wrote and the project reads: a credential in it is refused, and what rests on a restricted file
 *   waits for its person (`restricted.ts`).
 * - `feature_disabled` while `specs.outside_actions` is off, and then it is not listed.
 */
import { OPEN_POINT_KEY_PATTERN, type OutsideLookBody } from '@nexgile/platform-client'
import type { SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { outsideActionsEnv } from '../../specs/outside-actions/env.ts'
import { OUTSIDE_ACTIONS_FLAG } from '../../specs/outside-actions/events.ts'
import { lookWhatFollows } from '../../specs/outside-actions/service.ts'
import { agentTurnOf, checkTurnWrite } from '../agent-turn.ts'
import { SPECS_AGENT_CLIENT_ID } from '../client-tools.ts'
import { McpToolFailure } from '../errors.ts'
import { requireCodingAgentWrites } from './coding-agent-writes.ts'
import { refuseSecrets } from './create-knowledge-note.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, findOne, findVisibleItem, findVisibleProject, inOrg, organisationsOf, projectUrl } from './lookup.ts'
import { changeActorOf } from './services.ts'

/** What the tool answers while `specs.outside_actions` is off. */
export const OUTSIDE_ACTIONS_OFF = 'The list of actions in other systems is turned off for now in this organisation: say in your answer what you think follows, for a person to do there.'

export const outsideActionsToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean => deps.app.flags.isEnabled(OUTSIDE_ACTIONS_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

/** The meeting, the finished run, the decision or the question that is named. */
async function madeFrom(deps: McpToolDeps, tx: OrgTx, ctx: McpToolContext, project: { id: string; key: string }, input: SpecsMcpToolInput<'look_what_follows'>): Promise<OutsideLookBody> {
  if (input.meeting !== undefined) return { from: 'meeting', fileId: input.meeting }
  if (input.item !== undefined) {
    const item = await findVisibleItem(deps, tx, ctx.actor, input.item)
    if (item?.projectId !== project.id) throw new McpToolFailure('not_found', `${project.key} has no work item ${input.item}, or you cannot open it.`)
    const [run] = await tx.named('mcp.look_what_follows.run')<{ id: string }>`select id from work_item_runs where org_id = ${tx.orgId} and work_item_id = ${item.id} and finished_at is not null order by finished_at desc, id desc limit 1`
    if (!run) throw new McpToolFailure('invalid_input', `${input.item} has no finished run yet, so there is no report to look at. Nothing was started.`)
    return { from: 'run', runId: run.id }
  }
  if (input.point !== undefined) {
    const number = Number(OPEN_POINT_KEY_PATTERN.test(input.point) ? input.point.slice(3) : Number.NaN)
    const [point] = await tx.named('mcp.look_what_follows.point')<{ id: string }>`select id from open_points where org_id = ${tx.orgId} and project_id = ${project.id} and number = ${number}`
    if (!point) throw new McpToolFailure('not_found', `${project.key} has no open point ${input.point}.`)
    return { from: 'decision', pointId: point.id }
  }
  return { from: 'question', ask: input.question! }
}

const reasonOf = (err: unknown): Record<string, unknown> => (err instanceof ApiError && err.code === 'conflict' && err.details && typeof err.details === 'object' ? (err.details as Record<string, unknown>) : {})

export const lookWhatFollowsTool = defineSpecsTool('look_what_follows', async (deps, input, ctx) => {
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => outsideActionsToolOn(deps, ctx, o.id))
  if (orgs.length === 0) throw new McpToolFailure('feature_disabled', OUTSIDE_ACTIONS_OFF, { flag: OUTSIDE_ACTIONS_FLAG })
  const { org, hit } = await findOne(deps, ctx, orgs, 'look_what_follows', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  if (ctx.principal.clientId === SPECS_AGENT_CLIENT_ID) await checkTurnWrite(deps, ctx, { orgId: org.id, projectId: hit.id })
  else requireCodingAgentWrites(deps, ctx, org)
  if (input.question !== undefined) refuseSecrets(input.question)
  const listAt = (id: string) => ({ id, url: `${projectUrl(deps, org.slug, hit.key)}/actions/${id}` })
  try {
    const id = await inOrg(deps, ctx, org, 'look_what_follows', async (tx) => {
      await authorizeAction(deps, tx, ctx.actor, 'workItem.write', { projectId: hit.id })
      const viewer = { orgId: org.id, userId: ctx.principal.userId, actor: changeActorOf(ctx), mayWrite: true, mayAllow: false }
      return lookWhatFollows(tx, outsideActionsEnv(deps.app), viewer, hit.id, await madeFrom(deps, tx, ctx, hit, input), agentTurnOf(ctx)?.chatId ?? null)
    })
    const list = listAt(id)
    return { result: { started: true, list }, text: `An agent looks now what follows, which takes a minute or two. The list:\n${list.url}\n\nNothing was written in any other system. Tell the person to open the list: they read each entry there, change it if they want, and approve what is to be done.` }
  } catch (err) {
    const { reason, listId } = reasonOf(err)
    if (reason === 'looking' && typeof listId === 'string') {
      const list = listAt(listId)
      return { result: { started: false, list }, text: `An agent looks already what follows from this. The list:\n${list.url}\n\nNothing new was started, and nothing was written in any other system.` }
    }
    if (reason === 'not_allowed') throw new McpToolFailure('forbidden', `${(err as ApiError).message} An Owner or Admin can allow it under Settings, Connections, Actions in other systems.`, { reason })
    if (reason === 'nothing_to_look_at') throw new McpToolFailure('invalid_input', `${(err as ApiError).message} Nothing was started.`, { reason })
    if (reason === 'list_full') throw new McpToolFailure('limit_reached', (err as ApiError).message, { reason })
    throw err
  }
})
