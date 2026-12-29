/**
 * Every sentence of an answer rests on something that the agent has read, or a person decides (SAF-5, docs/agents/sources-of-answers.md). The answer is
 * finished and has its shape. Here its sentences are held against what was read, the record gets the result, and when too few of them have a source, a
 * person can let it go, take sentences out or stop it. Whether the agent answers once more is in the hands of the step itself.
 */
import { type AnswerText, claimsOf, isEnough, markOf, percentOf, type StretchOfField, textsIn, withoutSentences } from '@nexgile/agent-spec/claims'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { type AskModel, holdAnswer } from '../claims/index.ts'
import {
  type Actor, type BelowLeast, type CheckedSentences, type DurableContext, type HeldSentence, type HeldSource, type Json, type JsonObject, type Question, type Questions, questionSignal, type RunEvent, type RunRecord, type RunScope,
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

export const isEnoughOf = ({ claims, held, least }: SentenceShare): boolean => isEnough({ claims, held }, least)

/** Holds each sentence of the answer against what was read. `ask`: asks the model once, by a key that is the same after a restart. */
export async function lookAtSentences(ctx: DurableContext, { output, schema, things, least, answer, ask }: { output: Json; schema: DataSchema | undefined; things: readonly ReadThing[]; least: string; answer: number; ask: AskModel }): Promise<LookedAt> {
  const texts = textsIn(output, schema)
  const { claims, share, problem, passages } = await holdAnswer(texts, things, ask, (all) => ctx.all(all, { atOnce: AT_ONCE }))
  const [ofPassage, ofSource] = [new Map<number, number>(), new Map<number, number>()]
  const checked: CheckedSentences = { texts, sentences: [], passages: [], sources: [] }
  const placeOf = (number: number): number => {
    if (!ofPassage.has(number)) {
      const { source, place, text } = passages.get(number)!
      if (!ofSource.has(source)) {
        const { kind, title, tool, receipt, document } = things[source]!
        ofSource.set(source, checked.sources.push({ kind, title, tool, receipt, ...(document && { document }) }) - 1)
      }
      ofPassage.set(number, checked.passages.push({ source: ofSource.get(source)!, place, quote: cut(text, LONGEST_QUOTE), mark: markOf(text) }) - 1)
    }
    return ofPassage.get(number)!
  }
  for (const { field, start, end, is, by, missing, says } of claims) checked.sentences.push({ field, start, end, is, missing, by: by.map(placeOf), ...(says !== '' && { says }) })
  return { output: checked, share: shareOf(checked.sentences, least, share), without: problem, answer }
}

const cut = (text: string, most: number): string => (text.length <= most ? text : `${wholeCharacters(text.slice(0, most - 1), 'end')}…`)

const shareOf = (sentences: readonly HeldSentence[], least: string, { claims, held } = { claims: sentences.filter(({ is }) => is !== 'nothing').length, held: sentences.filter(({ is }) => is === 'held').length }): SentenceShare =>
  ({ claims, held, percent: percentOf({ claims, held }, least), least })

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
}

/** One answer can have more than one line: what was found, that a person is asked, and what they said. */
export const recordSentences = async ({ ctx, record, scope, actor, step, below }: SentencesOf, { output, share, without, answer }: LookedAt, became: Checked['became'], person: string | null = null): Promise<void> => {
  const key = `${step}/sentences-${answer}/${became === 'asks' ? 'asked' : became === 'stopped' || became === 'let_go' || became === 'taken_out' ? 'decided' : 'checked'}`
  await ctx.step(
    key,
    async () => {
      await record.append({ scope, eventKey: key, actor, event: { type: 'sentences.checked', v: 1, step, answer, ...share, below, became, person, without, output } })
      return null
    },
    RECORD_OPTIONS,
  )
}

/** To the agent, which answers once more. It knows its sources, and can read more. */
export function tellAgent(looked: LookedAt): string {
  const lines = withoutSource(looked).map((one) => `- ${JSON.stringify(wordsOf(looked, one))}${whyOf(one, ' ')}`)
  return [
    `Nothing that you have read says these sentences of your answer:\n${lines.join('\n')}`,
    'Write the whole answer again. Take out what nothing says that you have read, or write what is really there. Where you can still read what is missing, read it first. Calculate and promise nothing yourself. When something is not known, leave it out or say so.',
  ].join('\n\n')
}

const whyOf = ({ missing, says }: HeldSentence, before: string): string =>
  missing.length > 0 ? `${before}No source says ${missing.map((one) => JSON.stringify(one)).join(', ')}.` : says ? `${before}What there is about it: ${says}` : ''

export interface Said {
  said: 'go' | 'without' | 'stop' | 'nobody' | 'overdue'
  /** With `without`: these go. */
  out: HeldSentence[]
  person: string | null
}

/** `rest`: what is left when all sentences without a source go. Null: then the answer would not have its shape, so nobody can choose it. */
export async function askAboutSentences(
  { ctx, scope, step, questions, agentId, until, onWait }: SentencesOf & { questions: Questions; agentId: string; until?: Date | null; onWait?: HearsWaits },
  looked: LookedAt,
  rest: Json | null,
): Promise<Said> {
  const without = withoutSource(looked)
  const requestKey = `${step}/sentences-${looked.answer}`
  const now = ctx.now().getTime()
  const asked = (await ctx.step(
    requestKey,
    async (): Promise<Json> => {
      const { questionId } = await questions.ask({
        scope,
        requestKey,
        title: `May the answer of "${agentId}" go on? ${without.length} of its ${looked.share.claims} ${looked.share.claims === 1 ? 'sentence' : 'sentences'} ${without.length === 1 ? 'has' : 'have'} no source.`,
        text: textFor(looked, without),
        ...formFor(looked, without, rest !== null),
        people: {
          role: ASKED.role,
          standInRole: ASKED.standInRole,
          deadline: new Date(now + ASKED.hours * 3_600_000).toISOString(),
          end: new Date(now + 2 * ASKED.hours * 3_600_000).toISOString(),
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
  if (state !== 'answered' || (goes !== 'go' && goes !== 'without' && goes !== 'stop')) return { said: 'nobody', out: [], person: null }
  // nothing ticked: all of them. What had no room in the form goes with them, because nobody has said that it may stay
  const out = goes !== 'without' ? [] : ticked.length === 0 ? without : without.filter((_, at) => at >= MOST_TO_TICK || ticked.includes(String(at + 1)))
  return { said: goes, out, person: answeredBy }
}

/** The names of the two fields. The Console knows the question by them. */
export const [GOES, OUT] = ['answer', 'take_out'] as const

function formFor(looked: LookedAt, without: readonly HeldSentence[], mayGoWithout: boolean): Pick<Parameters<Questions['ask']>[0], 'form' | 'details'> {
  const ways = { go: 'It goes on as it is', ...(mayGoWithout && { without: 'It goes on without the sentences that are ticked. When none is ticked, without all of them' }), stop: 'It does not go on' }
  const ticks = Object.fromEntries(without.slice(0, MOST_TO_TICK).map((one, at) => [String(at + 1), cut(`${at + 1}. ${wordsOf(looked, one)}`, LONGEST_TICK)]))
  return {
    form: {
      type: 'object',
      properties: {
        [GOES]: { type: 'string', enum: Object.keys(ways), title: 'What becomes of the answer?' },
        ...(mayGoWithout && { [OUT]: { type: 'array', items: { type: 'string', enum: Object.keys(ticks) }, title: 'Sentences that are taken out' } }),
      },
      required: [GOES],
      additionalProperties: false,
    } as unknown as JsonObject,
    details: { [GOES]: { options: ways }, ...(mayGoWithout && { [OUT]: { options: ticks } }) },
  }
}

function textFor(looked: LookedAt, without: readonly HeldSentence[]): string {
  const { share: { percent, least }, output: { texts }, without: problem } = looked
  const lines = without.map((one, at) => `${at + 1}. ${wordsOf(looked, one)}${whyOf(one, '\n   ')}`)
  return [
    `${percent} % of the sentences have a source. The package wants ${Math.round(Number(least) * 100)} %, so a person decides before the answer goes on.`,
    ...(problem === null ? [] : ['The model that compares the meaning could not be asked, so sentences may be here that have a source.']),
    `No source says this:\n${lines.join('\n')}`,
    `The whole answer:\n${shorten(texts.map(({ field, text }) => (field === '' ? text : `${field}:\n${text}`)).join('\n\n'), '', MOST_OF_AN_ANSWER, false).text}`,
  ].join('\n\n')
}

/** The answer without these sentences, and what is known of the others. */
export function takeOut(output: Json, schema: DataSchema | undefined, looked: LookedAt, out: readonly HeldSentence[]): { output: Json; looked: LookedAt } {
  const now = withoutSentences(output, out)
  const texts = textsIn(now, schema)
  const left = looked.output.sentences.filter((one) => !out.includes(one)).map((one) => ({ one, words: wordsOf(looked, one) }))
  let at = 0
  // they stand in the same order with the same words, only not in the same places
  const sentences = texts.flatMap(({ field, text }) =>
    claimsOf(text).map((claim): HeldSentence => {
      const next = left.findIndex(({ words }, index) => index >= at && words === claim.text)
      const place = { field, start: claim.start, end: claim.end }
      if (next < 0) return { ...place, is: claim.isCourtesy ? 'nothing' : 'none', missing: [], by: [] }
      at = next + 1
      return { ...left[next]!.one, ...place }
    }),
  )
  return { output: now, looked: { ...looked, output: { ...looked.output, texts, sentences }, share: shareOf(sentences, looked.share.least) } }
}

/** Whether each text that had words still has some. An empty letter is no letter. */
export const saysAsMuch = (before: readonly AnswerText[], after: Json, schema: DataSchema | undefined): boolean => {
  const now = new Set(textsIn(after, schema).map(({ field }) => field))
  // an entry of a list may go
  return now.size > 0 && before.every(({ field }) => now.has(field) || /\.\d+$/u.test(field))
}


