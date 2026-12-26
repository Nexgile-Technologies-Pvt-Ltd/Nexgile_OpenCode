/**
 * `list_parity` (RPL-1): what an old system did and whether the new one does it, from the parity plans of a project
 * (specs/parity): the numbers of each plan, and a page of its features, or of the rules of one. The agent reads what
 * people decided; no tool pairs or decides.
 *
 * - Every client with `specs:read` has it. It needs `document.read` on the plan's project; someone who may not read the
 *   old project gets names and states, and null for the words of its rules, as on the page.
 * - It goes on reading while the kill switch `specs.parity` is off.
 * - RPL-3: with `steps` it answers the transition steps of the plan instead of its items (specs/parity/transition).
 * - No name, reason or rule goes into a log line or an audit entry.
 */
import type { ParityEntity, ParityItem } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { listItems, planJson, viewerOf } from '../../specs/parity/reads.ts'
import { readPlans, syncPlan, type PlanRow } from '../../specs/parity/sync.ts'
import { agentTransition, transitionLines } from '../../specs/parity/transition/agent.ts'
import { namesShown } from '../../specs/places/service.ts'
import { transitionOf } from '../../specs/parity/transition/service.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, findOne, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
const words = (e: ParityEntity) => ({ name: e.name, ref: e.ref, text: e.text, gone: e.gone !== null })
const named = (e: ParityEntity) => oneLine(e.text ? `${e.ref ? `${e.ref}: ` : ''}${e.text}` : e.ref ? `${e.name} ${e.ref}` : e.name)

/** One item as a line: what it was, what stands for it now, and what was decided. */
function lineOf(i: ParityItem): string {
  const to = i.new.map(named).join('; ')
  const state = i.state === 'open' ? (i.waiting ? 'open, a second person has to agree to drop it' : i.lookAgain && i.decision ? `open again (was ${i.decision.state}: ${i.lookAgain.why.join(', ')})` : 'open') : i.proved ? `${i.state}, proved` : i.state
  if (!i.old) return `- (new) ${to}`
  const reason = i.state !== 'open' && i.decision?.reason ? `. Reason: ${oneLine(i.decision.reason)}` : ''
  return `- ${named(i.old)}${i.old.gone ? ' (no longer there)' : ''} → ${to || 'nothing yet'}: **${state}**${reason} (id ${i.id})`
}

export const listParityTool = defineSpecsTool('list_parity', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  if (input.steps && (input.feature || input.level || input.show)) throw new McpToolFailure('invalid_input', 'steps goes with plan, query and cursor only.')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'list_parity', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const project = { id: found.hit.id, key: found.hit.key, name: found.hit.name }
  const { plans, chosen, page, steps } = await inOrg(deps, ctx, found.org, 'list_parity', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: project.id })
    const at = new Date(deps.app.now())
    const rows: PlanRow[] = []
    for (const { id } of await readPlans(tx, project.id)) rows.push((await syncPlan(tx, project.id, id, at))!)
    const viewers = new Map(await Promise.all(rows.map(async (r) => [r.id, await viewerOf(tx, r, { userId: ctx.actor.userId, scopes: ctx.actor.scopes }, false)] as const)))
    const plans = []
    for (const r of rows) plans.push(await planJson(tx, r, viewers.get(r.id)!))
    const wanted = input.plan?.toLowerCase()
    const chosen = wanted === undefined ? (rows.length === 1 ? rows[0]! : null) : (rows.find((r) => r.id === wanted || r.name.toLowerCase() === wanted) ?? null)
    if (wanted !== undefined && !chosen) throw new McpToolFailure('not_found', 'The project has no such parity plan.')
    const offset = input.steps && input.cursor ? Number(input.cursor) : 0
    if (!Number.isSafeInteger(offset) || offset < 0) throw new McpToolFailure('invalid_input', 'The cursor is not one of this answer.')
    const steps = chosen && input.steps ? agentTransition(await transitionOf(tx, chosen, { enabled: true, mayEdit: false, mayMakeSpec: false, places: { enabled: false, named: await namesShown(tx, ctx.actor.userId, project.id) } }), { query: input.query, offset, limit: SPECS_MCP_LIMITS.parityItems }) : null
    const page = chosen && !input.steps
      ? await listItems(tx, chosen, viewers.get(chosen.id)!, { level: input.feature ? 'rule' : (input.level ?? 'feature'), parent: input.feature, show: input.show, q: input.query, cursor: input.cursor, limit: SPECS_MCP_LIMITS.parityItems })
      : { items: [], nextCursor: null, total: 0 }
    return { plans, chosen, page, steps }
  })

  const url = `${projectUrl(deps, found.org.slug, project.key)}/parity${chosen ? `?plan=${chosen.id}${steps ? '&view=steps' : ''}` : ''}`
  const text = plans.map((p) => {
    const f = p.features
    return `**${oneLine(p.name)}** (${oneLine(p.old.projectName)}, id ${p.id}): ${f.total} features of the old system: ${f.kept} kept, ${f.changed} changed, ${f.dropped} dropped, ${f.open} open; ${f.proved} proved. ${f.added} on the new side only.`
  })
  if (plans.length === 0) text.push('The project has no parity plan yet: a person starts one on the page below.')
  else if (!chosen) text.push(`Name one of the plans to see its ${input.steps ? 'steps' : 'features'}.`)
  else if (steps) {
    text.push('', ...transitionLines(steps.transition, steps.search, steps.unnamed))
    if (steps.next !== null) text.push(`Kinds of record and features ${steps.total} in all: call again with cursor ${steps.next} for more.`)
  }
  else {
    if (!plans.find((p) => p.id === chosen.id)!.old.mayRead) text.push('This person may not read the old project: the words of its rules are left out.')
    text.push('', ...(page.items.length > 0 ? page.items.map(lineOf) : [input.query ? `Nothing here has “${oneLine(input.query)}” in its words. Call again without query to see all.` : 'Nothing to show here.']))
    if (page.nextCursor) text.push(`${page.items.length} of ${page.total}: call again with cursor ${page.nextCursor} for more.`)
  }
  text.push('', url)
  return {
    result: {
      project,
      plans: plans.map((p) => ({ id: p.id, name: p.name, oldProject: p.old.projectName, oldFolder: p.old.folder?.title ?? null, newFolder: p.new.folder?.title ?? null, mayReadOld: p.old.mayRead, features: p.features, rules: p.rules })),
      plan: chosen?.id ?? null,
      items: page.items.map((i) => ({
        id: i.id,
        level: i.level,
        old: i.old && words(i.old),
        new: i.new.map(words),
        state: i.state,
        decision: i.decision && { state: i.decision.state, reason: i.decision.reason, at: i.decision.at },
        lookAgain: i.lookAgain?.why ?? [],
        waiting: i.waiting,
        proved: i.proved,
        lateSince: i.late ? i.since : null,
        rules: i.rules,
      })),
      transition: steps?.transition ?? null,
      total: steps?.total ?? page.total,
      nextCursor: steps ? (steps.next === null ? null : String(steps.next)) : page.nextCursor,
      url,
    },
    text: text.join('\n'),
  }
})
