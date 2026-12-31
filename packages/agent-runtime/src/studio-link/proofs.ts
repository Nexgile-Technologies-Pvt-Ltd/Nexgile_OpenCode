/**
 * How the settings, the people and the keys of an area stand, and what its record held on each day, for the rules of the ready sets for standards (GRD-1,
 * docs/agents/rules-for-laws.md). Each look goes to the day that it is, as the least and the most, so a setting that was wrong for a minute is seen in the
 * numbers of its day. Nothing here changes anything, and nothing waits for it.
 */
import { AREA_FACTS, type AreaFactId, LAW_SETS, PROOFS, typesOfProof, UNUSED_DAYS } from '@nexgile/agent-spec/content-rules'
import { type FactChange, RULES_VERSION, type StudioLinkFact } from '@nexgile/agent-spec/studio-link'
import type { Clock } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { countOpenDays, type DayFact, lastChanges, noteFactsOfDay, readAreaFacts, type Store, type StoredFacts } from '../store/index.ts'

/** The numbers that the settings know. */
export type SettingFacts = Record<Exclude<AreaFactId, keyof StoredFacts>, number | null>

export interface AreaProofsOptions {
  store: Store
  clock: Clock
  keys: RuntimeKeys
  /** Whether the area has the part `organization_rules`. Without it nothing here is noted or told. */
  isOn(area: string): boolean
  /** What the settings file and the pages say now. */
  settingsOf(area: string): SettingFacts
  /** Whether Studio may know the name of whoever changed a setting of the area (`tellsWhoChanged`). */
  tellsWhoChanged(area: string): boolean
}

const FILE = 'settings_file.changed'
/**
 * What in the record of the area changes a number. `how`: the word for Studio; the change of a setting on a page is always `page`. A number that is not
 * here changes with the time alone, or with the machine. `settings`: of the pages, by the first word or the whole name. Alerts, budgets and files also go with their part of the area.
 */
const CHANGED_BY: Readonly<Partial<Record<DayFact, { how: FactChange; types: readonly string[]; settings?: readonly string[] }>>> = {
  record_days: { how: 'file', types: ['records.days_set'] },
  session_hours: { how: 'file', types: [FILE] },
  idle_minutes: { how: 'file', types: [FILE] },
  plain_lines: { how: 'file', types: [FILE] },
  key_age_days: { how: 'keys', types: ['encryption_key.changed'] },
  secret_age_days: { how: 'keys', types: PROOFS.keys.filter((type) => /^(?:connection|model_connection|memory|channel)\./.test(type)) },
  access_key_days: { how: 'keys', types: ['key.created', 'key.revoked'] },
  unused_keys: { how: 'keys', types: ['key.created', 'key.revoked'] },
  unused_people: { how: 'roles', types: ['role.given', 'role.taken'] },
  people_away_days: { how: 'roles', types: ['role.given', 'role.taken'] },
  administrators: { how: 'roles', types: ['role.given', 'role.taken'] },
  mixed_duties: { how: 'roles', types: ['role.given', 'role.taken'] },
  record_copies: { how: 'file', types: [FILE] },
  record_stream: { how: 'file', types: [FILE] },
  alerts_on: { how: 'file', types: [FILE], settings: ['alerts', 'parts.alerts'] },
  budgets_on: { how: 'file', types: [FILE], settings: ['budgets', 'parts.budgets'] },
  files_unscanned: { how: 'file', types: [FILE], settings: ['parts.files', 'parts.knowledge'] },
  network_limited: { how: 'file', types: [FILE] },
  class_rules: { how: 'file', types: [FILE, 'organization_rules.taken', 'organization_rules.ended'] },
  requests_late: { how: 'other', types: ['request.received', 'request.longer', 'request.answered'] },
  rules_version: { how: 'other', types: ['organization_rules.taken', 'organization_rules.ended'] },
}

/** The numbers that a rule of these sets asks for. No other one leaves the network, and none is noted. */
export const factsAsked = (sets: ReadonlyArray<{ id: string }>): AreaFactId[] => {
  const asked = new Set(LAW_SETS.filter(({ id }) => sets.some((set) => set.id === id)).flatMap(({ rules }) => rules.flatMap(({ held }) => (held.by === 'fact' ? [held.fact] : held.by === 'days' ? ['record_days' as const] : []))))
  return (Object.keys(AREA_FACTS) as AreaFactId[]).filter((fact) => asked.has(fact))
}

/** The types of the events that prove a rule of these sets. */
export const typesAsked = (sets: ReadonlyArray<{ id: string }>): string[] =>
  [...new Set(LAW_SETS.filter(({ id }) => sets.some((set) => set.id === id)).flatMap(({ rules }) => rules.flatMap(({ proof }) => proof.flatMap(typesOfProof))))].sort()

/** What holds in an area now, and which version of the rules of the organisation. */
export type FactsNow = Partial<Record<DayFact, number | null>>
/** The sets of the version that holds, and its number. */
export interface SetsHeld {
  number: number
  sets: ReadonlyArray<{ id: string }>
}

export class AreaProofs {
  constructor(private readonly options: AreaProofsOptions) {}

  isOn(area: string): boolean {
    return this.options.isOn(area)
  }

  /** How the numbers stand now. They go to the numbers of this day too. */
  async look(area: string, { sets, number }: SetsHeld): Promise<FactsNow> {
    const { store, clock, keys, settingsOf } = this.options
    const asked = factsAsked(sets)
    const now = clock.now()
    return await store.inArea(area, async (tx) => {
      const all: Record<AreaFactId, number | null> = { ...settingsOf(area), ...(await readAreaFacts(tx, { now, keyName: keys.current, unusedDays: UNUSED_DAYS })) }
      const facts = { ...Object.fromEntries(asked.map((fact) => [fact, all[fact]])), [RULES_VERSION]: number } as FactsNow
      await noteFactsOfDay(tx, now, facts)
      return facts
    }, 'studio.facts')
  }

  /** The same with who changed each of them last, as Studio gets it. */
  async forStudio(area: string, facts: FactsNow): Promise<StudioLinkFact[]> {
    const asked = Object.entries(facts) as Array<[DayFact, number | null]>
    const groups = Object.fromEntries(asked.flatMap(([fact]) => (CHANGED_BY[fact] ? [[fact, { types: CHANGED_BY[fact].types, settings: CHANGED_BY[fact].settings ?? [] }]] : [])))
    const changes = await this.options.store.inArea(area, (tx) => lastChanges(tx, groups), 'studio.changes')
    const withNames = this.options.tellsWhoChanged(area)
    return asked.map(([fact, value]) => {
      const last = changes.get(fact)
      return {
        fact, value,
        changed: last ? { at: last.at.toISOString(), how: last.type === 'setting.changed' ? 'page' : CHANGED_BY[fact]!.how, event: last.number, by: withNames ? (last.name?.slice(0, 200).toWellFormed() ?? null) : null } : null,
      }
    })
  }

  /** Counts the days of an area that are not over for good. True: some more wait. */
  async countDays(area: string): Promise<boolean> {
    return (await this.options.store.inArea(area, (tx) => countOpenDays(tx, this.options.clock.now()), 'studio.proof_days')).isMore
  }
}
