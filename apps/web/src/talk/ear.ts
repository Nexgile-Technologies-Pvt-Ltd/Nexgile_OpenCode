/**
 * The ear of a talk with the agent (EVR-4, docs/cloud/talk-with-the-agent.md): what the microphone hears becomes turns, each with its text.
 *
 * - The sound is cut at pauses, as a dictation cuts it. The text of what was said so far is asked for at each breath, so that it is there when the pause is long
 *   enough to be the end: how long that is depends on how the sentence ends (`isTurnOver`).
 * - Where it is never quiet, somebody has finished when their words have not changed for a while; and the page can send what was said (`sendNow`).
 * - What comes back from the loudspeaker is told apart by its words (`isOwnVoice`), and a noise without words is no turn.
 * - When the text does not come, the sound is kept and asked for again. Nothing of it is kept after that.
 *
 * It knows nothing of a page and has no clock of its own: time is the length of the sound.
 */
import { joinSpoken, type DictationLanguage, type DictationLanguageChoice } from '@nexgile/shared/dictation'
import { isTurnOver, plainWords } from '@nexgile/shared/talk'
import { PIECE_RULES, PieceCutter } from '@/dictation/pieces'
import { SPEECH_RATE } from '@/dictation/resample'
import { TRY_AGAIN_MS, type Heard, type SpeechEngine } from '@/dictation/session'

export const EAR_RULES = {
  /** So long without a breath: then the words in between are asked for, later each time because each request costs. */
  betweenSeconds: 3,
  /** The same while the voice of the answer speaks: only words say whether somebody interrupts it. */
  interruptSeconds: 1,
  /** So long without a breath: it is loud here, and the page offers a button. */
  loudSeconds: 8,
  /** It is loud, and the words were the same for so long: that was all. */
  sameSeconds: 2.5,
  /** What is no longer than this is an answer, when something is asked. */
  answerSeconds: 3,
  /** Somebody has finished, and after so long there is still no text: the page says that it works on it. */
  waitsSeconds: 1.5,
} as const

export interface Said {
  text: string
  language: DictationLanguage | null
}
export type NotHeard = Extract<Heard, { ok: false }>

export interface EarEvents {
  /** Somebody seems to speak, or it was only a noise. */
  onVoice: (isVoice: boolean) => void
  /** What is known of the turn so far; empty again when it was nothing. */
  onWords: (text: string) => void
  onTurn: (said: Said) => void
  /** It is never quiet here. */
  onLoud: (isLoud: boolean) => void
  /** What was said has no text yet, for longer than usual. */
  onWaiting: (isWaiting: boolean) => void
  /** What was said has no text, also after it was asked for again. It is kept for `tryAgain`. */
  onFailed: (why: NotHeard) => void
  /** Whether this is the voice of the answer, back out of the loudspeaker. Somebody began to say it `began` seconds ago. */
  isOwnVoice: (text: string, began: number) => boolean
  /** Something is asked in this language and waits for an answer. Of a word or two alone a model cannot tell in which language they are: "Ja, bitte" becomes a name. */
  askedIn: () => DictationLanguage | null
}

export interface EarDeps extends EarEvents {
  engine: SpeechEngine
  language: DictationLanguageChoice
  /** The voice of the answer speaks. */
  isSpeaking: () => boolean
  wait?: (ms: number) => Promise<void>
}

const PASSING: ReadonlySet<NotHeard['code']> = new Set(['network', 'request_failed', 'busy'])

/** A piece of the running turn. */
interface Part {
  number: number
  samples: Float32Array
  /** Where its speech ends in the whole recording; the same for a text means that the text is all of it. */
  speechEnd: number
  isWhole: boolean
  /** Where in the sound it was first heard. */
  began: number
  text: string | null
  textEnd: number
  /** Since where the words are the same. */
  sameFrom: number
  /** A request for speech until here is on its way, or ended without a text. */
  askedEnd: number
  hasFailed: boolean
}

export class Ear {
  private cutter = new PieceCutter()
  private parts: Part[] = []
  private asking = new Set<{ part: Part; isWhole: boolean; end: number; stop: AbortController }>()
  /** Counts the turns: an answer for one that is over is thrown away. */
  private epoch = 0
  private language: DictationLanguage | null = null
  /** All that was heard, in samples: the clock. */
  private clock = 0
  private isVoice = false
  private isLoud = false
  private isDeaf = false
  private isForced = false
  private isWaiting = false
  private nextBetween: number = EAR_RULES.betweenSeconds
  private readonly wait: (ms: number) => Promise<void>

  constructor(private readonly deps: EarDeps) {
    this.wait = deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  /** What is known of the running turn. */
  get words(): string {
    return this.parts.reduce((text, part) => (part.text ? joinSpoken(text, part.text) : text), '')
  }

  /** Something was said that has no text yet, or that has one and is not over. */
  get isListeningTo(): boolean {
    return this.parts.length > 0
  }

  push(samples: Float32Array): void {
    if (this.isDeaf) return
    this.clock += samples.length
    for (const { number, samples: whole, speechEnd } of this.cutter.push(samples)) this.take(number, whole, speechEnd, true)
    const running = this.cutter.running()
    if (running) {
      this.take(running.number, running.samples, running.speechEnd, false)
      this.hearLoud(running.isPausing ? 0 : running.samples.length / SPEECH_RATE)
      // Where it is loud, only words say that somebody speaks
      if (!this.isLoud) this.setVoice(true)
    } else if (this.cutter.quietSeconds >= 1) {
      this.hearLoud(0)
    }
    this.pump()
    this.look()
    this.sayWaiting()
  }

  /** The microphone is off: what was not a whole turn yet is dropped. */
  setDeaf(isDeaf: boolean): void {
    if (this.isDeaf === isDeaf) return
    this.isDeaf = isDeaf
    this.forget()
    this.cutter = new PieceCutter()
  }

  /** The person says that this was all. */
  sendNow(): void {
    if (this.parts.length === 0) return
    this.isForced = true
    const last = this.cutter.end()
    if (last) this.take(last.number, last.samples, last.speechEnd, true)
    this.parts = this.parts.filter((part) => part.isWhole || part.text)
    for (const part of this.parts) part.isWhole = true
    this.pump()
    this.look()
  }

  tryAgain(): void {
    for (const part of this.parts) part.hasFailed = false
    this.pump()
    this.look()
  }

  /** What was said so far is not wanted. */
  drop(): void {
    this.cutter.end()
    this.forget()
  }

  close(): void {
    this.isDeaf = true
    this.forget()
  }

  private take(number: number, samples: Float32Array, speechEnd: number, isWhole: boolean): void {
    const known = this.parts.find((part) => part.number === number)
    if (known) Object.assign(known, { samples, speechEnd, isWhole })
    else this.parts.push({ number, samples, speechEnd, isWhole, began: this.clock - PIECE_RULES.leastSpeechSeconds * SPEECH_RATE, text: null, textEnd: -1, sameFrom: speechEnd, askedEnd: -1, hasFailed: false })
  }

  private hearLoud(seconds: number): void {
    const isLoud = seconds >= EAR_RULES.loudSeconds || (this.isLoud && seconds > 0)
    if (isLoud === this.isLoud) return
    this.isLoud = isLoud
    this.deps.onLoud(isLoud)
  }

  private sayWaiting(): void {
    const last = this.parts.at(-1)
    const isWaiting = last !== undefined && last.textEnd !== last.speechEnd && !last.hasFailed && this.cutter.quietSeconds >= EAR_RULES.waitsSeconds
    if (isWaiting === this.isWaiting) return
    this.isWaiting = isWaiting
    this.deps.onWaiting(isWaiting)
  }

  private setVoice(isVoice: boolean): void {
    if (isVoice === this.isVoice) return
    this.isVoice = isVoice
    this.deps.onVoice(isVoice)
  }

  /** Asks for the texts that are due: first those of whole pieces, then that of the running one. */
  private pump(): void {
    for (const part of this.parts) if (part.isWhole && part.textEnd !== part.speechEnd && !part.hasFailed && !this.isAsked(part)) this.ask(part)
    const last = this.parts.at(-1)
    if (!last || last.isWhole || last.textEnd === last.speechEnd || this.isAsked(last)) return
    const isPausing = this.cutter.quietSeconds >= PIECE_RULES.breathSeconds
    const more = (last.speechEnd - Math.max(last.askedEnd, last.textEnd, last.speechEnd - last.samples.length)) / SPEECH_RATE
    if (isPausing) {
      // What was asked for in between is of no use any more
      if (this.deps.engine.isMetered) for (const one of this.asking) if (one.part === last && !one.isWhole) this.give(one)
      if (!last.hasFailed) this.ask(last)
    } else if (more >= (this.deps.isSpeaking() && last.text === null ? EAR_RULES.interruptSeconds : this.nextBetween)) {
      if (last.text !== null && !this.isLoud) this.nextBetween = Math.min(this.nextBetween * 2, 2 * EAR_RULES.betweenSeconds)
      this.ask(last)
    }
  }

  private isAsked(part: Part): boolean {
    return [...this.asking].some((one) => one.part === part && one.end === part.speechEnd)
  }

  private give(one: { stop: AbortController }): void {
    one.stop.abort()
    this.asking.delete(one as never)
  }

  private ask(part: Part): void {
    if (this.asking.size >= this.deps.engine.atOnce) return
    const { epoch } = this
    const one = { part, isWhole: part.isWhole, end: part.speechEnd, stop: new AbortController() }
    part.askedEnd = part.speechEnd
    this.asking.add(one)
    void this.hear(part, part.samples, one.stop.signal).then((heard) => {
      this.asking.delete(one)
      if (epoch !== this.epoch || one.stop.signal.aborted) return
      if (heard.ok) this.know(part, one.end, heard.text.trim(), heard.language)
      else {
        part.hasFailed = true
        this.deps.onFailed(heard)
      }
      this.pump()
      this.look()
    })
  }

  private async hear(part: Part, samples: Float32Array, signal: AbortSignal): Promise<Heard> {
    const before = this.parts.filter(({ number }) => number < part.number).reduce((text, { text: own }) => joinSpoken(text, own ?? ''), '')
    const isAnswer = this.deps.language === 'auto' && samples.length <= EAR_RULES.answerSeconds * SPEECH_RATE
    const language = (isAnswer && this.deps.askedIn()) || this.deps.language
    for (const ms of [...TRY_AGAIN_MS, null]) {
      const heard = await this.deps.engine.hear({ samples, language, before: before.slice(-200), signal }).catch((error: unknown): Heard => ({ ok: false, code: 'network', message: String(error) }))
      if (heard.ok || signal.aborted || ms === null || !PASSING.has(heard.code)) return heard
      await this.wait(ms)
      if (signal.aborted) return heard
    }
    throw new Error('not reached')
  }

  private know(part: Part, end: number, heard: string, language: DictationLanguage | null): void {
    // An answer that comes late for a piece that is known already
    if (end < part.textEnd) return
    const text = heard && this.deps.isOwnVoice(heard, (this.clock - part.began) / SPEECH_RATE) ? '' : heard
    if (!text || plainWords(text) !== plainWords(part.text ?? '')) part.sameFrom = end
    part.text = text
    part.textEnd = end
    if (text && language) this.language = language
    this.deps.onWords(this.words)
  }

  /** Whether the turn is over, or was nothing. */
  private look(): void {
    if (this.parts.length === 0) return
    const last = this.parts.at(-1)!
    const isKnown = this.parts.every((part) => part.text !== null && (part.textEnd === part.speechEnd || (!part.isWhole && this.isLoud)))
    if (!isKnown) return
    const text = this.words
    const quiet = this.cutter.quietSeconds
    if (!text) {
      if (last.isWhole || this.isForced) this.forget()
      return
    }
    const isSame = this.isLoud && (last.textEnd - last.sameFrom) / SPEECH_RATE >= EAR_RULES.sameSeconds
    if (!this.isForced && !isSame && (last.textEnd !== last.speechEnd || !isTurnOver(text, quiet))) return
    // The rest of the pause belongs to nobody
    this.cutter.end()
    const said = { text, language: this.language }
    this.forget()
    this.deps.onTurn(said)
  }

  private forget(): void {
    this.epoch += 1
    for (const one of this.asking) this.give(one)
    const hadWords = this.words !== ''
    this.parts = []
    this.isForced = false
    this.nextBetween = EAR_RULES.betweenSeconds
    this.setVoice(false)
    this.sayWaiting()
    if (hadWords) this.deps.onWords('')
  }
}
