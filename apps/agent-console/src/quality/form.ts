/** What a person writes about the work that is judged, the setting `quality.<name>` that becomes of it, and what it is going to cost (docs/agents/quality.md). */
import { decimalOf, isUnclear } from '@nexgile/agent-spec/answers'
import { startOf } from '@nexgile/agent-spec/cut'
import { notFurther, type Severity, uselessIn } from '@nexgile/agent-spec/severity'
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { wholeNumberOf } from '../ui/whole-number.ts'
import type { Sample, WorkKind } from './kinds.ts'
import { HIGHEST, LOWEST } from './results.ts'
import { type JudgeOfEntry, keyOf, type OwnValues, type ScaleOfJudge, type UpTo } from './words.ts'

export type { OwnValues }

export type Choices = Answer<'quality.choices'>['agents']
export type JudgeChoice = Choices[number]['judges'][number]

/** The Runtime takes no more. A test holds the two together. */
export const MOST_JUDGES = 10
export const MOST_A_DAY = 1_000

/** What is judged of one kind of work, or of runs and answers together. */
export interface PartDraft {
  /** `judge:<file>` or `ready:<name>@<version>` */
  judges: readonly string[]
  /** Of these judges, up to which result a finding is how bad. Of the others nobody says it here. */
  severities: Readonly<Record<string, UpTo>>
  /** Of these judges that are programs, the own values that are other ones here than in the file of the package. */
  values?: Readonly<Record<string, OwnValues>>
  percent: string
  atLeast: string
  atMost: string
  warnUnder: string
}
/** The kinds that have a sample of their own (EVA-3), as the settings call them. */
export const MORE_PARTS = ['answers', 'talks', 'calls'] as const
export type MorePart = (typeof MORE_PARTS)[number]
export const KIND_OF: Readonly<Record<MorePart, WorkKind>> = { answers: 'answer', talks: 'talk', calls: 'call' }
export interface KindDraft extends PartDraft {
  /** Empty: as much as there is for all kinds together. */
  money: string
  /** Of conversations. */
  quietMinutes: string
  /** Of calls. */
  only: CallsLookedAt
}
export type CallsLookedAt = NonNullable<Sample['only']>
export const CALLS_LOOKED_AT = ['all', 'changes', 'failed'] as const satisfies readonly CallsLookedAt[]

/** The first part is about the runs, and about the answers too as long as they have none of their own. */
export interface QualityDraft extends PartDraft {
  /** `package/agent` */
  agent: string
  /** Neither runs nor answers are judged by the first part. */
  isOff?: boolean
  /** For all kinds together. */
  money: string
  more?: Partial<Record<MorePart, KindDraft>>
}
type FieldOfPart = keyof PartDraft | 'money' | 'quietMinutes'
export type DraftField = 'agent' | 'parts' | FieldOfPart | `${MorePart}.${FieldOfPart}`
export type Problems = Partial<Record<DraftField, TextKey>>

/** Enough to notice within two days that the work became much worse, and at most a dollar a day. */
export const firstDraft = (language: Texts['language']): QualityDraft => ({ agent: '', judges: [], severities: {}, percent: '5', atLeast: '20', atMost: '200', money: written(language, 1, 2), warnUnder: written(language, 4, 1) })
/** A conversation costs more to read and there are fewer of them, and of the calls each tool is seen. */
export const firstOf = (language: Texts['language'], part: MorePart): KindDraft => ({
  judges: [], severities: {}, percent: part === 'talks' ? '10' : '5', atLeast: part === 'answers' ? '20' : '5', atMost: part === 'talks' ? '50' : '200', warnUnder: written(language, 4, 1), money: '', quietMinutes: '30', only: 'all',
})

type JudgedSample = Sample & { judges: readonly JudgeOfEntry[] }
/** What stands there now. */
export function draftOf(language: Texts['language'], one: { package: string; agent: string; money: string | null; samples: readonly Sample[] }): QualityDraft {
  const ofSample = ({ judges, percent, atLeast, atMost, warnUnder }: JudgedSample): PartDraft => ({
    judges: judges.map(({ id }) => id), severities: Object.fromEntries(judges.flatMap(({ id, severity }) => (severity ? [[id, severity]] : []))), values: Object.fromEntries(judges.flatMap(({ id, values }) => (values ? [[id, values]] : []))), percent: written(language, percent), atLeast: String(atLeast), atMost: String(atMost), warnUnder: warnUnder === null ? '' : written(language, warnUnder, 1),
  })
  const samples = one.samples.map((sample): JudgedSample => ({ ...sample, judges: sample.judges ?? [] }))
  const first = samples.find(({ kind }) => kind === 'run')
  const more = Object.fromEntries(MORE_PARTS.flatMap((part) => {
    const its = samples.find(({ kind }) => kind === KIND_OF[part])
    return its ? [[part, { ...firstOf(language, part), ...ofSample(its), money: its.money === null ? '' : written(language, Number(its.money), 2), ...(its.quietMinutes !== null && { quietMinutes: String(its.quietMinutes) }), ...(its.only !== null && { only: its.only }) }]] : []
  }))
  return { ...firstDraft(language), ...(first ? ofSample(first) : { isOff: true }), agent: keyOf(one), money: written(language, Number(one.money ?? 1), 2), more }
}
/** Without a sign between the thousands. With three digits after the point it could be read in two ways, so there are four. */
function written(language: Texts['language'], number: number, digits = 0): string {
  const write = (least: number): string => number.toLocaleString(language, { useGrouping: false, minimumFractionDigits: least, maximumFractionDigits: 6 })
  return /[.,]\d{3}$/.test(write(digits)) ? write(4) : write(digits)
}

interface SampleValue {
  judges: Array<({ judge: string } | { ready: string; version: number }) & { severity?: UpTo; values?: OwnValues }>
  percent: number
  atLeast: number
  atMost: number
  warnUnder?: number
}
export type KindValue = SampleValue & { money?: string; quietMinutes?: number; only?: CallsLookedAt }
/** As the settings file writes it. */
export type QualityValue = { package: string; agent: string; money: string } & Partial<SampleValue> & Partial<Record<MorePart, KindValue>>

/** With these judges, and with what each of them begins with. */
export const withJudges = <Draft extends PartDraft>(draft: Draft, more: ReadonlyArray<Pick<JudgeChoice, 'id' | 'proposed'>>): Draft => ({
  ...draft, judges: [...new Set([...draft.judges, ...more.map(({ id }) => id)])], severities: { ...Object.fromEntries(more.flatMap(({ id, proposed }) => (proposed ? [[id, proposed]] : []))), ...draft.severities },
})
export const withoutJudge = <Draft extends PartDraft>(draft: Draft, judge: string): Draft => ({ ...draft, judges: draft.judges.filter((one) => one !== judge), values: Object.fromEntries(Object.entries(draft.values ?? {}).filter(([one]) => one !== judge)), severities: Object.fromEntries(Object.entries(draft.severities).filter(([one]) => one !== judge)) })

function judgeOfKey(key: string): SampleValue['judges'][number] {
  const ready = /^ready:(.+)@(\d+)$/.exec(key)
  return ready ? { ready: ready[1]!, version: Number(ready[2]) } : { judge: key.replace(/^judge:/, '') }
}

type Number_ = { number: number; text: string } | { problem: 'missing' | 'unclear' | 'wrong' }
/** `5`, `0,5`. An amount that can be read in two ways is asked again, as in every form of the Console. */
function numberIn(text: string, { least, most, isWhole = false }: { least: number; most: number; isWhole?: boolean }): Number_ {
  const asWritten = text.replace(/\s/g, '')
  if (asWritten === '') return { problem: 'missing' }
  if (!isWhole && isUnclear(asWritten)) return { problem: 'unclear' }
  const decimal = isWhole ? String(wholeNumberOf(text) ?? '') : decimalOf(asWritten)
  if (!/^\d{1,7}(?:\.\d{1,6})?$/.test(decimal)) return { problem: 'wrong' }
  const number = Number(decimal)
  return number < least || number > most ? { problem: 'wrong' } : { number, text: decimal.replace(/^0+(?=\d)/, '') }
}

/** What is wrong with how bad a finding is. Null: nothing. */
export type SeverityProblem = { why: 'outside' } | { why: 'further'; severity: Severity }
export function severityProblem(upTo: UpTo, scale: ScaleOfJudge | null | undefined): SeverityProblem | null {
  if (Object.values(upTo).some((result) => !Number.isInteger(result)) || (scale && uselessIn(upTo, scale).length > 0)) return { why: 'outside' }
  const word = notFurther(upTo)
  return word === null ? null : { why: 'further', severity: word }
}

/** The first of the own values that is of another kind than the one in the file: a number that is none, or a list with an empty line in it. Null: they fit. */
export function valueProblem(values: OwnValues, file: OwnValues): { name: string } | null {
  const isWrong = ([name, value]: [string, OwnValues[string]]): boolean => {
    const own = file[name]
    if (own === undefined) return false
    if (Array.isArray(own)) return !Array.isArray(value) || value.some((one) => one.trim() === '')
    return typeof own !== typeof value || (typeof value === 'string' && value.trim() === '')
  }
  const found = Object.entries(values).find(isWrong)
  return found ? { name: found[0] } : null
}

const MONEY = { least: 0.000001, most: 999_999.99 } as const
/** The shortest time of quiet that the Runtime takes, and the longest: a week. */
const QUIET = { least: 5, most: 10_080 } as const

/** What somebody wrote as money, or null when it is none. */
export function moneyOf(text: string): number | null {
  const found = numberIn(text, MONEY)
  return 'problem' in found ? null : found.number
}

/** `scales`: of the judges that somebody can choose, and `programs`: the own values of those among them that are programs. */
export function valueOf(draft: QualityDraft, scales: ReadonlyMap<string, ScaleOfJudge> = new Map(), programs: ReadonlyMap<string, OwnValues> = new Map()): { value: QualityValue } | { problems: Problems } {
  const problems: Problems = {}
  const read = (field: DraftField, written: string, limits: Parameters<typeof numberIn>[1], wrong: TextKey): { number: number; text: string } => {
    const found = numberIn(written, limits)
    if (!('problem' in found)) return found
    problems[field] = found.problem === 'missing' ? 'quality.form.missing' : found.problem === 'unclear' ? 'inbox.field.unclear' : wrong
    return { number: 0, text: '' }
  }
  const sampleOf = (part: PartDraft, at: (field: keyof PartDraft) => DraftField): SampleValue => {
    if (part.judges.length === 0) problems[at('judges')] = 'quality.form.judges.missing'
    if (part.judges.length > MOST_JUDGES) problems[at('judges')] = 'quality.form.judges.many'
    else if (part.judges.some((id) => part.severities[id] && severityProblem(part.severities[id], scales.get(id)) !== null)) problems[at('judges')] = 'quality.form.severity.wrong'
    else if (part.judges.some((id) => part.values?.[id] && programs.has(id) && valueProblem(part.values[id], programs.get(id)!) !== null)) problems[at('judges')] = 'quality.form.values.wrong'
    const percent = read(at('percent'), part.percent, { least: 0, most: 100 }, 'quality.form.percent.wrong').number
    // nothing written is none
    const atLeast = part.atLeast.trim() === '' ? 0 : read(at('atLeast'), part.atLeast, { least: 0, most: MOST_A_DAY, isWhole: true }, 'quality.form.atLeast.wrong').number
    const atMost = read(at('atMost'), part.atMost, { least: 1, most: MOST_A_DAY, isWhole: true }, 'quality.form.atMost.wrong').number
    if (!problems[at('atLeast')] && !problems[at('atMost')] && atLeast > atMost) problems[at('atLeast')] = 'quality.form.atLeast.more'
    const warnUnder = part.warnUnder.trim() === '' ? null : read(at('warnUnder'), part.warnUnder, { least: LOWEST, most: HIGHEST }, 'quality.form.warnUnder.wrong').number
    return { judges: part.judges.map((id) => ({ ...judgeOfKey(id), ...(part.severities[id] && { severity: part.severities[id] }), ...(part.values?.[id] && { values: part.values[id] }) })), percent, atLeast, atMost, ...(warnUnder !== null && { warnUnder }) }
  }
  const [name = '', agent = ''] = draft.agent.split('/')
  if (agent === '') problems.agent = 'quality.form.agent.missing'
  const parts = MORE_PARTS.filter((part) => draft.more?.[part] !== undefined)
  if (draft.isOff && parts.length === 0) problems.parts = 'quality.form.parts.missing'
  const { warnUnder, ...first } = draft.isOff ? ({} as Partial<SampleValue>) : sampleOf(draft, (field) => field)
  const money = read('money', draft.money, MONEY, 'quality.form.money.wrong').text
  const more = parts.map((part): [MorePart, KindValue] => {
    const one = draft.more![part]!
    const sample = sampleOf(one, (field) => `${part}.${field}`)
    const its = one.money.trim() === '' ? null : read(`${part}.money`, one.money, MONEY, 'quality.form.money.wrong').text
    if (its !== null && !problems[`${part}.money`] && !problems.money && Number(its) > Number(money)) problems[`${part}.money`] = 'quality.form.money.more'
    const quiet = part === 'talks' ? read('talks.quietMinutes', one.quietMinutes, { ...QUIET, isWhole: true }, 'quality.form.quietMinutes.wrong').number : null
    return [part, { ...sample, ...(its !== null && { money: its }), ...(quiet !== null && { quietMinutes: quiet }), ...(part === 'calls' && { only: one.only }) }]
  })
  if (Object.keys(problems).length > 0) return { problems }
  return { value: { package: name, agent, ...first, money, ...(warnUnder !== undefined && { warnUnder }), ...Object.fromEntries(more) } }
}

const LONGEST_NAME = 64
/** The name of a new entry says whose work it is, because the settings file and the record have it. `taken`: names that one has or had, whose history another one shall not go on with. */
export function newName({ package: name, agent }: Pick<QualityValue, 'package' | 'agent'>, taken: ReadonlySet<string>): string {
  const whose = `${name}-${agent}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+/, '')
  for (let count = 1; ; count++) {
    const more = count === 1 ? '' : `-${count}`
    const one = `${startOf(whose, LONGEST_NAME - more.length)}${more}`
    if (!taken.has(one)) return one
  }
}

export interface Expected {
  /** So many there are on a day. */
  runs: number
  judged: number
  /** In US dollars. Null: nobody knows the price of a model. */
  costUsd: number | null
  /** So many of them can be judged with the money of a day. */
  forMoney: number
}

/** What a day is going to bring, by the last seven days. `tools`: of calls each tool has a sample of its own, so the least of them is taken for each. */
export function expected(
  { runsADay, judges, tools = 1 }: { runsADay: number; judges: ReadonlyArray<Pick<JudgeChoice, 'id' | 'costUsd'>>; tools?: number },
  { judges: chosen, percent, atLeast, atMost, money }: Pick<SampleValue, 'percent' | 'atLeast' | 'atMost'> & { money: string; judges: readonly string[] },
): Expected {
  const judged = Math.min(runsADay, atMost, Math.max(atLeast * tools, Math.ceil((runsADay * percent) / 100)))
  const costs = judges.filter(({ id }) => chosen.includes(id)).map(({ costUsd }) => costUsd)
  const each = costs.includes(null) ? null : costs.reduce<number>((sum, one) => sum + one!, 0)
  return { runs: runsADay, judged, costUsd: each === null ? null : each * judged, forMoney: each === null ? 0 : each === 0 ? judged : Math.min(judged, Math.floor(Number(money) / each)) }
}

/** One part of the form, and which work it is about. */
export interface FormPart {
  /** `first`: runs, and answers with them. */
  id: 'first' | MorePart
  /** Of these only those that the agent does. */
  kinds: WorkKind[]
  /** Answers of an agent that works in no workflow: there is nothing that they could be apart from. */
  isAlone?: true
}
/** The parts that stand in the form for this agent. What somebody has set before stands there too, also when the agent does no such work any more. */
export function partsFor({ does }: Pick<Choices[number], 'does'>, draft: Pick<QualityDraft, 'isOff' | 'more'>): FormPart[] {
  const isApart = draft.more?.answers !== undefined
  const first = (['run', 'answer'] as const).filter((kind) => does.includes(kind) && (kind === 'run' || !isApart))
  const hasFirst = first.length > 0 || !draft.isOff
  return [
    ...(hasFirst ? [{ id: 'first' as const, kinds: first.length > 0 ? first : (['run'] as WorkKind[]) }] : []),
    // only of an agent that has both can they be apart
    ...((does.includes('run') && does.includes('answer')) || isApart ? [{ id: 'answers' as const, kinds: ['answer' as const], ...(!hasFirst && { isAlone: true as const }) }] : []),
    ...(does.includes('talk') || draft.more?.talks ? [{ id: 'talks' as const, kinds: ['talk' as const] }] : []),
    ...(does.includes('call') || draft.more?.calls ? [{ id: 'calls' as const, kinds: ['call' as const] }] : []),
  ]
}
/** Turns a kind on or off. Answers that become apart from the runs take the judges with them that look at answers. */
export function withPart(draft: QualityDraft, part: MorePart, isOn: boolean, language: Texts['language'], judges: readonly JudgeChoice[]): QualityDraft {
  if (!isOn) return { ...draft, more: { ...draft.more, [part]: undefined } }
  const first = firstOf(language, part)
  if (part !== 'answers' || draft.isOff) return { ...draft, more: { ...draft.more, [part]: first } }
  const sees = (kind: WorkKind) => (id: string): boolean => judges.find((one) => one.id === id)?.kinds.includes(kind) ?? kind === 'run'
  const { percent, atLeast, atMost, warnUnder, severities, values = {} } = draft
  const [ofRuns, ofAnswers] = [draft.judges.filter(sees('run')), draft.judges.filter(sees('answer'))]
  const only = <One,>(all: Readonly<Record<string, One>>, ids: readonly string[]): Record<string, One> => Object.fromEntries(Object.entries(all).filter(([id]) => ids.includes(id)))
  return { ...draft, judges: ofRuns, severities: only(severities, ofRuns), values: only(values, ofRuns), more: { ...draft.more, answers: { ...first, percent, atLeast, atMost, warnUnder, judges: ofAnswers, severities: only(severities, ofAnswers), values: only(values, ofAnswers) } } }
}

/** What a day costs, for each part that is on and has nothing wrong in it, and for all of them. */
export function expectedOf(agent: Choices[number], draft: QualityDraft, scales: ReadonlyMap<string, ScaleOfJudge>): { parts: Partial<Record<FormPart['id'], Expected>>; all: number | null } {
  const parts: Partial<Record<FormPart['id'], Expected>> = {}
  let isWhole = true
  const one = (part: FormPart, alone: QualityDraft, chosen: readonly string[]): void => {
    const read = valueOf(alone, scales)
    if ('problems' in read) return void (isWhole = false)
    const { value } = read
    const sample = part.id === 'first' ? value : value[part.id]!
    const runsADay = part.kinds.reduce((sum, kind) => sum + agent.aDay[kind], 0)
    const found = expected({ runsADay, judges: judgesIn(agent.judges, part), tools: part.id === 'calls' ? agent.tools : 1 }, { percent: sample.percent!, atLeast: sample.atLeast!, atMost: sample.atMost!, money: sample.money ?? value.money, judges: chosen })
    parts[part.id] = found
  }
  for (const part of partsFor(agent, draft)) {
    if (part.id === 'first') {
      if (!draft.isOff) one(part, { ...draft, more: {} }, draft.judges)
    } else if (draft.more?.[part.id]) one(part, { ...draft, isOff: true, more: { [part.id]: draft.more[part.id] } }, draft.more[part.id]!.judges)
  }
  const costs = Object.values(parts).map(({ costUsd }) => costUsd)
  return { parts, all: !isWhole || costs.includes(null) ? null : costs.reduce<number>((sum, cost) => sum + cost!, 0) }
}
/** The judges that have something to look at in this part, each with what it costs there. */
export const judgesIn = (judges: readonly JudgeChoice[], { kinds }: Pick<FormPart, 'kinds'>): JudgeChoice[] =>
  judges.filter((one) => one.kinds.some((kind) => kinds.includes(kind))).map((one) => (kinds[0] === 'talk' || kinds[0] === 'call' ? { ...one, costUsd: one.costOf[kinds[0]] } : one))

export interface Offer {
  /** Judges of the package itself: whoever wrote them knows what they are for. */
  own: JudgeChoice[]
  offered: JudgeChoice[]
  possible: JudgeChoice[]
  /** Those that have nothing to look at here, each with the reason. One of them that is taken all the same stands with the ones that can help. */
  nothing: Array<{ id: string; title: string; fits: NotOffered }>
}
type Fits = NonNullable<JudgeChoice['fits']>
export type NotOffered = Omit<Choices[number]['others'][number], 'ready' | 'title'>
export type WhyOf = Pick<Fits, 'what' | 'count'> & { why: NotOffered['why'] }

/** What stands where in the form. `taken`: the judges that are chosen. */
export function offerOf({ judges, others }: { judges: readonly JudgeChoice[]; others: Choices[number]['others'] }, taken: readonly string[]): Offer {
  const of = (state: Fits['state']): JudgeChoice[] => judges.filter(({ fits }) => fits?.state === state)
  const nothing = of('nothing')
  return {
    own: judges.filter(({ fits }) => fits === null), offered: of('offered'), possible: [...of('possible'), ...nothing.filter(({ id }) => taken.includes(id))],
    nothing: [...nothing.filter(({ id }) => !taken.includes(id)).map(({ id, title, fits }) => ({ id, title, fits: fits! })), ...others.map(({ ready, title, ...fits }) => ({ id: ready, title, fits }))],
  }
}

/** Of so many runs a person can imagine what they cost. */
export const RUNS_OF_PRICE = 100
/** What these judges cost together for a hundred runs, in US dollars. Null: nobody knows the price of one of them. */
export const priceOf = (judges: ReadonlyArray<Pick<JudgeChoice, 'costUsd'>>): number | null => judges.reduce<number | null>((sum, { costUsd }) => (sum === null || costUsd === null ? null : sum + costUsd * RUNS_OF_PRICE), 0)
