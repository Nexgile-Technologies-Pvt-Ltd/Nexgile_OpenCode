/** The report for a time as JSON: what the page shows, and what stands in the files beside it (GRD-1). It names areas and people who approved, and no text of a case. */
import {
  type AreaFactId, asksPerson, answerOfPoint, answerTo, type FactWords, hasExceptions, isAreaFactId, type LawRule, type LawSetId, PERIOD_VERDICTS, POINT_LISTS, pointsInPeriod, type ProofId, type ProofSum, type RuleInArea, type RuleInPeriod, setsInUse, wantedOf, wordsAsked,
  wordsOfBound, wordsOfPoint, wordsOfRule, wordsOfValue,
} from '@nexgile/agent-spec/content-rules'
import {
  STUDIO_RULES_PERIOD, STUDIO_RULES_PERIOD_LIMITS, type StudioPeriodArea, type StudioPeriodPoint, type StudioPeriodProof, type StudioPeriodRequests, type StudioPeriodRule, type StudioPeriodRuleArea, type StudioPeriodSet, type StudioRulesPeriod,
} from '@nexgile/platform-client'
import type { Translate } from '../../specs/doc-files/words.ts'
import type { AreaOfPeriod, Period, SetOfPeriod } from './period.ts'
import { answerJson, sinceJson } from './sets-report.ts'

const SETS = 'studio.contentRules.sets'
/** Areas that one sentence names. */
const NAMED = 5
const numbers = new Intl.NumberFormat('en')

export const wordsWith = (t: Translate, { key, count }: FactWords): string => t(key, count === undefined ? {} : { count, number: numbers.format(count) })
export const nameOfPeriodArea = ({ runtime, area }: AreaOfPeriod): string => `${runtime.name}, ${area}`

/** The page of the Console that shows the events themselves, with names, to whoever has a role there. */
export function evidenceOf({ runtime: { console }, area }: AreaOfPeriod, { from, to }: Pick<Period, 'from' | 'to'>, kind?: ProofId): string | null {
  if (console === null) return null
  return `${console.replace(/\/+$/, '')}/areas/${encodeURIComponent(area)}/evidence?${new URLSearchParams({ from, to, ...(kind !== undefined && { kind }) })}`
}

/** The number of a rule's setting in words: one, or both ends when it was not the same all the time. */
export function valueWords(t: Translate, fact: AreaFactId, [least, most]: readonly [number | null, number | null]): string {
  const [a, b] = [wordsWith(t, wordsOfValue(fact, least)), wordsWith(t, wordsOfValue(fact, most))]
  return a === b ? a : t(`${SETS}.period.between`, { least: a, most: b })
}
export const factOf = (rule: LawRule): AreaFactId | null => (rule.held.by === 'fact' ? rule.held.fact : rule.held.by === 'days' ? 'record_days' : null)

/** `areasShown`: so many areas stand beside each rule. */
export function periodJson(period: Period, t: Translate, areasShown: number): StudioRulesPeriod {
  const { version, versions, nameOf, from, to } = period
  return {
    format: STUDIO_RULES_PERIOD, made_at: new Date(period.now).toISOString(), made_by: nameOf(period.madeBy), organization: { id: period.organization.id, name: period.organization.name }, runtime: period.runtime, from, to, last_whole_day: period.lastWhole,
    notes: [t(`${SETS}.period.note.advice`), t(`${SETS}.period.note.judged`, { number: version.row.number }), t(`${SETS}.period.note.record`), t(`${SETS}.report.note.seen`, { name: nameOf(period.madeBy) ?? t(`${SETS}.report.gone`) }),
      ...period.sets.filter(({ set }) => set.hasNote).map(({ id }) => t(`${SETS}.report.note.ofSet`, { set: t(`${SETS}.of.${id}.title`), note: t(`${SETS}.of.${id}.note`) }))],
    version: { number: version.row.number, digest: version.row.digest!, key: version.row.keyName ?? '', signed_at: version.row.signedAt!.toISOString() },
    versions: versions.map(({ row, rules }) => ({
      number: row.number, signed_at: row.signedAt!.toISOString(), digest: row.digest!, written_by: row.writtenBy.map(nameOf), reason: row.askedWords ?? '',
      approved_by: nameOf(row.approvedBy), approved_at: row.approvedAt!.toISOString(), approved_words: row.approvedWords ?? '', sets: setsInUse(rules),
    })),
    sets: period.sets.map((set) => setJson(period, t, set, areasShown)),
    areas: period.areas.map((area) => areaJson(period, area)),
    projects: period.projects.map(({ id: _, ...project }) => project),
    requests: period.requests && requestsJson(period, period.requests, t),
  }
}

function setJson(period: Period, t: Translate, { id, set, inUse, since, isOlder, first, rules }: SetOfPeriod, areasShown: number): StudioPeriodSet {
  const points = pointsInPeriod(set, rules, inUse.answers)
  return {
    id, title: t(`${SETS}.of.${id}.title`), law: t(`${SETS}.of.${id}.law`), edition: inUse.edition, standard: set.points?.edition ?? null, as_of: set.asOf, read_by: t(`${SETS}.readBy`),
    lawyer: inUse.lawyer ? { name: inUse.lawyer.name, on: inUse.lawyer.on } : null, in_use: sinceJson(since, isOlder, period.nameOf), first_day: first,
    counts: Object.fromEntries(PERIOD_VERDICTS.map((verdict) => [verdict, rules.filter((rule) => rule.verdict === verdict).length])) as StudioPeriodSet['counts'],
    lists: set.points ? (Object.fromEntries(POINT_LISTS.map((list) => [list, points.filter((point) => point.list === list).length])) as NonNullable<StudioPeriodSet['lists']>) : null,
    rules: rules.map((rule) => ruleJson(period, t, id, inUse.answers, rule, areasShown)),
    points: points.map(({ id: point, list, verdict }): StudioPeriodPoint => {
      const answer = answerTo(inUse.answers, answerOfPoint(point))
      return {
        id: point, title: t(wordsOfPoint(id, point)), list, verdict, rules: set.rules.filter((rule) => rule.points?.includes(point)).map((rule) => rule.id),
        answer: answer ? { says: answer.says, words: answer.words ?? '', by: period.nameOf(answer.by), at: answer.at ?? null } : null,
      }
    }),
  }
}

const proofJson = (t: Translate, sums: readonly ProofSum[]): StudioPeriodProof[] => sums.map(({ kind, count, exceptions }) => ({ kind, title: t(`${SETS}.proof.${kind}`), count, exceptions: hasExceptions(kind) ? exceptions : null }))

/** One kind of proof as a line. What an exception of this kind is stands beside their number: "0 exceptions" says nothing to whoever reads it beside a rule that did not hold. */
export function proofLine(t: Translate, kind: string, count: number, exceptions: number | null, format: (number: number) => string = String): string {
  const what = t(`${SETS}.proof.${kind}`)
  if (count === 0 && !exceptions) return t(`${SETS}.period.proofNone`, { what })
  return exceptions === null ? t(`${SETS}.period.proofLine`, { what, number: format(count) }) : t(`${SETS}.period.proofWith`, { what, number: format(count), which: t(`${SETS}.exceptionOf.${kind}`), exceptions: format(exceptions) })
}

/** Why a rule stands as it does, with the names of the first areas. */
export function whyInPeriod(t: Translate, { why, where, areas: inAreas }: Pick<RuleInPeriod, 'why' | 'where' | 'areas'>, areas: ReadonlyMap<string, AreaOfPeriod>): string | null {
  if (why === null) return null
  const names = where.map((key) => (areas.has(key) ? nameOfPeriodArea(areas.get(key)!) : key))
  const more = names.length - NAMED
  const list = [...names.slice(0, NAMED), ...(more > 0 ? [t(`${SETS}.period.more`, { count: more, number: numbers.format(more) })] : [])].join('; ')
  if (why === 'days_missing' && inAreas.some(({ right }) => right > 0)) return t(`${SETS}.period.why.held_when_told`, { where: list })
  return t(['wrong_days', 'days_missing', 'nothing_told', 'no_area'].includes(why) ? `${SETS}.period.why.${why}` : `${SETS}.why.${why}`, { where: list })
}

function ruleJson(period: Period, t: Translate, set: SetOfPeriod['id'], answers: SetOfPeriod['inUse']['answers'], one: RuleInPeriod, areasShown: number): StudioPeriodRule {
  const { rule, verdict, proof, areas } = one
  const byKey = new Map(period.areas.map((area) => [area.key, area]))
  const [wanted, answer] = [wantedOf(rule, answers), answerTo(answers, rule.id)]
  // what somebody has to look at stands first, and what is the same in every area stays in the order of the names
  const rank = ({ wrong, missing, proof: sums }: RuleInArea): number => (wrong > 0 ? 0 : missing > 0 ? 1 : sums.some(({ exceptions }) => (exceptions ?? 0) > 0) ? 2 : 3)
  const shown = areas.map((area) => [rank(area), area] as const).sort(([a], [b]) => a - b).slice(0, areasShown)
  return {
    id: rule.id, place: rule.place, points: [...(rule.points ?? [])], url: rule.url, title: t(wordsOfRule(set, rule, 'title')), asks: wordsAsked(set, rule).map((key) => t(key)), here: t(wordsOfRule(set, rule, 'here')), held_by: rule.held.by,
    verdict, why: whyInPeriod(t, one, byKey), wanted: wanted && wordsWith(t, wordsOfBound(wanted.fact, wanted.bound)), is_own: wanted?.isOwn ?? false,
    question: rule.held.by === 'person' || (asksPerson(rule) && (verdict === 'needs_answer' || answer !== undefined)) ? t(wordsOfRule(set, rule, 'ask')) : null,
    answer: answer ? answerJson(answer, period.nameOf) : null, proof: proofJson(t, proof),
    areas: rule.held.by === 'person' || rule.held.by === 'groups' ? [] : shown.map(([, area]) => ruleAreaJson(period, t, rule, area, byKey.get(area.area)!)),
    more_areas: rule.held.by === 'person' || rule.held.by === 'groups' ? 0 : areas.length - shown.length, test: rule.test,
  }
}

/** The last change of the setting that a rule looks at, when it was in this time or later: one from before says nothing about it. */
export function changeOf(rule: LawRule, { facts }: AreaOfPeriod, { from }: Pick<Period, 'from'>): StudioPeriodRuleArea['changed'] {
  const fact = factOf(rule)
  const changed = fact === null ? undefined : facts.find((one) => one.fact === fact && isAreaFactId(one.fact))?.changed
  return changed && changed.at.slice(0, 10) >= from ? { at: changed.at, how: changed.how, by: changed.by } : null
}

function ruleAreaJson(period: Period, t: Translate, rule: LawRule, { right, wrong, missing, wrongDays, value, proof }: RuleInArea, area: AreaOfPeriod): StudioPeriodRuleArea {
  const fact = factOf(rule)
  return {
    runtime: area.runtime.name, area: area.area, right, wrong, missing, wrong_days: wrongDays, value: value ? { least: value[0], most: value[1] } : null, words: value && fact ? valueWords(t, fact, value) : null,
    changed: changeOf(rule, area, period), proof: proofJson(t, proof), evidence: evidenceOf(area, period, rule.proof[0]),
  }
}

export const lawsOf = (t: Translate, laws: readonly LawSetId[]): string => laws.map((law) => t(`${SETS}.of.${law}.title`)).join(', ')
function requestsJson({ runtimeNames }: Period, { rows, count, late, open, untold }: NonNullable<Period['requests']>, t: Translate): StudioPeriodRequests {
  const list = rows.slice(0, STUDIO_RULES_PERIOD_LIMITS.requestsShown).map(({ runtimeId, isLate, what, ...one }) => ({ ...one, what, runtime: runtimeNames.get(runtimeId) ?? '', title: t(`${SETS}.request.what.${what}`), late: isLate }))
  return { count, late, open, list, more: count - list.length, untold }
}

const areaJson = (period: Period, area: AreaOfPeriod): StudioPeriodArea => ({
  runtime: { id: area.runtime.id, name: area.runtime.name }, area: area.area, is_there: area.isThere, kept_back: area.isKeptBack, first_day: area.known > period.from ? area.known : period.from, days: period.told.get(area.key) ?? 0,
  missing: [...(period.missing.get(area.key) ?? [])], evidence: evidenceOf(area, period), check: checkCommand(area.area),
})
export const checkCommand = (area: string): string => `bun run apps/agent-runtime/src/main.ts record check --area ${area}`
