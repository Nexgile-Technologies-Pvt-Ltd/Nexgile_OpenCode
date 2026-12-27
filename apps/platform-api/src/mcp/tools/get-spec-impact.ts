/**
 * `get_spec_impact` (IMP-1): what a spec touches, from the newest impact report of the spec that a person had made: the
 * numbers, what it started from, and the entries of each group with how each was found and over how many steps.
 *
 * - Reading only. The list comes from the code graph and the database: no tool adds an entry, removes one, marks one or
 *   has the spec looked at. An agent explains what is there.
 * - Read as the caller's person, now, as the Impact tab does: what they may not open is counted, never named.
 * - `feature_disabled`, and not listed, while the kill switch `specs.impact` is off.
 * - Of a rule: whether a test holds it, and the work item that holds how it behaves today (IMP-2). No tool makes such an item.
 * - Of the spec's API contracts (IMP-4): what they break for those who call them, compared now, with or without a report. It is not
 *   a part of the report; no tool writes the plan for it.
 * - Names, rules and places never go into a log line or an audit entry.
 */
import { IMPACT_GROUPS, openPointKey, type ImpactEntry, type ImpactGroupName, type ImpactStart } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import type { FlagKey } from '../../flags/registry.ts'
import { API_CALLERS_FLAG, apiReadEnv, apisJson, apisText, impactApis } from '../../specs/api-callers/index.ts'
import { IMPACT_FLAG } from '../../specs/impact/job.ts'
import { impactJson, readImpact, unreadRepositories } from '../../specs/impact/read.ts'
import { ODDITIES_FLAG } from '../../specs/open-points/oddities.ts'
import { OPEN_POINTS_FLAG } from '../../specs/open-points/service.ts'
import { getSpecRow } from '../../specs/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, findOne, findSpec, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'

/** What the tool answers while `specs.impact` is off. */
export const IMPACT_OFF = 'What a spec touches is turned off for now in this organisation.'

export const impactToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  deps.app.flags.isEnabled(IMPACT_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

const GROUP_NAMES: Record<ImpactGroupName, string> = {
  oddities: 'Looks wrong, and somebody may rely on it', routes: 'Routes', jobs: 'Jobs', code: 'Code', tests: 'Test files', rules: 'Rules', features: 'Features', designs: 'Designs', specs: 'Open specs', work_items: 'Work items', test_cases: 'Test cases', projects: 'Other projects',
}
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
const words = (s: string) => s.replaceAll('_', ' ')

/** What the report starts from: each file or name once, with the IDs of the rules that rest on it. */
export const startsText = (starts: readonly Pick<ImpactStart, 'name' | 'state' | 'rule'>[], total: number): string => {
  const places = new Map<string, Set<string>>()
  for (const s of starts) {
    const place = `${oneLine(s.name)}${s.state === 'found' ? '' : ` (${words(s.state)})`}`
    const refs = places.get(place) ?? new Set()
    if (s.rule?.ref) refs.add(oneLine(s.rule.ref))
    places.set(place, refs)
  }
  return `It starts from ${total}: ${[...places].map(([place, refs]) => (refs.size > 0 ? `${place} (${[...refs].join(', ')})` : place)).join('; ')}`
}

/** IMP-7: what a person said of what looks wrong. */
const ODDITY_WORDS: Record<string, string> = { keep: 'Kept on purpose', fix: 'To be fixed', unknown: 'Nobody knows yet' }

/** How many people marked an entry as it is now. Who they are and why one is not affected is on the page, not here. */
const marksOf = (e: ImpactEntry): { lookedAt: number; notAffected: number } => {
  const now = e.marks.filter((m) => !m.isChanged)
  return { lookedAt: now.filter((m) => m.mark === 'looked_at').length, notAffected: now.filter((m) => m.mark === 'not_affected').length }
}

const marksText = (e: ImpactEntry): string => {
  const { lookedAt, notAffected } = marksOf(e)
  if (lookedAt + notAffected === 0) return ' [open: nobody looked at it]'
  return ` [${[...(lookedAt > 0 ? [`looked at by ${lookedAt}`] : []), ...(notAffected > 0 ? [`not affected, says ${notAffected}`] : [])].join('; ')}]`
}

const lineOf = (e: ImpactEntry): string => {
  const place = e.file ? `${e.repository ? `${e.repository}: ` : ''}${e.file}${e.line === null ? '' : `:${e.line}`}` : null
  const odd = e.target?.kind === 'open_point' ? e.target : null
  const about = [`${words(e.how)}${e.through ? ` ${oneLine(e.through)}` : ''}`, `${e.steps} step${e.steps === 1 ? '' : 's'}`, ...(e.in ? [`${odd ? 'relied on by' : 'in'} ${oneLine(e.in)}`] : []), ...(e.project ? [`project ${e.project.key}`] : []), ...(e.tested === false ? ['no test'] : []), ...(e.hold ? [`today's behaviour held by ${e.hold.item}, ${words(e.hold.status)}`] : [])]
  if (odd) return `- ${ODDITY_WORDS[e.what] ?? 'Not decided yet'}: ${odd.number === null ? '' : `${openPointKey(odd.number)}, `}**${oneLine(e.name)}** (${about.join(', ')})${place ? ` ${place}` : ''}${marksText(e)}`
  return `- ${e.what ? `${words(e.what)} ` : ''}**${oneLine(e.name)}** (${about.join(', ')})${place ? ` ${place}` : ''}${marksText(e)}`
}

export const getSpecImpactTool = defineSpecsTool('get_spec_impact', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => impactToolOn(deps, ctx, o.id))
  if (orgs.length === 0) throw new McpToolFailure('feature_disabled', IMPACT_OFF, { flag: IMPACT_FLAG })
  const { org, hit: project } = await findOne(deps, ctx, orgs, 'get_spec_impact', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const { userId } = ctx.principal
  const isOn = (flag: FlagKey) => deps.app.flags.isEnabled(flag, { orgId: org.id, userId })
  const reader = { userId, readsTests: isOn('specs.tests'), readsOddities: isOn(OPEN_POINTS_FLAG) && isOn(ODDITIES_FLAG) }
  const read = await inOrg(deps, ctx, org, 'get_spec_impact', async (tx) => {
    const spec = await findSpec(tx, project.id, input.spec)
    if (!spec) throw new McpToolFailure('not_found', `The project ${project.key} has no spec ${input.spec}.`)
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: project.id, specId: spec.id })
    return readImpact(tx, (await getSpecRow(tx, spec.id))!, reader)
  })
  const { report, looking } = impactJson(read, await unreadRepositories({ db: deps.app.db, git: deps.app.git }, { orgId: org.id, userId }, read.done?.report), userId)

  // one group is asked for to read its entries: the contracts were in the answer before
  const apis = !input.group && isOn(API_CALLERS_FLAG) ? apisJson(await impactApis(apiReadEnv(deps.app), org.id, userId, read.spec.id)) : []

  const limit = input.group ? SPECS_MCP_LIMITS.impactGroupEntries : SPECS_MCP_LIMITS.impactEntries
  const groups = report ? IMPACT_GROUPS.filter((g) => (input.group ? g === input.group : report.groups[g].total > 0)).map((g) => ({ group: g, total: report.groups[g].total, hidden: report.groups[g].hidden, entries: report.groups[g].entries.slice(0, limit) })) : []
  const result = {
    project: { id: project.id, key: project.key, name: project.name },
    spec: { slug: read.spec.slug, title: read.spec.title },
    url: `${projectUrl(deps, org.slug, project.key)}/s/${encodeURIComponent(read.spec.slug)}/impact`,
    looking: looking !== null,
    report: report && {
      lookedAt: report.finishedAt,
      old: report.old?.why ?? [],
      counts: report.counts,
      missing: report.missing,
      starts: report.starts.slice(0, SPECS_MCP_LIMITS.impactStarts).map((s) => ({ origin: s.origin, name: s.name, repository: s.repository, state: s.state, rule: s.rule && (s.rule.ref ?? s.rule.text), risk: s.risk })),
      startsTotal: report.starts.length,
      open: report.open,
      groups: groups.map(({ entries, ...g }) => ({
        ...g,
        entries: entries.map((e) => ({ name: e.name, what: e.what, how: e.how, steps: e.steps, in: e.in, through: e.through, repository: e.repository, file: e.file, line: e.line, url: e.url, project: e.project?.key ?? null, tested: e.tested, ...marksOf(e), heldBy: e.hold && { item: e.hold.item, status: e.hold.status, tests: e.hold.tests } })),
      })),
    },
    apis,
  }
  if (!report) {
    const wait = looking ? 'It is being worked out now: read it again in a minute.' : `Nobody has looked at it yet. A person does that with Look at the impact on ${result.url}.`
    return { result, text: [`What ${oneLine(read.spec.title)} touches is not known. ${wait}`, ...apisText(apis)].join('\n') }
  }
  const { counts: n } = report
  // what the person may open: only that can be marked, and only that is counted as open
  const listed = IMPACT_GROUPS.reduce((sum, g) => sum + report.groups[g].total - report.groups[g].hidden, 0)
  const tests = n.rulesWithoutTest === null ? '' : ` (no test was found for ${n.rulesWithoutTest} of them${n.rulesTestUnknown ? `, and for ${n.rulesTestUnknown} it is not known` : ''})`
  const text = [
    `${oneLine(read.spec.title)} touches ${n.files} files in ${n.modules} folders, ${n.routes} routes, ${n.jobs} jobs and ${n.rules} rules${tests}. Looked at on ${report.finishedAt.slice(0, 10)}${report.old ? `, and old since: ${report.old.why.join(', ')} changed` : ''}.`,
    ...(listed === 0 ? [] : [`${report.open === 0 ? 'Every entry was looked at: somebody marked each one as it is now.' : `${report.open} ${report.open === 1 ? 'entry is' : 'entries are'} open: nobody marked ${report.open === 1 ? 'it' : 'them'} as looked at or as not affected yet.`} Who marked an entry, and why one is not affected, is on the page: ${result.url}`]),
    ...(report.missing.length > 0 ? [`Not looked at: ${report.missing.map((m) => `${words(m.reason)}${m.repository ? ` (${m.repository})` : ''}`).join('; ')}.`] : []),
    ...(result.report!.starts.length > 0 ? [startsText(report.starts.slice(0, SPECS_MCP_LIMITS.impactStarts), report.starts.length)] : ['It starts from nothing: the spec changes no rule with evidence in the code, its design names no file, and nobody added a name.']),
    ...groups.flatMap((g) => [`${GROUP_NAMES[g.group]} (${g.total}):`, ...g.entries.map(lineOf), ...(g.hidden > 0 ? [`- ${g.hidden} more that you cannot open`] : []), ...(g.total - g.hidden > g.entries.length ? [`- ${g.total - g.hidden - g.entries.length} more${input.group ? '' : `: call again with group ${g.group}`}`] : [])]),
    ...apisText(apis),
  ]
  return { result, text: text.join('\n') }
})
