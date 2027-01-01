/** What the page "Laws and standards" says of a set (GRD-1, docs/agents/rules-for-laws.md), without React: how much of it is kept, what is missing, and how a setting stands in each area. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import type { TFunction } from 'i18next'
import {
  type AreaFactId, AREA_FACTS, askedTogether, asksPerson, type Bound, bringsOf, findLawSet, howPointStands, isWithin, type LawRule, type LawSetId, numberIn, numberOf, type PointList, type PointStands, pointsOfSet, type ProofId, proofIn, type RuleStands, type SetAnswer, type SetRuleState, wantedOf, wordsOfPoint,
  wordsOfRule, wordsOfValue, type WrittenRules,
} from '@nexgile/agent-spec/content-rules'
import { RULE_PAPERS_SETS, type StudioRuleFact, type StudioRuleSetArea, type StudioRuleSetsSeen } from '@nexgile/platform-client'
import { formatDate, formatList, formatNumber } from '../../format'
import type { Rules } from './rules'
import type { RuleNow } from './use-sets'
import { factWords } from './words'

export const answerOf = (rules: Rules, id: LawSetId, rule: string): SetAnswer | undefined => {
  const answers = rules.sets?.[id]?.answers
  return answers && Object.hasOwn(answers, rule) ? answers[rule] : undefined
}

/** The other sets in use that ask for a stricter number of the same than this one, and which number holds because of them. Null when none does. */
export function stricterOnes(rules: Rules, wanted: { fact: AreaFactId; bound: Bound }): { holds: Bound; sets: LawSetId[] } | null {
  const same = askedTogether(rules as WrittenRules).find(({ fact, holds }) => fact === wanted.fact && 'least' in holds === 'least' in wanted.bound)
  if (!same || numberOf(same.holds) === numberOf(wanted.bound)) return null
  return { holds: same.holds, sets: same.asks.filter(({ bound }) => numberOf(bound) === numberOf(same.holds)).map(({ set }) => set) }
}

// ── how much is kept ─────────────────────────────────────────────────────────

export interface Kept { kept: number; all: number }
/** A rule that is not about this organisation counts nowhere. */
export function keptOf(lines: readonly RuleNow[]): Kept {
  const ours = lines.filter(({ state }) => state !== 'not_ours')
  return { kept: ours.filter(({ state }) => state === 'kept').length, all: ours.length }
}
/** The colour of its bar. The number beside it says the same. */
export const shareOf = ({ kept, all }: Kept): 'most' | 'some' | 'few' => (all === 0 || kept / all >= 0.85 ? 'most' : kept / all >= 0.6 ? 'some' : 'few')

const FIRST: readonly SetRuleState[] = ['not_kept', 'old', 'needs_answer', 'not_known']
export interface MissingRule extends RuleNow {
  /** So many points of all sets that are on stand on it. */
  brings: number
}
/** Whatever is not kept, what brings the most first, and of the same what is wrong before what nobody has said. */
export function missingOf(id: LawSetId, rules: Rules, lines: readonly RuleNow[]): MissingRule[] {
  return lines.filter(({ state }) => FIRST.includes(state)).map((line) => ({ ...line, brings: bringsOf(rules as WrittenRules, id, line.rule) }))
    .toSorted((a, b) => b.brings - a.brings || FIRST.indexOf(a.state) - FIRST.indexOf(b.state))
}

// ── a setting in each area ───────────────────────────────────────────────────

/** The number of an area that a rule looks at. Null: it looks at none. */
export const factOf = ({ held }: Pick<LawRule, 'held'>): AreaFactId | null => (held.by === 'fact' ? held.fact : held.by === 'days' ? 'record_days' : null)
/** The page of the Console on which it is changed. Null: it stands in the settings file, or is a matter of the machine. */
export const consolePageOf = (fact: AreaFactId): string | null => {
  const at = AREA_FACTS[fact]
  return 'page' in at ? at.page : null
}

export interface AreaNow {
  area: StudioRuleSetArea
  /** Null: without end. Undefined: nobody has told it. */
  value: number | null | undefined
  isRight: boolean | null
  changed: StudioRuleFact['changed']
}
/** Each area with its number, those that are wrong first and then the silent ones. */
export function areasNow(rule: LawRule, answer: SetAnswer | undefined, areas: readonly StudioRuleSetArea[]): AreaNow[] {
  const fact = factOf(rule)
  if (fact === null) return []
  const wanted = wantedOf(rule, answer && { [rule.id]: answer })
  const all = areas.map((area): AreaNow => {
    const one = area.facts?.find((is) => is.fact === fact)
    const value = numberIn({ name: '', keepsDays: area.proofs?.keepsDays, facts: one ? { [fact]: one.value } : undefined }, fact)
    return { area, value, isRight: value === undefined ? null : wanted ? isWithin(wanted.bound, value) : value !== null, changed: one?.changed ?? null }
  })
  const rank = ({ isRight }: AreaNow): number => (isRight === false ? 0 : isRight === null ? 1 : 2)
  return all.toSorted((a, b) => rank(a) - rank(b))
}

const NAMED = 3
/** The first names of a list, and how many more there are. */
export const firstOf = (t: TFunction, names: readonly string[], most = NAMED): string =>
  formatList(names.length <= most ? names : [...names.slice(0, most), t('studio.contentRules.sets.laws.more', { count: names.length - most, number: formatNumber(names.length - most) })])

/** "after 15 minutes", or both ends when the areas differ. */
function valuesWords(t: TFunction, fact: AreaFactId, values: ReadonlyArray<number | null>): string {
  const order = (value: number | null): number => value ?? Number.POSITIVE_INFINITY
  const [least, most] = [values.reduce((a, b) => (order(b) < order(a) ? b : a)), values.reduce((a, b) => (order(b) > order(a) ? b : a))]
  const [a, b] = [factWords(t, wordsOfValue(fact, least)), factWords(t, wordsOfValue(fact, most))]
  return a === b ? a : t('studio.contentRules.sets.period.between', { least: a, most: b })
}

/** "Changed last on Dec 28, 2026 by Dana Osei, on a page of the Console". */
export const changedWords = (t: TFunction, { at, by, how }: NonNullable<StudioRuleFact['changed']>): string =>
  t(by === null ? 'studio.contentRules.sets.period.changed' : 'studio.contentRules.sets.period.changedBy', { date: formatDate(at), name: by ?? '', how: t(`studio.contentRules.sets.period.how.${how}`) })

// ── what stands under "Proof" ────────────────────────────────────────────────

/** Kinds of events that one line names. */
const KINDS = 2
function eventsOf(t: TFunction, rule: LawRule, areas: readonly StudioRuleSetArea[]): string[] {
  const count = (kind: ProofId) => areas.reduce((sum, { proofs }) => sum + (proofs && kind !== 'lists' ? proofIn(kind, proofs).count : 0), 0)
  return rule.proof.map((kind) => [kind, count(kind)] as const).filter(([, n]) => n > 0).slice(0, KINDS).map(([kind, n]) => t('studio.contentRules.sets.laws.count', { what: t(`studio.contentRules.sets.proof.${kind}`), number: formatNumber(n) }))
}

/** Why a rule stands as it does, or what shows that it is kept: one short sentence in each line. */
export function proofLines(t: TFunction, id: LawSetId, rules: Rules, { rule, state, why, where }: RuleNow, seen: StudioRuleSetsSeen | null): string[] {
  const { held } = rule
  const answer = answerOf(rules, id, rule.id)
  const fact = factOf(rule)
  const areas = seen?.areas ?? []
  if (state === 'not_ours') return [answer?.words ?? '']
  if (state === 'old') return [t('studio.contentRules.sets.laws.doneOn', { date: formatDate(answer!.on ? `${answer!.on}T12:00:00` : answer!.at!) }), t(wordsOfRule(id, rule, 'ask'))]
  if (state === 'needs_answer') return [t(wordsOfRule(id, rule, 'ask'))]
  if (fact !== null && (why === 'not_so' || why === 'too_short' || why === 'for_ever')) {
    const wrong = areasNow(rule, answer, areas).filter(({ isRight }) => isRight === false)
    const last = wrong.flatMap(({ changed }) => changed ?? []).toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
    return [valuesWords(t, fact, wrong.map(({ value }) => value!)), firstOf(t, where), ...(last ? [changedWords(t, last)] : [])]
  }
  if (why !== null) return [whyWords(t, why, where)]
  if (fact !== null) return [valuesWords(t, fact, areasNow(rule, answer, areas).map(({ value }) => value!))]
  if (held.by === 'person') return [[t('studio.contentRules.sets.says.yes'), answer?.words ?? ''].filter(Boolean).join('. '), ...(answer?.on ? [t('studio.contentRules.sets.answerDone', { date: formatDate(`${answer.on}T12:00:00`) })] : [])]
  const events = eventsOf(t, rule, areas)
  return events.length > 0 ? events : [t(`studio.contentRules.sets.laws.by.${held.by}`)]
}
export const whyWords = (t: TFunction, why: NonNullable<RuleStands['why']>, where: readonly string[], days = ''): string => t(`studio.contentRules.sets.why.${why}`, { where: firstOf(t, where), days })

// ── the points of a standard ─────────────────────────────────────────────────

export interface PointNow {
  id: string
  list: PointList
  title: string
  /** The titles of the rules that meet it, each with its state. */
  rules: Array<{ id: string; title: string; state: SetRuleState }>
  /** What somebody wrote about a point that has no rule. */
  answer: SetAnswer | undefined
  /** Null: it has nothing to do with agents. */
  state: PointStands
}
/** `answerKey`: under which name the answer to a point stands in the rules (`answerOfPoint`). */
export function pointsNow(t: TFunction, id: LawSetId, rules: Rules, lines: readonly RuleNow[], answerKey: (point: string) => string): PointNow[] {
  const byId = new Map(lines.map((line) => [line.rule.id, line]))
  return pointsOfSet(findLawSet(id)).map(({ id: point, list, rules: ids }): PointNow => {
    const held = ids.map((one) => byId.get(one)!).map(({ rule, state }) => ({ id: rule.id, title: t(wordsOfRule(id, rule, 'title')), state }))
    const answer = held.length === 0 ? answerOf(rules, id, answerKey(point)) : undefined
    return { id: point, list, title: t(wordsOfPoint(id, point)), rules: held, answer, state: howPointStands({ list }, held.map(({ state }) => state), answer) }
  })
}

/** A point that is not about this organisation, or has nothing to do with agents, counts nowhere. */
export function pointsKept(points: readonly Pick<PointNow, 'state'>[]): Kept {
  const ours = points.filter(({ state }) => state !== 'not_ours' && state !== null)
  return { kept: ours.filter(({ state }) => state === 'kept').length, all: ours.length }
}
/**
 * How much of a set is kept, for its card. A set that an assessor brings as a list of points (IRAP) is counted by them, as on the page of its papers: that
 * every rule of it is kept says nothing about the papers that nobody has written yet.
 */
export const setKept = (id: LawSetId, lines: readonly RuleNow[], points: readonly PointNow[]): Kept => (Object.hasOwn(RULE_PAPERS_SETS, id) ? pointsKept(points) : keptOf(lines))
/** No rule of the program meets it, and nobody has said yet that it is done. */
export const isLeftToYou = ({ rules, state }: Pick<PointNow, 'rules' | 'state'>): boolean => rules.length === 0 && (state === 'outside' || state === 'not_kept')

// ── finding a line ───────────────────────────────────────────────────────────

/** Whether each word that somebody typed stands in one of these texts. */
export function isFound(typed: string, texts: readonly string[]): boolean {
  const all = lookedFor(texts.join('\n'))
  return lookedFor(typed).split(/\s+/).every((word) => all.includes(word))
}

/** A person answers it, and has to do so now. */
export const waitsForAnswer = ({ rule, state }: RuleNow): boolean => asksPerson(rule) && (state === 'needs_answer' || state === 'old' || (state === 'not_kept' && rule.held.by === 'person'))
