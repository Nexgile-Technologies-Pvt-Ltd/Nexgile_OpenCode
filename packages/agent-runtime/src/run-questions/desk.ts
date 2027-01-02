/**
 * Questions about runs in plain language (OBS-6, #2052). A person asks, a model calls tools that only read, with the rights of the person, and what it
 * answers holds no number that no tool gave. docs/agents/run-questions.md is the page.
 *
 * - Money: what a call can cost at most is counted for the day before it is made, so all programs together keep to the amount of the settings.
 * - Restart: what the model has looked up is written down after each call. When the program is gone, another one goes on from there and asks nothing twice,
 *   but for the one call that was on its way: what it can have cost at most stays counted.
 * - The rules of the area for what goes to a model hold for the question, and those for what a person reads hold for the answer.
 * - A question and its answer are encrypted, belong to whoever asked, and are deleted when the day of the area is over.
 */
import { asksPerson, type HiddenValues, heldHarms, MemoryHiddenValues } from '../content-checks/index.ts'
import type { ClassDesk } from '../classes/index.ts'
import type { Clock, ContentChecks, Json, JsonObject, ModelAnswer, ModelClient, ModelFailure, ModelMessage, ModelRequest, Stops } from '../contracts/index.ts'
import { oddSigns } from '../agent-step/answer.ts'
import { markAsData } from '../agent-step/data-text.ts'
import { dayAfter, dayOf } from '../ledger/index.ts'
import { sum } from '../models/decimal.ts'
import { NoMoneyLeft, PriceUnknown, Purse } from '../quality/purse.ts'
import { addAreaEvent } from '../record/area-record.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { openSecret, sealSecret } from '../secrets/index.ts'
import {
  addRunQuestion, type AreaTx, deleteOldRunQuestions, endRunQuestion, forgetRunQuestions, getArea, holdQuestionMoney, holdRunQuestion, keepRunQuestion, listRunQuestions, questionCostOf, type QuestionUse, type RunQuestionRow, type RunQuestionState, settleQuestionMoney, type Store, takeRunQuestion,
} from '../store/index.ts'
import { type CheckedSentences, checkSentences, marksIn, readAnswer, type RunAnswer, type SaidByModel } from './answer.ts'
import { type Fact, Facts, type FilterWords } from './facts.ts'
import { ANSWER, INSTRUCTIONS, type LookName, TOOL_NAMES, toolsFor } from './instructions.ts'
import type { RunQuestionsSetting } from './setting.ts'

export const LONGEST_QUESTION = 500
/** For a person and a day. More is a program that asks. */
export const MOST_QUESTIONS = 200
/** Of the model, for one question. */
export const MOST_CALLS = 8
const MOST_LOOKS_AT_ONCE = 4
const MOST_TOKENS = 1_500
const CALL_MS = 45_000
const ALL_MS = 120_000
/** A program that works on a question says so all five seconds. When it has said nothing for so long, another one goes on. */
const LEASE_MS = 20_000
const BEAT_MS = 5_000
/** A question that ends the program each time is not begun for ever. */
const MOST_TAKES = 10
/** Of what was asked before on this day, for "and in German?". */
const EARLIER = 3
const COSTS_KEPT_DAYS = 400

/** Why there is no answer. */
export type NoRunAnswer =
  /** No model has the role or its key does not work, its price is not known, or it may not get what agents of this area write. */
  | 'no_model' | 'no_price' | 'model_not_allowed'
  | 'no_money'
  /** A person has stopped the area, or the model. */
  | 'area_stopped' | 'model_stopped'
  | 'model_away' | 'too_slow'
  /** The model wrote nothing that can be read, or asked for more and more. */
  | 'no_answer'
  /** By the rules of the area for what goes to a model. */
  | 'held_back'
  /** Everything it wrote had numbers that no tool gave. */
  | 'not_proven'
  /** The person has no role in the area any more, or fewer rights than when they asked. */
  | 'rights_changed'
  /** Several programs have begun with it and none came to its end. */
  | 'interrupted'

/** What one tool gave. */
export interface Looked {
  text: string
  isError: boolean
  /** The filters that it has used, the most important one first. */
  filters: FilterWords[]
  /** The marks of what a person opens next. */
  shown: string[]
}
/** The tools of one question. */
export interface RunLooks {
  /** What there is to ask for and what the page shows, for the model. */
  about: string
  /** Names that can hold a number: of releases, tools and models. */
  names: string[]
  look(tool: LookName, input: JsonObject): Promise<Looked>
  /** A filter as the model may read it, for what was asked before. */
  filterWords(filter: FilterWords): string
}
export interface LooksWanted {
  areaId: string
  personId: string
  /** The moment at which it was asked: everything is looked up as of then, so a second program finds the same. */
  now: Date
  timeZone: string
  seesAll: boolean
  /** Of the page. */
  filter: FilterWords
  facts: Facts
}

interface Step {
  message: Extract<ModelMessage, { role: 'assistant' }>
  results: Array<Extract<ModelMessage, { role: 'tool' }>>
  /** What the program says when the model called no tool. */
  told: string | null
  filters: FilterWords[]
  shown: string[]
}
/** What is encrypted. */
interface Kept {
  text: string
  /** Of the page on which it was asked. */
  filter: FilterWords
  /** The question as the model read it, with the values behind the signs in it. */
  passed: { text: string; signs: Array<[sign: string, value: string]> } | null
  steps: Step[]
  facts: Fact[]
  answer: RunAnswer | null
  model: string | null
}

export interface RunQuestion extends Pick<RunQuestionRow, 'id' | 'askedAt' | 'state' | 'costUsd'> {
  text: string
  filter: FilterWords
  reason: NoRunAnswer | null
  /** So many times the model has answered, while it works. */
  calls: number
  answer: (RunAnswer & { facts: Fact[] }) | null
}

export interface QuestionDeskParts {
  store: Store
  keys: RuntimeKeys
  clock: Clock
  models: Pick<ModelClient, 'call' | 'highestCost'>
  /** Which cases the person may not see, and which the model may not read that answers (GRD-3). Left out: no case has a class. */
  classes?: Pick<ClassDesk, 'forPerson'>
  stops: Pick<Stops, 'covering'>
  /** The name of this program. */
  program: string
  /** Null: the area does not have it switched on. */
  settingOf(areaId: string): RunQuestionsSetting | null
  /** What agents of this area ask of a model: one that lacks it gets nothing. */
  labelsOf(areaId: string): Promise<readonly string[]>
  /** The rules of the area, for texts that belong to no case. What they hide is kept in `values`, and only there. */
  checksWith(values: HiddenValues): Pick<ContentChecks, 'check'>
  /** Null: the person has no role in the area any more, or sees less than `seesAll` says. */
  looksFor(wanted: LooksWanted): Promise<RunLooks | null>
  onError(error: unknown, of: { areaId: string; question: string }): void
  /** So often it looks whether the question is still its own. */
  beatMs?: number
}

class Ends extends Error {
  constructor(readonly reason: NoRunAnswer) {
    super(reason)
  }
}
/** The question is over, or belongs to another program: there is nothing to write any more. */
class NotMine extends Error {}

const FAILURES: Partial<Record<ModelFailure, NoRunAnswer>> = { not_set_up: 'no_model', not_allowed: 'no_model', model_gone: 'no_model', stopped: 'model_stopped', not_for_agent: 'model_not_allowed', price_unknown: 'no_price', filtered: 'held_back', too_long: 'no_answer' }
const NO_USE: QuestionUse = { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: '0' }

export class RunQuestionDesk {
  private readonly atWork = new Map<string, { controller: AbortController; done: Promise<void> }>()
  private isOver = false

  constructor(private readonly parts: QuestionDeskParts) {}

  /** The question is written down and its answer comes. `there`: it was asked already, with this id. */
  async ask({ areaId, personId, id, text, filter, seesAll }: { areaId: string; personId: string; id: string; text: string; filter: FilterWords; seesAll: boolean }): Promise<'asked' | 'there' | 'busy' | 'taken' | 'too_many'> {
    const { store, clock, program } = this.parts
    const askedAt = clock.now()
    const kept: Kept = { text, filter, passed: null, steps: [], facts: [], answer: null, model: null }
    const done = await store.inArea(areaId, async (tx) => {
      const day = dayOf(askedAt, (await getArea(tx))!.timeZone)
      const asked = await listRunQuestions(tx, { personId, day })
      // the last one of the day, asked once more because its answer did not come through, is there already
      if (asked.length >= MOST_QUESTIONS && !asked.some((one) => one.id === id)) return 'too_many'
      return addRunQuestion(tx, { id, personId, day, askedAt, seesAll, ...this.seal(areaId, id, kept) }, { program, until: this.until() })
    }, 'run_questions.ask')
    if (done === 'added') this.begin(areaId, id, () => this.answer(areaId, { id, personId, askedAt, seesAll, use: NO_USE }, kept))
    return done === 'added' ? 'asked' : done
  }

  /** What a person has asked today, the first question first, and what the questions of everybody have cost. `seesAll`: what they may see now. */
  async list(areaId: string, { personId, seesAll }: { personId: string; seesAll: boolean }): Promise<{ questions: RunQuestion[]; spentUsd: string }> {
    const { store, clock } = this.parts
    const { rows, spentUsd } = await store.inArea(areaId, async (tx) => {
      const day = dayOf(clock.now(), (await getArea(tx))!.timeZone)
      return { rows: await listRunQuestions(tx, { personId, day }), spentUsd: (await questionCostOf(tx, day)).usd }
    }, 'run_questions.list')
    // the numbers of all runs are not for somebody who sees only their own by now
    return { spentUsd, questions: rows.flatMap((row) => (row.seesAll && !seesAll ? [] : this.shown(areaId, row))) }
  }

  private shown(areaId: string, row: RunQuestionRow): RunQuestion[] {
    const kept = this.open(areaId, row)
    if (kept === null) return []
    const { text, filter, answer, facts } = kept
    const used = answer && new Set([...marksIn(answer.sentences), ...answer.shown])
    return [{ id: row.id, askedAt: row.askedAt, state: row.state, costUsd: row.costUsd, calls: row.calls, text, filter, reason: row.reason as NoRunAnswer | null, answer: row.state === 'answered' && answer ? { ...answer, facts: facts.filter(({ id }) => used!.has(id)) } : null }]
  }

  /** False: it was over already, or it is not theirs. */
  async stop(areaId: string, { personId, id }: { personId: string; id: string }): Promise<boolean> {
    const { store, clock } = this.parts
    const isStopped = await store.inArea(areaId, async (tx) => {
      const day = dayOf(clock.now(), (await getArea(tx))!.timeZone)
      const row = (await listRunQuestions(tx, { personId, day })).find((one) => one.id === id)
      if (!row || !(await endRunQuestion(tx, { id, program: null }, { state: 'stopped', reason: null, at: clock.now() }))) return false
      await this.note(tx, { id, personId, use: row }, { state: 'stopped', reason: null, model: null })
      return true
    }, 'run_questions.stop')
    if (isStopped) this.atWork.get(keyOf(areaId, id))?.controller.abort(new NotMine())
    return isStopped
  }

  /** Deletes the conversation of a person. */
  async forget(areaId: string, personId: string): Promise<number> {
    return this.parts.store.inArea(areaId, (tx) => forgetRunQuestions(tx, personId), 'run_questions.forget')
  }

  // --- In the background ----------------------------------------------------------------------------------------------------------------------

  /** Goes on with the questions of programs that are gone. */
  async round(areaId: string): Promise<number> {
    const { store, clock, program } = this.parts
    for (let taken = 0; ; taken++) {
      if (this.isOver) return taken
      const row = await store.inArea(areaId, (tx) => takeRunQuestion(tx, { program, now: clock.now(), until: this.until() }), 'run_questions.take')
      if (!row) return taken
      const { id, personId, askedAt, seesAll, calls, inputTokens, outputTokens, costUsd } = row
      const kept = this.open(areaId, row)
      this.begin(areaId, id, () => (kept === null || row.takes > MOST_TAKES ? this.end(areaId, { id, personId, use: row }, { reason: 'interrupted', model: null }) : this.answer(areaId, { id, personId, askedAt, seesAll, use: { calls, inputTokens, outputTokens, costUsd } }, kept)))
    }
  }

  /** Deletes the questions of the days before today. */
  async clean(areaId: string): Promise<number> {
    const { store, clock } = this.parts
    return store.inArea(areaId, async (tx) => {
      const day = dayOf(clock.now(), (await getArea(tx))!.timeZone)
      return deleteOldRunQuestions(tx, { day, costsFrom: dayAfter(day, -COSTS_KEPT_DAYS) })
    }, 'run_questions.clean')
  }

  /** The program ends: another one goes on at once with what is not over. */
  async close(): Promise<void> {
    this.isOver = true
    const all = [...this.atWork.values()]
    for (const { controller } of all) controller.abort(new Error('This program ends.'))
    await Promise.all(all.map(({ done }) => done))
  }

  /** For tests: until nothing is answered here any more. */
  async idle(): Promise<void> {
    while (this.atWork.size > 0) await Promise.all([...this.atWork.values()].map(({ done }) => done))
  }

  private readonly signals = new Map<string, AbortSignal>()

  private begin(areaId: string, id: string, work: () => Promise<void>): void {
    const key = keyOf(areaId, id)
    const controller = new AbortController()
    this.signals.set(key, controller.signal)
    // the same look sees that the question was stopped or deleted at another program
    const beat = setInterval(() => {
      const hold = this.parts.store.inArea(areaId, (tx) => holdRunQuestion(tx, { id, program: this.parts.program }, this.until()), 'run_questions.beat')
      hold.then((isMine) => isMine || controller.abort(new NotMine()), () => {})
    }, this.parts.beatMs ?? BEAT_MS)
    const done = work()
      .catch(async (error: unknown) => {
        if (error instanceof NotMine) return
        if (!this.isOver) this.parts.onError(error, { areaId, question: id })
        // what a database that is away or a program that ends has broken off, the next round goes on with
        await this.parts.store.inArea(areaId, (tx) => holdRunQuestion(tx, { id, program: this.parts.program }, this.parts.clock.now()), 'run_questions.let_go').catch(() => {})
      })
      .finally(() => {
        clearInterval(beat)
        this.atWork.delete(key)
        this.signals.delete(key)
      })
    this.atWork.set(key, { controller, done })
  }

  private until(): Date {
    return new Date(this.parts.clock.now().getTime() + LEASE_MS)
  }

  // --- One question ---------------------------------------------------------------------------------------------------------------------------

  private async answer(areaId: string, of: Working, kept: Kept): Promise<void> {
    const { id } = of
    const signal = AbortSignal.any([this.signals.get(keyOf(areaId, id))!, AbortSignal.timeout(ALL_MS)])
    try {
      const reader = this.parts.settingOf(areaId)?.model
      const work = (): Promise<RunAnswer> => this.work(areaId, of, kept, signal)
      const said = await (reader === undefined || !this.parts.classes ? work() : this.parts.classes.forPerson(areaId, { person: of.personId, reader, asked: kept.text }, work))
      await this.end(areaId, of, { kept: { ...kept, answer: said }, model: kept.model })
    } catch (error) {
      if (this.signals.get(keyOf(areaId, id))?.aborted) throw this.signals.get(keyOf(areaId, id))!.reason
      const reason = error instanceof Ends ? error.reason : signal.aborted ? 'too_slow' : null
      if (reason === null) throw error
      await this.end(areaId, of, { reason, model: kept.model })
    }
  }

  private async work(areaId: string, of: Working, kept: Kept, signal: AbortSignal): Promise<RunAnswer> {
    const { store, stops, settingOf } = this.parts
    const setting = settingOf(areaId)
    if (!setting) throw new Ends('no_model')
    const { timeZone, earlier } = await store.inArea(areaId, async (tx) => {
      const { timeZone } = (await getArea(tx))!
      return { timeZone, earlier: await listRunQuestions(tx, { personId: of.personId, day: dayOf(of.askedAt, timeZone) }) }
    }, 'run_questions.begin')
    const facts = new Facts(timeZone, kept.facts)
    const looks = await this.parts.looksFor({ areaId, personId: of.personId, now: of.askedAt, timeZone, seesAll: of.seesAll, filter: kept.filter, facts })
    if (!looks) throw new Ends('rights_changed')
    const before = earlier.flatMap((row) => (row.id === of.id || row.askedAt > of.askedAt || row.state !== 'answered' || (row.seesAll && !of.seesAll) ? [] : [this.open(areaId, row)])).filter((one) => one !== null).slice(-EARLIER)
    kept.passed ??= await this.letOut(areaId, kept.text, before.map((one) => talkOf(one, new Facts(timeZone, one.facts), looks)))
    const { signs } = kept.passed
    const first = `${looks.about}\n\nThe question:\n${kept.passed.text}`
    const labels = await this.parts.labelsOf(areaId)
    let isSentBack = kept.steps.some(({ results }) => results.some(({ name }) => name === ANSWER))

    while (kept.steps.length < MOST_CALLS) {
      if ((await stops.covering({ areaId })) !== null) throw new Ends('area_stopped')
      const isLast = kept.steps.length >= MOST_CALLS - 2
      const said = await this.askModel(areaId, of, setting, {
        areaId, releaseDigest: '', role: setting.model, labels, instructions: INSTRUCTIONS, tools: toolsFor(isLast), maxOutputTokens: MOST_TOKENS, thinks: false,
        messages: [{ role: 'user', text: first }, ...kept.steps.flatMap(messagesOf)],
      }, signal)
      kept.model = said.model ? `${said.model.connection}/${said.model.model}` : kept.model
      if (said.kind === 'failed') {
        await this.hold(areaId, of, kept)
        throw new Ends(FAILURES[said.code] ?? 'model_away')
      }
      const { message } = said
      const answers = message.toolCalls.filter(({ name }) => name === ANSWER)
      const step: Step = { message, results: [], told: null, filters: [], shown: [] }
      let found: CheckedSentences & Pick<SaidByModel, 'language' | 'cannot'> | null = null
      for (const [index, { callId, name, input, inputProblem }] of message.toolCalls.entries()) {
        const back = (text: string, isError: boolean): void => void step.results.push({ role: 'tool', callId, name, text, isError })
        const odd = oddSigns(input)
        if (inputProblem !== undefined) back(`This call could not be read: ${inputProblem}. Call it again.`, true)
        else if (odd.length > 0) back(`The input does not fit:\n- ${odd.join('\n- ')}`, true)
        else if (index >= MOST_LOOKS_AT_ONCE) back(`More than ${MOST_LOOKS_AT_ONCE} calls at once are not made. Call it again if you still need it.`, true)
        else if (name === ANSWER) {
          // together with a look, it was written before the look had an answer
          if (answers.length < message.toolCalls.length) back('Read first what the other tools say. Then call answer again.', true)
          else {
            const read = readAnswer(input)
            if (typeof read === 'string') back(read, true)
            else {
              found = { ...checkSentences(read.sentences, facts, [kept.text, ...looks.names]), language: read.language, cannot: read.cannot }
              if (found.wrong.length > 0) back(`Not given to the person yet:\n${found.wrong.map(({ sentence, why }) => `- "${sentence}": ${why}.`).join('\n')}\nCall answer again with the whole answer.`, true)
            }
          }
        } else if (!(TOOL_NAMES as readonly string[]).includes(name)) back(`There is no tool "${name}". These are there: ${toolsFor(isLast).map((tool) => tool.name).join(', ')}.`, true)
        else if (isLast) back('Nothing can be looked up any more. Call answer with what you have.', true)
        else {
          const looked = await looks.look(name as LookName, withValues(input, signs))
          step.filters.push(...looked.filters)
          step.shown.push(...looked.shown)
          back(markAsData(name, looked.text), looked.isError)
        }
      }
      if (message.toolCalls.length === 0) step.told = said.ended === 'length' ? 'Your text was cut, because it was too long. Call the tool answer with a short one.' : 'Nobody reads this text. Call the tool answer.'
      signal.throwIfAborted()
      kept.steps.push(step)
      kept.facts = facts.all()
      await this.hold(areaId, of, kept)
      if (!found || (found.wrong.length > 0 && !isSentBack && kept.steps.length < MOST_CALLS)) {
        isSentBack ||= found !== null
        continue
      }
      if (found.sentences.length === 0 && !found.cannot) throw new Ends('not_proven')
      return this.letIn(areaId, { ...found, sentences: found.sentences.map((sentence) => valued(sentence, signs)) }, kept, facts)
    }
    throw new Ends('no_answer')
  }

  /** One call, with its money. */
  private async askModel(areaId: string, of: Working, { money }: RunQuestionsSetting, request: ModelRequest, signal: AbortSignal): Promise<ModelAnswer> {
    const { store, clock, models } = this.parts
    const day = await store.inArea(areaId, async (tx) => {
      if (!(await holdRunQuestion(tx, this.mine(of), this.until()))) throw new NotMine()
      return dayOf(clock.now(), (await getArea(tx))!.timeZone)
    }, 'run_questions.hold')
    const purse = new Purse({ models, atOnce: 1, hold: (usd) => store.inArea(areaId, (tx) => holdQuestionMoney(tx, day, usd, money), 'run_questions.hold_money') })
    try {
      const said = await purse.call({ ...request, isWatched: true }, AbortSignal.any([signal, AbortSignal.timeout(CALL_MS)]))
      const { usage, costUsd } = said
      of.use = {
        calls: of.use.calls + 1, inputTokens: of.use.inputTokens + (usage ? usage.input + usage.cacheRead + usage.cacheWrite : 0), outputTokens: of.use.outputTokens + (usage?.output ?? 0), costUsd: sum([of.use.costUsd, costUsd ?? '0']),
      }
      return said
    } catch (error) {
      if (error instanceof NoMoneyLeft) throw new Ends('no_money')
      if (error instanceof PriceUnknown) throw new Ends('no_price')
      if (!signal.aborted && (error as Error)?.name === 'TimeoutError') throw new Ends('too_slow')
      throw error
    } finally {
      const { held, spent } = await purse.count()
      // when this cannot be noted, the most that it could cost stays noted
      if (Number(held) > 0) await store.inArea(areaId, (tx) => settleQuestionMoney(tx, day, held, spent), 'run_questions.settle').catch(() => {})
    }
  }

  /** The question as the rules of the area let it out, with what was asked before. */
  private async letOut(areaId: string, question: string, earlier: string[]): Promise<NonNullable<Kept['passed']>> {
    const values = new MemoryHiddenValues()
    const { verdict, value, ...note } = await this.parts.checksWith(values).check<JsonObject>({ areaId, caseId: 'run-question', place: 'to_model', value: { question, earlier } })
    // nobody is asked about a question. What a person would have to allow is hidden in it, and a whole sentence cannot be
    if (verdict === 'refuse' || heldHarms(note).length > 0 || asksPerson(note) || note.checks?.some(({ isAway }) => isAway)) {
      // what was said before can be what the rules hold back, for example after they were changed. Then this question stands alone
      if (earlier.length > 0) return this.letOut(areaId, question, [])
      throw new Ends('held_back')
    }
    const passed = value as unknown as { question: string; earlier: string[] }
    const text = `${passed.earlier.length > 0 ? `${markAsData('asked before today', passed.earlier.join('\n\n'))}\n` : ''}${markAsData('question of the person', passed.question)}`
    return { text, signs: [...(await values.valuesOf({ areaId, caseId: 'run-question' }, text.match(/\[[^[\]\n]{1,80}\]/g) ?? []))] }
  }

  /** The answer as the rules of the area let a person read it. */
  private async letIn(areaId: string, { sentences, language, cannot, wrong }: CheckedSentences & Pick<SaidByModel, 'language' | 'cannot'>, kept: Kept, facts: Facts): Promise<RunAnswer> {
    const { verdict, value, ...note } = await this.parts.checksWith(new MemoryHiddenValues()).check<Json[]>({ areaId, caseId: 'run-question', place: 'to_system', value: sentences, forPerson: true })
    if (verdict !== 'pass' || heldHarms(note).length > 0) throw new Ends('held_back')
    const marks = marksIn(sentences)
    const usedFilters = (step: Step): boolean => step.shown.some((id) => marks.includes(id)) || marks.some((id) => step.filters.some((filter) => sameFilter(filter, facts.get(id)?.filter)))
    const looked = kept.steps.filter(({ filters }) => filters.length > 0)
    const filters = (looked.some(usedFilters) ? looked.filter(usedFilters) : looked.slice(-1)).flatMap((step) => step.filters)
    return { language, cannot, sentences: value as string[], leftOut: wrong.length, filters: filters.filter((filter, at) => filters.findIndex((other) => sameFilter(filter, other)) === at).slice(0, 4), shown: shownOf(marks, looked, facts) }
  }

  // --- The row --------------------------------------------------------------------------------------------------------------------------------

  private mine({ id }: Pick<Working, 'id'>) {
    return { id, program: this.parts.program }
  }

  private async hold(areaId: string, of: Working, kept: Kept): Promise<void> {
    if (!(await this.parts.store.inArea(areaId, (tx) => keepRunQuestion(tx, this.mine(of), { ...this.seal(areaId, of.id, kept), ...of.use, until: this.until() }), 'run_questions.keep'))) throw new NotMine()
  }

  private async end(areaId: string, { id, personId, use }: Pick<Working, 'id' | 'personId' | 'use'>, { kept, reason = null, model }: { kept?: Kept; reason?: NoRunAnswer | null; model: string | null }): Promise<void> {
    const { store, clock } = this.parts
    const state: Exclude<RunQuestionState, 'works'> = reason === null ? 'answered' : 'failed'
    await store.inArea(areaId, async (tx) => {
      // what was looked up is of no use any more
      if (kept && !(await keepRunQuestion(tx, this.mine({ id }), { ...this.seal(areaId, id, { ...kept, steps: [], passed: null }), ...use, until: this.until() }))) return
      if (!(await endRunQuestion(tx, this.mine({ id }), { state, reason, at: clock.now() }))) return
      await this.note(tx, { id, personId, use }, { state, reason, model })
    }, 'run_questions.end')
  }

  /** In the record of the area: that a model was asked, and what it cost. Never a word of the question or the answer. */
  private async note(tx: AreaTx, { id, personId, use }: Pick<Working, 'id' | 'personId' | 'use'>, { state, reason, model }: { state: RunQuestionState; reason: NoRunAnswer | null; model: string | null }): Promise<void> {
    await addAreaEvent(tx, this.parts.clock, { type: 'run_question.asked', v: 1, actor: { kind: 'person', id: personId }, details: { question: id, state, reason, calls: use.calls, costUsd: use.costUsd, model } })
  }

  private seal(areaId: string, id: string, kept: Kept) {
    return sealSecret(this.parts.keys, ['run_question', areaId, id], JSON.stringify(kept))
  }

  /** Null: the key is gone, or the bytes are of another place. */
  private open(areaId: string, { id, ciphertext, keyId }: RunQuestionRow): Kept | null {
    try {
      return JSON.parse(openSecret(this.parts.keys, ['run_question', areaId, id], { ciphertext, keyId })) as Kept
    } catch (error) {
      this.parts.onError(error, { areaId, question: id })
      return null
    }
  }
}

interface Working extends Pick<RunQuestionRow, 'id' | 'personId' | 'askedAt' | 'seesAll'> {
  use: QuestionUse
}

const keyOf = (areaId: string, id: string): string => JSON.stringify([areaId, id])
const messagesOf = ({ message, results, told }: Step): ModelMessage[] => [message, ...results, ...(told === null ? [] : [{ role: 'user' as const, text: told }])]
export const sameFilter = (one: FilterWords, other: FilterWords | undefined): boolean => {
  const words = (filter: FilterWords): string => JSON.stringify(Object.entries(filter).toSorted(([a], [b]) => (a < b ? -1 : 1)))
  return other !== undefined && words(one) === words(other)
}

/** The first number of runs, two runs and two releases: those of the sentences first, and then those that a tool wants a person to see. */
function shownOf(marks: readonly string[], looked: readonly Step[], facts: Facts): string[] {
  const all = [...new Set([...marks, ...looked.flatMap(({ shown }) => shown)])].flatMap((id) => facts.get(id) ?? [])
  const some = (kind: Fact['kind'], most: number): string[] => all.filter((fact) => fact.kind === kind).slice(0, most).map(({ id }) => id)
  return [...some('count', 1), ...some('run', 2), ...some('release', 2)]
}

const valued = (text: string, signs: ReadonlyArray<[string, string]>): string => signs.reduce((so, [sign, value]) => so.replaceAll(sign, value), text)
/** What the model asks for, with the true words of the person in place of the signs. */
const withValues = (input: JsonObject, signs: ReadonlyArray<[string, string]>): JsonObject => {
  const inside = (value: Json): Json => (typeof value === 'string' ? valued(value, signs) : Array.isArray(value) ? value.map(inside) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, inside(one)])) : value)
  return inside(input) as JsonObject
}

/** A question of before with its answer, as the model may read it. */
function talkOf({ text, answer }: Kept, facts: Facts, looks: RunLooks): string {
  const said = answer!.cannot ?? answer!.sentences.join(' ').replaceAll(/\{(f\d+)\}/g, (mark, id: string) => (facts.get(id) ? facts.words(facts.get(id)!) : mark))
  return `Question: ${text}\nAnswer: ${said}${answer!.filters[0] ? `\nRuns: ${looks.filterWords(answer!.filters[0])}` : ''}`
}
