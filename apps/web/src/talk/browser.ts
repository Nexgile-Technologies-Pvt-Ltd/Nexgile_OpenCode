/** A talk with the parts of a browser (EVR-4): its microphone, its loudspeaker, its voices, the screen that stays on, and the platform. */
import type { i18n as I18n } from 'i18next'
import type { OrgTalk, PlatformClient, TalkAbout } from '@nexgile/platform-client'
import { answerRefusal } from '@nexgile/shared/all-work/cloud'
import { isAppLanguage } from '@nexgile/shared/i18n/app-languages'
import { startCapture } from '@/dictation/capture'
import { microphoneProblem } from '@/dictation/microphone'
import type { SpeechEngine } from '@/dictation/session'
import type { DictationSettings } from '@/dictation/settings'
import { loadCoworkLanguage } from '../app-strings'
import { refusalOf } from '../cloud/all-work/cloud-work'
import { reasonOf } from '../shell/errors'
import { BrowserMouth } from './browser-mouth'
import { Ear } from './ear'
import { ServiceMouth } from './service-mouth'
import { Talk, type TalkTurn } from './talk'
import { Voice } from './voice'

export interface BrowserTalkOptions {
  client: Pick<PlatformClient, 'call' | 'download'>
  orgId: string
  settings: OrgTalk
  engine: SpeechEngine
  dictation: DictationSettings
  i18n: I18n
  about?: TalkAbout
  keep: (turns: readonly TalkTurn[], id: string) => void
}

/** The language of the app as its two letters, and the other way round. */
const twoLetters = (code: string): string => code.toLowerCase().split('-')[0]!
const appLanguageOf = (language: string): string => (language === 'zh' ? 'zh-Hans' : language === 'pt' ? 'pt-BR' : isAppLanguage(language) ? language : '')

type AudioSessionNavigator = Navigator & { audioSession?: { type: string } }

/** Keeps the screen on; a browser lets go of it whenever the page is not seen. */
class Screen {
  private lock: WakeLockSentinel | null = null
  private isWanted = false

  readonly look = (): void => {
    if (!this.isWanted || document.hidden || (this.lock && !this.lock.released) || !('wakeLock' in navigator)) return
    navigator.wakeLock.request('screen').then((lock) => {
      if (this.isWanted) this.lock = lock
      else void lock.release()
    }, () => {})
  }

  set(isOn: boolean): void {
    this.isWanted = isOn
    if (isOn) return this.look()
    void this.lock?.release().catch(() => {})
    this.lock = null
  }
}

export interface BrowserTalk {
  talk: Talk
  /** How loud the voice is now, 0 to 1. */
  loudness: () => number
  close: () => void
}

/** To be called while somebody presses a button: else a phone keeps the page silent. */
export function browserTalk({ client, orgId, settings, engine, dictation, i18n, about, keep }: BrowserTalkOptions): BrowserTalk {
  const params = (talkId: string) => ({ orgId, talkId })
  const session = (navigator as AudioSessionNavigator).audioSession
  if (session) session.type = 'play-and-record'
  const context = new AudioContext({ sampleRate: 24_000, latencyHint: 'interactive' })
  void context.resume().catch(() => {})
  const mouth = new BrowserMouth(typeof speechSynthesis === 'undefined' ? null : speechSynthesis)
  mouth.wake()
  const isService = settings.place.kind !== 'browser' && !settings.isGone && settings.voices.length > 0
  const screen = new Screen()
  let voice: Voice
  const talk: Talk = new Talk({
    api: {
      begin: (id) => client.call('talk.begin', { params: { orgId }, body: { id } }),
      beat: (id, isOver) => client.call('talk.beat', { params: params(id), body: { isOver } }, { retry: false }),
      turn: (id, body, signal) => client.download('talk.turn', { params: params(id), body }, { signal }),
      do: (id, body) => client.call('talk.do', { params: params(id), body }, { retry: false, signal: AbortSignal.timeout(60_000) }),
    },
    listen: (events, isUsual, signal) => startCapture(isUsual ? '' : dictation.deviceId, events, signal),
    microphoneProblem,
    ear: async (events) => new Ear({ ...events, engine, language: dictation.language }),
    voice(events) {
      voice = new Voice(isService ? new ServiceMouth(context, (text, language, signal) => client.download('talk.speech', { params: params(talk.id), body: { text, language } }, { signal })) : null, mouth, events)
      return voice
    },
    words(language) {
      const code = appLanguageOf(language)
      // Through the `t` of the page, which has the words of a personal space
      return (key, values) => i18n.t(key, { ...values, ...(code && i18n.exists(key, { lng: code, fallbackLng: false }) && { lng: code }), interpolation: { escapeValue: false } })
    },
    learn(language) {
      const code = appLanguageOf(language)
      if (code) loadCoworkLanguage(i18n, code).catch(() => {})
    },
    language: twoLetters(i18n.language),
    refusalOf: (error) => answerRefusal(refusalOf(error)),
    isTapNeeded: (error) => reasonOf(error) === 'needs_tap',
    keep,
    stayAwake: (isOn) => screen.set(isOn),
    ...(about && { about }),
  })

  // A page in the background of a computer goes on; on a phone it means that the screen is dark or another app is in front
  const isPhone = window.matchMedia('(pointer: coarse)').matches
  const onSeen = () => {
    screen.look()
    if (isPhone) talk.hide(document.hidden)
  }
  document.addEventListener('visibilitychange', onSeen)
  const timer = setInterval(() => talk.tick(), 250)
  const close = () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onSeen)
    talk.finish()
    void context.close().catch(() => {})
    if (session) session.type = 'auto'
  }
  return { talk, loudness: () => voice.loudness(), close }
}
