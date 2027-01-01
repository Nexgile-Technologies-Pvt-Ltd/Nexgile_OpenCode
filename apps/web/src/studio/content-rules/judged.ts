/**
 * What a model judges, on the page "Checks by a model" (GRD-4, docs/agents/checks-by-a-model.md): what stands in a version, and how one change of a person goes
 * into it. Without React. Each change says only what the person changed, so that it can go into a version that somebody else changed meanwhile.
 */
import { CONTENT_PLACES, CONTENT_SHAPES, type ContentPlace, ORDER_MARKS } from '@nexgile/agent-spec/content'
import {
  type Follow, FOLLOWS, followTableOf, type FollowTable, type JudgedAway, QUESTION_IDS, type QuestionId, questionOf, type QuestionSetId, questionsOfSet, type ReadyQuestion, SETS_WITH_QUESTIONS, SEVERITIES, type Severity, USUAL_FOLLOWS, USUAL_MOST,
  usualPlacesOf, usualSeverityOf, type WrittenJudged,
} from '@nexgile/agent-spec/content-rules'
import { JUDGE_ROLE } from '@nexgile/agent-spec/judges'
import { type Change, type Rules, withContent } from './rules'

type Judged = NonNullable<NonNullable<Rules['content']>['judged']>
export type OwnInWords = NonNullable<Judged['own']>[number]
type Written = NonNullable<NonNullable<Rules['content']>['severity']>
/** What holds for all rules in words together. */
export type Shared = Pick<Judged, 'places' | 'model' | 'away' | 'most'>

const judgedIn = ({ content }: Rules): Judged => content?.judged ?? {}
const filled = <T extends object>(fields: T): T => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && !(Array.isArray(value) && value.length === 0) && !(typeof value === 'object' && value !== null && Object.keys(value).length === 0))) as T

/** `kept`: what the person had said of all rules together before the last of them went. Without a rule there is nothing that it could be about, so it goes too. */
const withJudged = (change: (judged: Judged) => Judged, kept: Shared = {}): Change => (rules) => {
  const was = rules.content?.judged
  const is = filled(change(was ?? { ...kept }))
  return withContent(rules, { judged: is.sets || is.own ? (is as WrittenJudged as Judged) : undefined })
}
export const sharedOf = (rules: Rules): Shared => {
  const { places, model, away, most } = judgedIn(rules)
  return filled({ places, model, away, most })
}
/** Whether a model judges anything. */
export const asksAnything = (rules: Rules): boolean => rules.content?.judged !== undefined

// ── standards ────────────────────────────────────────────────────────────────

export { SETS_WITH_QUESTIONS }
export const isSetAsked = (rules: Rules, set: QuestionSetId): boolean => (judgedIn(rules).sets?.[set]?.length ?? 0) > 0
/** All of its questions, one by one: a new one of a later version is asked only when somebody says so. */
export const withSetAsked = (set: QuestionSetId, isOn: boolean, kept?: Shared): Change =>
  withJudged(({ sets, ...judged }) => ({ ...judged, sets: filled({ ...sets, [set]: isOn ? questionsOfSet(set).map(({ id }) => id) : undefined }) }), kept)

export interface QuestionLine {
  question: ReadyQuestion
  /** Those of the chosen standards that have it. */
  sets: QuestionSetId[]
  isAsked: boolean
  severity: Severity
  usual: Severity
  places: readonly ContentPlace[]
}
/** The questions of the chosen standards, each once. */
export function questionLines(rules: Rules): QuestionLine[] {
  const { sets = {}, places } = judgedIn(rules)
  const of = rules.content?.severity?.of ?? {}
  return QUESTION_IDS.flatMap((id): QuestionLine[] => {
    const question = questionOf(id)
    const mine = SETS_WITH_QUESTIONS.filter((set) => sets[set]?.length && question.sets[set] !== undefined)
    if (mine.length === 0) return []
    return [{ question, sets: mine, isAsked: mine.some((set) => sets[set]!.includes(id)), severity: of[id] ?? question.severity, usual: usualSeverityOf(id), places: places ?? usualPlacesOf(id) }]
  })
}
/** In each of the chosen standards that have it. The last question of a standard takes the standard with it. */
export const withQuestion = (id: QuestionId, isOn: boolean): Change => withJudged(({ sets = {}, ...judged }) => ({
  ...judged,
  sets: filled(Object.fromEntries(SETS_WITH_QUESTIONS.flatMap((set) => {
    const asked = sets[set]
    if (!asked?.length) return []
    const known = questionsOfSet(set).map((one) => one.id)
    return [[set, known.includes(id) ? known.filter((one) => (one === id ? isOn : asked.includes(one))) : asked]]
  }))),
}))

// ── how bad, and what follows ────────────────────────────────────────────────

const withSeverity = (change: (severity: Written) => Written): Change => (rules) => {
  const is = filled(change(rules.content?.severity ?? {}))
  return withContent(rules, { severity: Object.keys(is).length === 0 ? undefined : is })
}
/** The usual severity is written nowhere. */
export const withSeverityOf = (id: string, severity: Severity): Change =>
  withSeverity(({ of = {}, ...others }) => ({ ...others, of: filled({ ...of, [id]: severity === usualSeverityOf(id) ? undefined : severity }) as Written['of'] }))

/** The kinds of data and the marks of a hidden order, each with how bad it is here and how bad it usually is. */
export const otherSeverities = (rules: Rules): Array<{ id: string; severity: Severity; usual: Severity }> => {
  const of: Readonly<Record<string, Severity | undefined>> = rules.content?.severity?.of ?? {}
  return [...CONTENT_SHAPES, ...ORDER_MARKS].map((id) => ({ id, severity: of[id] ?? usualSeverityOf(id), usual: usualSeverityOf(id) }))
}

export const followsOf = (rules: Rules): FollowTable => followTableOf(rules.content?.severity?.then)
export const asksWhom = (rules: Rules): string | null => rules.content?.severity?.asks ?? null
/** A worse find is never treated with less care: when `low` asks a person, everything that is worse does so too, and the other way round. */
export function nextFollows(table: FollowTable, severity: Severity, follow: Follow): FollowTable {
  const [at, strict] = [SEVERITIES.indexOf(severity), FOLLOWS.indexOf(follow)]
  return Object.fromEntries(SEVERITIES.map((one, n) => {
    const now = FOLLOWS.indexOf(table[one])
    return [one, FOLLOWS[n === at ? strict : n > at ? Math.max(now, strict) : Math.min(now, strict)]!]
  })) as Record<Severity, Follow>
}
export const withFollow = (severity: Severity, follow: Follow): Change => (rules) => {
  const next = nextFollows(followsOf(rules), severity, follow)
  const isUsual = SEVERITIES.every((one) => next[one] === USUAL_FOLLOWS[one])
  // nobody is asked any more, so nobody has to be named
  const asks = SEVERITIES.some((one) => next[one] === 'ask')
  return withSeverity(({ asks: whom, then: _, ...others }) => ({ ...others, ...(whom !== undefined && asks && { asks: whom }), ...(!isUsual && { then: { ...next } }) }))(rules)
}
/** Null: whoever decides about content anyway. */
export const withAsks = (role: string | null): Change => withSeverity(({ asks: _, ...others }) => ({ ...others, ...(role !== null && { asks: role }) }))

// ── all rules in words together ──────────────────────────────────────────────

/** `usual`: what comes in and what goes out, and a rule about what the company says only in what goes out. */
export const WHERE_ASKED = { both: ['input', 'to_system'], in: ['input'], out: ['to_system'], all: CONTENT_PLACES } as const satisfies Record<string, readonly ContentPlace[]>
export type WhereAsked = 'usual' | keyof typeof WHERE_ASKED
const isSamePlaces = (a: readonly ContentPlace[], b: readonly ContentPlace[]): boolean => CONTENT_PLACES.every((place) => a.includes(place) === b.includes(place))
/** Null: some other places, which a file has named. */
export const whereAsked = (rules: Rules): WhereAsked | null => {
  const { places } = judgedIn(rules)
  return places === undefined ? 'usual' : ((Object.keys(WHERE_ASKED) as Array<keyof typeof WHERE_ASKED>).find((one) => isSamePlaces(WHERE_ASKED[one], places)) ?? null)
}
export const placesAsked = (rules: Rules): readonly ContentPlace[] | null => judgedIn(rules).places ?? null
export const withWhere = (where: WhereAsked): Change => withJudged(({ places: _, ...judged }) => ({ ...judged, ...(where !== 'usual' && { places: [...WHERE_ASKED[where]] }) }))

export const roleOf = (rules: Rules): string => judgedIn(rules).model ?? JUDGE_ROLE
export const withRole = (role: string): Change => withJudged(({ model: _, ...judged }) => ({ ...judged, ...(role !== JUDGE_ROLE && { model: role }) }))
export const awayOf = (rules: Rules): JudgedAway => judgedIn(rules).away ?? 'ask'
export const withAway = (away: JudgedAway): Change => withJudged((judged) => ({ ...judged, away }))
export const mostOf = (rules: Rules): { usd: string; seconds: number } => ({ usd: judgedIn(rules).most?.usd ?? USUAL_MOST.usd, seconds: judgedIn(rules).most?.seconds ?? USUAL_MOST.seconds })
export const withMost = (change: Partial<{ usd: string; seconds: number }>): Change => withJudged((judged) => {
  const is = { ...judged.most, ...change }
  return { ...judged, most: filled({ usd: is.usd === USUAL_MOST.usd ? undefined : is.usd, seconds: is.seconds === USUAL_MOST.seconds ? undefined : is.seconds }) }
})

// ── own rules ────────────────────────────────────────────────────────────────

export const ownInWords = (rules: Rules): readonly OwnInWords[] => judgedIn(rules).own ?? []
const isNamed = (name: string) => (rule: OwnInWords): boolean => rule.name.toLowerCase() === name.toLowerCase()
/** `was`: as the person saw it. Null: a new one, or it goes. */
export const withOwnInWords = (was: OwnInWords | null, is: OwnInWords | null, kept?: Shared): Change => withJudged(({ own = [], ...judged }) => {
  if (was === null) return { ...judged, own: is === null ? own : [...own.filter((rule) => !isNamed(is.name)(rule)), is] }
  const at = own.findIndex(isNamed(was.name))
  if (is === null) return { ...judged, own: own.filter((_, n) => n !== at) }
  // somebody took it away meanwhile: what the person wrote is there again
  if (at === -1) return { ...judged, own: [...own, is] }
  const now = own[at]!
  const next = Object.fromEntries((['name', 'rule', 'against', 'fine', 'severity', 'places'] as const).flatMap((field) => {
    const value = JSON.stringify(was[field]) === JSON.stringify(is[field]) ? now[field] : is[field]
    return value === undefined || (Array.isArray(value) && value.length === 0) ? [] : [[field, value]]
  })) as unknown as OwnInWords
  return { ...judged, own: own.map((rule, n) => (n === at ? next : rule)) }
}, kept)
