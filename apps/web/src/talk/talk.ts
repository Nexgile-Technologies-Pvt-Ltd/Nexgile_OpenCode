/**
 * A talk with the agent, from the first press until its end (EVR-4, docs/cloud/talk-with-the-agent.md). It knows no page and no browser: it gets an ear, a voice, the
 * platform and the words, and says what is to be seen. So every way through it is tried in tests.
 *
 * - One thing at a time: it listens, thinks or speaks. Whoever speaks while it does one of the other two interrupts it.
 * - An answer only proposes. What it proposes is read to the person in fixed words, and done after a clear yes to them, or after a tap where a yes is not enough.
 * - It goes on alone for a while only: who is silent is asked once, and then it ends.
 */
import { TALK_LIMITS, type TalkAbout, type TalkCall, type TalkDoBody, type TalkDone, type TalkLine, type TalkProposal, type TalkShown, type TalkStep, type TalkTurnBody, type CoworkRulesLine } from '@nexgile/platform-client'
import type { AnswerRefusal } from '@nexgile/shared/all-work/cloud'
import type { BudgetEndNotice } from '@nexgile/shared/budgets'
import { dictationLanguage, joinSpoken, type DictationLanguage } from '@nexgile/shared/dictation'
import { isEcho, partsOf, plainWords, Speaker, spokenLine, yesOrNo, type SpokenNames } from '@nexgile/shared/talk'
import type { Capture } from '@/dictation/microphone'
import type { MicrophoneProblem } from '@/dictation/microphone'
import type { EarEvents, NotHeard, Said } from './ear'
import { readLines } from './lines'
import type { Sentence, VoiceEvents } from './voice'

export const TALK_RULES = {
  beatMs: 15_000,
  /** Somebody was asked for a yes and says nothing: asked once more. */
  againMs: 8_000,
  /** Nobody says anything: "are you still there?", and then the end. */
  quietMs: 60_000,
  endMs: 120_000,
  /** Silenced, or held by a call: the end. */
  awayMs: 10 * 60_000,
  /** Quieter while somebody may have begun to speak; without a word by then it was a noise. */
  softMs: 1_500,
  /** A voice out of the loudspeaker arrives a moment later. */
  echoMs: 300,
  /** Said when so much is left of the day. */
  nearlySeconds: 60,
  /** "Yes" and "yes, do it" after one another are one yes. */
  sameYesMs: 4_000,
  /** How often an unclear answer is asked back. */
  again: 2,
} as const

export type Phase = 'ready' | 'starting' | 'listening' | 'thinking' | 'speaking' | 'held' | 'ended'
/** `bye`: said, or pressed. `quiet`: nobody was there. `microphone`: there is none. `failed`: the platform said no. */
export type TalkEnd = { why: 'bye' | 'quiet' | 'limit' | 'elsewhere' | 'access' } | { why: 'microphone'; problem: MicrophoneProblem | 'gone' } | { why: 'failed' }

export type Problem =
  | { kind: 'heard'; code: NotHeard['code']; end?: BudgetEndNotice }
  | { kind: 'answer'; code: string; end?: BudgetEndNotice }
  | { kind: 'refused'; rules: readonly string[]; contact: string | null; isUnchecked: boolean }

export interface DeedEntry {
  kind: 'deed'
  id: string
  proposal: TalkProposal
  /** What the person is asked. */
  words: string
  needsTap: boolean
  /** `waits`: another one is asked before it. `open`: now the person can say yes. */
  state: 'waits' | 'open' | 'doing' | 'done' | 'left' | 'failed'
  /** What became of it. */
  outcome: string | null
  thread: TalkDone['thread']
}
export interface AgentEntry {
  kind: 'agent'
  id: string
  text: string
  steps: readonly TalkStep[]
  shown: readonly TalkShown[]
  isOpen: boolean
  wasCut: boolean
}
export type Entry =
  | { kind: 'you'; id: string; text: string; /** It may still change. */ isOpen: boolean }
  | AgentEntry
  | DeedEntry
  /** Said by the talk itself. `isAnswer`: what became of a spoken yes or no, so that it stands below it. */
  | { kind: 'note'; id: string; text: string; isAnswer?: boolean }

export type RuleAsk = Extract<CoworkRulesLine, { ruled: 'asks' }>
export interface TalkState {
  phase: Phase
  isSilenced: boolean
  /** It is never quiet here. */
  isLoud: boolean
  /** Something was said, and its text takes longer than usual. */
  isHearing: boolean
  /** Nothing can be read aloud here. */
  isMute: boolean
  entries: readonly Entry[]
  problem: Problem | null
  /** A rule asks before the message goes to a model. */
  asks: RuleAsk | null
  seconds: number
  secondsLeft: number | null
  end: TalkEnd | null
}

/** A question and its answer, as the chats in the browser keep them. */
export interface TalkTurn {
  question: string
  answer: string
}

type Words = (key: string, values?: Record<string, string>) => string
export interface EarLike {
  push(samples: Float32Array): void
  setDeaf(isDeaf: boolean): void
  sendNow(): void
  tryAgain(): void
  drop(): void
  close(): void
}
export interface VoiceLike {
  readonly isSpeaking: boolean
  say(sentence: Sentence): void
  stop(): string[]
  soften(isSoft: boolean): void
  recent(ms: number): string
}

export interface TalkDeps {
  api: {
    begin(id: string): Promise<TalkCall>
    beat(id: string, isOver: boolean): Promise<TalkCall>
    turn(id: string, body: TalkTurnBody, signal: AbortSignal): Promise<Response>
    do(id: string, body: TalkDoBody): Promise<TalkDone>
  }
  /** Opens the microphone; it throws a `MicrophoneProblem`. */
  listen: (events: { onSamples: (samples: Float32Array) => void; onGone: () => void; onMuted: (isMuted: boolean) => void }, isUsual: boolean, signal: AbortSignal) => Promise<Capture>
  microphoneProblem: (error: unknown) => MicrophoneProblem
  ear: (events: EarEvents & { isSpeaking: () => boolean }) => Promise<EarLike>
  voice: (events: VoiceEvents) => VoiceLike
  /** The fixed sentences in this language, or in that of the app where it does not speak it. */
  words: (language: string) => Words
  /** Gets them ready. */
  learn: (language: string) => void
  /** Of the app. */
  language: string
  refusalOf: (error: unknown) => AnswerRefusal
  /** `needs_tap`. */
  isTapNeeded: (error: unknown) => boolean
  keep: (turns: readonly TalkTurn[], id: string) => void
  /** The screen stays on. */
  stayAwake: (isOn: boolean) => void
  about?: TalkAbout
  now?: () => number
}

const MOST_HISTORY = 60_000
const isShort = (text: string): boolean => {
  const words = plainWords(text)
  return /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/u.test(words) ? words.length <= 6 : words.split(' ').length <= 3
}
const TALKING: ReadonlySet<Phase> = new Set(['listening', 'thinking', 'speaking'])

/** The words with a full stop, where they end without one: "Shall I?" follows them, on the page and in the voice. */
const withItsEnd = (words: string): string => words.trimEnd().replace(/[\p{L}\p{M}\p{N})]$/u, (last) => `${last}${/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(last) ? '。' : '.'}`)

export class Talk {
  readonly id = crypto.randomUUID()
  private state: TalkState = { phase: 'ready', isSilenced: false, isLoud: false, isHearing: false, isMute: false, entries: [], problem: null, asks: null, seconds: 0, secondsLeft: null, end: null }
  private readonly listeners = new Set<() => void>()
  private readonly voice: VoiceLike
  private ear: EarLike | null = null
  private capture: Capture | null = null
  private readonly over = new AbortController()
  private readonly now: () => number
  private language: string
  private turn: AbortController | null = null
  private rules: Pick<NonNullable<TalkTurnBody['rules']>, 'key' | 'through'> | null = null
  /** The message that had no answer yet. */
  private asked: string | null = null
  /** The sentence that ends in "Shall I?" was read until there: only now a yes is one. */
  private isAskHeard = false
  private asksAgain = 0
  /** The answer that is read right now. */
  private readId: string | null = null
  private wasAskedAgain = false
  private doing: Promise<void> = Promise.resolve()
  private lastDeedAt = -Infinity
  private beganAt = 0
  private beatAt = 0
  private quietSince = 0
  private awaySince: number | null = null
  private wasAskedIfThere = false
  private softSince: number | null = null
  private wasWarned = false
  private endsAfter: TalkEnd | null = null
  private isHidden = false
  private isMuted = false
  private count = 0

  constructor(private readonly deps: TalkDeps) {
    this.now = deps.now ?? (() => performance.now())
    this.language = deps.language
    this.voice = deps.voice({
      onSpeaking: (isSpeaking) => this.spoke(isSpeaking),
      onOver: (code) => this.end({ why: code }),
      onMute: () => this.set({ isMute: true }),
    })
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  readonly snapshot = (): TalkState => this.state

  // ── what the person presses ──────────────────────────────────────────────

  async start(): Promise<void> {
    if (this.state.phase !== 'ready') return
    this.set({ phase: 'starting' })
    this.deps.stayAwake(true)
    this.deps.learn(this.language)
    const begun = this.deps.api.begin(this.id)
    begun.catch(() => {})
    try {
      this.ear = await this.deps.ear({
        onVoice: (isVoice) => this.maySpeak(isVoice), onWords: (text) => this.heard(text), onTurn: (said) => void this.said(said), onLoud: (isLoud) => this.set({ isLoud }), onWaiting: (isHearing) => this.set({ isHearing }),
        onFailed: (why) => this.fail({ kind: 'heard', code: why.code, ...(why.end && { end: why.end }) }), isOwnVoice: (text, began) => this.isOwnVoice(text, began),
        askedIn: () => (this.openDeed() ? dictationLanguage(this.language) : null), isSpeaking: () => this.voice.isSpeaking,
      })
      if (!(await this.openMicrophone(false))) return
    } catch (error) {
      if (!this.over.signal.aborted) this.end({ why: 'microphone', problem: this.deps.microphoneProblem(error) })
      return
    }
    try {
      const call = await begun
      if (this.over.signal.aborted) return
      if (call.state !== 'on') return this.end({ why: call.state })
      this.beganAt = this.beatAt = this.quietSince = this.now()
      this.set({ phase: 'listening', secondsLeft: call.secondsLeft })
    } catch (error) {
      this.end(this.deps.refusalOf(error) === 'right' ? { why: 'access' } : { why: 'failed' })
    }
  }

  /** The microphone off, or on again. What is being read is read. */
  silence(isSilenced: boolean): void {
    if (this.state.phase === 'ended' || isSilenced === this.state.isSilenced) return
    this.awaySince = isSilenced ? this.now() : null
    this.ear?.setDeaf(isSilenced || this.state.phase === 'held')
    this.dropOpenWords()
    this.restQuiet()
    this.set({ isSilenced, isLoud: false })
  }

  /** What was said is all. */
  sendNow(): void {
    this.ear?.sendNow()
  }

  /** The answer is not read to its end. */
  interrupt(): void {
    if (this.state.phase === 'speaking') this.cut()
  }

  /** The button of what a yes is asked for. */
  tap(id: string, isYes: boolean): void {
    const deed = this.deed(id)
    if (!deed || (deed.state !== 'open' && deed.state !== 'waits' && deed.state !== 'failed')) return
    this.voice.stop()
    if (isYes) void this.carryOut(deed, 'tap')
    else this.leave(deed, 'tap')
  }

  tryAgain(): void {
    const { problem } = this.state
    if (!problem) return
    this.set({ problem: null })
    if (problem.kind === 'heard') this.ear?.tryAgain()
    else if (this.asked !== null) void this.answer(this.asked, true)
  }

  /** What was said goes to the model as it is, or with signs in the place of what the rule found. */
  answerRule(goesOn: boolean): void {
    const { asks } = this.state
    if (!asks || this.asked === null) return
    this.set({ asks: null })
    void this.answer(this.asked, true, { of: asks.of, goesOn, asked: asks.asked }, asks.key)
  }
  letRuleGo(): void {
    this.asked = null
    this.set({ asks: null })
    this.restQuiet()
  }

  finish(): void {
    this.end({ why: 'bye' })
  }

  // ── what happens around it ───────────────────────────────────────────────

  /** The page is not seen: on a phone the screen went dark, or another app is in front. */
  hide(isHidden: boolean): void {
    this.isHidden = isHidden
    this.hold()
  }

  /** A few times a second. */
  tick(): void {
    const { phase, isSilenced } = this.state
    if (phase === 'ended' || phase === 'ready' || phase === 'starting') return
    const now = this.now()
    if (phase === 'held' || isSilenced) {
      if (this.awaySince !== null && now - this.awaySince >= TALK_RULES.awayMs) return this.end({ why: 'quiet' })
      if (phase === 'held') return
    }
    this.set({ seconds: Math.floor((now - this.beganAt) / 1000) })
    if (now - this.beatAt >= TALK_RULES.beatMs) void this.beat()
    if (this.softSince !== null && now - this.softSince >= TALK_RULES.softMs) this.harden()
    if (phase !== 'listening' || isSilenced || this.state.asks) return
    const quiet = now - this.quietSince
    if (quiet >= TALK_RULES.endMs) return this.end({ why: 'quiet' })
    const open = this.openDeed()
    if (open && !open.needsTap && !this.wasAskedAgain && quiet >= TALK_RULES.againMs) {
      this.wasAskedAgain = true
      const since = this.quietSince
      this.say(this.words('talk.say.shall'), () => { this.isAskHeard = true })
      this.quietSince = since
    } else if (!this.wasAskedIfThere && quiet >= TALK_RULES.quietMs) {
      this.wasAskedIfThere = true
      this.say(this.words('talk.say.there'))
    }
  }

  // ── the microphone ───────────────────────────────────────────────────────

  /** `isUsual`: the chosen one was pulled out. */
  private async openMicrophone(isUsual: boolean): Promise<boolean> {
    const capture = await this.deps.listen({
      onSamples: (samples) => { if (TALKING.has(this.state.phase)) this.ear?.push(samples) },
      onGone: () => void this.gone(isUsual),
      onMuted: (isMuted) => {
        this.isMuted = isMuted
        this.hold()
      },
    }, isUsual, this.over.signal)
    if (this.over.signal.aborted) {
      capture.stop()
      return false
    }
    this.capture = capture
    return true
  }

  private async gone(wasUsual: boolean): Promise<void> {
    if (this.over.signal.aborted) return
    if (wasUsual) return this.end({ why: 'microphone', problem: 'gone' })
    try {
      if (!(await this.openMicrophone(true))) return
      const text = this.words('talk.say.headset')
      this.add({ kind: 'note', id: this.next(), text })
      this.say(text)
    } catch {
      if (!this.over.signal.aborted) this.end({ why: 'microphone', problem: 'gone' })
    }
  }

  private hold(): void {
    const isAway = this.isHidden || this.isMuted
    const { phase } = this.state
    if (isAway && TALKING.has(phase)) {
      this.voice.stop()
      this.turn?.abort()
      this.closeAnswer(true)
      this.ear?.setDeaf(true)
      this.dropOpenWords()
      this.awaySince = this.now()
      this.set({ phase: 'held' })
    } else if (!isAway && phase === 'held') {
      this.ear?.setDeaf(this.state.isSilenced)
      if (!this.state.isSilenced) this.awaySince = null
      this.beatAt = this.now()
      this.restQuiet()
      this.set({ phase: 'listening' })
      void this.beat()
      // The answer that was on its way is asked for once more; what a yes is asked for too
      if (this.asked !== null && !this.state.problem && !this.state.asks) void this.answer(this.asked, true)
      else this.askOpen()
    }
  }

  // ── what is heard ────────────────────────────────────────────────────────

  /** `began`: so many seconds ago somebody began to say it. */
  private isOwnVoice(text: string, began: number): boolean {
    return isEcho(text, this.voice.recent(began * 1000 + TALK_RULES.echoMs))
  }

  private maySpeak(isVoice: boolean): void {
    if (isVoice && this.voice.isSpeaking && this.softSince === null) {
      this.softSince = this.now()
      this.voice.soften(true)
    } else if (!isVoice) this.harden()
  }
  private harden(): void {
    if (this.softSince === null) return
    this.softSince = null
    this.voice.soften(false)
  }

  /** Words, while somebody still speaks. */
  private heard(text: string): void {
    if (!text) return this.dropOpenWords()
    this.restQuiet()
    // Where it is loud a single word may be the radio
    if (this.state.isLoud && this.state.phase !== 'listening' && plainWords(text).split(' ').length < 2) return
    if (this.state.phase === 'speaking') this.cut()
    const open = this.state.entries.findLast((entry) => entry.kind === 'you' && entry.isOpen)
    if (open) this.change(open.id, { text })
    else this.add({ kind: 'you', id: this.next(), text, isOpen: true })
  }

  private dropOpenWords(): void {
    if (this.state.entries.some((entry) => entry.kind === 'you' && entry.isOpen)) this.set({ entries: this.state.entries.filter((entry) => entry.kind !== 'you' || !entry.isOpen) })
  }

  /** Somebody speaks while it does. */
  private cut(): void {
    this.softSince = null
    this.endsAfter = null
    this.voice.stop()
    if (this.turn) this.turn.abort()
    this.closeAnswer(true)
    this.restQuiet()
    this.set({ phase: 'listening' })
  }

  private async said({ text, language }: Said): Promise<void> {
    await this.doing
    if (!TALKING.has(this.state.phase)) return
    this.dropOpenWords()
    this.restQuiet()
    if (language) this.speaks(language)
    const open = this.openDeed()
    const word = yesOrNo(text, [language, this.language, this.deps.language])
    if (open) {
      this.add({ kind: 'you', id: this.next(), text, isOpen: false })
      if (word === 'yes' && this.isAskHeard && !open.needsTap) return void this.carryOut(open, 'voice')
      if (word === 'no') return this.leave(open, 'voice')
      if (word === 'yes' || (isShort(text) && !/[?？]/.test(text) && this.asksAgain < TALK_RULES.again)) {
        this.asksAgain += 1
        return this.askOpen(word !== 'yes')
      }
      // They want something else: the model hears it, and proposes anew
      this.leave(open, 'silent')
      return this.answer(text, true)
    }
    if (word !== 'unclear' && this.now() - this.lastDeedAt < TALK_RULES.sameYesMs) return
    // They went on before there was an answer: both halves are one message
    if (this.turn && this.asked !== null && !this.hasBegun()) {
      const before = this.state.entries.findLast((entry) => entry.kind === 'you')!
      const both = joinSpoken(this.asked, text)
      this.turn.abort()
      this.set({ entries: this.state.entries.filter((entry) => entry.kind !== 'agent' || !entry.isOpen) })
      this.change(before.id, { text: both })
      return this.answer(both, true)
    }
    return this.answer(text)
  }

  /** From the first sentence on the talk is in the language that somebody speaks. */
  private speaks(language: DictationLanguage): void {
    if (language === this.language) return
    this.language = language
    this.deps.learn(language)
  }

  private hasBegun(): boolean {
    return this.state.entries.some((entry) => entry.kind === 'agent' && entry.isOpen && entry.text !== '')
  }

  // ── answers ──────────────────────────────────────────────────────────────

  /** `isThere`: the message stands on the page already. */
  private async answer(message: string, isThere = false, said?: NonNullable<TalkTurnBody['rules']>['said'], key?: string): Promise<void> {
    this.turn?.abort()
    this.voice.stop()
    const turn = new AbortController()
    this.turn = turn
    const turns = this.history(isThere)
    this.asked = message
    if (!isThere) this.add({ kind: 'you', id: this.next(), text: message, isOpen: false })
    const id = this.next()
    this.add({ kind: 'agent', id, text: '', steps: [], shown: [], isOpen: true, wasCut: false })
    this.set({ phase: 'thinking', problem: null, asks: null })
    const { language } = this
    const words = this.words
    const names: SpokenNames = { code: words('talk.names.code'), codeBlock: words('talk.names.codeBlock'), table: words('talk.names.table'), address: words('talk.names.address'), picture: words('talk.names.picture') }
    const speaker = new Speaker(names)
    const proposals: TalkProposal[] = []
    let isBye = false
    let isDone = false
    const isMine = () => this.turn === turn && !turn.signal.aborted
    const entry = () => this.state.entries.find((one): one is AgentEntry => one.id === id)!
    try {
      const rules = key ? { key, through: this.rules?.through ?? [], ...(said && { said }) } : this.rules
      const response = await this.deps.api.turn(this.id, {
        message, turns, language, ...(this.deps.about && { about: this.deps.about }), ...(rules && { rules }),
      }, turn.signal)
      for await (const line of readLines<TalkLine | CoworkRulesLine>(response)) {
        if (!isMine()) return
        if ('ruled' in line) {
          if (line.ruled === 'asks') {
            this.turn = null
            this.removeAnswer(id)
            this.set({ asks: line, phase: 'listening' })
            return this.say(words('talk.say.rule'))
          }
          if (line.ruled === 'refused') return this.fail({ kind: 'refused', rules: line.rules, contact: line.contact ?? null, isUnchecked: line.isUnchecked === true || line.rules.length === 0 }, id)
          this.rules = { key: line.key, through: [...(this.rules?.through ?? []), ...line.through].slice(-500) }
          this.keepInstead(line.message)
        } else if ('error' in line) {
          if (line.error === 'limit' || line.error === 'elsewhere' || line.error === 'access') return this.end({ why: line.error })
          return this.fail({ kind: 'answer', code: line.error, ...(line.end && { end: { ...line.end, group: line.end.group?.name } }) }, id)
        } else if ('text' in line) {
          this.change(id, { text: entry().text + line.text })
          for (const sentence of speaker.push(line.text)) this.voice.say({ text: sentence, language, onStart: () => { this.readId = id } })
        } else if ('step' in line) this.change(id, { steps: [...entry().steps.filter((step) => step !== line.step), line.step] })
        else if ('show' in line) this.change(id, { shown: [...entry().shown.filter((one) => one.id !== line.show.id), line.show].slice(-5) })
        else if ('proposal' in line) proposals.push(line.proposal)
        else if ('bye' in line) isBye = true
        else if ('done' in line) isDone = true
      }
      if (!isMine()) return
      if (!isDone) return this.fail({ kind: 'answer', code: 'line' }, id)
    } catch (error) {
      if (!isMine()) return
      const refusal = this.deps.refusalOf(error)
      if (refusal === 'right' || refusal === 'gone') return this.end({ why: 'access' })
      return this.fail({ kind: 'answer', code: refusal === 'signIn' ? 'signIn' : 'line' }, id)
    }
    this.turn = null
    this.asked = null
    for (const sentence of speaker.end()) this.voice.say({ text: sentence, language, onStart: () => { this.readId = id } })
    if (entry().text.trim() === '' && entry().shown.length === 0) this.removeAnswer(id)
    else this.change(id, { isOpen: false })
    for (const proposal of proposals) this.add(this.deedOf(proposal))
    this.keep()
    if (isBye && proposals.length === 0) this.endsAfter = { why: 'bye' }
    this.askNext()
    if (!this.voice.isSpeaking) this.rest()
  }

  private closeAnswer(wasCut: boolean): void {
    for (const entry of this.state.entries) {
      if (entry.kind !== 'agent') continue
      if (entry.isOpen && entry.text === '') this.removeAnswer(entry.id)
      else if (entry.isOpen || entry.id === this.readId) this.change(entry.id, { isOpen: false, wasCut })
    }
    this.readId = null
    if (this.turn && this.hasText()) {
      // What was begun to be said is an answer
      this.asked = null
      this.turn = null
      this.keep()
    }
  }
  private hasText(): boolean {
    const last = this.state.entries.at(-1)
    return last?.kind === 'agent' && last.text !== ''
  }
  private removeAnswer(id: string): void {
    this.set({ entries: this.state.entries.filter((entry) => entry.id !== id) })
  }

  /** What a rule put in the place of the message. */
  private keepInstead(message: string): void {
    const last = this.state.entries.findLast((entry) => entry.kind === 'you')
    if (last) this.change(last.id, { text: message })
  }

  private fail(problem: Problem, answer?: string): void {
    this.turn = null
    if (answer) {
      const entry = this.state.entries.find((one) => one.id === answer)
      if (entry?.kind === 'agent' && entry.text) this.change(answer, { isOpen: false, wasCut: true })
      else this.removeAnswer(answer)
    }
    // The same message would get the same answer
    if (problem.kind === 'refused' && !problem.isUnchecked) this.asked = null
    this.restQuiet()
    this.set({ problem, phase: this.voice.isSpeaking ? 'speaking' : 'listening' })
    this.say(this.words(problem.kind === 'heard' ? 'talk.say.notHeard' : problem.kind === 'refused' ? 'talk.say.refused' : 'talk.say.noAnswer'))
  }

  // ── what needs a yes ─────────────────────────────────────────────────────

  private deedOf(proposal: TalkProposal): DeedEntry {
    const { deed, title, asked } = proposal
    // What is allowed or refused stands exactly as it is: a full stop could be read as a part of the command.
    const text = deed.do === 'answer' ? ('text' in deed.answer ? withItsEnd(deed.answer.text) : asked ?? '') : withItsEnd(deed.do === 'tell' ? deed.text : deed.task)
    const key = deed.do === 'answer' ? ('text' in deed.answer ? 'answer' : deed.answer.isAllowed ? 'allow' : 'refuse') : deed.do
    return {
      kind: 'deed', id: crypto.randomUUID(), proposal, words: this.words(`talk.ask.${key}`, { title, text }), needsTap: proposal.needsTap, state: 'waits', outcome: null, thread: null,
    }
  }
  private deed(id: string): DeedEntry | undefined {
    return this.state.entries.find((entry): entry is DeedEntry => entry.kind === 'deed' && entry.id === id)
  }
  private openDeed(): DeedEntry | undefined {
    return this.state.entries.find((entry): entry is DeedEntry => entry.kind === 'deed' && entry.state === 'open')
  }

  private askNext(): void {
    if (this.openDeed()) return
    const next = this.state.entries.find((entry): entry is DeedEntry => entry.kind === 'deed' && entry.state === 'waits')
    if (!next) return
    this.change(next.id, { state: 'open' })
    this.asksAgain = 0
    this.askOpen()
  }

  /** `isShort`: what it is was said already. */
  private askOpen(isShort = false): void {
    const open = this.openDeed()
    if (!open) return
    this.isAskHeard = false
    this.wasAskedAgain = false
    if (isShort) this.say(this.words('talk.say.unclear'))
    else for (const line of open.words.split('\n')) this.say(spokenLine(line, { code: '', codeBlock: '', table: '', address: '', picture: '' }))
    if (open.needsTap) this.say(this.words('talk.say.tap'))
    else this.say(this.words('talk.say.shall'), () => { this.isAskHeard = true })
  }

  /** `silent`: they said something else, and hear the answer to that. */
  private leave(deed: DeedEntry, by: 'voice' | 'tap' | 'silent'): void {
    this.become(deed, { state: 'left' }, this.words('talk.say.left'), by === 'voice')
    this.lastDeedAt = this.now()
    this.keep()
    if (by === 'silent') return
    this.say(this.words('talk.say.left'))
    this.askNext()
  }

  private become(deed: DeedEntry, change: Partial<DeedEntry>, outcome: string, isBelow: boolean): void {
    this.change(deed.id, { ...change, outcome: isBelow ? null : outcome })
    if (isBelow) this.add({ kind: 'note', id: this.next(), text: outcome, isAnswer: true })
  }

  private carryOut(deed: DeedEntry, yes: TalkDoBody['yes']): Promise<void> {
    this.doing = (async () => {
      this.change(deed.id, { state: 'doing', outcome: null })
      const wasEnded = this.state.phase === 'ended'
      if (!wasEnded && this.state.phase !== 'held') this.set({ phase: 'thinking' })
      try {
        const { result, thread } = await this.deps.api.do(this.id, { id: deed.id, deed: deed.proposal.deed, yes })
        const isDone = result === 'taken'
        const key = isDone ? (deed.proposal.deed.do === 'start' ? 'started' : 'done') : result === 'over' ? 'over' : result === 'gone' ? 'gone' : 'notBegun'
        this.become(deed, { state: isDone ? 'done' : 'left', thread }, this.words(`talk.say.${key}`), yes === 'voice')
        this.say(this.words(`talk.say.${key}`))
      } catch (error) {
        if (yes === 'voice' && this.deps.isTapNeeded(error)) {
          this.change(deed.id, { state: 'open', needsTap: true })
          this.say(this.words('talk.say.tap'))
          return
        }
        this.change(deed.id, { state: 'failed', outcome: this.words(`allWork.refused.${this.deps.refusalOf(error)}`) })
        this.say(this.words('talk.say.notDone'))
      } finally {
        this.lastDeedAt = this.now()
        this.keep()
        if (this.state.phase === 'thinking' && !this.turn && !this.voice.isSpeaking) this.rest()
      }
      this.askNext()
    })()
    return this.doing
  }

  // ── the voice ────────────────────────────────────────────────────────────

  private get words(): Words {
    return this.deps.words(this.language)
  }

  private say(text: string, onStart?: () => void): void {
    if (!text.trim() || this.state.phase === 'held' || this.state.phase === 'ended') return void onStart?.()
    this.voice.say({
      text, language: this.language,
      onStart: () => {
        this.readId = null
        onStart?.()
      },
    })
  }

  private spoke(isSpeaking: boolean): void {
    if (!TALKING.has(this.state.phase)) return
    if (isSpeaking) return this.set({ phase: 'speaking' })
    this.softSince = null
    this.readId = null
    if (this.endsAfter) return this.end(this.endsAfter)
    this.restQuiet(false)
    if (this.state.phase === 'speaking') this.set({ phase: this.turn ? 'thinking' : 'listening' })
  }

  /** Nothing is read, asked or done. */
  private rest(): void {
    if (this.endsAfter) return this.end(this.endsAfter)
    this.restQuiet(false)
    if (this.state.phase === 'thinking') this.set({ phase: 'listening' })
  }

  /** The silence begins anew. `isPerson`: somebody was there. */
  private restQuiet(isPerson = true): void {
    if (isPerson) this.wasAskedIfThere = false
    // "Are you still there?" is no sign of somebody
    if (isPerson || !this.wasAskedIfThere) this.quietSince = this.now()
  }

  // ── its time ─────────────────────────────────────────────────────────────

  private async beat(): Promise<void> {
    this.beatAt = this.now()
    try {
      const { state, secondsLeft } = await this.deps.api.beat(this.id, false)
      if (this.over.signal.aborted) return
      if (state !== 'on') return this.end({ why: state })
      this.set({ secondsLeft })
      if (secondsLeft !== null && secondsLeft <= TALK_RULES.nearlySeconds && !this.wasWarned) {
        this.wasWarned = true
        const text = this.words('talk.say.nearly')
        this.add({ kind: 'note', id: this.next(), text })
        this.say(text)
      }
    } catch (error) {
      // A line that is gone for a while ends nothing
      if (!this.over.signal.aborted && this.deps.refusalOf(error) === 'right') this.end({ why: 'access' })
    }
  }

  private end(end: TalkEnd): void {
    if (this.over.signal.aborted) return
    const hadBegun = this.state.phase !== 'ready' && this.state.phase !== 'starting'
    this.turn?.abort()
    this.closeAnswer(true)
    this.over.abort()
    this.voice.stop()
    this.ear?.close()
    this.capture?.stop()
    this.dropOpenWords()
    this.set({ phase: 'ended', end, problem: null, asks: null })
    this.keep()
    this.deps.stayAwake(false)
    if (hadBegun && end.why !== 'elsewhere') this.deps.api.beat(this.id, true).catch(() => {})
  }

  // ── what stands on the page ──────────────────────────────────────────────

  private next(): string {
    this.count += 1
    return `${this.count}`
  }

  private add(entry: Entry): void {
    this.set({ entries: [...this.state.entries, entry] })
  }
  private change(id: string, change: Partial<AgentEntry> | Partial<DeedEntry> | { text: string }): void {
    this.set({ entries: this.state.entries.map((entry) => (entry.id === id ? { ...entry, ...change } as Entry : entry)) })
  }
  private set(change: Partial<TalkState>): void {
    const isSame = (Object.keys(change) as Array<keyof TalkState>).every((key) => this.state[key] === change[key])
    if (isSame) return
    this.state = { ...this.state, ...change }
    for (const listener of this.listeners) listener()
  }

  /** Each thing that was said with everything that came after it. */
  turns(): TalkTurn[] {
    const turns: TalkTurn[] = []
    for (const entry of this.state.entries) {
      if (entry.kind === 'you') {
        if (!entry.isOpen) turns.push({ question: entry.text, answer: '' })
        continue
      }
      const last = turns.at(-1)
      if (!last || (entry.kind === 'note' && !entry.isAnswer)) continue
      const text = entry.kind === 'deed'
        ? [`${entry.words}${entry.needsTap ? '' : ` ${this.words('talk.say.shall')}`}`, entry.outcome].filter(Boolean).join('\n\n')
        : entry.kind === 'note' ? entry.text : entry.wasCut ? `${textOf(entry.text)} …` : textOf(entry.text)
      last.answer = last.answer ? `${last.answer}\n\n${text}` : text
    }
    return turns
  }

  private history(isThere: boolean): TalkTurn[] {
    const all = this.turns()
    const before = (isThere ? all.slice(0, -1) : all).slice(-TALK_LIMITS.turns).map(({ question, answer }) => ({ question: question.slice(0, TALK_LIMITS.turn), answer: (answer || '…').slice(0, TALK_LIMITS.turn) }))
    let length = 0
    const from = before.findLastIndex(({ question, answer }) => (length += question.length + answer.length) > MOST_HISTORY)
    return before.slice(from + 1)
  }

  private keep(): void {
    const turns = this.turns().filter(({ answer }) => answer !== '')
    if (turns.length > 0) this.deps.keep(turns, this.id)
  }
}

/** The short answer and the long one, without the line between them. */
export function textOf(answer: string): string {
  const { short, long } = partsOf(answer)
  return long ? `${short}\n\n${long}` : short
}

/** Where a thread is that was started just now: its own page, or its workspace as long as it has none there yet. */
export function wayTo({ link, workspaceId }: NonNullable<TalkDone['thread']>, slug: string): string {
  if (link === null) return `/o/${encodeURIComponent(slug)}/agents/w/${workspaceId}`
  const { pathname, search } = new URL(link)
  return pathname + search
}

/** One sentence for the state. */
export function phaseWords({ phase, isSilenced, isHearing, entries }: TalkState): string {
  if (phase === 'listening' && isSilenced) return 'talk.phase.silenced'
  if (phase === 'listening' && isHearing) return 'talk.phase.starting'
  if (phase === 'thinking') {
    const last = entries.at(-1)
    if (last?.kind === 'deed' && last.state === 'doing') return 'talk.phase.doing'
    const step = last?.kind === 'agent' ? last.steps.at(-1) : undefined
    return step ? `talk.step.${step}` : 'talk.phase.thinking'
  }
  return `talk.phase.${phase === 'ready' ? 'starting' : phase}`
}
