/**
 * What holds in the units of an organisation (ORG-3, docs/agents/units.md#rules-from-above): who writes it, and what a place gets from above.
 *
 * - Whoever manages the unit above writes what a unit is given; at the top Owners and Admins do. Whoever manages the unit adds rules of its own.
 *   Who only looks after its people writes the budget and nothing else.
 * - A set of rules is never looser than what is above it: 400 `looser`, with the rule and what it may be. When something above becomes stricter
 *   later, that holds below at once, because the sets of a line are joined each time.
 * - A change names the set that the person saw. When there is another one now they are told, and nothing changes.
 */
import { contentProblem } from '@nexgile/agent-spec/content'
import { SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_UNIT_COMPANY, STUDIO_UNIT_RULE_FIELDS, studioUnitRuns, type StudioUnitHolds, type StudioUnitRuleField, type StudioUnitRuleLayer, type StudioUnitRules, type StudioUnitRuleSet, type StudioUnitRulesWrite,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { person } from '../projects/store.ts'
import { tellAllRuntimes } from '../runtimes/orders.ts'
import { noUnitRight } from './rights.ts'
import { approversIn, holdsWith, insertRules, looserThan, modelsTold, NOTHING, numberOfSet, rulesOfLine, runtimesThatTake, type RuleSetRow } from './rules-store.ts'
import { meanwhile, openUnit, record, runsAll, type UnitsActor, type UnitsEnv } from './service.ts'
import { costOf, findUnit, holdTree, lineOf, runsOf, type UnitId, type UnitRow } from './store.ts'

/** The ready connections by their ids, with the names that people read. */
const APPS: ReadonlyMap<string, string> = new Map(SUMMARIES.map(({ id, name }) => [id, name]))

const placeOf = async (tx: OrgTx, by: UnitsActor, place: string): Promise<UnitRow | null> => (place === STUDIO_UNIT_COMPANY ? null : openUnit(tx, by, place))

/** The set that this person writes. Null: none. */
async function writesIn(tx: OrgTx, by: UnitsActor, unit: UnitRow | null): Promise<StudioUnitRules['writes']> {
  if (!unit) return runsAll(by) ? { layer: 'own', budgetOnly: false } : null
  const parent = unit.parentId === null ? null : await findUnit(tx, by.userId, unit.parentId)
  const above = parent ? runsOf(parent) : runsAll(by) ? 'all' : 'nothing'
  const here = runsOf(unit)
  if (above === 'all') return { layer: 'given', budgetOnly: false }
  if (here === 'all') return { layer: 'own', budgetOnly: false }
  if (studioUnitRuns(above, 'people')) return { layer: 'given', budgetOnly: true }
  return here === 'people' ? { layer: 'own', budgetOnly: true } : null
}

const isOf = (unit: UnitRow | null, layer?: StudioUnitRuleLayer) => (set: RuleSetRow): boolean => (set.unit?.id ?? null) === (unit?.id ?? null) && (layer === undefined || set.layer === layer)

/** What holds above the set that the person writes: also what the unit was given, when they write its own rules. */
function aboveOf(sets: readonly RuleSetRow[], unit: UnitRow | null, writes: StudioUnitRules['writes']): StudioUnitHolds {
  const [here, isGiven] = [isOf(unit), isOf(unit, 'given')]
  return holdsWith(sets.filter((set) => !here(set) || (writes?.layer === 'own' && isGiven(set))))
}

export async function viewRules(env: UnitsEnv, tx: OrgTx, by: UnitsActor, place: string): Promise<StudioUnitRules> {
  const unit = await placeOf(tx, by, place)
  const [sets, writes] = [await rulesOfLine(tx, unit?.path ?? []), await writesIn(tx, by, unit)]
  const holds = holdsWith(sets)
  const layers: StudioUnitRuleLayer[] = unit ? ['given', 'own'] : ['own']
  return {
    unit: unit && { id: unit.id, name: unit.name },
    above: aboveOf(sets, unit, writes),
    here: holds,
    sets: layers.map((layer) => {
      const set = sets.find(isOf(unit, layer))
      return { layer, number: set?.number ?? 0, rules: set?.rules ?? NOTHING, by: set ? person(set.by, set.byName) : null, at: set?.at.toISOString() ?? null, ...(set?.reason && { reason: set.reason }) }
    }),
    writes,
    ...(await costOf(tx, unit?.id ?? null, `${new Date(env.now()).toISOString().slice(0, 8)}01`)),
    modelsKnown: await modelsTold(tx),
    approvers: { now: await approversIn(tx, unit?.id ?? null, holds.approverOf?.id ?? null), ofUnit: await approversIn(tx, unit?.id ?? null, unit?.id ?? null) },
    runtimes: await runtimesThatTake(tx, unit?.id ?? null),
  }
}

/** What somebody wrote, as it is kept: each list, and each rule in it, in one order, so that the same rules are the same set. The database has an order of its own. */
function inOrder({ models, connections, monthUsd, approverOfUnit, content }: StudioUnitRuleSet): StudioUnitRuleSet {
  const byName = (list: readonly string[]) => list.toSorted((a, b) => (a < b ? -1 : 1))
  return {
    models: models && byName(models),
    connections: connections && ('only' in connections ? { only: byName(connections.only) } : { not: byName(connections.not) }),
    monthUsd: monthUsd && monthUsd.replace(/\.(\d)$/, '.$10').replace(/\.00$/, '').replace(/(\.\d)0$/, '$1'), approverOfUnit,
    content: content.map(({ kind, place, rule }) => ({ kind, place, rule })).toSorted((a, b) => (`${a.place} ${a.kind}` < `${b.place} ${b.kind}` ? -1 : 1)),
  }
}
const changedIn = (now: StudioUnitRuleSet, before: StudioUnitRuleSet): StudioUnitRuleField[] => STUDIO_UNIT_RULE_FIELDS.filter((field) => JSON.stringify(now[field]) !== JSON.stringify(before[field]))

const invalid = (reason: string, field: StudioUnitRuleField, message: string, names: readonly string[] = []): ApiError =>
  new ApiError('validation_failed', message, { details: { reason, field: `rules.${field}`, names: names.slice(0, 20) } })

/** What nobody can have meant: names that do not exist, and rules that the whole organisation cannot have. */
function requireKnown(rules: StudioUnitRuleSet, unit: UnitRow | null): void {
  const apps = rules.connections ? ('only' in rules.connections ? rules.connections.only : rules.connections.not) : []
  const unknown = apps.filter((id) => !APPS.has(id))
  if (unknown.length > 0) throw invalid('unknown_connection', 'connections', `There is no ready connection "${unknown[0]}".`, unknown)
  const wrong = rules.content.filter((one) => contentProblem(one) !== null)
  if (wrong.length > 0) throw invalid('unknown_content', 'content', `The content checks know no "${wrong[0]![contentProblem(wrong[0]!)!]}".`)
  const [places, seen] = [rules.content.map(({ kind, place }) => `${kind} ${place}`), new Set<string>()]
  const twice = places.filter((one) => seen.size === seen.add(one).size)
  if (twice.length > 0) throw invalid('named_twice', 'content', 'There are two rules for the same kind of data on the same way.', twice)
  if (unit) return
  if (rules.approverOfUnit) throw invalid('not_for_all', 'approverOfUnit', 'Everybody belongs to the whole organisation, so this rule is only for a unit.')
  if (rules.content.length > 0) throw invalid('not_for_all', 'content', 'What the content checks do in the whole organisation is not written here.')
}

const LOOSER: Record<'models' | 'connections' | 'monthUsd' | 'content', (names: readonly string[]) => string> = {
  models: (names) => `The rules above do not allow ${names.length === 1 ? 'the model' : 'the models'} ${names.slice(0, 5).join(', ')}.`,
  connections: (names) => `The rules above do not allow ${names.length === 1 ? 'the connection' : 'the connections'} ${names.slice(0, 5).map((id) => APPS.get(id) ?? id).join(', ')}.`,
  monthUsd: ([most]) => `The budget above is ${most} USD a month, and a unit cannot have more than that.`,
  content: () => 'The rules above are stricter about this kind of data.',
}

export async function writeRules(env: UnitsEnv, tx: OrgTx, by: UnitsActor, place: string, { rules: said, was, reason }: StudioUnitRulesWrite): Promise<StudioUnitRules> {
  // what is above stays as it is until this is written, and so does the tree
  await holdTree(tx, 'change')
  const unit = await placeOf(tx, by, place)
  const writes = await writesIn(tx, by, unit)
  if (!writes) throw noUnitRight('studio.unit.manage', unit?.id ?? null, 'unit_right', unit ? 'You may not write rules for this unit. Whoever manages it can.' : 'Only Owners and Admins write what holds for the whole organisation.')
  const { layer } = writes
  const sets = await rulesOfLine(tx, unit?.path ?? [])
  const [rules, before] = [inOrder(said), inOrder(sets.find(isOf(unit, layer))?.rules ?? NOTHING)]
  const changed = changedIn(rules, before)
  if (changed.length === 0) return viewRules(env, tx, by, place)
  const number = await numberOfSet(tx, unit?.id ?? null, layer)
  if (number !== was) throw meanwhile()
  if (writes.budgetOnly && changed.some((field) => field !== 'monthUsd')) {
    throw noUnitRight('studio.unit.manage', unit!.id, 'budget_only', 'You look after the people and the budget of this unit. Its other rules are for whoever manages it.')
  }
  requireKnown(rules, unit)
  // what became stricter above meanwhile holds anyway: only what the person changed is asked for
  const [looser] = looserThan(aboveOf(sets, unit, writes), rules).filter(({ field }) => changed.includes(field))
  if (looser) throw invalid('looser', looser.field, `${LOOSER[looser.field](looser.names)} A unit can be stricter than what is above it, never looser.`, looser.names)
  await insertRules(tx, { unitId: unit?.id ?? null, layer, number: number + 1, rules, userId: by.userId, at: new Date(env.now()), reason: reason || null })
  // the connected Runtimes hear of it at once
  await tellAllRuntimes(tx)
  // the set before is gone after some more changes, so what a budget was stays here
  const more = { changed, ...(changed.includes('monthUsd') && { budgetWas: before.monthUsd, budget: rules.monthUsd }), ...(reason && { reason }) }
  if (unit) await record(env, tx, by, 'studio.unit.rules_written', { type: 'org_unit', id: unit.id }, { layer, number: number + 1, ...more })
  else await env.audit.record({ orgId: tx.orgId, actor: by.audit, action: 'studio.company.rules_written', target: { type: 'organization', id: tx.orgId }, outcome: 'success', ...by.meta, details: { number: number + 1, ...more } }, tx)
  return viewRules(env, tx, by, place)
}

/** What holds for something of this unit, whoever asks: null for the whole organisation. */
export const rulesFor = async (tx: OrgTx, unitId: UnitId): Promise<StudioUnitHolds> => holdsWith(await rulesOfLine(tx, await lineOf(tx, unitId)))
