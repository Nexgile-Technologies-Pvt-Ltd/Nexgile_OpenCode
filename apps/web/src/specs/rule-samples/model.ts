/**
 * OLD-5: the words and numbers of a sample of rules that experts grade, what the API refuses, and the one answer that is kept in the
 * browser while there is no connection. Apart from React and requests.
 */
import {
  GradeRuleBody,
  RULE_GRADES,
  RULE_SAMPLE_LIMITS,
  type GradedRule,
  type OldSpecsOfRule,
  type RuleCheckAreas,
  type RuleGrade,
  type RuleSample,
  type RuleSampleFigure,
  type RuleSampleShow,
  type RuleSampleStand,
  type RuleToGrade,
} from '@nexgile/platform-client'
import { figurePercents, GRADES_BETWEEN } from '@nexgile/spec-model/rule-samples'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import { formatNumber, formatPercent } from '../../format'
import { RULE_GRADE_PREFIX } from '../../security/clear-browser-data'
import { codeOf, reasonOf } from '../../shell/errors'
import { CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { safeStorage } from '../agent/chat/drawer-state'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { compareNames } from '../by-name'

const L = RULE_SAMPLE_LIMITS

// ---- the words ----

/** On the buttons, in their order: the keys 1 to 5. */
export const GRADE_KEYS = {
  right: 'specs.ruleSamples.grade.right',
  nearly: 'specs.ruleSamples.grade.nearly',
  wrong: 'specs.ruleSamples.grade.wrong',
  handbook: 'specs.ruleSamples.grade.handbook',
  unknown: 'specs.ruleSamples.grade.unknown',
} as const satisfies Record<RuleGrade, string>

/** In a list of answers. */
export const GRADED_KEYS = {
  right: 'specs.ruleSamples.graded.right',
  nearly: 'specs.ruleSamples.graded.nearly',
  wrong: 'specs.ruleSamples.graded.wrong',
  handbook: 'specs.ruleSamples.graded.handbook',
  unknown: 'specs.ruleSamples.graded.unknown',
} as const satisfies Record<RuleGrade, string>

export const SHOW_KEYS = {
  mine: 'specs.ruleSamples.list.mine',
  not_right: 'specs.ruleSamples.list.notRight',
  differ: 'specs.ruleSamples.list.differ',
  unknown: 'specs.ruleSamples.list.unknown',
  all: 'specs.ruleSamples.list.all',
} as const satisfies Record<RuleSampleShow, string>

const STAND_KEYS = {
  met: 'specs.ruleSamples.sure.met',
  possible: 'specs.ruleSamples.sure.possible',
  missed: 'specs.ruleSamples.sure.missed',
} as const satisfies Record<RuleSampleStand, string>

/** What became of an answer, for the person who gave it. */
export function effectKey({ answer, effect, nobodyKnows = false }: { answer: RuleGrade; effect: GradedRule['effect']; nobodyKnows?: boolean | undefined }): string | null {
  switch (effect) {
    case 'confirmed':
      return 'specs.ruleSamples.did.confirmed'
    case 'suggested':
      return 'specs.ruleSamples.did.suggested'
    case 'point':
      return 'specs.ruleSamples.did.point'
    case 'marked':
      return answer === 'right' ? 'specs.ruleSamples.did.needsAnother' : 'specs.ruleSamples.did.marked'
    case 'none':
      return answer !== 'unknown' ? 'specs.ruleSamples.did.none' : nobodyKnows ? 'specs.ruleSamples.did.nobodyKnows' : 'specs.ruleSamples.did.unknown'
  }
}

// ---- shares ----

export interface FigureWords {
  share: string
  from: string
  to: string
}
export function figureWords(figure: RuleSampleFigure, locale?: string): FigureWords {
  const at = (percent: number) => formatPercent(percent, locale ? { locale } : {})
  const { share, from, to } = figurePercents(figure)
  return { share: at(share), from: at(from), to: at(to) }
}
/** Every rule was graded: there is no doubt left. */
export const isCertain = ({ from, to }: RuleSampleFigure): boolean => to - from < 1e-9

/** How much of the sample is graded, in whole percent; all only when it is. */
export const gradedPercent = ({ graded, size }: Pick<RuleSample, 'graded' | 'size'>): number => (size === 0 ? 0 : graded >= size ? 100 : Math.floor((graded / size) * 100))

export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** Why there is no figure: too few rules are graded. A system with fewer than twenty has one as soon as all are. */
export function noFigureWords(s: Pick<RuleSample, 'state' | 'population'>, locale?: string): [key: string, values: Record<string, string>] {
  const number = (n: number) => formatNumber(n, locale ? { locale } : {})
  if (s.state !== 'open') return ['specs.ruleSamples.sure.noneEnded', { number: number(GRADES_BETWEEN) }]
  if (s.population < GRADES_BETWEEN) return ['specs.ruleSamples.sure.noneOfAll', { number: number(s.population) }]
  return ['specs.ruleSamples.sure.none', { number: number(GRADES_BETWEEN) }]
}

/**
 * Why more rules are to be graded than the draw said; null while they are no more. After every twenty grades it is worked out again:
 * the more of them are not right, the more it takes to be as sure, and other rules take the place of those that nobody knows.
 */
export function grownWords(s: Pick<RuleSample, 'state' | 'size' | 'firstSize' | 'answers' | 'unknown'>, locale?: string): Words | null {
  if (s.size <= s.firstSize || s.state === 'ended') return null
  const number = (n: number) => formatNumber(n, locale ? { locale } : {})
  const values = { first: number(s.firstSize), size: number(s.size) }
  const notRight = s.answers.nearly + s.answers.wrong + s.answers.handbook
  if (s.size - s.firstSize <= s.unknown) return { key: 'specs.ruleSamples.sure.grownUnknown', values }
  return notRight > 0 ? { key: 'specs.ruleSamples.sure.grownWrong', values: { ...values, count: notRight, number: number(notRight) } } : { key: 'specs.ruleSamples.sure.grown', values }
}

/** The sentences under the figure: how the goal lies to it, and what is still to do. */
export function sureWords(s: Pick<RuleSample, 'state' | 'goal' | 'graded' | 'size' | 'more' | 'moreOfMoney' | 'figure' | 'stand' | 'population'>, locale?: string): Words[] {
  const goal = formatPercent(s.goal.share * 100, locale ? { locale } : {})
  const number = formatNumber(s.more, locale ? { locale } : {})
  const out: Words[] = []
  if (s.state === 'enough') out.push({ key: 'specs.ruleSamples.sure.enough' })
  if (s.state === 'all') out.push({ key: 'specs.ruleSamples.sure.all' })
  if (s.state === 'ended') out.push({ key: 'specs.ruleSamples.sure.ended', values: { count: s.graded, number: formatNumber(s.graded, locale ? { locale } : {}) } })
  const count = (n: number) => formatNumber(n, locale ? { locale } : {})
  // 29 of 30 are 97 % and miss a goal of 97 %: the rules themselves say it
  if (s.stand === 'missed' && s.state === 'all' && isCertain(s.figure!)) out.push({ key: 'specs.ruleSamples.sure.missedAll', values: { goal, right: count(Math.round(s.figure!.share * s.graded)), all: count(s.graded) } })
  else if (s.stand !== null && s.figure !== null && s.state !== 'open') out.push({ key: STAND_KEYS[s.stand], values: { goal, to: figureWords(s.figure, locale).to } })
  if (s.state === 'open') {
    out.push({ key: 'specs.ruleSamples.sure.goal', values: { goal } })
    if (s.more > 0) out.push({ key: s.moreOfMoney ? 'specs.ruleSamples.sure.moreOfMoney' : 'specs.ruleSamples.sure.more', values: { count: s.more, number } })
  }
  return out
}

// ---- a goal ----

/** What a person can choose: how narrow the range has to be, in points. */
export const WITHIN_POINTS = [2, 3, 5, 10] as const
export const FIRST_GOAL = { share: 97, within: 3 } as const
/** The share that somebody typed, in percent; null: it is none that a goal can have. */
export function sharePointsOf(typed: string): number | null {
  const text = typed.normalize('NFKC').replace(/%/g, '').trim()
  if (!/^\d{1,3}$/.test(text)) return null
  const points = Number(text)
  return points >= L.shareMin * 100 && points <= L.shareMax * 100 ? points : null
}

// ---- who grades ----

/** So many people are offered at once; the others are found by their name. */
export const OFFERED = 12
export interface OfferedPerson {
  id: string
  name: string | null
  /** The rules of the areas that they may know. */
  knows: number
}
/** Everybody who can be asked: who may know the most rules first, then by name. */
export function peopleToOffer(areas: RuleCheckAreas): OfferedPerson[] {
  const knows = new Map<string, number>()
  for (const a of areas.areas) {
    const rules = Object.values(a.counts).reduce((n, r) => n + r, 0)
    for (const id of a.proposed) knows.set(id, (knows.get(id) ?? 0) + rules)
  }
  return areas.people.map((p) => ({ id: p.id, name: p.name, knows: knows.get(p.id) ?? 0 })).toSorted((a, b) => b.knows - a.knows || compareNames(a.name, b.name) || (a.id < b.id ? -1 : 1))
}

// ---- an answer ----

/** With these a person says what is right. */
export type WrittenGrade = 'nearly' | 'handbook'
export const isWritten = (answer: RuleGrade): answer is WrittenGrade => answer === 'nearly' || answer === 'handbook'

/** What a handbook says of the rule, as the first words of the field: the reader may read its file, and it says something else. */
export function handbookSays(said: OldSpecsOfRule | null): string | null {
  for (const { difference: d } of said?.differences ?? []) {
    const quote = d.handbook !== null && !d.handbook.hidden ? d.handbook.quote : null
    if (quote) return quote.replace(/\s+/g, ' ').trim().slice(0, L.rightChars)
  }
  return null
}
export const firstWords = (answer: WrittenGrade, rule: Pick<RuleToGrade, 'text'>, said: OldSpecsOfRule | null): string => (answer === 'handbook' ? handbookSays(said) : null) ?? ruleWords(rule.text)

/** The person's own answer to a rule of the list: the one that is not replaced. */
export const myAnswerNow = (rule: Pick<RuleToGrade, 'answers'>, me: string) => rule.answers.find((a) => a.by?.id === me && a.replacedAt === null) ?? null

// ---- the answer that waits for a connection ----

export interface KeptAnswer {
  sampleId: string
  ruleId: string
  /** The rule's words, to name it by. */
  text: string
  body: GradeRuleBody
  /** With it the answer goes when the person leaves the organisation (`security/left-organisation.ts`). */
  orgId?: string
}
const keyOf = (userId: string, sampleId: string) => `${RULE_GRADE_PREFIX}${userId}.${sampleId}`

/** One for each person and sample: the next rule comes with the answer to this one. */
export function readKept(userId: string, sampleId: string, storage: Pick<Storage, 'getItem'> | null = safeStorage()): KeptAnswer | null {
  try {
    const kept = JSON.parse(storage?.getItem(keyOf(userId, sampleId)) ?? 'null') as KeptAnswer | null
    if (kept === null || kept.sampleId !== sampleId || typeof kept.ruleId !== 'string' || typeof kept.text !== 'string') return null
    const body = GradeRuleBody.safeParse(kept.body)
    return body.success ? { sampleId, ruleId: kept.ruleId, text: kept.text, body: body.data } : null
  } catch {
    return null
  }
}
/** Whether the browser has it now. */
export function writeKept(userId: string, sampleId: string, kept: KeptAnswer | null, storage: Pick<Storage, 'setItem' | 'removeItem'> | null = safeStorage()): boolean {
  try {
    if (!storage) return false
    if (kept) storage.setItem(keyOf(userId, sampleId), JSON.stringify(kept))
    else storage.removeItem(keyOf(userId, sampleId))
    return true
  } catch {
    // a full or blocked storage: the answer lives as long as the page
    return false
  }
}
/** No answer came back: it may work with the next connection. */
export const isOffline = (error: unknown): boolean => codeOf(error) === 'network' || codeOf(error) === 'timeout'

// ---- what the API refuses ----

/** `stale`: what the page shows is not what is there any more, so it reads it again. */
export type SampleProblem = SpecsProblem & { stale?: boolean }

const REFUSED_KEYS: Readonly<Record<string, string>> = {
  no_rules: 'specs.ruleSamples.error.noRules',
  sample_open: 'specs.ruleSamples.error.sampleOpen',
  sample_ended: 'specs.ruleSamples.error.sampleEnded',
  rule_not_given: 'specs.ruleSamples.error.notGiven',
}
export function sampleProblem(error: unknown): SampleProblem {
  const reason = reasonOf(error)
  if (reason !== undefined && Object.hasOwn(REFUSED_KEYS, reason)) return { key: REFUSED_KEYS[reason]!, stale: true }
  if (reason === 'changed_meanwhile') return CHANGED_MEANWHILE
  const code = codeOf(error)
  if (code === 'not_found') return { key: 'specs.ruleSamples.error.gone', stale: true }
  if (code === 'feature_disabled') return { key: 'specs.ruleSamples.error.off', stale: true }
  if (code === 'forbidden') return { key: 'specs.ruleSamples.error.notAsked', stale: true }
  return specsProblem(error)
}
export const isSwitchedOff = (error: unknown): boolean => codeOf(error) === 'feature_disabled'

/** The key that a person pressed, as the answer of the button with that number. */
export const gradeOfKey = (key: string): RuleGrade | null => (/^[1-5]$/.test(key) ? RULE_GRADES[Number(key) - 1]! : null)

/** What is looked at first of what was graded: once the sample is over, that what was not right, if the reader may see it. */
export function firstList(sample: Pick<RuleSample, 'state' | 'answers'> | null, shows: readonly RuleSampleShow[]): RuleSampleShow | undefined {
  const { nearly, wrong, handbook } = sample?.answers ?? { nearly: 0, wrong: 0, handbook: 0 }
  return sample && sample.state !== 'open' && nearly + wrong + handbook > 0 && shows.includes('not_right') ? 'not_right' : shows[0]
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** The sample that the address names; null: the newest. */
export function readSampleQuery(search: string): string | null {
  const id = new URLSearchParams(search).get('sample')
  return id !== null && UUID.test(id) ? id.toLowerCase() : null
}
export function sampleSearch(id: string | null, search: string): string {
  const params = new URLSearchParams(search)
  if (id) params.set('sample', id)
  else params.delete('sample')
  const text = params.toString()
  return text ? `?${text}` : ''
}
