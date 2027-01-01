/**
 * What the model of an area judges in texts (GRD-4, docs/agents/checks-by-a-model.md): the ready questions of the laws and standards that somebody chose, and
 * rules of their own in words. The form as people write it, how two levels are put together, and which of two lets more through. What it does is in the Runtime.
 */
import { z } from 'zod'
import { startOf } from '../../cut/index.ts'
import { LAW_SET_IDS } from '../sets/law-set.ts'
import { SeveritySchema } from '../severity-schema.ts'
import { type Severity, severerOf } from '../severity.ts'
import { CONTENT_PLACES, type ContentPlace } from '../words.ts'
import { COMMON, isQuestionId, QUESTION_IDS, type QuestionId, questionOf, type QuestionSetId, READY_QUESTIONS } from './questions.ts'

export const QUESTION_SETS = [...LAW_SET_IDS, COMMON] as const satisfies readonly QuestionSetId[]
/** Those that have a question, in the order of the page. */
export const SETS_WITH_QUESTIONS: readonly QuestionSetId[] = QUESTION_SETS.filter((set) => READY_QUESTIONS.some(({ sets }) => sets[set] !== undefined))

export const JUDGED_LIMITS = {
  /** Rules in words of one level. */
  own: 30,
  /** Characters of what the rule says. */
  rule: 500,
  /** Texts on each side: the model reads the first ones with the rule, and how often it is right is measured with all of them. */
  examples: 50,
  example: 500,
  /** So many of each side go to the model. */
  shown: 3,
  /** A measure with fewer texts says little. */
  fewTexts: 20,
  usd: '1',
  seconds: 60,
} as const
const L = JUDGED_LIMITS

/** While the model is away, takes too long, costs too much or answers something else: the text goes on and the record says so, or a person decides. */
export const JUDGED_AWAY = ['go_on', 'ask'] as const
export type JudgedAway = (typeof JUDGED_AWAY)[number]

/** Where rules are asked when nobody names a place: what people write, and what goes out. */
export const USUAL_JUDGED_PLACES: readonly ContentPlace[] = ['input', 'to_system']
/** Those of a ready question: one about what the company says is asked in what goes out alone, as long as nobody names a place. */
export const usualPlacesOf = (id: QuestionId): readonly ContentPlace[] => (questionOf(id).ofUs ? ['to_system'] : USUAL_JUDGED_PLACES)
export const USUAL_MOST = { usd: '0.01', seconds: 10 } as const

/** So many right of 100, and at most so many wrong alarms: a model with less is too weak for the question. */
export const GOOD_ENOUGH = { right: 90, wrongAlarms: 5 } as const

/** A rule that somebody has written in words. */
export interface OwnJudgedRule {
  name: string
  /** What must not be there, or must not happen: "No discount above 10 percent is promised." */
  rule: string
  against: readonly string[]
  fine: readonly string[]
  severity: Severity
  places: readonly ContentPlace[]
}
/** A ready question that is asked. `sets`: those of its laws that somebody chose. */
export interface AskedQuestion {
  id: QuestionId
  sets: readonly QuestionSetId[]
  places: readonly ContentPlace[]
}
export interface JudgedRules {
  questions: readonly AskedQuestion[]
  own: readonly OwnJudgedRule[]
  /** A role of the models of the area. Null: the one with the role `judge`. */
  model: string | null
  away: JudgedAway
  most: { usd: string; seconds: number }
}

// ── as people write it ──────────────────────────────────────────────────────

const OwnName = z.string().trim().min(1, 'is missing').max(80, 'has more than 80 characters').regex(/^[^\p{C}"[\]<>]*$/u, 'is one line without quotes, square brackets and < >')
const Example = z.string().trim().min(2, 'has fewer than 2 characters').max(L.example, `has more than ${L.example} characters`)
const Examples = z.array(Example).max(L.examples, `has more than ${L.examples}`).refine((list) => new Set(list).size === list.length, 'has the same text twice')
export const JudgedPlaces = z.array(z.enum(CONTENT_PLACES)).min(1, 'names no place').refine((places) => new Set(places).size === places.length, 'names a place twice')
export const ownJudgedFields = {
  name: OwnName,
  rule: z.string().trim().refine((sentence) => sentence.length >= 10, 'needs a sentence that says what must not be there').max(L.rule, `has more than ${L.rule} characters`),
  against: Examples.optional(),
  fine: Examples.optional(),
  severity: SeveritySchema,
  places: JudgedPlaces.optional(),
}
const bothSides = ({ against = [], fine = [] }: { against?: string[] | undefined; fine?: string[] | undefined }): boolean => !against.some((text) => fine.includes(text))
export const OwnJudgedSchema = z.strictObject(ownJudgedFields).refine(bothSides, 'has a text on both sides')

const UsdSchema = z.string({ error: 'write an amount as text, such as "0.002"' }).regex(/^\d{1,3}(?:\.\d{1,6})?$/, 'is not an amount such as "0.002"').refine((usd) => Number(usd) > 0 && Number(usd) <= Number(L.usd), `is above 0 and at most ${L.usd}`)
export const JudgedMostSchema = z.strictObject({ usd: UsdSchema.optional(), seconds: z.int().min(1).max(L.seconds).optional() })
/** A role of a model: `judge`, `judge-eu`. */
export const ModelRole = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/, 'is not a role of a model: small letters, digits and "-", at most 63')

/** For each law the questions that are asked. They stand here one by one, so that a new question of a later version is asked only when somebody says so. */
const questionsOf = (set: QuestionSetId) => {
  const known = QUESTION_IDS.filter((id) => questionOf(id).sets[set] !== undefined)
  return z.array(z.enum(known as [QuestionId, ...QuestionId[]], { error: `is none of its questions: ${known.join(', ')}` })).min(1, 'names no question').refine((ids) => new Set(ids).size === ids.length, 'names a question twice')
}
export const JudgedSetsSchema = z.strictObject(Object.fromEntries(SETS_WITH_QUESTIONS.map((set) => [set, questionsOf(set).optional()])) as unknown as Record<QuestionSetId, z.ZodOptional<z.ZodArray<z.ZodType<QuestionId, QuestionId>>>>)
export const eachJudgedNameOnce = [(list: ReadonlyArray<{ name: string }>) => new Set(list.map(({ name }) => name.toLowerCase())).size === list.length, 'has the same name twice'] as const
export const JudgedSchema = z
  .strictObject({
    sets: JudgedSetsSchema.optional(),
    own: z.array(OwnJudgedSchema).max(L.own, `has more than ${L.own}`).refine(...eachJudgedNameOnce).optional(),
    places: JudgedPlaces.optional(),
    model: ModelRole.optional(),
    away: z.enum(JUDGED_AWAY).optional(),
    most: JudgedMostSchema.optional(),
  })
  .refine(({ sets, own }) => Object.values(sets ?? {}).some(Boolean) || (own ?? []).length > 0, 'asks nothing: choose a law under "sets", or write a rule under "own"')
export type WrittenJudged = z.input<typeof JudgedSchema>

type WrittenSets = Partial<Record<QuestionSetId, readonly QuestionId[] | undefined>>
const inOrder = (places: readonly ContentPlace[]): ContentPlace[] => CONTENT_PLACES.filter((place) => places.includes(place))

/** With the usual word for what nobody has written. */
export function judgedRulesOf({ sets = {}, own = [], places, model, away = 'ask', most }: {
  sets?: WrittenSets | undefined
  own?: ReadonlyArray<{ name: string; rule: string; against?: readonly string[] | undefined; fine?: readonly string[] | undefined; severity: Severity; places?: readonly ContentPlace[] | undefined }> | undefined
  places?: readonly ContentPlace[] | undefined
  model?: string | undefined
  away?: JudgedAway | undefined
  most?: { usd?: string | undefined; seconds?: number | undefined } | undefined
}): JudgedRules {
  const at = inOrder(places ?? USUAL_JUDGED_PLACES)
  return {
    questions: QUESTION_IDS.flatMap((id) => {
      const chosen = QUESTION_SETS.filter((set) => sets[set]?.includes(id))
      return chosen.length === 0 ? [] : [{ id, sets: chosen, places: places ? at : [...usualPlacesOf(id)] }]
    }),
    own: own.map(({ name, rule, against = [], fine = [], severity, places: its }) => ({ name: name.trim(), rule: rule.trim(), against: [...against], fine: [...fine], severity, places: its ? inOrder(its) : at })),
    model: model ?? null, away, most: { usd: most?.usd ?? USUAL_MOST.usd, seconds: most?.seconds ?? USUAL_MOST.seconds },
  }
}

/** As the settings file writes it: `judgedRulesOf` gives the same again. The places of a question stand once, so a question that is asked elsewhere than the others makes a second entry. */
export function writeJudged({ questions, own, model, away, most }: JudgedRules): WrittenJudged[] {
  const byPlaces = [...Map.groupBy(questions, ({ places }) => places.join()).values()]
  const shared = { ...(model !== null && { model }), away, most: { ...most } }
  const rules = own.map(({ name, rule, against, fine, severity, places }) => ({ name, rule, ...(against.length > 0 && { against: [...against] }), ...(fine.length > 0 && { fine: [...fine] }), severity, places: [...places] }))
  const entries = byPlaces.map((same): WrittenJudged => ({
    sets: Object.fromEntries(QUESTION_SETS.flatMap((set) => {
      const ids = same.filter(({ sets }) => sets.includes(set)).map(({ id }) => id)
      return ids.length === 0 ? [] : [[set, ids]]
    })),
    places: [...same[0]!.places], ...shared,
  }))
  if (rules.length === 0) return entries
  const [first, ...rest] = entries
  return first ? [{ ...first, own: rules }, ...rest] : [{ own: rules, ...shared }]
}

// ── two levels ──────────────────────────────────────────────────────────────

const stricterAway = (a: JudgedAway, b: JudgedAway): JudgedAway => (a === 'ask' || b === 'ask' ? 'ask' : 'go_on')

/** Of two limits, the one with which less goes on without being judged: a person decides about what is beyond the smaller one, and nobody does where it just goes on. */
function strictMost(away: JudgedAway, a: JudgedRules['most'], b: JudgedRules['most']): JudgedRules['most'] {
  const [less, more] = Number(a.usd) <= Number(b.usd) ? [a.usd, b.usd] : [b.usd, a.usd]
  return away === 'ask' ? { usd: less, seconds: Math.min(a.seconds, b.seconds) } : { usd: more, seconds: Math.max(a.seconds, b.seconds) }
}

/** Every question of both is asked, by the model that `one` names, or else `other`. */
export function joinJudged(one: JudgedRules | null, other: JudgedRules | null): JudgedRules | null {
  if (!one || !other) return one ?? other
  const [mine, theirs] = [one, other].map(({ questions }) => new Map(questions.map((question) => [question.id, question]))) as [Map<QuestionId, AskedQuestion>, Map<QuestionId, AskedQuestion>]
  const away = stricterAway(one.away, other.away)
  const kept = one.own.filter((rule) => !other.own.some((larger) => holdsAsMuch(rule, larger)))
  return {
    questions: QUESTION_IDS.flatMap((id) => {
      const [a, b] = [mine.get(id), theirs.get(id)]
      if (!a || !b) return a ?? b ?? []
      return [{ id, sets: QUESTION_SETS.filter((set) => a.sets.includes(set) || b.sets.includes(set)), places: inOrder([...a.places, ...b.places]) }]
    }),
    own: eachWithItsName([...kept, ...other.own.filter((rule) => !kept.some((larger) => holdsAsMuch(rule, larger)))]),
    model: one.model ?? other.model, away, most: strictMost(away, one.most, other.most),
  }
}

const NAME_MOST = 80
/** Of two rules with one name the second gets another one: the record names both. */
function eachWithItsName(rules: readonly OwnJudgedRule[]): OwnJudgedRule[] {
  const taken = new Set<string>()
  return rules.map((rule) => {
    let { name } = rule
    for (let number = 2; taken.has(name.toLowerCase()); number++) name = `${startOf(rule.name, NAME_MOST - 5)} (${number})`
    taken.add(name.toLowerCase())
    return name === rule.name ? rule : { ...rule, name }
  })
}

const isWithin = (places: readonly ContentPlace[], larger: readonly ContentPlace[]): boolean => places.every((place) => larger.includes(place))
// nobody can say of two sentences which one means more, so another one counts as another rule
const holdsAsMuch = (was: OwnJudgedRule, is: OwnJudgedRule): boolean => was.rule === is.rule && isWithin(was.places, is.places) && severerOf(is.severity, was.severity) === is.severity

/** What `is` asks less than `was`, as ways in the written form. */
export function looserJudged(was: JudgedRules | null, is: JudgedRules | null): Array<{ path: Array<string | number>; message: string }> {
  if (!was) return []
  const less: Array<{ path: Array<string | number>; message: string }> = []
  for (const { id, places } of was.questions) if (!is?.questions.some((one) => one.id === id && isWithin(places, one.places))) less.push({ path: ['sets', id], message: 'is asked in fewer places than before, or not at all' })
  for (const rule of was.own) if (!is?.own.some((one) => holdsAsMuch(rule, one))) less.push({ path: ['own', rule.name], message: 'is missing, or holds less than before' })
  if (is && was.away === 'ask' && is.away !== 'ask') less.push({ path: ['away'], message: 'is "go_on", and "ask" asks for more' })
  return less
}

/** The questions of a set that are not asked, such as one that came with a later version. */
export const notAskedOf = (set: QuestionSetId, asked: readonly QuestionId[]): QuestionId[] => QUESTION_IDS.filter((id) => questionOf(id).sets[set] !== undefined && !asked.includes(id))
export { isQuestionId }
