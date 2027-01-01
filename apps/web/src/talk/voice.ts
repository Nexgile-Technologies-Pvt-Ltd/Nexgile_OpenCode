/**
 * The voice of a talk with the agent (EVR-4): sentences one after the other, from a speech service or from the browser, that stop in the middle when somebody
 * speaks. The next sentence is fetched while one is read, so there is no gap between two.
 */
import type { TalkSpeechFailure } from '@nexgile/platform-client'

/** Reads one sentence. It resolves when the sentence is over, or was stopped; it throws `NoSound` when it could not be read. */
export interface Mouth {
  /** What can be done for a sentence before its turn comes. */
  prepare(text: string, language: string, signal: AbortSignal): Prepared
  /** Quieter for a moment: somebody may have begun to speak. */
  soften(isSoft: boolean): void
  /** How loud it is now, 0 to 1. */
  loudness(): number
}
export interface Prepared {
  play(onStart: () => void): Promise<void>
}
export class NoSound extends Error {
  constructor(readonly why: TalkSpeechFailure | { code: 'browser' }) {
    super(why.code)
  }
}

export interface Sentence {
  text: string
  language: string
  /** It is this one's turn and its sound begins. */
  onStart?: () => void
}

export interface VoiceEvents {
  /** Something is read, or nothing any more. */
  onSpeaking: (isSpeaking: boolean) => void
  /** The talk is over at the platform. */
  onOver: (code: 'limit' | 'elsewhere') => void
  /** Nothing can be read aloud here: the answers stand on the page. */
  onMute: () => void
}

interface Waiting extends Sentence {
  prepared: Prepared | null
}

/** So many failures of the service, and the browser speaks until the end of the talk: two voices in turns are worse than one. */
const FAILURES = 2
const LASTING: ReadonlySet<string> = new Set(['no_voice', 'budget'])

export class Voice {
  private queue: Waiting[] = []
  private spoken: Array<{ text: string; from: number; to: number | null }> = []
  private stopping = new AbortController()
  private isRunning = false
  private failures = 0
  private service: Mouth | null
  private now: Mouth | null = null

  /** `service`: null where the organisation lets only the browser speak. */
  constructor(service: Mouth | null, private readonly browser: Mouth, private readonly events: VoiceEvents, private readonly clock: () => number = () => performance.now()) {
    this.service = service
  }

  get isSpeaking(): boolean {
    return this.isRunning
  }

  loudness(): number {
    return this.isRunning ? this.now?.loudness() ?? 0 : 0
  }

  say(sentence: Sentence): void {
    this.queue.push({ ...sentence, prepared: null })
    if (this.isRunning) this.prepareNext()
    else void this.run()
  }

  soften(isSoft: boolean): void {
    this.service?.soften(isSoft)
    this.browser.soften(isSoft)
  }

  /** Silent at once. What was not begun is dropped; what was read until now, also the half sentence, comes back. */
  stop(): string[] {
    const begun = this.spoken.filter(({ to }) => to === null).map(({ text }) => text)
    this.queue = []
    this.stopping.abort()
    this.stopping = new AbortController()
    this.soften(false)
    return begun
  }

  /** What was read within the last `ms`, and is read now. */
  recent(ms: number): string {
    const since = this.clock() - ms
    return this.spoken.filter(({ to }) => to === null || to >= since).map(({ text }) => text).join(' ')
  }

  private prepareNext(): void {
    const next = this.queue[0]
    if (next && !next.prepared) next.prepared = (this.service ?? this.browser).prepare(next.text, next.language, this.stopping.signal)
  }

  private async run(): Promise<void> {
    this.isRunning = true
    this.events.onSpeaking(true)
    for (let next = this.queue[0]; next; next = this.queue[0]) {
      this.prepareNext()
      this.queue.shift()
      // The one after it, once this one is on its way
      const isOn = await this.read(next, this.stopping.signal)
      if (!isOn) this.queue = []
    }
    this.isRunning = false
    this.now = null
    this.events.onSpeaking(false)
  }

  /** False when nothing more can be read. */
  private async read(sentence: Waiting, signal: AbortSignal): Promise<boolean> {
    const mark = { text: sentence.text, from: 0, to: null as number | null }
    const start = (mouth: Mouth) => () => {
      this.now = mouth
      if (signal.aborted) return
      mark.from = this.clock()
      if (!this.spoken.includes(mark)) this.spoken = [...this.spoken.slice(-20), mark]
      this.prepareNext()
      sentence.onStart?.()
    }
    try {
      if (this.service) {
        try {
          await sentence.prepared!.play(start(this.service))
          this.failures = 0
          return true
        } catch (error) {
          if (signal.aborted) return true
          const code = error instanceof NoSound ? error.why.code : 'failed'
          if (code === 'limit' || code === 'elsewhere') {
            this.events.onOver(code)
            return false
          }
          this.failures += 1
          if (LASTING.has(code) || this.failures >= FAILURES) this.service = null
          // What was fetched from it ahead is read by the browser too
          if (!this.service) for (const one of this.queue) one.prepared = null
          // What was heard of it already is not said twice
          if (this.spoken.includes(mark)) return true
        }
      }
      try {
        await this.browser.prepare(sentence.text, sentence.language, signal).play(start(this.browser))
      } catch {
        if (signal.aborted) return true
        this.events.onMute()
        // It stands on the page: whoever asked for a word of it goes on as if it was read
        sentence.onStart?.()
      }
      return true
    } finally {
      mark.to = this.clock()
    }
  }
}
