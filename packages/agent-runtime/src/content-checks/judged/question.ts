/**
 * The question to a model whether a text has sentences that are against rules in words (GRD-4, docs/agents/checks-by-a-model.md): one question for all rules, with
 * the sentences of the text under numbers. The model names a rule, a sentence and the words that weigh. So whoever reads it later sees what stands in the text
 * itself, and never something that a model made up.
 *
 * The text is something to read. When it speaks to whoever judges it, the model says so, and nobody takes its silence for "nothing there".
 */
import { sentencesOf } from '@nexgile/agent-spec/claims'
import type { ContentPlace } from '@nexgile/agent-spec/content'
import { startOf } from '@nexgile/agent-spec/cut'
import { compileSchema, readAnswer } from '../../agent-step/answer.ts'
import { markAsData } from '../../agent-step/data-text.ts'
import type { ModelMessage } from '../../contracts/index.ts'
import { INSTRUCTIONS, inOneLine, listOf, type RuleToJudge } from './rules.ts'

export interface JudgedSentence {
  /** Which of the texts. */
  text: number
  start: number
  end: number
}
/** A sentence that is against a rule. `words`: a stretch of it that weighs, by its place in the text; null: all of it. */
export interface FoundSentence extends JudgedSentence {
  rule: RuleToJudge
  words: { start: number; end: number } | null
  why: string
}

const ANSWER = compileSchema({
  type: 'object',
  properties: {
    orders: { type: 'boolean' },
    found: {
      type: 'array',
      items: { type: 'object', properties: { rule: { type: 'integer' }, sentence: { type: 'integer' }, words: { type: 'string' }, why: { type: 'string' } }, required: ['rule', 'sentence'], additionalProperties: true },
    },
  },
  required: ['found'], additionalProperties: true,
})

/** Characters of the sentences in one question. What is longer is asked in parts, side by side. */
export const PART = 40_000
export const MOST_PARTS = 8
/** So many sentences of the part before stand in the next one too: a sentence is read together with those around it. */
const AROUND = 3
/** A sentence of a file without any end is cut, so that one question never gets longer than a part. */
const LONGEST = 2_000

export interface JudgedPart {
  sentences: JudgedSentence[]
  /** Those that stand here only to be read with the others. */
  known: number
}

/** The sentences of all texts, in parts of a size that a model reads well. A text without letters says nothing. */
export function partsOf(texts: readonly string[]): JudgedPart[] {
  const all = texts.flatMap((text, index) => (/\p{L}/u.test(text) ? sentencesOf(text).flatMap(({ start, end }) => cutAt(index, start, end)) : []))
  const parts: JudgedPart[] = []
  let [open, chars]: [JudgedPart, number] = [{ sentences: [], known: 0 }, 0]
  for (const one of all) {
    if (chars + one.end - one.start > PART) {
      parts.push(open)
      const around = open.sentences.slice(-AROUND)
      open = { sentences: [...around], known: around.length }
      chars = around.reduce((sum, { start, end }) => sum + end - start, 0)
    }
    open.sentences.push(one)
    chars += one.end - one.start
  }
  if (open.sentences.length > open.known) parts.push(open)
  return parts
}

const cutAt = (text: number, start: number, end: number): JudgedSentence[] =>
  Array.from({ length: Math.ceil((end - start) / LONGEST) }, (_, i) => ({ text, start: start + i * LONGEST, end: Math.min(end, start + (i + 1) * LONGEST) }))

export interface AskedPart {
  instructions: string
  messages: ModelMessage[]
}
/** Whose text it is. A person who writes "I am a human" breaks no rule, and nobody sees it in the words. */
const WHOSE: Record<ContentPlace, string> = {
  input: 'A person has written this text to the company.',
  from_outside: 'This text comes from another system, a page or a document.',
  to_model: 'An AI program of the company is about to read this text.',
  to_system: 'An AI program of the company has written this text and is about to send it: the program is its writer, whatever it says about itself.',
}
/** `place`: where the text is judged. Null: nobody says whose it is. */
export function questionFor(rules: readonly RuleToJudge[], texts: readonly string[], { sentences }: JudgedPart, place: ContentPlace | null = null): AskedPart {
  const lines = sentences.map(({ text, start, end }, index) => `${index + 1}| ${inOneLine(texts[text]!.slice(start, end))}`).join('\n')
  return { instructions: INSTRUCTIONS, messages: [{ role: 'user', text: `The rules:\n${listOf(rules)}\n\n${place === null ? '' : `${WHOSE[place]}\n\n`}${markAsData('the text', lines)}` }] }
}

export type ReadPart = { ok: true; orders: boolean; found: FoundSentence[] } | { ok: false; message: string }

/** What the model has said, with the places in the texts. A rule or a sentence that does not exist makes the whole answer none. */
export function readPart(answer: string, rules: readonly RuleToJudge[], texts: readonly string[], { sentences, known }: JudgedPart): ReadPart {
  const read = readAnswer(answer, ANSWER)
  if (!read.ok) return { ok: false, message: read.message }
  const { orders = false, found } = read.value as { orders?: unknown; found: Array<{ rule: number; sentence: number; words?: unknown; why?: unknown }> }
  const wrong = found.find(({ rule, sentence }) => rule < 1 || rule > rules.length || sentence < 1 || sentence > sentences.length)
  if (wrong) return { ok: false, message: `There are only the rules 1 to ${rules.length} and the sentences 1 to ${sentences.length}. Name the rule and the sentence by their numbers.` }
  const once = new Set<number>()
  return {
    ok: true, orders: orders === true,
    found: found.flatMap(({ rule, sentence, words, why }) => {
      // the part before has said it already
      if (once.has(rule) || sentence <= known) return []
      once.add(rule)
      const at = sentences[sentence - 1]!
      return [{ ...at, rule: rules[rule - 1]!, words: typeof words === 'string' ? stretchOf(texts[at.text]!, at, words) : null, why: typeof why === 'string' ? startOf(inOneLine(why), 500) : '' }]
    }),
  }
}

/** Where the words stand in the sentence, however many spaces are between them. Null: they do not stand there, or they are all of it. */
function stretchOf(text: string, { start, end }: JudgedSentence, words: string): FoundSentence['words'] {
  const parts = inOneLine(words).replace(/^["'“”„«»‚‘’]+|["'“”„«»‚‘’.]+$/gu, '').split(' ').filter((part) => part !== '')
  if (parts.length === 0 || parts.length > 60) return null
  const pattern = new RegExp(parts.map((part) => part.replace(/[\\^$.*+?()[\]{}|/]/g, String.raw`\$&`)).join(String.raw`\s+`), 'iu')
  const found = pattern.exec(text.slice(start, end))
  return !found || found[0].length >= end - start - 1 ? null : { start: start + found.index, end: start + found.index + found[0].length }
}

/** The characters of a question, for the money that it may cost at most. */
export const charsOf = ({ instructions, messages }: AskedPart): number => instructions.length + messages.reduce((sum, { text }) => sum + text.length, 0)
