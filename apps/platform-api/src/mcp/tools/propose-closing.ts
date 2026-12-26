/**
 * `propose_closing` (RPL-9): the agent reads the list for closing the old system of a parity plan, and proposes points for
 * it from what the documents of both projects say, and what they leave open. Only from an Ask the agent answer (chat-only),
 * in the chat's project, for a person who may edit its documents. The points are kept as the list's proposal
 * (`specs/parity/closing/service.ts`), which changes nothing until a person accepts all or some of it; a newer one takes
 * the place of one that nobody answered. The tool proves nothing and closes no system. Kill switch `specs.closing`.
 *
 * No name or word of a point goes into a log line or an audit entry. What people wrote stands in an `<untrusted_…>` tag.
 */
import { escapeUntrustedData, untrustedAttr } from '@nexgile/spec-model'
import { recordLongTool } from '../../specs/agent-chat/workflow-caps.ts'
import { allowedSpecsActions, findLiveProject } from '../../specs/authz.ts'
import { checkProposed } from '../../specs/parity/closing/agent.ts'
import { propose } from '../../specs/parity/closing/service.ts'
import { readClosing, readPoints } from '../../specs/parity/closing/store.ts'
import { CLOSING_FLAG, closingOn } from '../../specs/parity/closing/switch.ts'
import { viewerOf } from '../../specs/parity/reads.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { inOrg, projectUrl } from './lookup.ts'
import { contextOf, planOf } from './propose-parity.ts'
import { turnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

export const CLOSING_OFF = 'Closing an old system is turned off for now in this organisation: nothing can be proposed for it. People still read the list on the parity page.'
const FORBIDDEN = 'Only a person who may edit the documents of this project closes its old system: say so, and answer from what you may read.'
const NO_LIST = 'Nobody has started the list for closing the old system of this plan. A person starts it on the parity page, under Close the old system: ask them to, and propose the points then.'
const IS_CLOSED = 'The old system is closed, so its list stays as it is. Say so; an owner or admin can open it again.'

export const closingToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean => closingOn(deps.app.flags, orgId, ctx.principal.userId ?? undefined)

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
/** A point of several jobs has only the first names in its name; its note has them all. More than this of one note is cut. */
const NOTE_CHARS = 600
const noteOf = (note: string) => {
  const line = oneLine(note)
  return line.length > NOTE_CHARS ? `${line.slice(0, NOTE_CHARS)}…` : line
}
const many = (n: number) => `${n} point${n === 1 ? '' : 's'}`

export const proposeClosingTool = defineSpecsTool('propose_closing', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_closing')
  if (!closingToolOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', CLOSING_OFF, { flag: CLOSING_FLAG })
  const { key, plan, points, waiting } = await inOrg(deps, ctx, place.org, 'propose_closing', async (tx) => {
    await recordLongTool(tx, place.turn, 'propose_closing')
    const project = await findLiveProject(tx, place.projectId)
    if (!project) throw new McpToolFailure('not_found', 'The project of this chat is gone.')
    const { allowed } = await allowedSpecsActions(tx, { userId: ctx.principal.userId }, project)
    if (!allowed.includes('document.edit')) throw new McpToolFailure('forbidden', FORBIDDEN)
    const plan = await planOf(tx, place.projectId, input.plan)
    const closing = await readClosing(tx, plan.id)
    if (!closing) throw new McpToolFailure('not_found', NO_LIST)
    if (closing.closedAt) throw new McpToolFailure('invalid_input', IS_CLOSED)
    if (input.points) {
      const { old } = await viewerOf(tx, plan, { userId: ctx.principal.userId }, true)
      const checked = await checkProposed(tx, plan, closing, input.points, old)
      if (checked.issues.length > 0) throw new McpToolFailure('invalid_input', `Nothing was proposed. ${checked.issues.slice(0, 10).join(' ')}`)
      await propose(tx, contextOf(deps), changeActorOf(ctx), place.projectId, plan.id, checked.points)
    }
    const [found] = await tx.named('mcp.closing.project')<{ key: string }>`select key from spec_projects where id = ${place.projectId} and org_id = ${tx.orgId}`
    return { key: found?.key ?? '', plan, points: await readPoints(tx, closing.id), waiting: closing.proposal?.points.length ?? 0 }
  })
  const url = `${projectUrl(deps, place.org.slug, key)}/parity?plan=${plan.id}&view=closing`
  const listed = points.map((p) => ({ point: p.id, kind: p.kind, name: p.name, unknown: p.unknown, proved: p.proofKind !== null }))
  const notes = new Map<string, string>()
  for (const p of points) if (p.note?.trim()) notes.set(p.id, noteOf(p.note))
  const text = [
    input.points
      ? `Proposed ${many(input.points.length)}. Nothing is in the list until a person accepts it: ${url}`
      : `The list has ${many(points.length)}.${waiting > 0 ? ` A proposal of ${many(waiting)} waits for a person; another one takes its place.` : ''}`,
    `<untrusted_closing plan="${untrustedAttr(plan.name)}" old_system="${untrustedAttr(plan.oldProjectName)}">`,
    ...listed.map((p) => escapeUntrustedData(`- ${oneLine(p.name)} (${p.kind}${p.proved ? ', proved' : ''}). point ${p.point}${p.unknown ? `. Unknown: ${oneLine(p.unknown)}` : ''}${notes.has(p.point) ? `. Note: ${notes.get(p.point)}` : ''}`)),
    '</untrusted_closing>',
    ...(input.points ? [] : [url]),
  ].join('\n')
  return { result: { plan: { id: plan.id, name: plan.name }, points: listed, proposed: input.points?.length ?? null, url }, text }
}, { isTried: true })
