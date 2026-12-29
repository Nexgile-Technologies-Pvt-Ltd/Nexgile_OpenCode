/**
 * The ready sets that an organisation has switched on (SAF-8). They stand beside its own rules and are never mixed into them, so switching one off
 * takes away what it brought, and nothing else. What holds is both together, of each kind the stricter (`withSets`), and that is what gets signed.
 */
import { z } from 'zod'
import { addRules } from '../add-rules.ts'
import { changesOfRules, type RulesChange } from '../changes.ts'
import { ORGANIZATION_RULES_FIELDS, type OrganizationRules, RULES_MOST } from '../rules.ts'
import { findLawSet } from './all.ts'
import { GONE_WITH_RUNS, LAW_SET_IDS, type LawRule, type LawSet, type LawSetId, type ProofId, PROOFS } from './law-set.ts'

export const SET_LIMITS = {
  /** Characters of what somebody writes to an answer. */
  words: 1_000,
  /** Characters of the name of a lawyer. */
  name: 200,
} as const

/** `not_ours`: this rule is about something that the organisation does not do. */
export const SET_ANSWERS = ['yes', 'no', 'not_ours'] as const
export type SetAnswerWord = (typeof SET_ANSWERS)[number]

/** Who wrote it and when. The server of Studio says so, whatever stands in a request. */
const written = { by: z.string().max(100).nullable().optional(), at: z.iso.datetime().optional() }
const OneLine = z.string().trim().min(1, 'is missing').regex(/^[^\p{Cc}\u2028\u2029]*$/u, 'is one line')

export const SetAnswerSchema = z.strictObject({ says: z.enum(SET_ANSWERS), words: z.string().trim().max(SET_LIMITS.words, `has more than ${SET_LIMITS.words} characters`).optional(), ...written })
export type SetAnswer = z.infer<typeof SetAnswerSchema>
/** A person of that profession has looked through the set: their name, and on which day. */
export const SetLawyerSchema = z.strictObject({ name: OneLine.max(SET_LIMITS.name, `has more than ${SET_LIMITS.name} characters`), on: z.iso.date('is not a day'), ...written })
export type SetLawyer = z.infer<typeof SetLawyerSchema>

const AddsSchema = z.strictObject(ORGANIZATION_RULES_FIELDS)
export const SetInUseSchema = z.strictObject({
  edition: z.int().min(1),
  /** What it added when somebody switched it on. A newer edition of the program changes nothing by itself. */
  adds: AddsSchema.default({}),
  /** By the id of the rule. One that the set does not have any more stays, and shows nowhere. */
  answers: z.record(z.string().regex(/^[a-z][a-z0-9-]{0,40}$/), SetAnswerSchema).optional(),
  lawyer: SetLawyerSchema.optional(),
  ...written,
})
export type SetInUse = z.input<typeof SetInUseSchema>
export type SetsInUse = Partial<Record<LawSetId, SetInUse>>

/** The rules of an organisation as Studio keeps them: its own, and beside them the sets that are on. */
export type WrittenRules = OrganizationRules & { sets?: SetsInUse }
export const WrittenRulesSchema = z
  .strictObject({ ...ORGANIZATION_RULES_FIELDS, sets: z.strictObject(Object.fromEntries(LAW_SET_IDS.map((id) => [id, SetInUseSchema.optional()])) as Record<LawSetId, z.ZodOptional<typeof SetInUseSchema>>).optional() })
  .refine((rules) => JSON.stringify(rules).length <= RULES_MOST, `has more than ${RULES_MOST.toLocaleString('en')} characters`)

/** Everything that a set adds to the rules for texts. */
export const addsOf = ({ rules }: LawSet): OrganizationRules => rules.reduce<OrganizationRules>((all, { held }) => (held.by === 'texts' ? addRules(all, held.adds) : all), {})

export const setsInUse = ({ sets = {} }: WrittenRules): LawSetId[] => LAW_SET_IDS.filter((id) => sets[id] !== undefined)

/** What holds: the own rules and every set together. */
export function withSets(rules: WrittenRules): OrganizationRules {
  const { sets = {}, ...own } = rules
  return LAW_SET_IDS.reduce<OrganizationRules>((all, id) => (sets[id]?.adds ? addRules(all, sets[id].adds) : all), own)
}

export const switchedOn = (rules: WrittenRules, set: LawSet): WrittenRules => ({ ...rules, sets: { ...rules.sets, [set.id]: { ...rules.sets?.[set.id], edition: set.edition, adds: addsOf(set) } } })
export function switchedOff(rules: WrittenRules, id: LawSetId): WrittenRules {
  const { sets, ...own } = rules
  const { [id]: _, ...others } = sets ?? {}
  return Object.keys(others).length === 0 ? own : { ...own, sets: others }
}

/** What the program would add now, and did not when this set was switched on or taken in anew. */
export const isOlderEdition = (id: LawSetId, { adds, edition }: SetInUse, now: LawSet = findLawSet(id)): boolean =>
  edition < now.edition && changesOfRules(adds ?? {}, addRules(adds ?? {}, addsOf(now))).length > 0

// ── how it stands with a rule ────────────────────────────────────────────────

/** `not_known`: nobody has said yet how it is, such as a Runtime that did not tell for how long its record stays. */
export const SET_RULE_STATES = ['kept', 'not_kept', 'needs_answer', 'not_ours', 'not_known'] as const
export type SetRuleState = (typeof SET_RULE_STATES)[number]

/** Why it stands as it does, where the state alone does not say it. The words stand in reports, so they never change. */
export const SET_RULE_REASONS = [
  /** What the rule adds does not hold. */
  'not_in_rules',
  'said_no', 'not_answered',
  /** `where`: the areas whose record is deleted too early, or never. */
  'too_short', 'for_ever',
  /** `where`: the areas that have not said it. */
  'area_not_told', 'no_area',
  /** `where`: the projects with a test in which a group is treated differently, and those without a test that says something. */
  'different', 'not_compared', 'no_project',
] as const
export type SetRuleReason = (typeof SET_RULE_REASONS)[number]
export interface RuleStands {
  state: SetRuleState
  why: SetRuleReason | null
  where: string[]
}

/** What others know: the Runtimes about their records, and the tests of the projects. */
export interface SeenOutside {
  /** For so many days each area keeps its record. Null: for ever. Undefined: it has not said. */
  areas: ReadonlyArray<{ name: string; keepsDays: number | null | undefined }>
  /** Every project with a release for real work, and what its tests say about groups of people. */
  projects: ReadonlyArray<{ title: string; groups: 'alike' | 'different' | 'not_compared' }>
}
export const NOTHING_SEEN: SeenOutside = { areas: [], projects: [] }

const stands = (state: SetRuleState, why: SetRuleReason | null = null, where: string[] = []): RuleStands => ({ state, why, where })

/** A rule that waits for the word of a person. The one about groups does so for the projects that compare none: only a person knows whether they decide something about people. */
export const asksPerson = ({ held }: LawRule): boolean => held.by === 'person' || held.by === 'groups'

export function howItStands({ id, held }: LawRule, holds: OrganizationRules, answers: SetInUse['answers'], seen: SeenOutside): RuleStands {
  const said = answers && Object.hasOwn(answers, id) ? answers[id]!.says : undefined
  const byAnswer = (where: string[] = []): RuleStands => {
    if (said === undefined) return stands('needs_answer', 'not_answered', where)
    return said === 'yes' ? stands('kept') : said === 'no' ? stands('not_kept', 'said_no', where) : stands('not_ours')
  }
  switch (held.by) {
    case 'texts': return keeps(holds, held.adds) ? stands('kept') : stands('not_kept', 'not_in_rules')
    case 'program': return stands('kept')
    case 'person': return byAnswer()
    case 'days': {
      if (seen.areas.length === 0) return stands('not_known', 'no_area')
      const names = (which: (keepsDays: number | null | undefined) => boolean) => seen.areas.filter(({ keepsDays }) => which(keepsDays)).map(({ name }) => name)
      const wrong = names((keepsDays) => keepsDays !== undefined && !isLongEnough(held, { keepsDays }))
      if (wrong.length > 0) return stands('not_kept', 'ends' in held ? 'for_ever' : 'too_short', wrong)
      const silent = names((keepsDays) => keepsDays === undefined)
      return silent.length > 0 ? stands('not_known', 'area_not_told', silent) : stands('kept')
    }
    case 'groups': {
      if (seen.projects.length === 0) return stands('not_known', 'no_project')
      const those = (groups: SeenOutside['projects'][number]['groups']) => seen.projects.filter((project) => project.groups === groups).map(({ title }) => title)
      const different = those('different')
      if (different.length > 0) return stands('not_kept', 'different', different)
      const without = those('not_compared')
      if (without.length === 0) return stands('kept')
      const answered = byAnswer(without)
      return answered.state === 'needs_answer' ? { ...answered, why: 'not_compared' } : answered
    }
  }
}
/** What the page and the report know, in the form that `howItStands` takes. An area has the name of its Runtime in front. */
export const seenOutside = ({ areas, projects }: {
  areas: ReadonlyArray<{ runtime: { name: string }; area: string; proofs: { keepsDays: number | null } | null }>
  projects: ReadonlyArray<{ title: string; alike: number; different: number; notKnown: number }>
}): SeenOutside => ({
  areas: areas.map(({ runtime, area, proofs }) => ({ name: `${runtime.name}, ${area}`, keepsDays: proofs === null ? undefined : proofs.keepsDays })),
  // one comparison that could say nothing leaves a hole, whatever the others say
  projects: projects.map(({ title, alike, different, notKnown }) => ({ title, groups: different > 0 ? 'different' : alike > 0 && notKnown === 0 ? 'alike' : 'not_compared' })),
})

/** What the record of an area says of one kind of proof. `deleted`: nothing is left of it, and runs were deleted after their time. */
export interface ProofSeen {
  state: 'there' | 'none' | 'deleted'
  /** Of the signed lists: the number of the newest one. */
  count: number
  first: string | null
  last: string | null
}
export function proofIn(kind: ProofId, { events, deletedRuns, list }: { events: ReadonlyArray<{ type: string; count: number; first: string; last: string }>; deletedRuns: number; list: { number: number; at: string } | null }): ProofSeen {
  if (kind === 'lists') return list ? { state: 'there', count: list.number, first: null, last: list.at } : { state: 'none', count: 0, first: null, last: null }
  const types: readonly string[] = PROOFS[kind]
  const found = events.filter(({ type, count }) => count > 0 && types.includes(type))
  if (found.length === 0) return { state: deletedRuns > 0 && GONE_WITH_RUNS.has(kind) ? 'deleted' : 'none', count: 0, first: null, last: null }
  const inTime = (times: string[]) => times.toSorted((a, b) => Date.parse(a) - Date.parse(b))
  return { state: 'there', count: found.reduce((sum, { count }) => sum + count, 0), first: inTime(found.map(({ first }) => first))[0]!, last: inTime(found.map(({ last }) => last)).at(-1)! }
}

export const stateOfRule = (...of: Parameters<typeof howItStands>): SetRuleState => howItStands(...of).state

/** Whether the record of an area stays as long as the law wants it, or ends at all. */
export const isLongEnough = (held: Extract<LawRule['held'], { by: 'days' }>, { keepsDays }: { keepsDays: number | null }): boolean => ('ends' in held ? keepsDays !== null : keepsDays === null || keepsDays >= held.least)

/** Whether nothing would become stricter. */
export const keeps = (holds: OrganizationRules, adds: OrganizationRules): boolean => changesOfRules(holds, addRules(holds, adds)).length === 0

export interface StricterElsewhere {
  part: RulesChange['part']
  what?: string
  place?: RulesChange['place']
  level?: RulesChange['level']
  /** What this set asks for, and what holds. */
  asks: string
  holds: string
  /** Who asks for that: another set, or the own rules of the organisation. */
  because: Array<LawSetId | 'own'>
}

const keyOf = ({ part, what, place, level }: RulesChange): string => [part, what, place, level].join('/')
/** Each level by itself, so that a rule for all levels can be compared with one from a level on. */
const linesOf = (rules: OrganizationRules): Map<string, RulesChange> => new Map(changesOfRules({}, rules).filter(({ after }) => after !== null).flatMap((line) =>
  (line.part === 'harm' && line.what !== undefined && line.level === undefined ? (['low', 'medium', 'high'] as const).map((level) => ({ ...line, level })) : [line])).map((line) => [keyOf(line), line]))

/** Where something else is stricter than this set: that holds, and the page says so. */
export function stricterElsewhere(rules: WrittenRules, id: LawSetId, adds: OrganizationRules): StricterElsewhere[] {
  const holds = linesOf(withSets(rules))
  const { sets = {}, ...own } = rules
  const others = [['own', linesOf(own)] as const, ...setsInUse(rules).filter((one) => one !== id).map((one) => [one, linesOf(sets[one]!.adds ?? {})] as const)]
  return [...linesOf(adds)].flatMap(([key, { part, what, place, level, after: asks }]) => {
    const now = holds.get(key)?.after
    // a rule or a subject of the same name is what somebody wrote on purpose, and not a stricter one
    if (now === undefined || now === null || now === asks || part === 'topic' || part === 'own') return []
    return [{ part, ...(what !== undefined && { what }), ...(place && { place }), ...(level && { level }), asks: asks!, holds: now, because: others.filter(([, lines]) => lines.get(key)?.after === now).map(([who]) => who) }]
  })
}
