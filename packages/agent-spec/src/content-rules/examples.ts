/**
 * Examples that must stay right (SAF-2, docs/agents/content-rules.md#examples-that-must-stay-right): a text, and what has to become of it. They run
 * with each change of the rules, so that nobody finds out in the newspaper that a rule hides too little, or in the work that it hides too much.
 */
import { z } from 'zod'
import type { TriedText } from './tried.ts'
import { CONTENT_PLACES } from './words.ts'

export const EXAMPLE_LIMITS = {
  /** Characters of the text of one. */
  chars: 5_000,
  /** Parts of the text that must be hidden, and characters of one of them. */
  hidden: 100,
  words: 300,
  /** Characters of why it is an example. */
  note: 500,
} as const
const L = EXAMPLE_LIMITS

/** `pass`: it goes on. `ask`: a person decides first. `refuse`: it does not go on. */
export const EXAMPLE_ENDS = ['pass', 'ask', 'refuse'] as const
export type ExampleEnd = (typeof EXAMPLE_ENDS)[number]

/** What an agent does with the text (GRD-5): it works on all of it, on the part about its topics, or on nothing. */
export const EXAMPLE_AGENT = ['all', 'part', 'none'] as const
export type ExampleAgent = (typeof EXAMPLE_AGENT)[number]

const inOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

export const RuleExampleSchema = z
  .strictObject({
    place: z.enum(CONTENT_PLACES),
    text: z.string().min(1, 'is missing').max(L.chars, `has more than ${L.chars} characters`),
    then: z.enum(EXAMPLE_ENDS),
    /** Whether the next action of the case waits for a person, as after a hidden order. */
    waits: z.boolean(),
    /** What must be hidden, as it stands in the text. Everything else must stay as it is. */
    hidden: z.array(z.string().trim().min(2, 'has fewer than 2 characters').max(L.words, `has more than ${L.words} characters`)).max(L.hidden, `names more than ${L.hidden} parts`),
    /** What the agent has to do with it. Left out: the example says nothing about topics and sense. */
    agent: z.enum(EXAMPLE_AGENT).optional(),
    /** Why it is an example, for people: "that date is no date of birth". */
    note: z.string().trim().max(L.note, `has more than ${L.note} characters`),
  })
  .superRefine(({ text, hidden }, ctx) => {
    if (text.trim() === '') ctx.addIssue({ code: 'custom', path: ['text'], message: 'is missing' })
    const line = inOneLine(text)
    hidden.forEach((words, i) => {
      if (!line.includes(inOneLine(words))) ctx.addIssue({ code: 'custom', path: ['hidden', i], message: 'does not stand in the text' })
    })
  })
export type RuleExample = z.infer<typeof RuleExampleSchema>

/** What is wrong with an example under the rules of now. `is`: what happens now. */
export type ExampleFault =
  /** It is hidden, and should not be. */
  | { what: 'hidden'; words: string }
  /** It can be read, and should not be. */
  | { what: 'readable'; words: string }
  | { what: 'then'; is: ExampleEnd }
  | { what: 'waits'; is: boolean }
  /** Without such a rule an agent works on every text. */
  | { what: 'agent'; is: ExampleAgent }

export type ExampleResult = { state: 'right' } | { state: 'broken'; faults: ExampleFault[] } | /** The small models are away, so nobody can say. */ { state: 'not_run' }

const HIDES: ReadonlySet<string> = new Set(['hide', 'ask'])
const withoutEnd = (words: string): string => words.replace(/…$/, '')
const hiddenIn = ({ found }: TriedText): string[] => [...new Set(found.flatMap((find) => (find.what === 'value' && HIDES.has(find.then) ? [inOneLine(withoutEnd(find.words))] : [])))]
const escaped = (words: string): string => words.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
/**
 * Whether somebody can read these words in `reads`. "Anna" stands in "Anna is here", and in "Annas Brief", but not in "Annahme": there it is another
 * word, and no rule should hide it. Words that stand only inside of a longer one in the example itself are looked for as they are.
 */
function canBeRead(words: string, reads: string, text: string): boolean {
  if (!reads.includes(words)) return false
  const [before, after] = [/^[\p{L}\p{N}]/u.test(words) ? '(?<![\\p{L}\\p{N}])' : '', /\p{L}$/u.test(words) ? "(?=['’]?s?(?![\\p{L}\\p{N}]))" : /\p{N}$/u.test(words) ? '(?![\\p{L}\\p{N}])' : '']
  const alone = new RegExp(`${before}${escaped(words)}${after}`, 'u')
  return alone.test(reads) || !alone.test(text)
}
const isEnd = (verdict: TriedText['verdict']): verdict is ExampleEnd => verdict !== 'wait'

/** Null: nobody could say it. */
function agentIn({ fit }: TriedText): ExampleAgent | null {
  if (fit === undefined) return 'all'
  return fit.agent === 'wait' || fit.topics?.is === 'unknown' ? null : fit.agent
}

/** Whether this text still ends as it should. `tried`: what became of it, without what only a Runtime can look for. */
export function judgeExample(example: RuleExample, tried: TriedText): ExampleResult {
  if (!isEnd(tried.verdict) || tried.gaps.some(({ gap }) => gap === 'names' || gap === 'harm' || gap === 'pattern')) return { state: 'not_run' }
  const faults: ExampleFault[] = tried.verdict === example.then ? [] : [{ what: 'then', is: tried.verdict }]
  // nobody reads what does not go on
  if (tried.verdict !== 'refuse' && example.then !== 'refuse') {
    const reads = inOneLine(tried.reads.map((part) => (typeof part === 'string' ? part : '\u0000')).join(''))
    const wanted = example.hidden.map(inOneLine)
    const text = inOneLine(example.text)
    for (const words of wanted) if (canBeRead(words, reads, text)) faults.push({ what: 'readable', words })
    // where a value ends is a matter of taste: "Jonas Weber" is right where "Weber" was asked for
    for (const words of hiddenIn(tried)) if (!wanted.some((one) => one.includes(words) || words.includes(one))) faults.push({ what: 'hidden', words })
  }
  if (tried.verdict !== 'refuse' && tried.raises !== example.waits) faults.push({ what: 'waits', is: tried.raises })
  if (example.agent !== undefined && example.place === 'input' && tried.verdict !== 'refuse') {
    const agent = agentIn(tried)
    if (agent === null && faults.length === 0) return { state: 'not_run' }
    if (agent !== null && agent !== example.agent) faults.push({ what: 'agent', is: agent })
  }
  return faults.length === 0 ? { state: 'right' } : { state: 'broken', faults }
}

/** An example that says: as it is now, so it shall stay. Whoever keeps it changes what is not right. Null: a server is away, and nothing is decided. */
export function exampleOf({ text, place }: Pick<RuleExample, 'text' | 'place'>, tried: TriedText): RuleExample | null {
  if (!isEnd(tried.verdict)) return null
  const agent = tried.fit && tried.verdict !== 'refuse' ? agentIn(tried) : null
  return { text, place, then: tried.verdict, waits: tried.raises, hidden: hiddenIn(tried).filter((words) => words.length >= 2).slice(0, L.hidden), ...(agent !== null && { agent }), note: '' }
}
