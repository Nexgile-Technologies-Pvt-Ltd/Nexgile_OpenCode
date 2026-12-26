/**
 * `propose_difference_reasons` (RPL-6): what the old and the new system of a parity plan answered differently, as far as
 * nobody decided on it, and for some of it the reason the agent sees in the rules of both (specs/parity/runs/agent.ts).
 * Only from an Ask the agent answer (chat-only), in the chat's project, for a person who may edit its documents. A
 * suggestion decides nothing: a person reads it beside the difference and decides. Kill switch `specs.parity_runs`.
 *
 * No field, value or reason goes into a log line or an audit entry, and no key of a case goes to the agent. What the
 * runs and people say stands in an `<untrusted_…>` tag.
 */
import { escapeUntrustedData, untrustedAttr } from '@nexgile/spec-model'
import { ApiError } from '../../http/errors.ts'
import { recordLongTool } from '../../specs/agent-chat/workflow-caps.ts'
import { allowedSpecsActions, findLiveProject } from '../../specs/authz.ts'
import { openDifferences, patternWords, said, suggestReasons, whenWords } from '../../specs/parity/runs/agent.ts'
import { PARITY_RUNS_FLAG } from '../../specs/parity/runs/service.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { inOrg, projectUrl } from './lookup.ts'
import { contextOf, planOf } from './propose-parity.ts'
import { turnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

export const PARITY_RUNS_OFF = 'The compared runs of parity plans are turned off for now in this organisation: nothing can be suggested for them. People still read them on the parity page.'
const FORBIDDEN = 'Only a person who may edit the documents of this project decides on its differences: say so, and answer from what you may read.'

export const parityRunsToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  deps.app.flags.isEnabled(PARITY_RUNS_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

export const proposeDifferenceReasonsTool = defineSpecsTool('propose_difference_reasons', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_difference_reasons')
  if (!parityRunsToolOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', PARITY_RUNS_OFF, { flag: PARITY_RUNS_FLAG })
  const { key, plan, done, open } = await inOrg(deps, ctx, place.org, 'propose_difference_reasons', async (tx) => {
    await recordLongTool(tx, place.turn, 'propose_difference_reasons')
    const project = await findLiveProject(tx, place.projectId)
    if (!project) throw new McpToolFailure('not_found', 'The project of this chat is gone.')
    const { allowed } = await allowedSpecsActions(tx, { userId: ctx.principal.userId }, project)
    if (!allowed.includes('document.edit')) throw new McpToolFailure('forbidden', FORBIDDEN)
    const plan = await planOf(tx, place.projectId, input.plan)
    const done = input.reasons
      ? await suggestReasons(tx, contextOf(deps), changeActorOf(ctx), place.projectId, plan.id, input.reasons).catch((err: unknown) => {
          if (err instanceof ApiError && err.code === 'validation_failed') throw new McpToolFailure('invalid_input', `Nothing was suggested. ${(err.details as Array<{ message: string }>).map((d) => `reasons: ${d.message}`).join('; ')}.`)
          throw err
        })
      : null
    const [found] = await tx.named('mcp.parity_runs.project')<{ key: string }>`select key from spec_projects where id = ${place.projectId} and org_id = ${tx.orgId}`
    return { key: found?.key ?? '', plan, done, open: await openDifferences(tx, plan.id, input.field) }
  })
  const url = `${projectUrl(deps, place.org.slug, key)}/parity?plan=${plan.id}&view=runs`
  const differences = open.differences.map((g) => ({
    difference: g.id,
    field: g.field,
    what: patternWords(g.pattern),
    ...(open.examples.has(g.id) ? { examples: open.examples.get(g.id)!.map((v) => ({ old: v.old, new: v.new })) } : {}),
    state: g.state === 'unknown' ? ('unknown' as const) : ('open' as const),
    note: g.note,
    rows: g.rows,
    cases: g.cases,
    groups: g.facts?.groups ?? [],
    lastDay: g.lastDay,
    suggested: g.suggestion && { state: g.suggestion.state, reason: g.suggestion.reason },
  }))
  const expected = open.rules.map((r) => ({ field: r.field, when: whenWords(r.when), groups: r.groups, reason: r.reason, until: r.until }))
  const text = [
    ...(done ? [`Kept as suggestions for ${many(done.kept.length, 'difference')}${done.decided.length > 0 ? `; ${done.decided.length} had been decided by a person meanwhile and stay as they are` : ''}. A person decides here: ${url}`] : []),
    open.total === 0 ? 'No difference waits for a decision.' : `${many(open.total, 'kind')} of difference ${open.total === 1 ? 'waits' : 'wait'} for a decision${open.total > differences.length ? `; the ${differences.length} largest` : ''}:`,
    `<untrusted_run_differences plan="${untrustedAttr(plan.name)}">`,
    ...[
      ...differences.map((d) => {
        const groups = d.groups.map((g) => `${g.name ?? 'no group'} ${g.rows}`).join(', ')
        const examples = d.examples ? ` Such as ${d.examples.map((v) => `${oneLine(said(v.old))} before, ${oneLine(said(v.new))} now`).join('; ')}.` : ''
        return `- ${oneLine(d.field)}: ${oneLine(d.what)}.${examples} ${many(d.cases, 'case')} on ${d.lastDay} (${groups}). difference ${d.difference}${d.note ? `. Note: ${oneLine(d.note)}` : ''}${d.suggested ? `. Suggested: ${d.suggested.state}, ${oneLine(d.suggested.reason)}` : ''}`
      }),
      ...(expected.length > 0 ? ['', 'Expected differences, with the reasons people gave. None of them covered a difference above, so where one is about the same field, look at what does not fit it:', ...expected.map((r) => `- ${oneLine(r.field)}: ${oneLine(r.when)}${r.groups ? ` (only ${r.groups.map(oneLine).join(', ')})` : ''}${r.until ? `, until ${r.until}` : ''}: ${oneLine(r.reason)}`)] : []),
    ].map(escapeUntrustedData),
    '</untrusted_run_differences>',
    ...(done ? [] : [url]),
  ].join('\n')
  return { result: { plan: { id: plan.id, name: plan.name }, differences, total: open.total, expected, suggested: done?.kept.length ?? null, url }, text }
}, { isTried: true })
