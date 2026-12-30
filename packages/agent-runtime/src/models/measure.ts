/**
 * How long a model takes and what it thinks (SEE-1): one watch for each request to a vendor. It costs a call less than a millisecond, and keeps no
 * word of it. `docs/agents/models.md#how-long-a-model-takes`
 */
import type { Decimal, ModelMeasured } from '../contracts/index.ts'
import type { PieceFacts } from './kinds.ts'

/** Scripts that put no space between their words: about two signs are one word. */
const WITHOUT_SPACES = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}`
const WORDS = new RegExp(String.raw`[${WITHOUT_SPACES}]|[[\p{L}\p{N}\p{M}]--[${WITHOUT_SPACES}]]+(?:['’.,][[\p{L}\p{N}\p{M}]--[${WITHOUT_SPACES}]]+)*`, 'gv')
const IS_SIGN = new RegExp(`^[${WITHOUT_SPACES}]$`, 'v')

export function wordsIn(text: string): number {
  let [words, signs] = [0, 0]
  for (const [one] of text.matchAll(WORDS)) IS_SIGN.test(one) ? signs++ : words++
  return words + Math.ceil(signs / 2)
}

const CODE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/

const rounded = (ms: number): number => Math.round(ms * 10) / 10

export class RequestWatch {
  private readonly began = performance.now()
  private sentAt: number | null = null
  private firstPieceAt: number | null = null
  private firstWordAt: number | null = null
  private lastWordAt: number | null = null
  private thinking: number | null = null
  private cached: number | null = null
  private isApart = false
  private stopped: string | null = null
  /** What came until now, to count its words when the answer breaks off. It ends with this watch. */
  private written = ''

  constructor(private readonly beganAt: Date) {}

  /** The request is ready and goes out now. */
  sends(): void {
    this.sentAt ??= performance.now()
  }

  piece({ thinking, cached, isThinkingApart }: PieceFacts): void {
    this.firstPieceAt ??= performance.now()
    if (thinking !== undefined) this.thinking = thinking
    if (cached !== undefined) this.cached = cached
    if (isThinkingApart) this.isApart = true
  }

  /** Some of the answer that a person could read. */
  word(text: string): void {
    this.written += text
    if (!/\S/.test(text)) return
    this.lastWordAt = performance.now()
    this.firstWordAt ??= this.lastWordAt
  }

  /** Why the model stopped, as its vendor wrote it. */
  stops(why: string | undefined): void {
    // the words of vendors for it are codes, such as `end_turn`. What looks like no code is a text, and is not kept
    this.stopped = why !== undefined && CODE.test(why) ? why : null
  }

  /** What the vendor charges beside the output that it names. */
  get besideOutput(): number {
    return this.isApart ? this.thinking! : 0
  }

  /**
   * `text`: all that it wrote. Empty: the answer broke off, and what had come counts. A server that sends no pieces gives the first word with the
   * last one. `tries`: this request, when it was sent. `savedUsd` is asked with whether the vendor has told anything of its cache.
   */
  ends({ text, thinkingUsd, savedUsd, tries }: { text: string; thinkingUsd: (tokens: number) => Decimal | null; savedUsd: (isTold: boolean) => Decimal | null; tries: ModelMeasured['tries'] }): ModelMeasured {
    const now = performance.now()
    if (this.firstWordAt === null && /\S/.test(text)) this.firstWordAt = this.lastWordAt = now
    const { sentAt, firstPieceAt, firstWordAt, lastWordAt } = this
    const since = (at: number | null): number | null => (at === null || sentAt === null ? null : rounded(Math.max(0, at - sentAt)))
    const result: ModelMeasured = {
      beganAt: this.beganAt.toISOString(),
      ms: rounded(now - this.began),
      sentMs: sentAt === null ? null : rounded(sentAt - this.began),
      firstPieceMs: since(firstPieceAt),
      firstWordMs: since(firstWordAt),
      writingMs: firstWordAt === null || lastWordAt === firstWordAt ? null : rounded(lastWordAt! - firstWordAt),
      words: wordsIn(text === '' ? this.written : text),
      thinking: this.thinking,
      thinkingUsd: this.thinking === null ? null : thinkingUsd(this.thinking),
      cached: this.cached,
      savedUsd: savedUsd(this.cached !== null),
      stopped: this.stopped,
      tries,
    }
    begunAt.set(result, this.began)
    return result
  }
}

/** When each request began, on the clock that nobody can set. */
const begunAt = new WeakMap<object, number>()

/** A whole call: from its beginning, with the tries that failed. `last`: what was measured of its last request. */
export class CallWatch {
  private readonly began = performance.now()

  constructor(private readonly beganAt: Date) {}

  ends(last: ModelMeasured | undefined, tries: ModelMeasured['tries']): ModelMeasured {
    const nothing: ModelMeasured = { beganAt: '', ms: 0, sentMs: null, firstPieceMs: null, firstWordMs: null, writingMs: null, words: 0, thinking: null, thinkingUsd: null, cached: null, savedUsd: null, stopped: null, tries: [] }
    const { sentMs, ...rest } = last ?? nothing
    const before = last === undefined ? 0 : (begunAt.get(last) ?? this.began) - this.began
    return { ...rest, beganAt: this.beganAt.toISOString(), ms: rounded(performance.now() - this.began), sentMs: sentMs === null ? null : rounded(Math.max(0, before) + sentMs), tries: tries.map(one => ({ ...one })) }
  }
}
