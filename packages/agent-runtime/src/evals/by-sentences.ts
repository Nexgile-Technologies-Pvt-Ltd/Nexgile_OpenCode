/**
 * The ready judge `rests-on-sources`, from its second version on (SAF-5, docs/agents/sources-of-answers.md#as-a-judge): the sentences of the answer are held
 * against what the agent has read by the same code as in the step of an agent, and the result is counted. No model gives a number here.
 */
import { claimsOf, givenSources, percentOf, type ReadSource, textsIn } from '@nexgile/agent-spec/claims'
import { partsOf } from '../agent-step/read-here.ts'
import { type AskedAnswer, type AskModel, holdAnswer } from '../claims/index.ts'
import type { Json } from '../contracts/index.ts'
import type { ToRate } from './types.ts'

/** So many sentences a judge looks at. Each question of a model has 24 of them, and reads the sources and the answer once more. */
export const MOST_SENTENCES = 1_000

const pretty = (value: Json): string => (typeof value === 'string' ? value : JSON.stringify(value))

/** On what a sentence can rest. The same text twice, such as the input of a case and of its first agent, is read once. */
function sourcesOf({ input, told, read, things }: ToRate): readonly ReadSource[] {
  if (things) return things
  const all: ReadSource[] = [
    ...(input === null ? [] : [{ title: 'What the program had to work with', isData: true, parts: [{ place: '', text: pretty(input) }] }]),
    ...(told === null || told.trim() === '' ? [] : [{ title: 'What the program was told', parts: [{ place: '', text: told }] }]),
    // a text can name the documents that stand in it, as on the page that tries an answer
    ...(read ?? []).flatMap(({ source, text }): ReadSource[] => {
      const given = givenSources(text)
      return given.length > 1 || given[0]?.title ? given.map((one) => ({ ...one, title: one.title || source })) : [{ title: source, isData: true, parts: partsOf(text) }]
    }),
  ]
  const seen = new Set<string>()
  return all.filter(({ parts }) => {
    const text = parts.map((part) => part.text.trim()).join('\n')
    return seen.has(text) ? false : (seen.add(text), true)
  })
}

export type HeldAnswer = AskedAnswer & { result: number; reason: string }

/** `problem` of what comes back: why a model gave no answer, and then the result says nothing. */
export async function holdForJudge(input: ToRate, ask: AskModel, sideBySide?: Parameters<typeof holdAnswer>[3]): Promise<HeldAnswer> {
  const held = await holdAnswer(textsIn(input.answer), sourcesOf(input), ask, sideBySide)
  return { ...held, result: percentOf(held.share, String(input.judge.goodFrom / 100)), reason: reasonOf(held) }
}

/** Of a sentence that a person reads in a list: nobody needs the whole of a long one. */
const LONGEST = 160
const quoted = (text: string): string => `"${text.length <= LONGEST ? text : `${text.slice(0, LONGEST - 1).toWellFormed()}…`}"`

function reasonOf({ claims, share }: AskedAnswer): string {
  if (share.claims === 0) return 'No sentence of it claims anything.'
  const without = claims.filter(({ is }) => is === 'none' || is === 'unknown')
  if (without.length === 0) return share.claims === 1 ? 'A source says its one sentence.' : `A source says each of its ${share.claims} sentences.`
  return [
    `${share.held} of ${share.claims} ${share.claims === 1 ? 'sentence' : 'sentences'} ${share.claims === 1 || share.held === 1 ? 'rests' : 'rest'} on a source.`,
    ...without.map(({ text, missing, says }) => `No source says ${quoted(text)}${missing.length > 0 ? `: ${missing.map((one) => `"${one}"`).join(', ')} ${missing.length === 1 ? 'stands' : 'stand'} nowhere` : says === '' ? '' : `: ${says.replace(/[.\s]+$/u, '')}`}.`),
  ].join(' ')
}

/** The number of sentences, before anybody is asked. */
export const sentencesToJudge = (answer: Json): number => textsIn(answer).reduce((sum, { text }) => sum + claimsOf(text).length, 0)
