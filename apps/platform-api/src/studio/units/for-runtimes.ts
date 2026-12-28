/**
 * What the units say, as a connected Runtime gets it (ORG-3, docs/agents/units.md#in-a-runtime). The message is `StudioLinkRules` of
 * `@nexgile/agent-spec/studio-link`; the Runtime holds it beside its own settings.
 *
 * - **What holds for a run**: the line of the Runtime's unit and the line of the package's unit, both. For most packages the second is a part of
 *   the first, so one set says it for all of them; each unit whose packages have more to follow gets a set of its own.
 * - **Budgets**: every budget of a unit is told by itself, and not only the smallest one, because each counts other runs. A run counts for a
 *   unit when its Runtime or its package belongs to the unit or to one below it, as on the unit's page (`costOf`).
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_LINK_RULE_LIMITS as L, type StudioLinkBudget, type StudioLinkRules, type StudioLinkRuleSet } from '@nexgile/agent-spec/studio-link'
import { digestOf } from '../../signed-link/signatures.ts'
import { holdsWith, rulesOfAll, type RuleSetRow } from './rules-store.ts'
import { packagesOfUnits, type UnitId } from './store.ts'

export interface RulesForRuntimes {
  /** A text that is another one as soon as somebody writes a rule or changes the tree. Empty: nobody has written one. Each open question asks for it every two seconds. */
  mark(tx: OrgTx): Promise<string>
  of(tx: OrgTx, runtimeId: string, now: number): Promise<StudioLinkRules>
}

const withDigest = (rules: Omit<StudioLinkRules, 'digest'>): StudioLinkRules => ({ digest: digestOf(JSON.stringify(rules)), ...rules })
/** What a Runtime has that never heard of a rule: it is told only when it had others before. */
export const NO_RULES: StudioLinkRules = withDigest({ sets: [], budgets: [] })

interface Unit {
  id: string
  name: string
  path: string[]
}
interface Cost {
  runtime: string
  unitId: UnitId
  package: string
  usd: string
}

export const rulesForRuntimes = (hold: (orgId: string) => boolean): RulesForRuntimes => ({
  async mark(tx) {
    if (!hold(tx.orgId)) return ''
    const [row] = await tx.named('studio.units.rules_mark')<{ rules: number; mark: string }>`
      select r.n as rules, concat_ws(' ', r.n, r.at, u.n, u.at) as mark
      from (select count(*)::int as n, max(written_at)::text as at from org_unit_rules where org_id = ${tx.orgId}) r, (select count(*)::int as n, max(updated_at)::text as at from org_units where org_id = ${tx.orgId}) u`
    return row!.rules === 0 ? '' : row!.mark
  },

  async of(tx, runtimeId, now) {
    const sets = hold(tx.orgId) ? await rulesOfAll(tx) : []
    if (sets.length === 0) return NO_RULES
    const from = `${new Date(now).toISOString().slice(0, 7)}-01`
    return forNobody(tx, async () => {
      const units = await tx.named('studio.units.tree')<Unit>`select id, name::text as name, to_jsonb(path) as path from org_units where org_id = ${tx.orgId}`
      const [runtime] = await tx.named('studio.units.of_runtime')<{ unitId: UnitId; active: string[] | null }>`
        select unit_id as "unitId", (select jsonb_agg(distinct active ->> 'package') from jsonb_path_query(said, '$.areas[*].active[*]') active) as active from studio_runtimes where org_id = ${tx.orgId} and id = ${runtimeId}`
      const costs = await tx.named('studio.units.costs')<Cost>`
        select n.runtime_id as runtime, t.unit_id as "unitId", n.package, sum(n.cost_usd)::text as usd from studio_runtime_numbers n join studio_runtimes t on t.org_id = n.org_id and t.id = n.runtime_id
        where n.org_id = ${tx.orgId} and n.day >= ${from}::date group by n.runtime_id, t.unit_id, n.package`
      return withDigest(rulesIn({ sets, units, packages: await packagesOfUnits(tx), runtime: { id: runtimeId, unitId: runtime?.unitId ?? null, active: runtime?.active ?? [] }, costs, month: from.slice(0, 7) }))
    })
  },
})

export interface Known {
  sets: readonly RuleSetRow[]
  units: readonly Unit[]
  /** The unit of each package that a project of a unit has released. The others belong to the whole organisation. */
  packages: ReadonlyMap<string, string>
  runtime: { id: string; unitId: UnitId; /** The packages that it runs. */ active: readonly string[] }
  costs: readonly Cost[]
  month: string
}

export function rulesIn({ sets, units, packages, runtime, costs, month }: Known): Omit<StudioLinkRules, 'digest'> {
  const byId = new Map(units.map((unit) => [unit.id, unit]))
  const lineOf = (id: UnitId): readonly string[] => (id === null ? [] : (byId.get(id)?.path ?? []))
  const here = lineOf(runtime.unitId)
  const isOnLine = (line: readonly string[]): boolean => line.slice(0, here.length).every((id, index) => id === here[index])
  // a release goes to the Runtimes on the line of its unit. One that a project left behind when it moved can still be active in another one
  const there = [...packages].filter(([name, unit]) => isOnLine(lineOf(unit)) || runtime.active.includes(name)).toSorted(([a], [b]) => (a < b ? -1 : 1))

  const setOf = (name: string | null, of: readonly string[], those: string[] | null): StudioLinkRuleSet => {
    const holds = holdsWith(sets.filter(({ unit }) => unit === null || of.includes(unit.id)))
    const only = holds.connections.only
    return {
      unit: name, packages: those, models: holds.models, connections: { only: only && only.toSorted(), not: holds.connections.not },
      content: holds.content.toSorted((a, b) => (`${a.place} ${a.kind}` < `${b.place} ${b.kind}` ? -1 : 1)).slice(0, L.content),
    }
  }
  const says = new Set(sets.flatMap(({ unit }) => (unit ? [unit.id] : [])))
  const nameOf = (id: UnitId): string | null => (id === null ? null : (byId.get(id)?.name ?? null))
  const own = setOf(nameOf(here.findLast((id) => says.has(id)) ?? null), here, null)
  const deeper = Map.groupBy(there.filter(([, unit]) => lineOf(unit).some((id) => says.has(id) && !here.includes(id))), ([, unit]) => unit)
  const more = [...deeper].map(([unit, those]) => setOf(nameOf(lineOf(unit).findLast((id) => says.has(id)) ?? null), [...here, ...lineOf(unit)], those.map(([name]) => name)))

  // whose packages follow the same rules as the Runtime itself need no word
  const isMore = ({ unit: _, packages: __, ...holds }: StudioLinkRuleSet): boolean => JSON.stringify(holds) !== JSON.stringify({ models: own.models, connections: own.connections, content: own.content })
  return { sets: [own, ...more.filter(isMore)], budgets: budgetsOf() }

  function budgetsOf(): StudioLinkBudget[] {
    const amounts = new Map<UnitId, string>()
    for (const { unit, rules } of sets) {
      const [id, before] = [unit?.id ?? null, amounts.get(unit?.id ?? null)]
      if (rules.monthUsd !== null && (before === undefined || Number(rules.monthUsd) < Number(before))) amounts.set(id, rules.monthUsd)
    }
    return [...amounts].toSorted(([a], [b]) => ((a ?? '') < (b ?? '') ? -1 : 1)).flatMap(([id, monthUsd]) => {
      const isIn = (unit: UnitId): boolean => id === null || lineOf(unit).includes(id)
      const those = isIn(runtime.unitId) ? null : there.filter(([, unit]) => isIn(unit)).map(([name]) => name)
      if (those?.length === 0) return []
      const elsewhere = costs.reduce((sum, cost) => (cost.runtime !== runtime.id && (isIn(cost.unitId) || isIn(packages.get(cost.package) ?? null)) ? sum + Number(cost.usd) : sum), 0)
      return [{ id: id ?? 'company', unit: nameOf(id), month, monthUsd, elsewhereUsd: String(Number(elsewhere.toFixed(2))), packages: those }]
    })
  }
}
