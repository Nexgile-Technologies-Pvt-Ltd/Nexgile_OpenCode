/**
 * `list_measurements` (IMP-8): what the customer measured of the system that runs today, as the project's page Measurements
 * shows it: each name with its average, its worst day, its period, the change since the values before and the requirements that
 * were set from it. With `system`, also what is worth measuring (`TO_MEASURE`).
 *
 * - Every client with `specs:read` has it. What it says is computed: no tool brings a file, and none removes one.
 * - `feature_disabled`, and not listed, while the kill switch `specs.measurements` is off.
 * - Names and values never go into a log line or an audit entry.
 */
import type { Measurement } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { changeWords, hasTarget, kindOfMeasurement, marginUnitOf, measuredText, TO_MEASURE } from '@nexgile/spec-model/measured-targets'
import type { QualitySystem } from '@nexgile/spec-model/quality-catalogue'
import { MEASUREMENTS_FLAG, measurementsOfProject } from '../../specs/measurements/service.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, findOne, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'

/** What the tools answer while `specs.measurements` is off. */
export const MEASUREMENTS_OFF = 'Measured values of the system that runs today are turned off for now in this organisation.'

export const measurementToolsOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  deps.app.flags.isEnabled(MEASUREMENTS_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

/** One name of the answer. The tests of the skills answer with it too. */
export function measuredEntry({ series: s, change, places }: Pick<Measurement, 'series' | 'change' | 'places'>) {
  const words = (value: number) => measuredText(value, s.dimension, 'en')
  return {
    name: s.name,
    average: words(s.average),
    p95: s.p95 === null ? null : words(s.p95),
    worst: words(s.worst),
    worstFrom: s.worstAt.from,
    worstOn: s.worstAt.to,
    values: s.values,
    from: s.from,
    to: s.to,
    hasMonthEnd: s.hasMonthEnd,
    change: change && changeWords(change, s.dimension),
    marginIn: hasTarget(kindOfMeasurement(s)) ? marginUnitOf(s.dimension) : null,
    requirements: places.map((p) => ({ document: p.documentId, spec: p.specSlug, criterion: p.anchor, proposed: p.proposed, limit: words(p.limit), ...(p.reworded && { reworded: p.reworded }), changed: p.changed, beyond: p.beyond })),
  }
}
/** The line of one name in the answer's text. A value of a month or of several days is of all of them: it has no worst day. */
export function measuredLine(m: ReturnType<typeof measuredEntry>): string {
  const worstOf = m.worstFrom === m.worstOn ? `on ${m.worstOn}` : `in the whole of ${m.worstFrom} to ${m.worstOn}`
  const values = `${m.values} ${m.values === 1 ? 'value' : 'values'}`
  return `- **${m.name}**: ${m.average} on average${m.p95 === null ? '' : `, 95 of 100 within ${m.p95}`}, at worst ${m.worst} ${worstOf} (${values}, ${m.from} to ${m.to}${m.hasMonthEnd ? '' : '; without the end of a month'})${m.change ? `; ${m.change} ${/\bsame\b/.test(m.change) ? 'as' : 'than'} before` : ''}${m.marginIn ? '' : '; no target is made of it'}`
}
export const whatToMeasure = (system: QualitySystem) => TO_MEASURE.filter((m) => m.systems.includes(system)).map(({ name, unit, what }) => ({ name, unit, what }))

export const listMeasurementsTool = defineSpecsTool('list_measurements', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => measurementToolsOn(deps, ctx, o.id))
  if (orgs.length === 0) throw new McpToolFailure('feature_disabled', MEASUREMENTS_OFF, { flag: MEASUREMENTS_FLAG })
  const { org, hit: project } = await findOne(deps, ctx, orgs, 'list_measurements', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const read = await inOrg(deps, ctx, org, 'list_measurements', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: project.id })
    return measurementsOfProject(tx, project.id, { enabled: true, mayEdit: false })
  })

  const measurements = read.items.slice(0, SPECS_MCP_LIMITS.measurements).map(measuredEntry)
  const { system } = input
  const toMeasure = system && whatToMeasure(system)
  const omitted = read.itemsInAll - measurements.length
  const url = `${projectUrl(deps, org.slug, project.key)}/measurements`

  const text = [measurements.length === 0 ? `Nobody imported anything that was measured into ${project.key}: ${url}` : `Measured of the system that runs today (${project.key}): ${url}`]
  for (const m of measurements) {
    text.push(
      measuredLine(m),
      ...m.requirements.map((r) => `  - ${r.spec ? `${r.spec}, ` : ''}${r.criterion}${r.proposed ? ' (suggested)' : ''}: at most ${r.limit}${r.reworded ? ' when it was set, in words of its own since' : ''}${r.beyond ? '; what was measured last is beyond it' : r.changed ? '; needs a look, the values got worse' : ''}`),
    )
  }
  if (omitted > 0) text.push(`${omitted} more are on the page.`)
  if (toMeasure) text.push('', 'What to measure, one line of a CSV file (name, value, unit, period, source) for each value:', ...toMeasure.map((m) => `- ${m.name} (${m.unit}): ${m.what}`))
  return { result: { project: { id: project.id, key: project.key, name: project.name }, url, measurements, omitted, ...(toMeasure ? { toMeasure } : {}) }, text: text.join('\n') }
})
