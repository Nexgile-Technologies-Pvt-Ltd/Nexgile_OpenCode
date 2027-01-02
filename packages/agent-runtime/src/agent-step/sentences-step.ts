/**
 * Every sentence of an answer rests on something that the agent has read, or a person decides (SAF-5, docs/agents/sources-of-answers.md). The answer is
 * finished and has its shape. Here its sentences are held against what was read, the record gets the result, and when too few of them have a source, a
 * person can let it go, take sentences out or stop it. Whether the agent answers once more is in the hands of the step itself.
 */
import { type AnswerText, claimsOf, markOf, percentOf, type StretchOfField, textsIn, withoutSentences } from '@nexgile/agent-spec/claims'
import { askedAbout, wordsOfField } from '@nexgile/agent-spec/own-questions'
import type { AsksMode, DataSchema, DeedsMode } from '@nexgile/agent-spec/schema'
import { type AskModel, type Deed, holdAnswer, holdAsks, type HeldAsks, type HeldWithDeeds, holdWithDeeds, isEnoughWith, type Letter, type LookQuestion, notHeld } from '../claims/index.ts'
import {
  type Actor, type BelowLeast, type CheckedSentences, type DeedKind, type DurableContext, type HeldAsk, type HeldSentence, type HeldSource, type Json, type JsonObject, type Question, type Questions, questionSignal, type RunEvent, type RunRecord, type RunScope,
  type SentenceShare,
} from '../contracts/index.ts'
import { shorten, wholeCharacters } from './data-text.ts'
import type { ReadThing } from './read-here.ts'
import { RECORD_OPTIONS } from './steps.ts'
import type { HearsWaits } from './tool-step.ts'

/** What the package says about the sources of the answer. */
export interface StepSources {
  /** The least share of the sentences that need a source: "0.8". */
  least: string
  below: BelowLeast
  /** The role of the model that says whether a source says a sentence. */
  model: string
  /** What the answer says that was done, or will be done, is held against what was really done. `only`: and no other sentence needs a source. */
  deeds?: DeedsMode
  /** Everything that was asked is in the answer. `only`: and nothing else is looked at. */
  asks?: AsksMode
}

export interface LookedAt {
  output: CheckedSentences
  share: SentenceShare
  /** Why no model has said what the sentences mean. Null: one has, or a program was enough. */
  without: string | null
  /** Which answer of the step it was, from 1 on. */
  answer: number
}

/** Who is asked, and how long each of them has. */
const ASKED = { role: 'approver', standInRole: 'administrator', hours: 24 }
/** A passage is a sentence or an entry. Of a longer one, a person reads the beginning. */
const LONGEST_QUOTE = 1_000
/** So many sentences a person can tick by themselves. */
const MOST_TO_TICK = 60
const LONGEST_TICK = 240
const MOST_OF_AN_ANSWER = 30_000
const AT_ONCE = 4

export const isEnoughOf = (share: SentenceShare): boolean => isEnoughWith(share, share.least)

export interface ToLookAt {
  output: Json
  schema: DataSchema | undefined
  things: readonly ReadThing[]
  /** What was done before, in and after this step. */
  done: readonly Deed[]
  /** What whoever asked has written. */
  letter: () => Letter
  /** What else there is to know about the answer, such as that it is the text of a mail, and to whom. */
  note?: string
  sources: Pick<StepSources, 'least' | 'deeds' | 'asks'>
  answer: number
  /** Asks the model once, by a key that is the same after a restart. */
  askFor: (which: LookQuestion) => AskModel
}

/** Holds each sentence of the answer against what was read, what it says of its own work against what was done, and the answer against what was asked. */
export async function lookAtSentences(ctx: DurableContext, { output, schema, things, done, letter, note, sources: { least, deeds: mode, asks: ofAsks }, answer, askFor }: ToLookAt): Promise<LookedAt> {
  const texts = textsIn(output, schema)
  const sideBySide = <T>(all: ReadonlyArray<() => Promise<T>>) => ctx.all(all, { atOnce: AT_ONCE })
  const whole = typeof output === 'string' ? output : shorten(JSON.stringify(output, null, 1), '', MOST_OF_AN_ANSWER, false).text
  const holdSentences = async (): Promise<Omit<HeldWithDeeds, 'deeds'> & { deeds?: HeldWithDeeds['deeds'] }> => {
    if (ofAsks === 'only') return notHeld(texts)
    return mode === undefined ? await holdAnswer(texts, things, askFor('sentences'), sideBySide) : await holdWithDeeds({ texts, ...(typeof output !== 'string' && { whole }), sources: things, deeds: done, mode }, askFor, sideBySide)
  }
  const [{ claims, problem, passages, deeds }, asked] = (await sideBySide<unknown>([
    holdSentences,
    async () => (ofAsks === undefined ? null : await holdAsks(letter(), { texts, whole, ...(note !== undefined && { note }) }, askFor('asks'))),
  ])) as [Awaited<ReturnType<typeof holdSentences>>, HeldAsks | null]
  const [ofPassage, ofSource] = [new Map<number | Deed, number>(), new Map<number | Deed, number>()]
  const checked: CheckedSentences = { texts, sentences: [], passages: [], sources: [] }
  const keep = (by: number | Deed, of: number | Deed, source: HeldSource, place: string, text: string): number => {
    if (!ofSource.has(of)) ofSource.set(of, checked.sources.push(source) - 1)
    ofPassage.set(by, checked.passages.push({ source: ofSource.get(of)!, place, quote: cut(text, LONGEST_QUOTE), mark: markOf(text) }) - 1)
    return ofPassage.get(by)!
  }
  const placeOf = (number: number): number => {
    const { source, place, text } = passages.get(number)!
    const { kind, title, tool, receipt, document } = things[source]!
    return ofPassage.get(number) ?? keep(number, source, { kind, title, tool, receipt, ...(document && { document }) }, place, text)
  }
  const placeOfDeed = (at: number): number => {
    const deed = done[at]!
    const { title, tool, receipt, state, with: given } = deed
    return ofPassage.get(deed) ?? keep(deed, deed, { kind: 'action', title, tool, receipt, state }, '', given || title)
  }
  for (const { field, start, end, is, by, missing, says, ...one } of claims) {
    const { deed, byDeeds = [] } = one as { deed?: DeedKind; byDeeds?: number[] }
    checked.sentences.push({ field, start, end, is, missing, by: [...byDeeds.map(placeOfDeed), ...by.map(placeOf)], ...(says !== '' && { says }), ...(deed && { deed }) })
  }
  return {
    output: { ...checked, ...(asked && { asked: asked.asks ?? [] }) },
    share: { ...shareOf(checked.sentences, least), ...(deeds !== undefined && { deeds }), ...(asked && { asks: asked.asks && shareOfAsks(asked.asks) }) },
    without: problem ?? asked?.problem ?? null, answer,
  }
}

const cut = (text: string, most: number): string => (text.length <= most ? text : `${wholeCharacters(text.slice(0, most - 1), 'end')}…`)

const shareOf = (sentences: readonly HeldSentence[], least: string): SentenceShare => {
  const share = { claims: sentences.filter(({ is }) => is !== 'nothing').length, held: sentences.filter(({ is }) => is === 'held').length }
  return { ...share, percent: percentOf(share, least), least }
}

const shareOfAsks = (asks: readonly HeldAsk[]): { asked: number; answered: number } => ({ asked: asks.length, answered: asks.filter(({ is }) => is !== 'left_out').length })
/** What was asked and is not in the answer. */
export const leftOutOf = ({ output: { asked = [] } }: LookedAt): HeldAsk[] => asked.filter(({ is }) => is === 'left_out')
/** Nobody could look, or something is missing. */
const lacksAnswers = ({ share: { asks } }: LookedAt): boolean => asks !== undefined && (asks === null || asks.answered < asks.asked)

/** The sentences for which a source is missing, in their order. */
export const withoutSource = ({ output: { sentences } }: LookedAt): HeldSentence[] => sentences.filter(({ is }) => is === 'none' || is === 'unknown')
export const wordsOf = ({ output: { texts } }: LookedAt, { field, start, end }: StretchOfField): string => claimsOf((texts.find((one) => one.field === field)?.text ?? '').slice(start, end)).map(({ text }) => text).join(' ')

type Checked = Extract<RunEvent, { type: 'sentences.checked' }>

export interface SentencesOf {
  ctx: DurableContext
  record: Pick<RunRecord, 'append'>
  scope: RunScope
  actor: Actor
  /** The key of the agent step. */
  step: string
  below: BelowLeast
  /** They stand in the text of an action that the agent is about to do. */
  action?: { id: string; title: string; requestKey: string }
}

const keyOf = ({ step, action }: Pick<SentencesOf, 'step' | 'action'>, answer: number): string => `${action?.requestKey ?? step}/sentences-${answer}`

/** One answer can have more than one line: what was found, that a person is asked, and what they said. */
export const recordSentences = async ({ ctx, record, scope, actor, step, below, action }: SentencesOf, { output, share, without, answer }: LookedAt, became: Checked['became'], person: string | null = null): Promise<void> => {
  const { deeds, asks, ...counted } = share
  const of = { ...(deeds !== undefined && { deeds }), ...(action && { action: { id: action.id, requestKey: action.requestKey } }) }
  const said = { step, answer, ...counted, below, became, person, without }
  const key = `${keyOf({ step, ...(action && { action }) }, answer)}/${became === 'asks' ? 'asked' : became === 'stopped' || became === 'let_go' || became === 'taken_out' ? 'decided' : 'checked'}`
  await ctx.step(
    key,
    async () => {
      await record.append({ scope, eventKey: key, actor, event: {
        type: 'sentences.checked', ...said,
        ...(asks !== undefined ? { v: 4 as const, asks, ...of, output: { ...output, asked: output.asked ?? [] } } : deeds === undefined ? { v: 1 as const, output } : of.action ? { v: 3 as const, deeds, action: of.action, output } : { v: 2 as const, deeds, output }),
      } })
      return null
    },
    RECORD_OPTIONS,
  )
}

/** Each in a line of its own, with what is wrong about it. */
export const linesOfThem = (looked: LookedAt, some: readonly HeldSentence[]): string => some.map((one) => `- ${JSON.stringify(wordsOf(looked, one))}${whyOf(one, ' ')}`).join('\n')

/** The same for what was asked. `isTalk`: somebody else reads it than whoever asked, and what these wrote is for them alone. */
export const linesOfAsks = (some: readonly HeldAsk[], isTalk = false): string => some.map(({ quote, says }) => `- ${isTalk ? says || '?' : `${JSON.stringify(quote)}${says === '' ? '' : ` (${says})`}`}`).join('\n')

/** To the agent, which answers once more. It knows its sources and what it has done, and can read more and do what is missing. */
export function tellAgent(looked: LookedAt): string {
  const all = withoutSource(looked)
  const lines = (some: readonly HeldSentence[]): string => linesOfThem(looked, some)
  const leftOut = leftOutOf(looked)
  const [untrue, unsaid] = [all.filter(({ deed }) => deed !== undefined), all.filter(({ deed }) => deed === undefined)]
  return [
    ...(untrue.length === 0 ? [] : [
      `These sentences of your answer say that something was done, or that somebody is going to do it. Nothing that was done shows it, so they are not true:\n${lines(untrue)}`,
      'When one of your tools does it, and the rules that you have allow it in this case, do it now and say what came of it. Otherwise say what is really so: what was not done, and who can do it. Promise nothing in the name of others.',
    ]),
    ...(unsaid.length === 0 ? [] : [`Nothing that you have read says these sentences of your answer:\n${lines(unsaid)}`]),
    ...(leftOut.length === 0 ? [] : [`This was asked, and your answer says nothing about it:\n${linesOfAsks(leftOut)}`, ANSWER_IT]),
    unsaid.length === 0
      ? 'Then write the whole answer again. Leave the other sentences as they are.'
      : 'Write the whole answer again. Take out what nothing says that you have read, or write what is really there. Where you can still read what is missing, read it first. Calculate and promise nothing yourself. When something is not known, leave it out or say so.',
  ].join('\n\n')
}

export const ANSWER_IT = 'Read what you still need for it, or do it with your tools when the rules that you have allow it in this case. When it is not possible, not allowed or not known, say just that, and who can help.'

function whyOf({ missing, says, deed }: HeldSentence, before: string): string {
  const what = missing.length === 0 ? null : `${deed ? 'Nothing that was done has' : 'No source says'} ${missing.map((one) => JSON.stringify(one)).join(', ')}.`
  const rest = says && (deed || what === null) ? `What there is about it: ${says}` : null
  const all = [what, rest].filter((one) => one !== null)
  return all.length === 0 ? '' : `${before}${all.join(before)}`
}

export interface Said {
  said: 'go' | 'without' | 'again' | 'stop' | 'nobody' | 'overdue'
  /** With `without`: these go. */
  out: HeldSentence[]
  person: string | null
}

/**
 * `rest`: what is left when all sentences without a source go. Null: then the answer would not have its shape, or none of them has to go, so nobody can choose it.
 * `canAgain`: the agent can still write another answer.
 */
export async function askAboutSentences(
  { ctx, scope, step, action, questions, agent, until, onWait, isTalk = false, canAgain = false }: SentencesOf & { questions: Questions; /** Its title. */ agent: string; until?: Date | null; onWait?: HearsWaits; /** Whoever asked has written it in a conversation. */ isTalk?: boolean; canAgain?: boolean },
  looked: LookedAt,
  rest: Json | null,
): Promise<Said> {
  const without = withoutSource(looked)
  const requestKey = keyOf({ step, ...(action && { action }) }, looked.answer)
  const now = ctx.now().getTime()
  const asked = (await ctx.step(
    requestKey,
    async (): Promise<Json> => {
      const { questionId } = await questions.ask({
        scope,
        requestKey,
        ...questionFor(looked, without, agent, isTalk, action),
        ...formFor(kindOf(looked, action !== undefined), looked, without, rest !== null, canAgain && leftOutOf(looked).length > 0),
        people: {
          role: ASKED.role,
          standInRole: ASKED.standInRole,
          deadline: new Date(now + ASKED.hours * 3_600_000).toISOString(),
          end: new Date(now + 2 * ASKED.hours * 3_600_000).toISOString(),
          ours: true,
        },
      })
      return questionId
    },
    RECORD_OPTIONS,
  )) as string
  await onWait?.('question', asked, 'open')
  const signal = await ctx.waitFor(questionSignal(asked), until ? { until } : {})
  await onWait?.('question', asked, 'over')
  if (signal.kind === 'deadline') return { said: 'overdue', out: [], person: null }
  const { state, answer: given, answeredBy } = signal.value as unknown as Pick<Question, 'state' | 'answer' | 'answeredBy'>
  const { [GOES]: goes, [OUT]: ticked = [] } = (given ?? {}) as { [GOES]?: string; [OUT]?: string[] }
  if (state !== 'answered' || (goes !== 'go' && goes !== 'without' && goes !== 'again' && goes !== 'stop')) return { said: 'nobody', out: [], person: null }
  // nothing ticked: all of them. What had no room in the form goes with them, because nobody has said that it may stay
  const out = goes !== 'without' ? [] : ticked.length === 0 ? without : without.filter((_, at) => at >= MOST_TO_TICK || ticked.includes(String(at + 1)))
  return { said: goes, out, person: answeredBy }
}

/** The names of the two fields. The Console knows the question by them. */
export const [GOES, OUT] = ['answer', 'take_out'] as const

type KindOfAsked = 'sentences' | 'deeds' | 'deed_text' | 'asks' | 'asks_text'

function formFor(kind: KindOfAsked, looked: LookedAt, without: readonly HeldSentence[], mayGoWithout: boolean, mayAgain: boolean): Pick<Parameters<Questions['ask']>[0], 'form' | 'details'> {
  const { title, options } = wordsOfField(kind, GOES) as { title: string; options: { go: string; without?: string; again?: string; stop: string } }
  const ways = { go: options.go, ...(mayGoWithout && options.without !== undefined && { without: options.without }), ...(mayAgain && options.again !== undefined && { again: options.again }), stop: options.stop }
  const ticks = Object.fromEntries(without.slice(0, MOST_TO_TICK).map((one, at) => [String(at + 1), cut(`${at + 1}. ${wordsOf(looked, one)}`, LONGEST_TICK)]))
  return {
    form: {
      type: 'object',
      properties: {
        [GOES]: { type: 'string', enum: Object.keys(ways), title },
        ...(mayGoWithout && { [OUT]: { type: 'array', items: { type: 'string', enum: Object.keys(ticks) }, title: wordsOfField(kind as Exclude<KindOfAsked, 'asks' | 'asks_text'>, OUT).title } }),
      },
      required: [GOES],
      additionalProperties: false,
    } as unknown as JsonObject,
    details: { [GOES]: { options: ways }, ...(mayGoWithout && { [OUT]: { options: ticks } }) },
  }
}

/** What the person is asked about. Sentences without a source can stand there too when something was not done. */
function kindOf(looked: LookedAt, isText: boolean): KindOfAsked {
  if (lacksAnswers(looked) && isEnoughWith({ ...looked.share, asks: undefined }, looked.share.least)) return isText ? 'asks_text' : 'asks'
  const { deeds } = looked.share
  return isText ? 'deed_text' : deeds === undefined || (deeds !== null && deeds.held >= deeds.said) ? 'sentences' : 'deeds'
}

function questionFor(looked: LookedAt, without: readonly HeldSentence[], agent: string, isTalk: boolean, action?: SentencesOf['action']): { title: string; text: string } {
  const { share: { claims, percent, least, deeds }, output: { texts }, without: problem } = looked
  const leftOut = leftOutOf(looked)
  const kind = kindOf(looked, action !== undefined)
  // what somebody wrote in a conversation is for them alone. Whoever decides reads what is asked
  const ofAsks = looked.share.asks === null ? 'Nobody could look.' : leftOut.map(({ quote, says }, at) => `${at + 1}. ${isTalk || quote === '' ? says || '?' : `${quote}${says === '' ? '' : `\n   This is asked: ${says}`}`}`).join('\n')
  const ofSentences = without.map((one, at) => `${at + 1}. ${wordsOf(looked, one)}${whyOf(one, '\n   ')}`).join('\n')
  const theirs = {
    lines: kind === 'asks' || kind === 'asks_text' ? ofAsks : lacksAnswers(looked) ? `${ofSentences}\n\nAsked for, and not in it:\n${ofAsks}` : ofSentences,
    answer: shorten(texts.map(({ field, text }) => (field === '' ? text : `${field}:\n${text}`)).join('\n\n'), '', MOST_OF_AN_ANSWER, false).text,
  }
  const open = { open: looked.share.asks === null ? '?' : String(leftOut.length), leftOut: looked.share.asks !== null, noReading: looked.share.asks === null }
  if (kind === 'asks_text') return askedAbout('asks_text', { agent, action: action!.title, ...open, ...theirs })
  if (kind === 'asks') return askedAbout('asks', { agent, ...open, ...theirs })
  if (action) return askedAbout('deed_text', { agent, action: action.title, without: String(without.length), noLook: problem !== null, ...theirs })
  if (kind === 'deeds') return askedAbout('deeds', { agent, without: String(deeds ? deeds.said - deeds.held : without.length), noLook: problem !== null, ...theirs })
  return askedAbout('sentences', {
    agent, without: String(without.length), claims: String(claims), sentences: claims === 1 ? 'sentence' : 'sentences', have: without.length === 1 ? 'has' : 'have', percent: String(percent), least: String(Math.round(Number(least) * 100)), noModel: problem !== null,
    ...theirs,
  })
}

/** The answer without these sentences, and what is known of the others. */
export function takeOut(output: Json, schema: DataSchema | undefined, looked: LookedAt, out: readonly HeldSentence[]): { output: Json; looked: LookedAt } {
  const now = withoutSentences(output, out)
  const texts = textsIn(now, schema)
  const left = looked.output.sentences.filter((one) => !out.includes(one)).map((one) => ({ one, words: wordsOf(looked, one) }))
  let at = 0
  /** Where each sentence of before stands now. */
  const places = new Map<HeldSentence, number>()
  // they stand in the same order with the same words, only not in the same places
  const sentences = texts.flatMap(({ field, text }) => claimsOf(text).map((claim) => ({ field, claim }))).map(({ field, claim }, number): HeldSentence => {
    const next = left.findIndex(({ words }, index) => index >= at && words === claim.text)
    const place = { field, start: claim.start, end: claim.end }
    if (next < 0) return { ...place, is: claim.isCourtesy ? 'nothing' : 'none', missing: [], by: [] }
    at = next + 1
    places.set(left[next]!.one, number)
    return { ...left[next]!.one, ...place }
  })
  // what a sentence answered that is not there any more is not answered
  const asked = looked.output.asked?.map((ask): HeldAsk => {
    const by = ask.by.flatMap((one) => places.get(looked.output.sentences[one]!) ?? [])
    return { ...ask, by, is: ask.by.length > 0 && by.length === 0 ? 'left_out' : ask.is }
  })
  const { least, deeds } = looked.share
  const said = sentences.filter(({ deed }) => deed !== undefined)
  const share = { ...shareOf(sentences, least), ...(deeds !== undefined && { deeds: deeds && { said: said.length, held: said.filter(({ is }) => is === 'held').length } }), ...(looked.share.asks !== undefined && { asks: looked.share.asks && shareOfAsks(asked ?? []) }) }
  return { output: now, looked: { ...looked, output: { ...looked.output, texts, sentences, ...(asked && { asked }) }, share } }
}

/** Whether each text that had words still has some. An empty letter is no letter. */
export const saysAsMuch = (before: readonly AnswerText[], after: Json, schema: DataSchema | undefined): boolean => {
  const now = new Set(textsIn(after, schema).map(({ field }) => field))
  // an entry of a list may go
  return now.size > 0 && before.every(({ field }) => now.has(field) || /\.\d+$/u.test(field))
}


