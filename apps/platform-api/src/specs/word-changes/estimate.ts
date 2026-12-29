/**
 * OLD-6: how many texts one agent gets, and what those that wait will cost, as a range. Pure.
 *
 * A job is reckoned in tokens of input: what every job reads before its texts, the texts, and what the agent writes, which costs four
 * times as much. What a token costs, and how much code the check of a rule needs, the jobs that ended say (the trial); before that both are assumed,
 * the price only when neither the agent's other work nor the model's entry says it (`agent-jobs/token-price.ts`).
 */
import type { WordChangeEstimate } from '@nexgile/platform-client'
import { KNOWN, WRITTEN } from '../agent-jobs/token-price.ts'
import type { WordStep } from './store.ts'

/** Texts of one job, and their characters. Whoever checks a rule reads its code too, so that job gets few. */
export const BATCH: Readonly<Record<WordStep, { texts: number; chars: number }>> = { read: { texts: 40, chars: 16_000 }, write: { texts: 15, chars: 12_000 }, check: { texts: 6, chars: 12_000 } }

/** Read before the first text: what the agent is told of itself, of the task and of the answer. It is much more, but most of it comes from the model's cache. */
const BEFORE_TEXTS = 2_000
/** Written for one text besides itself: its place in the answer and what the agent thinks of it. As a run with a real model used them (bench/old-systems/README.md). */
const BESIDES: Readonly<Record<WordStep, number>> = { read: 60, write: 60, check: 150 }
/** Code around the lines of one rule, before any was read. */
const CODE_OF_RULE = 1_500
const CHARS_OF_TOKEN = 4

/** US dollars for a million tokens of input, while nothing says what the model costs: a small model, and a large one. */
const ASSUMED = { low: 0.15, high: 3 } as const
/** The next texts are never quite like the last ones. */
const WIDTH = 0.2

/** What a job is reckoned to need. `promptChars`: of the whole prompt, once it is made. */
export function tokensOf(step: WordStep, texts: { n: number; chars: number }, promptChars: number | null = null): number {
  const own = texts.chars / CHARS_OF_TOKEN
  const read = promptChars === null ? own + (step === 'check' ? texts.n * CODE_OF_RULE : 0) : promptChars / CHARS_OF_TOKEN
  // a reader writes a sentence again only when something is wrong with it
  const written = (step === 'write' ? own : step === 'read' ? own * 0.1 : 0) + texts.n * BESIDES[step]
  return Math.round(BEFORE_TEXTS + read + WRITTEN * written)
}

/** Up to the next cent; what a sum of fractions is off by makes none. */
const cents = (usd: number) => Math.ceil(usd * 100 - 1e-6) / 100

export interface Waiting {
  step: WordStep
  n: number
  chars: number
}
export interface Ended {
  step: WordStep
  texts: number
  tokens: number
  costUsd: number
}

/** Of the texts that are written again those that are checked afterwards: all, or as many as so far. One that is right as it stands is checked by nobody. */
function shareChecked(ended: readonly Ended[]): number {
  const texts = (step: WordStep) => ended.filter((e) => e.step === step).reduce((n, e) => n + e.texts, 0)
  return texts('write') > 0 && texts('check') > 0 ? Math.min(1, texts('check') / texts('write')) : 1
}

/** Null when no text waits for an agent. `known`: the price of a token, as far as it is known before a job of this change ended. */
export function estimateOf(waiting: readonly Waiting[], ended: readonly Ended[], known: number | null = null): WordChangeEstimate | null {
  const share = shareChecked(ended)
  const left = waiting.flatMap((w) => (w.step === 'write' ? [w, { step: 'check' as const, n: Math.ceil(w.n * share), chars: w.chars * share }] : [w])).filter((w) => w.n > 0)
  if (left.length === 0) return null
  const price = priceOf(ended)
  const tokens = left.reduce((sum, w) => {
    const jobs = Math.max(Math.ceil(w.n / BATCH[w.step].texts), Math.ceil(w.chars / BATCH[w.step].chars))
    const known = ended.filter((e) => e.step === w.step)
    const texts = known.reduce((n, e) => n + e.texts, 0)
    // how much a text of this step needed so far says more than its characters: a rule's code is not in them
    const each = texts > 0 && w.step === 'check' ? known.reduce((n, e) => n + e.tokens - BEFORE_TEXTS, 0) / texts : null
    return sum + (each === null ? tokensOf(w.step, w) - BEFORE_TEXTS : each * w.n) + jobs * BEFORE_TEXTS
  }, 0)
  if (price === null && known !== null) return { lowUsd: cents(tokens * known * KNOWN.low), highUsd: cents(tokens * known * KNOWN.high), measured: false }
  if (price === null) return { lowUsd: cents((tokens / 1e6) * ASSUMED.low), highUsd: cents((tokens / 1e6) * ASSUMED.high), measured: false }
  return { lowUsd: cents(tokens * price * (1 - WIDTH)), highUsd: cents(tokens * price * (1 + WIDTH)), measured: true }
}

/** What a token cost in the jobs that ended. */
function priceOf(ended: readonly Ended[]): number | null {
  const tokens = ended.reduce((n, e) => n + e.tokens, 0)
  const cost = ended.reduce((n, e) => n + e.costUsd, 0)
  return tokens > 0 && cost > 0 ? cost / tokens : null
}

/** The first texts that fit into one job, in their order; at least one. One that is asked about again goes with few others. */
export function firstBatch<T extends { before: string; tries: number }>(step: WordStep, waiting: readonly T[]): T[] {
  const [first] = waiting
  if (!first) return []
  const most = first.tries > 0 ? Math.ceil(BATCH[step].texts / 4) : BATCH[step].texts
  const out: T[] = []
  let chars = 0
  for (const text of waiting) {
    if (text.tries !== first.tries) continue
    if (out.length > 0 && (out.length >= most || chars + text.before.length > BATCH[step].chars)) break
    out.push(text)
    chars += text.before.length
  }
  return out
}
