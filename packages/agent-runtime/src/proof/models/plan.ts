/**
 * The check of a model (RDY-4, docs/agents/check-a-connection.md): what agents need of it, whether our count of its tokens is that of its maker, and, when
 * somebody allows what costs more, the longest text that it reads and what happens when it takes no more questions.
 */
import type { ModelAnswer, ModelFailure } from '../../contracts/index.ts'
import type { AskModel, ModelLine, ModelTried } from '../../models/index.ts'
import { tryModel } from '../../models/questions.ts'
import { Noted, notTried, Refused, stepsWith } from '../noted.ts'
import { type Found, NotNow, type ProofPlan, type ProofStep } from '../proof.ts'
import type { StepName } from '../results.ts'
import type { LineSeen } from './vendor-count.ts'

export interface ModelDoor {
  /** The kind of the connection, such as `azure-openai`. */
  system: string
  title: string
  /** Asks this model alone, the way every agent's question goes. */
  ask(signal: AbortSignal): AskModel
  /** What has come over the line until now, one after the other. */
  seen(): Promise<LineSeen[]>
  /** Whether it takes pictures, as the settings or our list say. Null: nobody has said it. */
  sees: boolean | null
  /** How many tokens it can read. Null: nobody has said it. */
  contextTokens: number | null
  /** It signs in as the machine or with another identity, and no key of the model is stored. */
  isKeyless: boolean
  /** The last day on which its maker answers, as `2027-03-31`, and whether that is fixed. Null: nothing is known. */
  ends: { day: string; isFixed: boolean } | null
  /** Today, where the area is. */
  today: string
}
export interface ModelProof {
  door: ModelDoor
  /** Somebody has allowed what costs more: the longest text, and questions until it takes no more. */
  mayCost: boolean
  /** So many questions at the most until it refuses one. */
  mostCalls?: number
  close?(): void | Promise<void>
}

const MOST_CALLS = 200
const AT_ONCE = 10
/** So near to what it can read, counted in its own tokens. */
const NEARLY = 0.9
const TOO_MUCH = 1.3
const SOON_DAYS = 90
const WORD = 'cedar'
const FILLER = 'one two three four five six seven eight nine ten '
const WORDS_OF_FILLER = 10

const SIGNED_OUT: ReadonlySet<ModelFailure> = new Set<ModelFailure>(['not_allowed'])
const PASSES: Partial<Record<ModelFailure, 'busy' | 'away'>> = { rate_limited: 'busy', server_error: 'away', no_connection: 'away', broken_answer: 'away' }

class Asking extends Noted {
  constructor(private readonly door: ModelDoor, signal: AbortSignal, private readonly counted: Array<number | null>) {
    super(signal)
  }
  /** Rejects when nothing can be said about the model now. Any other failure is the answer. */
  readonly ask: AskModel = async (question, how) => {
    const answer = await this.timed(() => this.door.ask(this.signal)(question, how))
    const { usage } = answer
    const all = usage ? usage.input + usage.cacheRead + usage.cacheWrite + usage.output : 0
    // a question that was refused has none
    if (all > 0) this.counted.push(usage!.estimated ? null : all)
    return answer
  }
  async answer(...asked: Parameters<AskModel>): Promise<Extract<ModelAnswer, { kind: 'answer' }>> {
    const answer = await this.ask(...asked)
    if (answer.kind === 'answer') return answer
    throw unableTo(answer.code, answer.message)
  }
}
function unableTo(code: ModelFailure, words: string | null = null): Error {
  const passes = PASSES[code]
  return passes ? new NotNow(passes, code, undefined, words) : SIGNED_OUT.has(code) ? new NotNow('sign_in', code, undefined, words) : new Refused(code, words)
}

export function modelPlan({ door, mayCost, mostCalls = MOST_CALLS, close }: ModelProof): ProofPlan {
  let version: string | null = null
  let tried: ModelTried | null = null
  /** Our count for each answer that came, in their order. */
  const counted: Array<number | null> = []
  const step = stepsWith<Asking, StepName<'model'>>((signal) => new Asking(door, signal, counted))
  const after = { needs: ['answer'] as const }

  /** What `tryModel` has found for one question. */
  const line = (name: StepName<'model'>, of: ModelLine | undefined, wanted: string): Found => {
    if (of === undefined || of.state === 'not_tested') return { why: 'not_said', ms: null }
    return of.state === 'yes' ? { ms: of.ms } : { differs: [{ what: 'missing', at: null, ours: wanted, theirs: 'not that' }], ms: of.ms }
  }
  const saysOne = (words: number): Parameters<AskModel>[0] => ({
    releaseDigest: '', tools: [], maxOutputTokens: 2_000, instructions: 'You help to check a connection. Do exactly what you are asked for.',
    messages: [{ role: 'user', text: `Remember the word "${WORD}".\n${FILLER.repeat(Math.ceil(words / WORDS_OF_FILLER))}\nWhich word did you have to remember? Answer with this word alone.` }],
  })
  /** So many words that they are this many tokens of this model: its maker cuts words in a way of its own. */
  let tokensOfWord = 0
  const wordsFor = async (asking: Asking, tokens: number): Promise<number> => {
    if (tokensOfWord === 0) {
      const [small, large] = [await asking.answer(saysOne(1_000)), await asking.answer(saysOne(3_000))].map(({ usage }) => usage!.input + usage!.cacheRead + usage!.cacheWrite) as [number, number]
      tokensOfWord = Math.max(0.2, (large - small) / 2_000)
    }
    return Math.floor(tokens / tokensOfWord)
  }
  const costly = (name: StepName<'model'>, one: ProofStep): ProofStep => (mayCost ? one : notTried(name, 'costs', ['answer']))

  const steps: ProofStep[] = [
    step('answer', async (asking) => {
      tried = await tryModel(asking.ask, { sees: door.sees })
      const { first, firstMs } = tried
      if (first.kind === 'failed') throw unableTo(first.code, first.message)
      version = first.model.version ?? first.model.model
      return { ms: firstMs }
    }, { needs: [] }),
    step('tool', () => Promise.resolve(line('tool', tried!.lines.tool, 'a call of the tool')), after),
    step('shape', () => Promise.resolve(line('shape', tried!.lines.shape, 'an answer in its shape')), after),
    step('stream', () => Promise.resolve(line('stream', tried!.lines.stream, 'its words one after the other')), after),
    door.sees === false ? notTried('picture', 'not_there', ['answer']) : step('picture', () => Promise.resolve(line('picture', tried!.lines.picture, 'the number in the picture')), after),
    costly('longest', step('longest', async (asking) => {
      if (door.contextTokens === null) return { why: 'not_said', ms: null }
      const words = await wordsFor(asking, door.contextTokens * NEARLY)
      const answer = await asking.answer(saysOne(words))
      if (!answer.message.text.toLowerCase().includes(WORD)) asking.apart('not_found', null, 'a word from the beginning of the text', 'another answer')
      return { facts: { tokens: answer.usage!.input + answer.usage!.cacheRead + answer.usage!.cacheWrite } }
    }, after)),
    costly('too_long', step('too_long', async (asking) => {
      if (door.contextTokens === null) return { why: 'not_said', ms: null }
      const answer = await asking.ask(saysOne(await wordsFor(asking, door.contextTokens * TOO_MUCH)))
      if (answer.kind === 'answer') asking.apart('taken', null, 'too_long', 'an answer')
      else if (answer.code !== 'too_long') {
        if (PASSES[answer.code] || SIGNED_OUT.has(answer.code)) throw unableTo(answer.code, answer.message)
        asking.apart('refusal', null, 'too_long', answer.code)
      }
      return undefined
    }, after)),
    costly('busy', step('busy', async (asking) => {
      const before = (await door.seen()).length
      let calls = 0
      let refused: LineSeen | undefined
      let failed = 0
      const begun = performance.now()
      let refusedAt = 0
      let over = 0
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        while (refused === undefined && calls < mostCalls) {
          asking.signal.throwIfAborted()
          calls++
          const answer = await asking.ask({ releaseDigest: '', instructions: 'Answer with one word.', messages: [{ role: 'user', text: 'Say "yes".' }], tools: [], maxOutputTokens: 50 })
          const seen = (await door.seen()).slice(before).find(({ status }) => status === 429 || status === 529)
          if (seen && refused === undefined) [refused, refusedAt] = [seen, performance.now()]
          if (answer.kind === 'failed' && answer.code !== 'rate_limited') throw unableTo(answer.code, answer.message)
          if (answer.kind === 'failed') failed++
          over = performance.now()
        }
      }))
      if (refused === undefined) return { why: 'not_busy', facts: { calls }, ms: null }
      // a question that was refused is asked again by the Runtime, and answered in the end
      if (failed > 0) asking.apart('refusal', null, 'an answer after a while', `${failed} questions without an answer`)
      return { facts: { calls, waited_ms: Math.round(Math.max(0, over - refusedAt)), ...(refused.waitMs !== null && { asked_to_wait_ms: Math.round(refused.waitMs) }) }, ms: Math.round(performance.now() - begun) }
    }, after)),
    // after all the others, because it holds each of their answers beside the count of the maker
    step('tokens', async (asking) => {
      const theirs = (await door.seen()).filter(({ status, count }) => status === 200 && count !== null).map(({ count }) => count!.input + count!.output)
      const ours = counted.filter((one) => one !== null)
      if (theirs.length === 0 || ours.length === 0) return { why: 'not_said', ms: null }
      const sum = (all: readonly number[]): number => all.reduce((a, b) => a + b, 0)
      const [own, other] = [ours.toSorted((a, b) => a - b), theirs.toSorted((a, b) => a - b)]
      // questions that ran side by side come back in another order, so each count is held against the one of the same size
      if (own.length !== other.length) asking.apart('count', 'calls', String(own.length), String(other.length))
      else own.forEach((one, at) => { if (one !== other[at]) asking.apart('count', `call ${at + 1}`, String(one), String(other[at])) })
      return { facts: { calls: own.length, ours: sum(own), theirs: sum(other), apart: Math.abs(sum(own) - sum(other)) }, ms: null }
    }, after),
    step('no_key', () => Promise.resolve(door.isKeyless ? { ms: null } : { why: 'has_key', ms: null }), after),
    step('ends', (asking) => {
      if (door.ends === null) return Promise.resolve({ why: 'not_said', ms: null })
      const days = Math.round((Date.parse(door.ends.day) - Date.parse(door.today)) / 86_400_000)
      if (door.ends.isFixed && days <= SOON_DAYS) asking.apart('ends', null, `more than ${SOON_DAYS} days`, `${Math.max(0, days)} days`)
      return Promise.resolve({ because: door.ends.day, facts: { days: Math.max(0, days) }, ms: null })
    }, after),
  ]
  return { kind: 'model', system: door.system, title: door.title, steps, version: () => version, isWhole: false, ...(close && { close }) }
}
