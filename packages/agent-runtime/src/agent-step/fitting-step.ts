/**
 * Whether an agent works on what a person has sent at all (GRD-5, docs/agents/only-these-topics.md): whether the text says anything, and whether it
 * belongs to the topics of the agent. That comes before the first call of its model, so a text that does not go on costs nothing, or one short question.
 * What is found stands in the record, by the names of the topics and never by a word of the text.
 */
import type { FitBy, OnlyTopics } from '@nexgile/agent-spec/content-rules'
import { startOf } from '@nexgile/agent-spec/cut'
import type { AskModel } from '../claims/index.ts'
import { alwaysGoes, decideFits, type Fits, type Judged, judgeByModel, judgeSense, KINDS_TO_JUDGE, type SaidBefore, senseModel, TALK_FITS, topicsOf, whenForeign, whenOnlyAFile, whenSenseless } from '../content-checks/fit/index.ts'
import type { Actor, ContentChecks, DurableContext, FitRules, Json, ModelClient, RunEvent, RunRecord, RunScope, TextFits } from '../contracts/index.ts'
import { JUDGE_ROLE } from '../evals/model-judge.ts'
import { awayPauseMs, RETRY_AFTER_MS } from './model-step.ts'
import type { SourceText } from './prompt.ts'
import { RECORD_OPTIONS, TOOL_OPTIONS } from './steps.ts'

/** Says by meaning to which topics a text belongs, in an area whose settings name no model `judge`. */
export interface TopicsByMeaning {
  /** Whether the area has a model for the search by meaning. */
  has(areaId: string): boolean | Promise<boolean>
  /** `problem`: `away` when its model does not answer now, `stopped` when a person holds it back, `kept` when the rules of the area keep the text from it, `no_vector` when it can make nothing of it. */
  judge(of: { areaId: string; forRelease?: string }, topics: OnlyTopics['topics'], before: readonly SaidBefore[], text: string, signal: AbortSignal): Promise<Judged | { problem: 'away' | 'stopped' | 'kept' | 'no_vector' }>
}

/** What came to the agent, as far as it is looked at here. */
export interface TextToFit {
  /** The words that say what it is about. Empty: there are none. */
  text: string
  /** The text that has to say something. Empty: there is none long enough. */
  sense: string
  before: readonly SaidBefore[]
  beside: ReadonlyArray<{ name: string; text: string }>
  /** The names of the files that came with it and that nobody could read here. */
  unread: readonly string[]
}

/** `only`: the agent answers this part, and says these words for the rest. `held`: the text does not go on. */
export type Fitting =
  | { kind: 'goes'; only: { topics: readonly string[]; says: string } | null }
  | { kind: 'held'; code: 'off_topic' | 'no_sense'; message: string; /** What the person reads. Null: only that it was not taken. */ says: string | null }

export interface FittingOf {
  ctx: DurableContext
  record: Pick<RunRecord, 'append'>
  scope: RunScope
  actor: Actor
  /** The key of the agent step. */
  step: string
  labels: readonly string[]
  models: Pick<ModelClient, 'hasModel'>
  /** Puts back what is hidden, for the program that says whether a text has sense. It keeps none of it. */
  content: Pick<ContentChecks, 'reveal'>
  meaning?: TopicsByMeaning | undefined
  /** Asks the model `judge`. Null: the step is over, and whoever asked knows why. */
  ask: (nth: number, question: Parameters<AskModel>[1], waits: boolean) => Promise<{ text: string } | { problem: string } | null>
  /** Until then the step waits for a model that is away. Null: it does not. */
  waitsUntil: Date | null
  /** The step cannot go on, because nobody can say what the text is about. */
  fails(code: 'model_unavailable' | 'overdue', message: string): null
}

/** Fewer letters say little in a flow: a number, a name, a word out of a list. */
const LEAST_LETTERS = 8
const LEAST_WORDS = 3
const lettersIn = (text: string): number => text.match(/\p{L}/gu)?.length ?? 0
const wordsIn = (text: string): number => text.match(/\p{L}+/gu)?.length ?? 0

/** The id of a file, a number of a case, an address: one row of signs with a digit in it or the signs of an address. It names something and says nothing, also when it has many letters. */
const isName = (text: string): boolean => /^[\x21-\x7e]+$/u.test(text.trim()) && /\d|@|:\/\/|^(?:[\w-]+\.)+[a-z]{2,}$/iu.test(text)

/** In a flow the input is data. What is about something in it are its sentences, and what somebody has written is its longest text. */
export function textOfInput(input: Json, files: readonly SourceText[]): TextToFit {
  const texts: string[] = []
  const look = (value: Json): void => {
    if (typeof value === 'string') texts.push(...(isName(value) ? [] : [value]))
    else if (Array.isArray(value)) value.forEach(look)
    else if (typeof value === 'object' && value !== null) Object.values(value).forEach(look)
  }
  look(input)
  const longest = texts.reduce((most, one) => (lettersIn(one) > lettersIn(most) ? one : most), '')
  const words = texts.filter((text) => wordsIn(text) >= LEAST_WORDS)
  // languages without spaces have long texts of one word
  return { text: words.length > 0 ? words.join('\n\n') : lettersIn(longest) >= LEAST_LETTERS ? longest : '', sense: lettersIn(longest) >= LEAST_LETTERS || longest.length >= 2 * LEAST_LETTERS ? longest : '', before: [], ...besideOf(files) }
}
export const besideOf = (files: readonly SourceText[]): Pick<TextToFit, 'beside' | 'unread'> => ({
  beside: files.filter(({ text, unread }) => !unread && /\p{L}/u.test(text)).map(({ source, text }) => ({ name: source, text })),
  unread: files.filter(({ unread }) => unread).map(({ source }) => source),
})

const two = (sure: number): string => sure.toFixed(2)
const WHY: Record<string, string> = { random: 'random letters', repeated: 'the same again and again', broken: 'letters that a wrong encoding has broken', signs: 'a row of signs', pictures: 'a row of small pictures' }

type First = { sense: { sure: number; why: string } | null; by: FitBy | null; /** The search by meaning can say it when the model `judge` does not. */ hasMeaning: boolean }

/** Null: the step is over. */
export async function fitText(of: FittingOf, { onlyTopics: lists, sense: rule }: FitRules, { text, sense, before, beside, unread }: TextToFit): Promise<Fitting | null> {
  const { ctx, scope, step, labels, models, content, meaning } = of
  const { areaId, caseId, runId } = scope
  const hasWords = text.trim() !== '' || beside.length > 0
  // all that a program can say, kept once: another version of this program may have another model for it
  const first = (await ctx.step(`${step}/fits`, async (): Promise<Json> => {
    const seen = rule && sense.trim() !== '' ? judgeSense((await content.reveal({ areaId, caseId, value: sense, kinds: KINDS_TO_JUDGE })).value, await senseModel()) : null
    const looks = lists.length > 0 && hasWords
    const hasMeaning = looks && ((await meaning?.has(areaId)) ?? false)
    const by: FitBy | null = !looks ? null : alwaysGoes(text, before) && beside.length + unread.length === 0 ? 'program' : ((await models.hasModel?.({ areaId, runId, role: JUDGE_ROLE, labels: [...labels] })) ?? true) ? 'model' : hasMeaning ? 'meaning' : null
    return { sense: seen && seen.sure >= Number(rule!.least) ? { sure: seen.sure, why: seen.why } : null, by, hasMeaning } satisfies First as unknown as Json
  }, RECORD_OPTIONS)) as unknown as First

  const found = first.sense && ({ sure: two(first.sense.sure), why: first.sense.why, then: rule!.then } as NonNullable<TextFits['sense']>)
  if (found && rule!.then !== 'note') {
    const held: Fitting = { kind: 'held', code: 'no_sense', message: `What came in says nothing: ${WHY[found.why] ?? found.why}.`, says: rule!.then === 'refuse' ? null : whenSenseless(rule!, sense, before) }
    return write(of, { sense: found, topics: null, became: 'held' }, held)
  }
  if (lists.length === 0 || (!hasWords && unread.length === 0)) return found ? write(of, { sense: found, topics: null, became: 'goes_on' }, { kind: 'goes', only: null }) : { kind: 'goes', only: null }

  const { topics, places } = topicsOf(lists)
  const waits = lists.some(({ away }) => away === 'wait')
  let by = first.by
  let without: string | null = null
  let fits: Fits | null = by === 'program' ? TALK_FITS : null
  let isOnlyInFile = !hasWords
  if (hasWords && (by === 'model' || (by === null && waits))) {
    let isOver = false
    const judged = await judgeByModel(async (nth, question) => {
      const said = await of.ask(nth, question, waits)
      isOver ||= said === null
      return said ?? { problem: 'over' }
    }, topics, before, text, beside, unread)
    if (isOver) return null
    if ('problem' in judged) without = judged.problem
    else if (judged.onlyInFile) isOnlyInFile = true
    else [fits, by] = [decideFits(judged, lists, places), 'model']
  } else if (hasWords && by === null) without = 'not_set_up'
  if (!isOnlyInFile && fits === null && (by === 'meaning' || (without !== null && first.hasMeaning))) {
    const judged = await byMeaning(of, topics, before, text.trim() === '' ? startOf(beside[0]!.text, OF_A_FILE) : text, waits)
    if (judged === null) return null
    if ('problem' in judged) without ??= judged.problem === 'away' ? 'model_unavailable' : judged.problem
    else [fits, by] = [decideFits(judged, lists, places), 'meaning']
    // by meaning, "what does this mean?" is about nothing
    if (fits?.is === 'none' && unread.length > 0 && beside.length === 0 && wordsIn(text) <= FEW_WORDS) isOnlyInFile = true
  }
  if (isOnlyInFile) {
    const about: TextFits = { sense: found, topics: { is: 'unknown', sure: null, names: [], by: null, then: null, without: 'only_in_file' } }
    if (!waits) return write(of, { ...about, became: 'goes_on' }, { kind: 'goes', only: null })
    return write(of, { ...about, became: 'held' }, { kind: 'held', code: 'off_topic', message: 'Nobody could read the file that came in, and its text would have to say what it is about.', says: whenOnlyAFile(text, before) })
  }
  if (fits === null && waits) return of.fails('model_unavailable', 'Nobody could say what the text is about, and the rules of this agent want to know it before the agent answers.')
  if (fits === null) return write(of, { sense: found, topics: { is: 'unknown', sure: null, names: [], by: null, then: null, without }, became: 'goes_on' }, { kind: 'goes', only: null })

  const names = fits.topics.map((at) => topics[at]!.name)
  const held = fits.lists.map((at) => lists[at]!)
  const about: TextFits = { sense: found, topics: { is: fits.is, sure: fits.sure === null ? null : two(fits.sure), names, by, then: fits.then, without } }
  if (fits.then === null || fits.then === 'note') return write(of, { ...about, became: 'goes_on' }, { kind: 'goes', only: null })
  if (fits.is === 'part') return write(of, { ...about, became: 'part' }, { kind: 'goes', only: { topics: names, says: whenForeign(held, text, before, 'part') } })
  const of1 = held.at(-1)!.topics.map(({ name }) => name).join(', ')
  return write(of, { ...about, became: 'held' }, { kind: 'held', code: 'off_topic', message: `What came in is about something else than the topics of this agent: ${of1}.`, says: fits.then === 'refuse' ? null : whenForeign(held, text, before, fits.then) })
}

const FEW_WORDS = 8
/** Of a file that came without a word. */
const OF_A_FILE = 1_500

async function byMeaning({ ctx, scope, step, meaning, waitsUntil, fails }: FittingOf, topics: OnlyTopics['topics'], before: readonly SaidBefore[], text: string, waits: boolean): Promise<Judged | { problem: string } | null> {
  const since = ctx.now()
  for (let nth = 1; ; nth++) {
    const judged = (await ctx.step(`${step}/fits/meaning-${nth}`, async (_attempt, signal) => (await meaning!.judge({ areaId: scope.areaId, forRelease: scope.releaseDigest }, topics, before, text, signal)) as unknown as Json, TOOL_OPTIONS)) as unknown as Judged | { problem: string }
    if (!('problem' in judged) || !waits || judged.problem !== 'away') return judged
    const now = ctx.now()
    if (waitsUntil === null) return fails('model_unavailable', 'Nobody could say what the text is about: the model of the search by meaning does not answer. The rules of this agent want to know it before the agent answers.')
    if (now >= waitsUntil) return fails('overdue', 'The time of the run was over before anybody could say what the text is about.')
    const next = new Date(now.getTime() + (RETRY_AFTER_MS[nth - 1] ?? awayPauseMs(now.getTime() - since.getTime())))
    await ctx.sleepUntil(next < waitsUntil ? next : waitsUntil)
  }
}

/** The line of the record and what follows are kept together, so that a program that goes on does the same. */
async function write({ ctx, record, scope, actor, step }: FittingOf, found: TextFits & Pick<Extract<RunEvent, { type: 'fit.checked' }>, 'became'>, then: Fitting): Promise<Fitting> {
  const key = `${step}/fits/checked`
  return (await ctx.step(key, async () => {
    await record.append({ scope, eventKey: key, actor, event: { type: 'fit.checked', v: 1, step, ...found } })
    return then as unknown as Json
  }, RECORD_OPTIONS)) as unknown as Fitting
}
