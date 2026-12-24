/**
 * `read_parity_folder` and `propose_parity` (RPL-1.2): the agent goes through the old side of a parity plan folder by
 * folder and proposes for each feature what stands for it in the new system (specs/parity/propose.ts). Both only from an
 * Ask the agent answer (chat-only), in the chat's project, for a person who may pair and decide in the plan: they edit
 * the project's documents and read the old project's. A proposal pairs and decides nothing; the person accepts it on
 * the parity page. Kill switch `specs.parity`.
 *
 * A run is the rows it wrote: stopped after any call, the next one goes on with the first folder that has features left.
 * No name, rule or sentence goes into a log line or an audit entry. What the documents say stands in an `<untrusted_…>` tag.
 */
import type { OrgTx } from '@nexgile/db'
import { escapeUntrustedData, untrustedAttr } from '@nexgile/spec-model'
import { ApiError } from '../../http/errors.ts'
import { propose, readFolder } from '../../specs/parity/propose.ts'
import { openPlan, PARITY_FLAG } from '../../specs/parity/service.ts'
import { readPlans, type PlanRow } from '../../specs/parity/sync.ts'
import type { SpecsContext } from '../../specs/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { inOrg, projectUrl } from './lookup.ts'
import { turnPlace, type TurnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

export const PARITY_OFF = 'Parity plans are turned off for now in this organisation: nothing can be proposed for them. list_parity still reads what people decided.'
const FORBIDDEN = 'Only a person who may edit the documents of this project and read those of the old one pairs its features: say so, and answer from what you may read.'
const NO_PLAN = 'The project has no parity plan yet. A person starts one on its parity page.'

export const parityToolsOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  deps.app.flags.isEnabled(PARITY_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

async function startIn(deps: McpToolDeps, ctx: McpToolContext, name: string): Promise<TurnPlace> {
  const place = await turnPlace(deps, ctx, name)
  if (!parityToolsOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', PARITY_OFF, { flag: PARITY_FLAG })
  return place
}

export const contextOf = (deps: McpToolDeps): SpecsContext => ({
  audit: deps.app.auditSink,
  limits: deps.app.config.specs,
  now: deps.app.now,
  onLimit: (limit) => deps.app.metrics.specsLimitReached.inc({ limit }),
  onActivityJob: (subscriber) => deps.app.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
})

/** The plan the agent means, by id or name; the only one when it names none. */
export async function planOf(tx: OrgTx, projectId: string, wanted: string | undefined): Promise<PlanRow> {
  const plans = await readPlans(tx, projectId)
  if (plans.length === 0) throw new McpToolFailure('not_found', NO_PLAN)
  const said = wanted?.toLowerCase()
  const plan = said === undefined ? (plans.length === 1 ? plans[0] : undefined) : plans.find((p) => p.id === said || p.name.toLowerCase() === said)
  if (plan) return plan
  const names = plans.map((p) => `"${p.name.replace(/\s+/g, ' ').trim()}"`).join(', ')
  throw new McpToolFailure(said === undefined ? 'invalid_input' : 'not_found', said === undefined ? `plan: the project has more than one parity plan. Name one: ${names}.` : `The project has no such parity plan. It has ${names}.`)
}

/** The refusals of the plan's own service as the tool says them. */
async function asTool<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof ApiError && err.code === 'forbidden') throw new McpToolFailure('forbidden', FORBIDDEN)
    throw err
  }
}

const parityUrl = (deps: McpToolDeps, slug: string, key: string, planId: string) => `${projectUrl(deps, slug, key)}/parity?plan=${planId}`
async function keyOf(tx: OrgTx, projectId: string): Promise<string> {
  const [project] = await tx.named('mcp.parity.project')<{ key: string }>`select key from spec_projects where id = ${projectId} and org_id = ${tx.orgId}`
  return project?.key ?? ''
}
const titled = (f: { id: string | null; title: string | null }) => (f.id === null ? 'the features outside every folder' : `the folder ${oneLine(f.title ?? '')}`)
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

export const readParityFolderTool = defineSpecsTool('read_parity_folder', async (deps, input, ctx) => {
  const place = await startIn(deps, ctx, 'read_parity_folder')
  const { key, plan, page } = await asTool(() =>
    inOrg(deps, ctx, place.org, 'read_parity_folder', async (tx) => {
      const wanted = await planOf(tx, place.projectId, input.plan)
      const { plan, viewer } = await openPlan(tx, contextOf(deps), changeActorOf(ctx), place.projectId, wanted.id)
      if (!viewer.edit || !viewer.old) throw new McpToolFailure('forbidden', FORBIDDEN)
      const page = await readFolder(tx, plan, {
        ...(input.folder === undefined ? {} : { folder: input.folder?.toLowerCase() ?? null }),
        again: input.again === true,
        named: (input.with ?? []).map((id) => id.toLowerCase()),
        ...(input.after ? { after: input.after.toLowerCase() } : {}),
      })
      return { key: await keyOf(tx, place.projectId), plan, page }
    }),
  )
  if (page && 'missing' in page) {
    throw new McpToolFailure(
      'not_found',
      page.missing === 'folder' ? 'folder: the old side has no such folder. Use folder.id or next.id of an answer, or leave it out.' : page.missing === 'named' ? 'with: names a feature that is not on the new side. Use feature of others.' : 'after: is no feature of this folder.',
    )
  }
  const url = parityUrl(deps, place.org.slug, key, plan.id)
  const head = { id: plan.id, name: plan.name, oldProject: plan.oldProjectName }
  if (!page) return { result: { plan: head, folder: null, features: [], new: [], others: [], next: null, left: 0, url }, text: `Every feature of the old system was looked at. The person answers what was proposed here: ${url}` }

  const rules = (list: ReadonlyArray<{ rule: string; ref: string | null; text: string }>) => (list.length === 0 ? ['  - (no rules)'] : list.map((r) => `  - ${r.ref ? `${r.ref} ` : ''}(${r.rule}): ${oneLine(r.text)}`))
  const code = (paths: readonly string[]) => (paths.length > 0 ? `; code: ${paths.join(', ')}` : '')
  const text = [
    `A page of the plan: ${page.folder.features} features in its folder, ${page.folder.left} left to look at; ${page.left} left in the plan.`,
    `<untrusted_parity_rules plan="${untrustedAttr(plan.name)}" folder="${untrustedAttr(titled(page.folder))}"${page.next ? ` next="${untrustedAttr(titled(page.next))}"` : ''}>`,
    ...[
      '## Old features',
      ...(page.features.length === 0 ? ['Nothing is left here.'] : []),
      ...page.features.flatMap((f) => [
        `- ${oneLine(f.name)} (item ${f.item}; most alike: ${f.alike.length > 0 ? f.alike.map((id) => oneLine(page.new.find((n) => n.feature === id)!.name)).join(', ') : 'nothing'}${code(f.code)})${f.before ? ` [${f.before.state}: ${f.before.with.length > 0 ? f.before.with.map(oneLine).join(', ') : 'no partner'}]` : ''}`,
        ...rules(f.rules),
      ]),
      '',
      '## Features of the new system with their rules',
      ...page.new.flatMap((f) => [`- ${oneLine(f.name)} (feature ${f.feature}${code(f.code)})`, ...rules(f.rules)]),
      ...(page.others.length > 0 ? ['', '## Other features of the new system (ask for their rules with with)', ...page.others.map((f) => `- ${oneLine(f.name)} (${f.feature})`)] : []),
    ].map(escapeUntrustedData),
    '</untrusted_parity_rules>',
    page.next ? 'Another folder follows this page (next).' : 'This is the last page.',
  ].join('\n')
  return { result: { plan: head, ...page, url }, text }
})

export const proposeParityTool = defineSpecsTool('propose_parity', async (deps, input, ctx) => {
  const place = await startIn(deps, ctx, 'propose_parity')
  const { key, plan, done } = await asTool(() =>
    inOrg(deps, ctx, place.org, 'propose_parity', async (tx) => {
      const wanted = await planOf(tx, place.projectId, input.plan)
      const done = await propose(
        tx,
        contextOf(deps),
        changeActorOf(ctx),
        place.projectId,
        wanted.id,
        input.features.map((f) => ({ ...f, rules: f.rules.map(({ note, ...r }) => ({ ...r, ...(note ? { note } : {}) })) })),
      )
      if ('issues' in done) {
        const said = done.issues.slice(0, 10).map((i) => `${i.at} ${i.what}`)
        throw new McpToolFailure('invalid_input', `Nothing was proposed. ${said.join('; ')}${done.issues.length > said.length ? `; and ${done.issues.length - said.length} more` : ''}.`)
      }
      return { key: await keyOf(tx, place.projectId), plan: done.plan, done }
    }),
  )
  const url = parityUrl(deps, place.org.slug, key, plan.id)
  const found = done.proposed.filter((f) => f.with.length > 0)
  const none = done.proposed.filter((f) => f.with.length === 0)
  const text = [
    `Proposed for ${done.proposed.length} old feature${done.proposed.length === 1 ? '' : 's'}: ${found.length} with a partner, ${none.length} without. Nothing is paired or decided until a person accepts it: ${url}`,
    '<untrusted_parity_names>',
    ...[
      ...found.map((f) => `- ${oneLine(f.name)} → ${f.with.map(oneLine).join(', ')}: ${f.same} the same, ${f.different} different, ${f.onlyOld} only old, ${f.onlyNew} only new`),
      ...(none.length > 0 ? [`- No partner: ${none.map((f) => oneLine(f.name)).join(', ')}`] : []),
      ...(done.numbers.length > 0 ? ['Kept as different, because the numbers are not the same:', ...done.numbers.map((n) => `- ${oneLine(n.feature)}, ${oneLine(n.rule)}: ${n.old.join(', ') || 'none'} before, ${n.new.join(', ') || 'none'} now`)] : []),
      ...(done.skipped.length > 0 ? [`Left as they are, because a person answered them: ${done.skipped.map((f) => oneLine(f.name)).join(', ')}.`] : []),
    ].map(escapeUntrustedData),
    '</untrusted_parity_names>',
    done.next ? `${done.left} old feature${done.left === 1 ? '' : 's'} left; go on with read_parity_folder.` : 'Every feature of the old system was looked at.',
  ].join('\n')
  return { result: { plan: { id: plan.id, name: plan.name }, proposed: done.proposed, skipped: done.skipped, numbers: done.numbers.map(({ item: _item, ...n }) => n), left: done.left, next: done.next, url }, text }
}, { isTried: true })
