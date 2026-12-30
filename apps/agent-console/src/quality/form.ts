/** What a person writes about the work that is judged, the setting `quality.<name>` that becomes of it, and what it is going to cost (docs/agents/quality.md). */
import { decimalOf, isUnclear } from '@nexgile/agent-spec/answers'
import { notFurther, type Severity, uselessIn } from '@nexgile/agent-spec/severity'
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { type AgentScore, HIGHEST, keyOf, LOWEST, type ScaleOfJudge, type UpTo } from './words.ts'

export type Choices = Answer<'quality.choices'>['agents']
export type JudgeChoice = Choices[number]['judges'][number]
type Setting = NonNullable<AgentScore['setting']>

/** The Runtime takes no more. A test holds the two together. */
export const MOST_JUDGES = 10
export const MOST_A_DAY = 1_000

export interface QualityDraft {
  /** `package/agent` */
  agent: string
  /** `judge:<file>` or `ready:<name>@<version>` */
  judges: readonly string[]
  /** Of these judges, up to which result a finding is how bad. Of the others nobody says it here. */
  severities: Readonly<Record<string, UpTo>>
  percent: string
  atLeast: string
  atMost: string
  money: string
  warnUnder: string
}
export type DraftField = keyof QualityDraft
export type Problems = Partial<Record<DraftField, TextKey>>

/** Enough to notice within two days that the work became much worse, and at most a dollar a day. */
export const firstDraft = (language: Texts['language']): QualityDraft => ({ agent: '', judges: [], severities: {}, percent: '5', atLeast: '20', atMost: '200', money: written(language, 1, 2), warnUnder: written(language, 4, 1) })

export const draftOf = (language: Texts['language'], one: { package: string; agent: string }, { judges, percent, atLeast, atMost, money, warnUnder }: Setting): QualityDraft => ({
  agent: keyOf(one), judges: judges.map(({ id }) => id), severities: Object.fromEntries(judges.flatMap(({ id, severity }) => (severity ? [[id, severity]] : []))), percent: written(language, percent), atLeast: String(atLeast), atMost: String(atMost), money: written(language, Number(money), 2), warnUnder: warnUnder === null ? '' : written(language, warnUnder, 1),
})
/** Without a sign between the thousands. With three digits after the point it could be read in two ways, so there are four. */
function written(language: Texts['language'], number: number, digits = 0): string {
  const write = (least: number): string => number.toLocaleString(language, { useGrouping: false, minimumFractionDigits: least, maximumFractionDigits: 6 })
  return /[.,]\d{3}$/.test(write(digits)) ? write(4) : write(digits)
}

/** As the settings file writes it. */
export interface QualityValue {
  package: string
  agent: string
  judges: Array<({ judge: string } | { ready: string; version: number }) & { severity?: UpTo }>
  percent: number
  atLeast: number
  atMost: number
  money: string
  warnUnder?: number
}

/** With these judges, and with what each of them begins with. */
export const withJudges = (draft: QualityDraft, more: ReadonlyArray<Pick<JudgeChoice, 'id' | 'proposed'>>): QualityDraft => ({
  ...draft, judges: [...new Set([...draft.judges, ...more.map(({ id }) => id)])], severities: { ...Object.fromEntries(more.flatMap(({ id, proposed }) => (proposed ? [[id, proposed]] : []))), ...draft.severities },
})
export const withoutJudge = (draft: QualityDraft, judge: string): QualityDraft => ({ ...draft, judges: draft.judges.filter((one) => one !== judge), severities: Object.fromEntries(Object.entries(draft.severities).filter(([one]) => one !== judge)) })

function judgeOfKey(key: string): QualityValue['judges'][number] {
  const ready = /^ready:(.+)@(\d+)$/.exec(key)
  return ready ? { ready: ready[1]!, version: Number(ready[2]) } : { judge: key.replace(/^judge:/, '') }
}

type Number_ = { number: number; text: string } | { problem: 'missing' | 'unclear' | 'wrong' }
/** `5`, `0,5`. A number that can be read in two ways is asked again, as in every form of the Console. */
function numberIn(text: string, { least, most, isWhole = false }: { least: number; most: number; isWhole?: boolean }): Number_ {
  const asWritten = text.replace(/\s/g, '')
  if (asWritten === '') return { problem: 'missing' }
  if (isUnclear(asWritten)) return { problem: 'unclear' }
  const decimal = decimalOf(asWritten)
  if (!(isWhole ? /^\d{1,7}$/ : /^\d{1,7}(?:\.\d{1,6})?$/).test(decimal)) return { problem: 'wrong' }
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

/** `scales`: of the judges that somebody can choose. */
export function valueOf(draft: QualityDraft, scales: ReadonlyMap<string, ScaleOfJudge> = new Map()): { value: QualityValue } | { problems: Problems } {
  const problems: Problems = {}
  const read = (field: DraftField, limits: Parameters<typeof numberIn>[1], wrong: TextKey): { number: number; text: string } => {
    const found = numberIn(draft[field] as string, limits)
    if (!('problem' in found)) return found
    problems[field] = found.problem === 'missing' ? 'quality.form.missing' : found.problem === 'unclear' ? 'inbox.field.unclear' : wrong
    return { number: 0, text: '' }
  }
  const [name = '', agent = ''] = draft.agent.split('/')
  if (agent === '') problems.agent = 'quality.form.agent.missing'
  if (draft.judges.length === 0) problems.judges = 'quality.form.judges.missing'
  if (draft.judges.length > MOST_JUDGES) problems.judges = 'quality.form.judges.many'
  else if (draft.judges.some((id) => draft.severities[id] && severityProblem(draft.severities[id], scales.get(id)) !== null)) problems.judges = 'quality.form.severity.wrong'
  const percent = read('percent', { least: 0, most: 100 }, 'quality.form.percent.wrong').number
  // nothing written is none
  const atLeast = draft.atLeast.trim() === '' ? 0 : read('atLeast', { least: 0, most: MOST_A_DAY, isWhole: true }, 'quality.form.atLeast.wrong').number
  const atMost = read('atMost', { least: 1, most: MOST_A_DAY, isWhole: true }, 'quality.form.atMost.wrong').number
  if (!problems.atLeast && !problems.atMost && atLeast > atMost) problems.atLeast = 'quality.form.atLeast.more'
  const money = read('money', { least: 0.000001, most: 999_999.99 }, 'quality.form.money.wrong').text
  const warnUnder = draft.warnUnder.trim() === '' ? null : read('warnUnder', { least: LOWEST, most: HIGHEST }, 'quality.form.warnUnder.wrong').number
  if (Object.keys(problems).length > 0) return { problems }
  return { value: { package: name, agent, judges: draft.judges.map((id) => ({ ...judgeOfKey(id), ...(draft.severities[id] && { severity: draft.severities[id] }) })), percent, atLeast, atMost, money, ...(warnUnder !== null && { warnUnder }) } }
}

const LONGEST_NAME = 64
/** The name of a new entry says whose work it is, because the settings file and the record have it. `taken`: names that one has or had, whose history another one shall not go on with. */
export function newName({ package: name, agent }: Pick<QualityValue, 'package' | 'agent'>, taken: ReadonlySet<string>): string {
  const whose = `${name}-${agent}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+/, '')
  for (let count = 1; ; count++) {
    const more = count === 1 ? '' : `-${count}`
    const one = `${whose.slice(0, LONGEST_NAME - more.length)}${more}`
    if (!taken.has(one)) return one
  }
}

export interface Expected {
  /** That end well on a day. */
  runs: number
  judged: number
  /** In US dollars. Null: nobody knows the price of a model. */
  costUsd: number | null
  /** So many of them can be judged with the money of a day. */
  forMoney: number
}

/** What a day is going to bring, by the runs of the last seven days. */
export function expected({ runsADay, judges }: { runsADay: number; judges: ReadonlyArray<Pick<JudgeChoice, 'id' | 'costUsd'>> }, { judges: chosen, percent, atLeast, atMost, money }: Pick<QualityValue, 'percent' | 'atLeast' | 'atMost' | 'money'> & { judges: readonly string[] }): Expected {
  const judged = Math.min(runsADay, atMost, Math.max(atLeast, Math.ceil((runsADay * percent) / 100)))
  const costs = judges.filter(({ id }) => chosen.includes(id)).map(({ costUsd }) => costUsd)
  const each = costs.includes(null) ? null : costs.reduce<number>((sum, one) => sum + one!, 0)
  return { runs: runsADay, judged, costUsd: each === null ? null : each * judged, forMoney: each === null ? 0 : each === 0 ? judged : Math.min(judged, Math.floor(Number(money) / each)) }
}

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
export function offerOf({ judges, others }: Pick<Choices[number], 'judges' | 'others'>, taken: readonly string[]): Offer {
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
