/**
 * One dictation, from the press of the microphone until its last words are written (EVR-3). It knows nothing of a page: it gets a microphone and
 * whoever turns sound into words, and says what to write.
 *
 * - The sound is cut at pauses (`./pieces`). Each piece is asked for as soon as the person takes a breath, and its words are shown as what may still
 *   change (`pending`). They are written once the pause is over. Whoever speaks without a breath sees words too, asked for in between.
 * - Pieces are written in their order, whatever comes back first.
 * - A speech service that does not answer loses nothing: what was understood is written already, the pieces after it are kept, and the person can try
 *   again or have them turned into text by somebody else (`tryAgain`, `use`).
 * - A pause ends nothing. After five minutes without a word, or after an hour, the microphone goes off by itself.
 */
import { joinSpoken, type DictationLanguage, type DictationLanguageChoice } from '@nexgile/shared/dictation'
import type { BudgetEndNotice } from '@nexgile/shared/budgets'
import { microphoneProblem, type Capture, type CaptureEvents, type MicrophoneProblem } from './microphone'
import { loudnessOf, PieceCutter, type Piece } from './pieces'
import { SPEECH_RATE } from './resample'

export type SpeechFailure = 'no_engine' | 'not_allowed' | 'no_audio' | 'not_authenticated' | 'endpoint_missing' | 'request_failed' | 'network' | 'budget' | 'busy' | 'model'
export type Heard = { ok: true; text: string; language: DictationLanguage | null } | { ok: false; code: SpeechFailure; message?: string; end?: BudgetEndNotice }

export interface SpeechRequest {
  samples: Float32Array
  language: DictationLanguageChoice
  /** The words written just before, for a model that goes on with them. */
  before: string
  signal: AbortSignal
}

/** Whoever turns sound into words: an AI connection, or a model on this computer. */
export interface SpeechEngine {
  hear(request: SpeechRequest): Promise<Heard>
  /** Each request costs money: words in between are asked for more rarely. */
  isMetered: boolean
  /** Requests at the same time. */
  atOnce: number
}

export type DictationProblem =
  | { kind: 'microphone'; why: MicrophoneProblem }
  /** The microphone went away while somebody spoke. */
  | { kind: 'gone' }
  /** It went off by itself: nobody spoke for a long time, or it was on for an hour. */
  | { kind: 'quiet' }
  | { kind: 'speech'; code: SpeechFailure; message?: string; end?: BudgetEndNotice }

export interface DictationState {
  phase: 'starting' | 'listening' | 'finishing' | 'stopped'
  /** Since the microphone is on. */
  seconds: number
  /** Words that may still change. */
  pending: string
  /** Something of it is written. */
  isWritten: boolean
  /** The language of the last words. */
  heardLanguage: DictationLanguage | null
  problem: DictationProblem | null
  /** Pieces that nobody has turned into text yet. */
  waiting: number
  /** Something that was said is being turned into text right now. */
  isWorking: boolean
}

/** What to write next: `end` closes the sentence before, when its last word still stands there; `text` goes on after it. */
export interface Words {
  end: string
  text: string
}

export interface SessionDeps {
  capture: (events: CaptureEvents, signal: AbortSignal) => Promise<Capture>
  engine: SpeechEngine
  language: DictationLanguageChoice
  /** Writes names of the project right. */
  repair: (text: string, language: DictationLanguage | null) => string
  onWords: (words: Words) => void
  /** `loudness` changed. */
  onLoudness?: () => void
  wait?: (ms: number) => Promise<void>
  now?: () => number
}

export const WAVE_LENGTH = 48
export const QUIET_STOP_SECONDS = 5 * 60
export const LONGEST_SECONDS = 60 * 60
/** Waited before a piece is asked for again by itself. */
export const TRY_AGAIN_MS = [1_000, 3_000] as const
/** New speech before words in between are asked for: of whoever costs nothing, and of whoever does (then twice as much each time). */
const INTERIM_SECONDS = { free: 1.6, metered: 2.5 }
/** Somebody slower than this is not asked for words in between: the written ones would wait for them. */
const QUICK_MS = 1_500
const PASSING: ReadonlySet<SpeechFailure> = new Set(['network', 'request_failed', 'busy'])

interface Queued {
  piece: Piece
  asked: Promise<Heard> | null
  answer: Extract<Heard, { ok: true }> | null
}

const endOf = (text: string): { text: string; end: string } => {
  const isSentence = text.endsWith('.') && !text.endsWith('..')
  return isSentence ? { text: text.slice(0, -1), end: '.' } : { text, end: '' }
}

export class DictationSession {
  private readonly cutter = new PieceCutter()
  private readonly listeners = new Set<() => void>()
  private readonly aborted = new AbortController()
  private readonly queue: Queued[] = []
  private readonly between = new Map<number, string>()
  private readonly wait: (ms: number) => Promise<void>
  private readonly now: () => number
  private engine: SpeechEngine
  private capture: Capture | null = null
  private running = 0
  private lastMs = 0
  private early: { number: number; speechEnd: number; asked: Promise<Heard> } | null = null
  /** Where the speech of the last request in between ended, and how much more there must be before the next. */
  private askedUntil = 0
  private askAfter = 0
  private written = ''
  private end = ''
  private samples = 0
  private wave: readonly number[] = []
  private finished: (() => void) | null = null
  private state: DictationState = { phase: 'starting', seconds: 0, pending: '', isWritten: false, heardLanguage: null, problem: null, waiting: 0, isWorking: false }

  constructor(private readonly deps: SessionDeps) {
    this.engine = deps.engine
    this.wait = deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.now = deps.now ?? (() => performance.now())
    this.askAfter = this.firstInterim()
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly snapshot = (): DictationState => this.state
  /** How loud it was, 0 to 1, the newest last. It changes ten times a second, so whoever draws it asks for it alone, and the page around it rests. */
  readonly loudness = (): readonly number[] => this.wave

  async start(): Promise<void> {
    try {
      this.capture = await this.deps.capture({ onSamples: (samples) => this.heard(samples), onGone: () => this.off({ kind: 'gone' }) }, this.aborted.signal)
    } catch (error) {
      if (this.aborted.signal.aborted) return
      this.set({ phase: 'stopped', problem: { kind: 'microphone', why: microphoneProblem(error) } })
      return
    }
    if (this.aborted.signal.aborted) this.capture.stop()
    else if (this.state.phase === 'starting') this.set({ phase: 'listening' })
  }

  /** The microphone off, and the last words written. Resolves when they are: true, or false when the dictation was cancelled. */
  async stop(): Promise<boolean> {
    if (this.state.phase === 'stopped') return !this.aborted.signal.aborted
    const done = new Promise<boolean>((resolve) => {
      const before = this.finished
      this.finished = () => { before?.(); resolve(!this.aborted.signal.aborted) }
    })
    this.off(null)
    return done
  }

  /** Ends it at once. What is written stays; what is not is dropped. */
  cancel(): void {
    if (this.state.phase === 'stopped') return
    this.aborted.abort()
    this.capture?.stop()
    this.queue.length = 0
    this.between.clear()
    this.stopped()
  }

  /** Asks again for the pieces that nobody turned into text. */
  tryAgain(): void {
    if (this.state.problem?.kind !== 'speech') return
    this.set({ problem: null })
    this.pump()
  }

  /** Goes on with somebody else, also for the pieces that are waiting. */
  use(engine: SpeechEngine): void {
    this.engine = engine
    this.early = null
    this.lastMs = 0
    this.askAfter = this.firstInterim()
    if (this.state.problem?.kind === 'speech') this.tryAgain()
  }

  setLanguage(language: DictationLanguageChoice): void {
    this.deps.language = language
    this.early = null
  }

  private firstInterim(): number {
    return (this.engine.isMetered ? INTERIM_SECONDS.metered : INTERIM_SECONDS.free) * SPEECH_RATE
  }

  private heard(samples: Float32Array): void {
    if (this.state.phase !== 'listening' && this.state.phase !== 'starting') return
    this.samples += samples.length
    const seconds = this.samples / SPEECH_RATE
    // The square root: speech lies around 0.05 to 0.15, which should look alive
    this.wave = [...this.wave, Math.min(1, Math.sqrt(loudnessOf(samples)) * 2.2)].slice(-WAVE_LENGTH)
    for (const piece of this.cutter.push(samples)) this.add(piece)
    this.askInBetween()
    this.set({ phase: 'listening', seconds: Math.floor(seconds) })
    this.deps.onLoudness?.()
    if (this.cutter.quietSeconds >= QUIET_STOP_SECONDS || seconds >= LONGEST_SECONDS) this.off({ kind: 'quiet' })
  }

  private off(problem: DictationProblem | null): void {
    if (this.state.phase === 'finishing' || this.state.phase === 'stopped') return
    this.capture?.stop()
    if (!this.capture) this.aborted.abort()
    const last = this.cutter.end()
    this.set({ phase: 'finishing', ...(problem ? { problem } : {}) })
    if (last) this.add(last)
    this.settle()
  }

  private add(piece: Piece): void {
    const early = this.early?.number === piece.number && this.early.speechEnd === piece.speechEnd ? this.early.asked : null
    this.early = null
    this.askedUntil = 0
    this.askAfter = this.firstInterim()
    const item: Queued = { piece, asked: early, answer: null }
    this.queue.push(item)
    this.show()
    if (early) void this.take(item, early)
    else this.pump()
  }

  /** Asks for the pieces that nobody was asked for yet. */
  private pump(): void {
    if (this.state.problem?.kind === 'speech') return
    for (const item of this.queue) {
      if (this.running >= this.engine.atOnce) return
      if (item.asked || item.answer) continue
      const asked = this.ask(item.piece.samples)
      item.asked = asked
      void this.take(item, asked)
    }
  }

  private async ask(samples: Float32Array): Promise<Heard> {
    this.running += 1
    this.set({ isWorking: true })
    const from = this.now()
    try {
      return await this.engine.hear({ samples, language: this.deps.language, before: this.written.slice(-200), signal: this.aborted.signal })
    } catch (error) {
      return { ok: false, code: 'network', message: error instanceof Error ? error.message : String(error) }
    } finally {
      this.running -= 1
      this.lastMs = this.now() - from
      this.set({ isWorking: this.running > 0 && this.state.phase !== 'stopped' })
    }
  }

  private async take(item: Queued, asked: Promise<Heard>): Promise<void> {
    let answer = await asked
    const engine = this.engine
    for (const ms of TRY_AGAIN_MS) {
      if (answer.ok || !PASSING.has(answer.code) || this.aborted.signal.aborted || engine !== this.engine) break
      await this.wait(ms)
      if (this.aborted.signal.aborted || engine !== this.engine) break
      answer = await this.ask(item.piece.samples)
    }
    if (this.aborted.signal.aborted) return
    if (answer.ok) {
      item.answer = answer
      this.write()
    } else {
      item.asked = null
      // Another one took over meanwhile: it is asked, without a word about the one before
      if (engine === this.engine) this.set({ problem: { kind: 'speech', code: answer.code, ...(answer.message ? { message: answer.message } : {}), ...(answer.end ? { end: answer.end } : {}) } })
    }
    this.pump()
    this.settle()
  }

  /** Writes what has its turn. */
  private write(): void {
    for (let next = this.queue[0]; next?.answer; next = this.queue[0]) {
      const { piece, answer } = next
      this.queue.shift()
      this.between.delete(piece.number)
      const { text, end } = endOf(this.deps.repair(answer.text.trim(), answer.language ?? (this.deps.language === 'auto' ? null : this.deps.language)))
      if (text) {
        // Nobody ended the sentence before: the person only thought about how to go on
        const closing = /^\p{Ll}/u.test(text) ? '' : this.end
        this.written = joinSpoken(this.written + closing, text)
        this.end = end
        this.deps.onWords({ end: closing, text })
        this.set({ isWritten: true })
      }
      if (answer.language) this.set({ heardLanguage: answer.language })
    }
    this.show()
  }

  /** While somebody speaks: words that may still change. */
  private askInBetween(): void {
    if (this.running > 0 || this.queue.length > 0 || this.state.problem) return
    const now = this.cutter.running()
    if (!now || now.speechEnd === this.askedUntil) return
    const more = now.speechEnd - this.askedUntil
    const from = this.askedUntil === 0 ? now.samples.length : more
    // A breath may be the pause that ends the piece: then this is the answer that is written
    const isDue = now.isPausing ? this.askedUntil === 0 || more >= SPEECH_RATE / 2 || !this.engine.isMetered : from >= this.askAfter && this.lastMs <= QUICK_MS
    if (!isDue) return
    this.askedUntil = now.speechEnd
    if (this.engine.isMetered) this.askAfter = Math.max(this.askAfter, now.samples.length)
    const asked = this.ask(now.samples)
    if (now.isPausing) this.early = { number: now.number, speechEnd: now.speechEnd, asked }
    void asked.then((answer) => {
      if (!answer.ok || this.aborted.signal.aborted || !answer.text.trim()) return
      const isWritten = this.queue.every(({ piece }) => piece.number !== now.number) && this.cutter.running()?.number !== now.number
      if (isWritten) return
      this.between.set(now.number, this.deps.repair(answer.text.trim(), answer.language))
      if (answer.language) this.set({ heardLanguage: answer.language })
      this.show()
    }).finally(() => this.pump())
  }

  private show(): void {
    const pending = [...this.between.entries()].sort(([a], [b]) => a - b).reduce((text, [, words]) => joinSpoken(text, words), '')
    this.set({ pending, waiting: this.queue.length })
  }

  /** The microphone is off and every piece is written. */
  private settle(): void {
    if (this.state.phase === 'finishing' && this.queue.length === 0) this.stopped()
  }

  private stopped(): void {
    if (this.end) this.deps.onWords({ end: this.end, text: '' })
    this.end = ''
    this.set({ phase: 'stopped', pending: '', waiting: 0, isWorking: false })
    this.finished?.()
    this.finished = null
  }

  private set(change: Partial<DictationState>): void {
    const isSame = (Object.keys(change) as Array<keyof DictationState>).every((key) => this.state[key] === change[key])
    if (isSame) return
    this.state = { ...this.state, ...change }
    for (const listener of this.listeners) listener()
  }
}
