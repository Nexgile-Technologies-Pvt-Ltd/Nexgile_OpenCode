/** What the page says about the time of a run (SEE-1): the numbers at the top, the lines of the picture, and the calls of the models. */
import type { Answer } from '../api/client.ts'
import { keyNamed, plainWord, type TextKey, type Texts } from '../i18n/index.ts'
import { lengthIn, tagOf } from './lengths.ts'
import { nameIn } from './types.ts'
import { placeOf, type Words } from './words.ts'

export type TimesOfRun = Answer<'runs.times'>
export type RowOfTime = TimesOfRun['rows'][number]
export type CallOfModel = TimesOfRun['calls'][number]
type Run = Pick<Answer<'runs.get'>, 'id' | 'package' | 'workflow'>

/** Under this share of the whole time, what nobody asks for is left out: a queue of some milliseconds, and the program itself. */
const LEAST = 0.01

export interface NumberAtTop {
  id: string
  value: string
  name: string
}

export function numbersAtTop({ t, language }: Texts, { ms, isOver, parts, firstWord, models }: TimesOfRun): NumberAtTop[] {
  const length = (time: number): string => lengthIn(language, time)
  const isNothingMeasured = models.calls > 0 && models.notMeasured === models.calls
  const number = (id: string, value: string, name = t(`times.card.${id}` as TextKey)): NumberAtTop => ({ id, value, name })
  const own = parts.rule + parts.rest
  return [
    firstWord ? number('firstWord', length(firstWord.ms), t(`times.card.firstWord.${firstWord.of}`)) : number('firstWord', isNothingMeasured ? t('times.notMeasured') : '–', t(isNothingMeasured ? 'times.card.firstWord.model' : 'times.card.firstWord.none')),
    number(isOver ? 'whole' : 'soFar', length(ms)),
    number('model', isNothingMeasured ? t('times.notMeasured') : length(parts.model)),
    number('tool', length(parts.tool)),
    number('person', length(parts.person)),
    number('queue', length(parts.queue)),
    // with these two, the numbers are the whole time together
    ...(parts.wait >= ms * LEAST && parts.wait > 0 ? [number('wait', length(parts.wait))] : []),
    ...(own >= ms * LEAST && own > 0 ? [number('rest', length(own))] : []),
  ]
}

export interface LineOfTime extends RowOfTime {
  key: string
  label: string
  /** Where it was, when the label alone does not say it. */
  place: string | null
  /** The first words that the picture shows as a mark. */
  marks: number[]
  /** For whoever does not see the picture. */
  said: string
}

/** A mark needs this share of the line for itself. */
const ROOM = 0.02

/** Every first word, when each has room for its mark. Hundreds of them would hide the line: then the first one stands for all, and the table below has each. */
export function marksOf(firstWords: readonly number[], ms: number): number[] {
  const inOrder = firstWords.toSorted((a, b) => a - b)
  return inOrder.every((time, index) => index === 0 || time - inOrder[index - 1]! >= ms * ROOM) ? inOrder : inOrder.slice(0, 1)
}

/** The names in this run, and in one that its steps have started: the names of the run are those of its package and its workflow. */
export class NamesAt {
  private readonly inner: ReadonlyMap<string, { package: string; workflow: string }>
  constructor(
    private readonly run: Run,
    private readonly words: Words,
    inner: TimesOfRun['inner'],
  ) {
    this.inner = new Map(inner.map((one) => [one.id, one]))
  }

  /** `read the letter`, and `read the letter, 2` for the second item. */
  step(run: string, key: string): string {
    const of = this.inner.get(run)
    const isOwn = !of || (of.package === this.run.package && of.workflow === this.run.workflow)
    const { id, places } = placeOf(key)
    const step = isOwn ? this.words.stepTitle(key) : id
    return places.length === 0 || this.words.workerOf(key) !== null ? step : this.words.t('times.calls.item', { step, places: places.join('.') })
  }

  /** The workflow of a run that a step has started. Null: it is the run of the page. */
  workflow(run: string): string | null {
    const of = this.inner.get(run)
    if (!of) return null
    const { names } = this.words
    return (of.package === this.run.package ? nameIn(names.workflows, of.workflow) : nameIn(nameIn(names.others ?? {}, of.package)?.workflows ?? {}, of.workflow)) ?? of.workflow
  }

  tool(run: string, id: string): string {
    if (id === '@code') return this.words.t('times.row.code')
    if (id === '@computer') return this.words.t('times.row.computer')
    if (id === '@workbench') return this.words.t('times.row.workbench')
    const kinds = ['read', 'action'] as const
    return (this.isOfPackage(run) ? kinds.map((kind) => nameIn(this.words.names.tools, `${kind}:${id}`)).find((title) => title !== undefined) : undefined) ?? id
  }

  rule(run: string, id: string): string {
    return (this.isOfPackage(run) ? nameIn(this.words.names.rules, id.replace(/^rule:/, ''))?.title : undefined) ?? id
  }

  private isOfPackage(run: string): boolean {
    const of = this.inner.get(run)
    return !of || of.package === this.run.package
  }
}

export function linesOfTime(texts: Texts, { rows, ms }: Pick<TimesOfRun, 'rows' | 'ms'>, names: NamesAt, words: Words): LineOfTime[] {
  const { t, language } = texts
  const length = (time: number): string => lengthIn(language, time)
  const labelOf = ({ run, part, step, name }: RowOfTime): string => {
    switch (part) {
      case 'model':
        return t('times.row.model', { step: names.step(run, step) })
      case 'tool':
        return t('times.row.tool', { tool: names.tool(run, name ?? step) })
      case 'rule':
        return t('times.row.rule', { rule: name === null ? names.step(run, step) : names.rule(run, name) })
      case 'person':
        return t('times.row.person', { who: name ? words.role(name) : t('times.row.somebody') })
      case 'queue':
        return step === '' ? t('times.row.queue') : t('times.row.queue.box', { step: names.step(run, step) })
      case 'wait':
        return step === '' ? t('times.row.stopped') : t('times.row.wait', { step: names.step(run, step) })
      default:
        return plainWord(part)
    }
  }
  const shown = rows.filter((row) => row.part !== 'queue' || row.ms >= ms * LEAST).map((row) => ({ ...row, label: labelOf(row) }))
  const times = new Map<string, number>()
  for (const { run, label } of shown) times.set(`${run} ${label}`, (times.get(`${run} ${label}`) ?? 0) + 1)
  return shown.map((row): LineOfTime => {
    const { run, part, step, name, label, spans, firstWords } = row
    const workflow = names.workflow(run)
    const isNamed = part === 'model' || part === 'wait' || part === 'queue'
    const place = [
      // the same tool in two steps has two lines
      !isNamed && step !== '' && times.get(`${run} ${label}`)! > 1 ? t('times.row.step', { step: names.step(run, step) }) : [],
      workflow === null ? [] : t('times.row.inside', { workflow }),
    ].flat()
    const said = [
      t('times.row.saidTimes', { count: spans.length, from: length(spans[0]![0]), to: length(spans.at(-1)![1]) }),
      ...(firstWords.length > 0 ? [t('times.row.firstWord', { time: length(firstWords[0]!) })] : []),
    ].join(', ')
    return { ...row, key: JSON.stringify([part, run, step, name]), place: place.length === 0 ? null : place.join(', '), marks: marksOf(firstWords, ms), said }
  })
}

/** Why a model stopped has another word at each vendor. */
const STOPPED: Record<string, TextKey> = {
  completed: 'times.stopped.done', end_turn: 'times.stopped.done', eos: 'times.stopped.done', stop: 'times.stopped.done',
  function_call: 'times.stopped.tool', tool_call: 'times.stopped.tool', tool_calls: 'times.stopped.tool', tool_use: 'times.stopped.tool', tooluse: 'times.stopped.tool',
  length: 'times.stopped.length', max_output_tokens: 'times.stopped.length', max_tokens: 'times.stopped.length', model_context_window_exceeded: 'times.stopped.length',
  stop_sequence: 'times.stopped.word',
  content_filter: 'times.stopped.filter', content_filtered: 'times.stopped.filter', guardrail_intervened: 'times.stopped.filter', prohibited_content: 'times.stopped.filter', recitation: 'times.stopped.filter', refusal: 'times.stopped.filter', safety: 'times.stopped.filter',
  pause_turn: 'times.stopped.pause',
}

/** `it was done`. A word that nobody here knows stands as the vendor has written it. */
export function stoppedText({ t }: Texts, stopped: string): string {
  const key = stopped.toLowerCase()
  return Object.hasOwn(STOPPED, key) ? t(STOPPED[key]!) : stopped
}
export const whyText = ({ t }: Texts, code: string): string => {
  const key = keyNamed(`times.why.${code}`)
  return key ? t(key) : code
}

/** A pause that nobody notices is not worth a word. */
const PAUSE_FROM_MS = 100
/** How long the program waited after a call without an answer until it asked in the same step again. */
export function pauseAfter(calls: readonly CallOfModel[], { run, step, number, fromMs, ms, failure }: CallOfModel): number | null {
  if (failure === null || failure === 'canceled' || ms === null) return null
  const next = calls.find((one) => one.run === run && one.step === step && one.number > number)
  const pause = next === undefined ? 0 : next.fromMs - fromMs - ms
  return pause < PAUSE_FROM_MS ? null : pause
}

/** The sentences below the calls: which model answered in place of the first one, or at which try. */
export function otherTries(texts: Texts, calls: readonly CallOfModel[], names: NamesAt): string[] {
  const { t, language } = texts
  const list = new Intl.ListFormat(tagOf(language), { type: 'unit', style: 'long' })
  return calls.flatMap((call) => {
    const { run, step, model, failure, tries, passedOver } = call
    const isSame = (a: { connection: string; model: string }, b: { connection: string; model: string }): boolean => a.connection === b.connection && a.model === b.model
    const failed = tries.flatMap(({ failure: why, ...one }) => (why === null ? [] : [{ ...one, why }]))
    // of a model that was asked, its answers say more than why the next one came
    const before = [...passedOver.filter((one) => !failed.some((other) => isSame(one, other))).map(({ reason, ...one }) => ({ ...one, why: reason })), ...failed.filter((one, index) => failed.findIndex((other) => isSame(one, other) && one.why === other.why) === index)]
    // who has asked one model alone, and had no answer, reads why in the line of the call
    if (before.length === 0 || (failure !== null && model !== null && before.length === 1 && isSame(before[0]!, model))) return []
    const others = list.format(before.map((one) => t('times.calls.tried', { model: one.model, why: whyText(texts, one.why) })))
    const what = names.step(run, step)
    return [failure === null && model ? t('times.calls.instead', { call: what, model: model.model, others }) : t('times.calls.instead.nobody', { call: what, others })]
  })
}
