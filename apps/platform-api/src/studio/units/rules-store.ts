/**
 * What holds in the units of an organisation, in the database (ORG-3; migration 0492_org_unit_rules.sql says what the rows mean), and how the
 * sets of a line go together. The rules about who writes them are in rules.ts.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_UNIT_RULE_LIMITS as L, type StudioUnitContent, type StudioUnitHolds, type StudioUnitLimit, type StudioUnitRef, type StudioUnitRuleLayer, type StudioUnitRuleSet } from '@nexgile/platform-client'
import { isStricter } from '@nexgile/agent-spec/content'
import { runsStudio } from '../access/store.ts'
import { textList, uuidList } from '../lists.ts'
import { approves } from '../rights.ts'
import { peopleOf } from './people-store.ts'
import type { UnitId } from './store.ts'

export const NOTHING: StudioUnitRuleSet = { models: null, connections: null, monthUsd: null, approverOfUnit: false, content: [], limits: [] }

/** One set of rules as it stands in the line of a place, with the unit that it belongs to. */
export interface RuleSetRow {
  unit: StudioUnitRef | null
  layer: StudioUnitRuleLayer
  number: number
  rules: StudioUnitRuleSet
  by: string | null
  byName: string | null
  at: Date
  /** Why, as they wrote it. */
  reason: string | null
}

interface Stored {
  unitId: UnitId
  unitName: string | null
  layer: StudioUnitRuleLayer
  number: number
  models: string[] | null
  only: string[] | null
  not: string[] | null
  monthUsd: string | null
  approverOfUnit: boolean
  content: StudioUnitContent[]
  limits: StudioUnitLimit[]
  by: string | null
  byName: string | null
  at: Date
  reason: string | null
}
const rowOf = ({ unitId, unitName, layer, number, models, only, not, monthUsd, approverOfUnit, content, limits, by, byName, at, reason }: Stored): RuleSetRow => ({
  unit: unitId === null ? null : { id: unitId, name: unitName! }, layer, number, by, byName, at, reason,
  rules: { models, connections: only ? { only } : not ? { not } : null, monthUsd, approverOfUnit, content, limits },
})

const newest = (tx: OrgTx) => tx.fragment`
  distinct on (r.unit_id, r.layer) r.unit_id as "unitId", u.name::text as "unitName", r.layer, r.number, to_jsonb(r.models) as models, to_jsonb(r.connections_only) as "only", to_jsonb(r.connections_not) as "not",
  trim_scale(r.month_usd)::text as "monthUsd", r.approver_of_unit as "approverOfUnit", r.content, r.limits, r.written_by as by, p.display_name as "byName", r.written_at as at, r.reason
  from org_unit_rules r left join org_units u on u.org_id = r.org_id and u.id = r.unit_id left join users p on p.id = r.written_by`

/**
 * What holds for the whole organisation and in these units, from the top down, and in each unit first what it was given. `line`: the ids of the
 * units from the top down, as the path of the last one. All of it, whoever asks: a rule above holds also for whoever does not see the unit.
 */
export async function rulesOfLine(tx: OrgTx, line: readonly string[]): Promise<RuleSetRow[]> {
  const rows = await forNobody(tx, () => tx.named('studio.units.rules')<Stored>`
    select ${newest(tx)} where r.org_id = ${tx.orgId} and (r.unit_id is null or r.unit_id = any(${uuidList(tx, line)})) order by r.unit_id, r.layer, r.number desc`)
  const at = ({ unit, layer }: RuleSetRow) => (unit ? line.indexOf(unit.id) + 1 : 0) * 2 + (layer === 'own' ? 1 : 0)
  return rows.map(rowOf).sort((a, b) => at(a) - at(b))
}

/** Every set that holds in the organisation, for what is worked out for all units at once. */
export const rulesOfAll = async (tx: OrgTx): Promise<RuleSetRow[]> =>
  (await forNobody(tx, () => tx.named('studio.units.all_rules')<Stored>`select ${newest(tx)} where r.org_id = ${tx.orgId} order by r.unit_id, r.layer, r.number desc`)).map(rowOf)

/** The number of the set that holds. 0: nobody has written one. Hold the tree before, so that it stays so. */
export async function numberOfSet(tx: OrgTx, unitId: UnitId, layer: StudioUnitRuleLayer): Promise<number> {
  const [row] = await tx.named('studio.units.rules_number')<{ n: number }>`
    select coalesce(max(number), 0)::int as n from org_unit_rules where org_id = ${tx.orgId} and unit_id is not distinct from ${unitId}::uuid and layer = ${layer}`
  return row!.n
}

export async function insertRules(tx: OrgTx, s: { unitId: UnitId; layer: StudioUnitRuleLayer; number: number; rules: StudioUnitRuleSet; userId: string; at: Date; reason: string | null }): Promise<void> {
  const { models, connections, monthUsd, approverOfUnit, content, limits } = s.rules
  const list = (names: readonly string[] | null) => (names === null ? tx.fragment`null::text[]` : textList(tx, names))
  await tx.named('studio.units.write_rules')`
    insert into org_unit_rules (org_id, unit_id, layer, number, models, connections_only, connections_not, month_usd, approver_of_unit, content, limits, written_by, written_at, reason)
    values (${tx.orgId}, ${s.unitId}, ${s.layer}, ${s.number}, ${list(models)}, ${list(connections && 'only' in connections ? connections.only : null)},
      ${list(connections && 'not' in connections ? connections.not : null)}, ${monthUsd}::numeric, ${approverOfUnit}, ${JSON.stringify(content)}::text::jsonb, ${JSON.stringify(limits)}::text::jsonb, ${s.userId}, ${s.at}, ${s.reason})`
  await tx.named('studio.units.old_rules')`
    delete from org_unit_rules where org_id = ${tx.orgId} and unit_id is not distinct from ${s.unitId}::uuid and layer = ${s.layer} and number <= ${s.number - L.kept}`
}

// ── what somebody who writes them has to know ────────────────────────────────

/**
 * How many people have the right to approve the release of a project that is for everybody in this unit, or, for null, in the organisation. `of`:
 * only those with a place in that unit or below it.
 */
export async function approversIn(tx: OrgTx, unitId: UnitId, of: UnitId): Promise<number> {
  const [row] = await forNobody(tx, () => tx.named('studio.units.approvers')<{ n: number }>`
    select count(*)::int as n from memberships m where m.org_id = ${tx.orgId} and (m.ends_at is null or m.ends_at > now()) and ${approves(tx, 'studio.release.approve')}
      ${unitId ? tx.fragment`and (${runsStudio(tx)} or m.user_id in (select org_unit_reached_by(${tx.orgId}, ${unitId}, 3::smallint)))` : tx.fragment``}
      ${of ? tx.fragment`and m.user_id in ${peopleOf(tx, of)}` : tx.fragment``}`)
  return row!.n
}

/** The names of the models that the Runtimes which the reader sees have told, for each area for tests. */
export async function modelsTold(tx: OrgTx): Promise<string[]> {
  const rows = await tx.named('studio.units.models_told')<{ model: string }>`
    select distinct model ->> 'model' as model from studio_runtimes t cross join lateral jsonb_array_elements(case when jsonb_typeof(t.said -> 'areas') = 'array' then t.said -> 'areas' else '[]' end) area
      cross join lateral jsonb_array_elements(case when jsonb_typeof(area -> 'models') = 'array' then area -> 'models' else '[]' end) model
    where t.org_id = ${tx.orgId} and t.stands_for is null and length(model ->> 'model') between 1 and ${L.model} order by 1 limit ${L.models}`
  return rows.map(({ model }) => model)
}

/** The Runtimes of a unit and below it, or of the organisation, that are connected, and how many of them take rules. */
export async function runtimesThatTake(tx: OrgTx, unitId: UnitId): Promise<{ all: number; take: number; divides: number }> {
  const [row] = await tx.named('studio.units.runtimes_with_rules')<{ all: number; take: number; divides: number }>`
    select count(*)::int as all, count(*) filter (where t.said -> 'takes' ? 'rules')::int as take, count(*) filter (where t.said -> 'dividesLimits' = 'true')::int as divides from studio_runtimes t
    where t.org_id = ${tx.orgId} and t.stands_for is null and t.paired_at is not null and t.taken_back_at is null
      ${unitId ? tx.fragment`and t.unit_id in (select u.id from org_units u where u.org_id = ${tx.orgId} and ${unitId} = any(u.path))` : tx.fragment``}`
  return row!
}

// ── how they go together ─────────────────────────────────────────────────────

export const EVERYTHING: StudioUnitHolds = { models: null, connections: { only: null, not: [] }, budget: null, approverOf: null, content: [], limits: [] }

const placeAndKind = ({ kind, place }: StudioUnitContent): string => `${kind} ${place}`

/** One set more, on top of what holds already. Nothing that it says makes anything looser. */
export function joined(holds: StudioUnitHolds, { unit, layer, rules }: Pick<RuleSetRow, 'unit' | 'layer' | 'rules'>): StudioUnitHolds {
  const { models, connections, monthUsd, approverOfUnit, content, limits } = rules
  const only = connections && 'only' in connections ? connections.only : null
  const not = connections && 'not' in connections ? connections.not : []
  const [before, isOut] = [holds.connections.only, new Set([...holds.connections.not, ...not])]
  const kept = new Map(holds.content.map((one) => [placeAndKind(one), one]))
  for (const one of content) {
    const now = kept.get(placeAndKind(one))
    if (!now || isStricter(one.rule, now.rule)) kept.set(placeAndKind(one), one)
  }
  const chosen = before && only ? before.filter((id) => only.includes(id)) : (before ?? only)
  return {
    models: holds.models && models ? holds.models.filter((model) => models.includes(model)) : (holds.models ?? models),
    connections: chosen ? { only: chosen.filter((id) => !isOut.has(id)), not: [] } : { only: null, not: [...isOut].sort() },
    budget: monthUsd !== null && (holds.budget === null || Number(monthUsd) < Number(holds.budget.monthUsd)) ? { of: unit, monthUsd } : holds.budget,
    approverOf: approverOfUnit && unit ? unit : holds.approverOf,
    content: [...kept.values()],
    // each one holds by itself, also two of the same length: the smaller one is reached first
    limits: [...holds.limits, ...limits.map((limit) => ({ of: unit, layer, limit }))],
  }
}
export const holdsWith = (sets: ReadonlyArray<Pick<RuleSetRow, 'unit' | 'layer' | 'rules'>>): StudioUnitHolds => sets.reduce(joined, EVERYTHING)

/** Whether agents may use a ready connection. */
export const mayConnect = ({ connections: { only, not } }: Pick<StudioUnitHolds, 'connections'>, app: string): boolean => (only === null || only.includes(app)) && !not.includes(app)

/** What a set would allow although it is not allowed above, by the field: "models", with the names. Empty: it is as strict or stricter. */
export function looserThan(above: StudioUnitHolds, { models, connections, monthUsd, content, limits }: StudioUnitRuleSet): Array<{ field: 'models' | 'connections' | 'monthUsd' | 'content' | 'limits'; names: string[] }> {
  const more = {
    models: models?.filter((model) => above.models !== null && !above.models.includes(model)) ?? [],
    connections: connections && 'only' in connections ? connections.only.filter((app) => !mayConnect(above, app)) : [],
    monthUsd: monthUsd !== null && above.budget !== null && Number(monthUsd) > Number(above.budget.monthUsd) ? [above.budget.monthUsd] : [],
    content: content.flatMap((one) => {
      const now = above.content.find((other) => placeAndKind(other) === placeAndKind(one))
      return now && isStricter(now.rule, one.rule) ? [placeAndKind(one)] : []
    }),
    // what is given for a time is no part of it: what is above holds then too
    limits: limits.flatMap(({ per, what, amount }) => {
      const most = above.limits.flatMap(({ limit }) => (limit.per === per && limit.what === what ? [Number(limit.amount)] : []))
      return most.length > 0 && Number(amount) > Math.min(...most) ? [`${per} ${what} ${Math.min(...most)}`] : []
    }),
  }
  return (['models', 'connections', 'monthUsd', 'content', 'limits'] as const).flatMap((field) => (more[field].length > 0 ? [{ field, names: more[field] }] : []))
}
