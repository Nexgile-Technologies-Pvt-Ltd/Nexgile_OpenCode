/** What holds in a unit, in words (ORG-3, docs/agents/units.md#rules-from-above). Without React. */
import type { TFunction } from 'i18next'
import { SYSTEMS, type SystemSummary } from '@nexgile/agent-connectors/systems'
import { CONTENT_PLACES, CONTENT_SHAPES, isStricter, SHAPES_BY_CHOICE, STRICTER_RULES } from '@nexgile/agent-spec/content'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_UNIT_LIMIT_LIMITS, type StudioUnitContent, type StudioUnitHolds, type StudioUnitLimit, type StudioUnitRef, type StudioUnitRuleField, type StudioUnitRuleSet, type StudioUnitRules } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { detailsOf, detailString, reasonOf } from '../../shell/errors'
import type { AccessProblem } from '../access/access-words'
import { limitIn } from './limits-words'
import { dollars, unitProblem } from './unit-words'

/** The rows of the card about rules, in their order. The limits have a card of their own (limits-words.ts). */
export const FIELDS = ['content', 'models', 'connections', 'monthUsd', 'approverOfUnit'] as const satisfies readonly StudioUnitRuleField[]
export type RuleRow = (typeof FIELDS)[number]

const APPS: ReadonlyMap<string, SystemSummary> = new Map(SYSTEMS.map((app) => [app.id, app]))
/** By name. A system that the catalogue does not have any more is called by its id. */
export const appName = (id: string): string => APPS.get(id)?.name ?? id

/** So many names stand on the page. */
const NAMES = 4

export interface Said {
  text: string
  /** Below it, smaller: what is meant by the number. */
  names?: string
  /** Each on a line of its own. */
  lines?: readonly string[]
}

/** The first names, and how many more there are. */
function firstOf(t: TFunction, names: readonly string[]): string {
  const more = names.length - NAMES
  return formatList(more > 0 ? [...names.slice(0, NAMES), t('studio.access.refused.more', { count: more, number: formatNumber(more) })] : names)
}

type Connections = StudioUnitHolds['connections']
/** The ones that hold, when only some do. */
export const onlyOf = ({ only, not }: Connections): string[] | null => only && only.filter((id) => !not.includes(id))
const connectionsKey = (connections: Connections): string => JSON.stringify([onlyOf(connections)?.toSorted() ?? null, connections.only ? [] : connections.not.toSorted()])

export function modelsSaid(t: TFunction, models: StudioUnitHolds['models'], above: StudioUnitHolds['models'] = null): Said {
  if (models === null) return { text: t('studio.unit.rule.all') }
  const values = { count: models.length, number: formatNumber(models.length) }
  return { text: models.length === 0 ? t('studio.unit.rule.none') : t(above ? 'studio.unit.rule.ofThem' : 'studio.unit.rule.allowed', values), ...(models.length > 0 && { names: firstOf(t, models) }) }
}

export function connectionsSaid(t: TFunction, connections: Connections, above?: Connections): Said {
  const only = onlyOf(connections)
  if (only) {
    const values = { count: only.length, number: formatNumber(only.length) }
    return only.length === 0 ? { text: t('studio.unit.rule.none') } : { text: t(above?.only ? 'studio.unit.rule.ofThem' : 'studio.unit.rule.allowed', values), names: firstOf(t, only.map(appName)) }
  }
  const { not } = connections
  if (not.length === 0) return { text: t('studio.unit.rule.all') }
  return { text: t('studio.unit.rule.allBut', { names: firstOf(t, not.map(appName)) }) }
}

export const contentLine = (t: TFunction, { kind, place, rule }: StudioUnitContent): string =>
  t('studio.unit.content.line', { kind: t(`studio.unit.contentKind.${kind}`), place: t(`studio.unit.contentPlace.${place}`), rule: t(`studio.unit.contentRule.${rule}`) })

export function contentSaid(t: TFunction, content: readonly StudioUnitContent[]): Said {
  if (content.length === 0) return { text: t('studio.unit.rule.content.none') }
  const lines = content.slice(0, NAMES).map((one) => contentLine(t, one))
  const more = content.length - NAMES
  return { text: t('studio.unit.rule.content.more', { count: content.length, number: formatNumber(content.length) }), lines: more > 0 ? [...lines, t('studio.access.refused.more', { count: more, number: formatNumber(more) })] : lines }
}

const same = (a: StudioUnitRef | null, b: StudioUnitRef | null): boolean => (a?.id ?? null) === (b?.id ?? null)

/** `of`: the place about which it is said. A budget from above is shared with everything below the place that has it. */
export function budgetSaid(t: TFunction, budget: StudioUnitHolds['budget'], of: StudioUnitRef | null, orgName: string): Said {
  if (!budget) return { text: t('studio.unit.rule.budget.none') }
  const text = t('studio.unit.rule.budget.amount', { amount: dollars(budget.monthUsd) })
  return same(budget.of, of) ? { text } : { text, names: t('studio.unit.rule.budget.shared', { name: written(budget.of?.name ?? orgName) }) }
}

export const approverSaid = (t: TFunction, approverOf: StudioUnitRef | null): Said => ({ text: approverOf ? t('studio.unit.rule.approver.of', { name: written(approverOf.name) }) : t('studio.unit.rule.approver.anybody') })

/** What stands in one row: what comes from above, and what holds here. `isSame`: the place adds nothing to it. */
export function rowOf(t: TFunction, field: RuleRow, { above, here, unit }: Pick<StudioUnitRules, 'above' | 'here' | 'unit'>, orgName: string): { above: Said; here: Said; isSame: boolean } {
  switch (field) {
    case 'models':
      return { above: modelsSaid(t, above.models), here: modelsSaid(t, here.models, above.models), isSame: JSON.stringify(above.models?.toSorted() ?? null) === JSON.stringify(here.models?.toSorted() ?? null) }
    case 'connections':
      return { above: connectionsSaid(t, above.connections), here: connectionsSaid(t, here.connections, above.connections), isSame: connectionsKey(above.connections) === connectionsKey(here.connections) }
    case 'content': {
      const isThere = (one: StudioUnitContent) => above.content.some(({ kind, place, rule }) => kind === one.kind && place === one.place && rule === one.rule)
      const more = here.content.filter((one) => !isThere(one))
      return { above: contentSaid(t, above.content), here: contentSaid(t, more), isSame: more.length === 0 }
    }
    case 'monthUsd':
      return { above: budgetSaid(t, above.budget, null, orgName), here: budgetSaid(t, here.budget, unit, orgName), isSame: (above.budget?.monthUsd ?? null) === (here.budget?.monthUsd ?? null) && same(above.budget?.of ?? null, here.budget?.of ?? null) }
    case 'approverOfUnit':
      return { above: approverSaid(t, above.approverOf), here: approverSaid(t, here.approverOf), isSame: same(above.approverOf, here.approverOf) }
  }
}

export const NOTHING: StudioUnitRuleSet = { models: null, connections: null, monthUsd: null, approverOfUnit: false, content: [], limits: [] }
/** The set that the person writes, as it is now. */
export const setOf = ({ sets, writes }: StudioUnitRules): { rules: StudioUnitRuleSet; number: number } => sets.find(({ layer }) => layer === writes?.layer) ?? { rules: NOTHING, number: 0 }

/** Lists in one order, and amounts as numbers: the service keeps them in an order of its own, and 4000.50 as 4000.5. */
function plain(one: unknown): unknown {
  if (Array.isArray(one)) return one.map((each) => JSON.stringify(plain(each))).toSorted()
  if (one !== null && typeof one === 'object') return Object.fromEntries(Object.entries(one).toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([name, value]) => [name, plain(value)]))
  return typeof one === 'string' && /^\d+(?:\.\d+)?$/.test(one) ? Number(one) : one
}
/** Whether a set says everything that somebody wrote for it. */
export const isSaidIn = (rules: StudioUnitRuleSet, part: Partial<StudioUnitRuleSet>): boolean =>
  (Object.keys(part) as StudioUnitRuleField[]).every((field) => JSON.stringify(plain(rules[field])) === JSON.stringify(plain(part[field])))

/** The least that may be written about a kind of data in a place, when something above says more than nothing about it. */
export const leastOf = (above: readonly StudioUnitContent[], kind: string, place: string): string | null => above.find((one) => one.kind === kind && one.place === place)?.rule ?? null
/** What can be chosen for it. */
export const rulesFor = (above: readonly StudioUnitContent[], kind: string, place: string): readonly string[] => {
  const least = leastOf(above, kind, place)
  return STRICTER_RULES.filter((rule) => least === null || rule === least || isStricter(rule, least))
}
/** The kinds that a line can be about. Those that an area asks for one by one come with the group `saf`, and one that a line has already stays (GRD-7). */
export const kindsFor = (hasMore: boolean, now?: string): readonly string[] => CONTENT_SHAPES.filter((kind) => hasMore || kind === now || !SHAPES_BY_CHOICE.some((one) => one === kind))
/** The first kind and place about which nothing is written yet, for a new line. */
export function nextContent(content: readonly StudioUnitContent[], above: readonly StudioUnitContent[], kinds: readonly string[] = CONTENT_SHAPES): StudioUnitContent | null {
  for (const kind of kinds) {
    for (const place of CONTENT_PLACES) {
      if (content.some((one) => one.kind === kind && one.place === place)) continue
      const rules = rulesFor(above, kind, place)
      return { kind, place, rule: rules.includes('hide') ? 'hide' : rules[0]! }
    }
  }
  return null
}

const LOOSER: Readonly<Record<string, string>> = { 'rules.models': 'studio.unit.refused.looser.models', 'rules.connections': 'studio.unit.refused.looser.connections', 'rules.monthUsd': 'studio.unit.refused.looser.budget', 'rules.content': 'studio.unit.refused.looser.content' }
/** What the service says about a limit over several Runtimes, by its reason. */
const LIMITS: Readonly<Record<string, string>> = { over_already: 'studio.unit.refused.over', too_long: 'studio.unit.refused.far', reason_missing: 'studio.unit.refused.why' }
function limitProblem(t: TFunction, error: unknown): AccessProblem | null {
  const reason = reasonOf(error) ?? ''
  const { names: [first = ''] = [] } = detailsOf(error) as { names?: readonly string[] }
  // the one above, such as "day tokens 1000"
  const [per, what, most = ''] = first.split(' ') as [StudioUnitLimit['per'], StudioUnitLimit['what'], string?]
  if (reason === 'looser') return { key: 'studio.unit.refused.looser.limits', values: { limit: limitIn(t, { per, what }, most) }, isRefusal: true }
  const key = LIMITS[reason]
  return key ? { key, values: { days: formatNumber(STUDIO_UNIT_LIMIT_LIMITS.moreDays) }, isRefusal: true } : null
}

/** Why a set of rules was refused. */
export function ruleProblem(t: TFunction, error: unknown): AccessProblem {
  const field = detailString(error, 'field') ?? ''
  const ofLimit = field === 'rules.limits' ? limitProblem(t, error) : null
  if (ofLimit) return ofLimit
  const key = reasonOf(error) === 'looser' ? LOOSER[field] : undefined
  if (!key) return unitProblem(t, error)
  const { names = [] } = detailsOf(error) as { names?: readonly string[] }
  return { key, values: { names: firstOf(t, field === 'rules.connections' ? names.map(appName) : names), most: field === 'rules.monthUsd' && names[0] ? dollars(names[0]) : '' }, isRefusal: true }
}
