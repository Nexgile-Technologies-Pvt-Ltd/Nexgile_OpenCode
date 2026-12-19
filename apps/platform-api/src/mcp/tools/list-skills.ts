/**
 * `list_skills` (AGT-3.1): the skills of a project (SSK-1's project skills, the built-in copies of SSK-3 among them),
 * each with its name, title, category and the description that says when it applies, by category then title, at most
 * 200. The agent reads one with `read_skill` when a request matches its description.
 *
 * - Only the Ask the agent chat's own client lists and calls it (`agentOnly`, client-tools.ts), with `specs:read`.
 * - Every role of the project reads its skills (`document.read`); a project the person cannot open is not found, as one
 *   that does not exist. With a token bound to a turn, only the chat's own project.
 * - `feature_disabled` while the kill switch `specs.agent_chat_skills` is off for the organisation.
 * - The audit event and logs carry ids and codes, never a skill's description or text.
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { skillFactsOf } from '../../specs/agent-chat/skills.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpOrganisation } from '../store.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, findOne, findVisibleProject, inOrg, organisationsOf, requireScope } from './lookup.ts'

/** `feature_disabled` while skills in Ask the agent are off for the organisation. */
export function requireSkills(deps: McpToolDeps, ctx: McpToolContext, org: Pick<McpOrganisation, 'id'>): void {
  if (!deps.app.flags.isEnabled('specs.agent_chat_skills', { orgId: org.id, userId: ctx.principal.userId })) {
    throw new McpToolFailure('feature_disabled', 'Skills are turned off for now in this organisation: answer without them.', { flag: 'specs.agent_chat_skills' })
  }
}

/** With a token bound to a turn, the organisations of the turn only (another one's skills are not this chat's). */
export async function skillOrganisations(deps: McpToolDeps, ctx: McpToolContext, slug?: string): Promise<McpOrganisation[]> {
  const turn = ctx.agentTurn ?? null
  return (await organisationsOf(deps, ctx, slug)).filter((o) => turn === null || o.id === turn.orgId)
}

/** With a token bound to a turn, `not_found` for a project that is not the chat's own. */
export async function requireTurnProject(tx: OrgTx, ctx: McpToolContext, project: { id: string; key: string }): Promise<void> {
  const turn = ctx.agentTurn ?? null
  if (!turn) return
  const rows = await tx.named('mcp.skills.turn_project')<{ projectId: string }>`
    select project_id as "projectId" from spec_agent_chats where id = ${turn.chatId} and org_id = ${tx.orgId}`
  if (rows[0]?.projectId !== project.id) {
    throw new McpToolFailure('not_found', `The project ${project.key} is not the project of this chat: use the skills of the project the person asks about.`)
  }
}

export const listSkillsTool = defineSpecsTool('list_skills', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const orgs = await skillOrganisations(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'list_skills', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  requireSkills(deps, ctx, found.org)
  const skills = await inOrg(deps, ctx, found.org, 'list_skills', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: found.hit.id })
    await requireTurnProject(tx, ctx, found.hit)
    return (await skillFactsOf(tx, found.hit.id)).slice(0, SPECS_MCP_LIMITS.skills)
  })
  const result = {
    project: { id: found.hit.id, key: found.hit.key, name: found.hit.name },
    skills: skills.map((k) => ({ id: k.id, name: k.name, title: k.title, description: k.description, category: k.category })),
  }
  const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
  const lines = result.skills.map((k) => `- \`${k.name}\` ${oneLine(k.title)} (${k.category}): ${k.description ? oneLine(k.description) : 'no description'}`)
  const text = lines.length === 0 ? `The project ${found.hit.key} has no skills.` : [`Skills of ${found.hit.key} (read one with read_skill):`, ...lines].join('\n')
  return { result, text }
})
