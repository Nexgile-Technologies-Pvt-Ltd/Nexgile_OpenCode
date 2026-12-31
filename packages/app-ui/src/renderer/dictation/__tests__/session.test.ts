import { describe, expect, test } from 'bun:test'
import { hearTones, type MadeUpSentence, sayInTones } from '../../../../../../infra/dev/made-up-speech'
import type { CaptureEvents } from '../microphone'
import { SPEECH_RATE } from '../resample'
import { DictationSession, type Heard, QUIET_STOP_SECONDS, type SessionDeps, type SpeechEngine, type SpeechRequest } from '../session'

const heardIn = (samples: Float32Array): string => hearTones(samples, SPEECH_RATE).map(({ word }) => word).join(' ')
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** A dictation without a page: `say` is the person, `box` the field. */
function dictation(options: { answer?: (request: SpeechRequest, count: number) => Promise<Heard> | Heard; engine?: Partial<SpeechEngine>; deps?: Partial<SessionDeps> } = {}) {
  let events!: CaptureEvents
  let isOpen = false
  const asked: SpeechRequest[] = []
  const answer = options.answer ?? ((request: SpeechRequest): Heard => ({ ok: true, text: heardIn(request.samples), language: 'de' }))
  const engine: SpeechEngine = { isMetered: true, atOnce: 1, hear: async (request) => { asked.push(request); return answer(request, asked.length) }, ...options.engine }
  let box = ''
  const session = new DictationSession({
    capture: async (given) => { events = given; isOpen = true; return { stop: () => { isOpen = false } } },
    engine,
    language: 'de',
    repair: (text) => text.replace(/total Punkt TS/g, 'total.ts'),
    onWords: ({ end, text }) => { box += end + (text && box ? ' ' : '') + text },
    wait: async () => {},
    now: () => 0,
    ...options.deps,
  })
  return {
    session, asked, engine,
    box: () => box,
    isOpen: () => isOpen,
    gone: () => { isOpen = false; events.onGone() },
    /** The person says this, in tenths of a second as the microphone gives it. */
    async say(sentences: readonly MadeUpSentence[], pauseSeconds?: number) {
      const speech = sayInTones(sentences, { sampleRate: SPEECH_RATE, ...(pauseSeconds === undefined ? {} : { pauseSeconds }) })
      await this.sound(speech)
    },
    async sound(samples: Float32Array, part = 1_600) {
      for (let at = 0; at < samples.length && isOpen; at += part) {
        events.onSamples(samples.slice(at, at + part))
        await settled()
      }
    },
  }
}

describe('a dictation', () => {
  test('each sentence is written after its pause, names of files as they are written, and the microphone goes off at the end', async () => {
    const d = dictation()
    await d.session.start()
    expect(d.session.snapshot().phase).toBe('listening')
    await d.say([['de', 0, 1, 2, 3, 4, 5, 6, 7]])
    expect(d.box()).toBe('Bitte ändere die Rundung in total.ts')
    await d.say([['de', 8, 9, 10, 2, 11]])
    expect(d.box()).toBe('Bitte ändere die Rundung in total.ts und starte danach die Tests')
    await d.session.stop()
    expect(d.isOpen()).toBe(false)
    expect(d.session.snapshot()).toMatchObject({ phase: 'stopped', pending: '', problem: null, heardLanguage: 'de' })
  })

  test('words that may still change stand there before the pause is over, and that request is the one that is written', async () => {
    const d = dictation()
    await d.session.start()
    await d.say([['de', 0, 1, 2]], 0.4)
    expect(d.session.snapshot().pending).toBe('Bitte ändere die')
    expect(d.box()).toBe('')
    expect(d.asked).toHaveLength(1)
    await d.sound(new Float32Array(SPEECH_RATE))
    expect(d.box()).toBe('Bitte ändere die')
    expect(d.session.snapshot().pending).toBe('')
    expect(d.asked).toHaveLength(1)
  })

  test('whoever speaks without a breath sees words in between; at a service that costs money, no more than twice the speech is sent', async () => {
    const d = dictation()
    await d.session.start()
    const pendings = new Set<string>()
    d.session.subscribe(() => pendings.add(d.session.snapshot().pending))
    await d.say([['de', ...Array.from({ length: 34 }, (_, i) => i % 12)]])
    expect(pendings.size).toBeGreaterThan(2)
    expect(d.box().split(' ').length).toBe(28)
    const seconds = d.asked.reduce((sum, { samples }) => sum + samples.length / SPEECH_RATE, 0)
    expect(seconds).toBeLessThan(2 * 34 * 0.28 + 2)
  })

  test('a sentence that was only thought about goes on; one that ended gets its full stop', async () => {
    const texts = ['Die Summe ist falsch.', 'weil sie zweimal rundet.', 'Bitte ändern.']
    const d = dictation({ answer: (_, count) => ({ ok: true, text: texts[count - 1]!, language: 'de' }) })
    await d.session.start()
    for (let i = 0; i < 3; i++) await d.say([['de', 0, 1]])
    expect(d.box()).toBe('Die Summe ist falsch weil sie zweimal rundet. Bitte ändern')
    await d.session.stop()
    expect(d.box()).toBe('Die Summe ist falsch weil sie zweimal rundet. Bitte ändern.')
  })

  test('what comes back first waits for its turn', async () => {
    const release: Array<() => void> = []
    const d = dictation({
      engine: { atOnce: 3 },
      answer: (request) => new Promise((resolve) => release.push(() => resolve({ ok: true, text: heardIn(request.samples), language: 'fr' }))),
    })
    await d.session.start()
    await d.say([['fr', 0, 1], ['fr', 2, 3]])
    expect(d.asked).toHaveLength(2)
    release[1]!()
    await settled()
    expect(d.box()).toBe('')
    release[0]!()
    await settled()
    expect(d.box()).toBe('Regarde le fichier point')
  })

  test('a service that is away for a moment is asked again by itself', async () => {
    let count = 0
    const d = dictation({ answer: (request) => (++count <= 2 ? { ok: false, code: 'request_failed', message: '503' } : { ok: true, text: heardIn(request.samples), language: 'de' }) })
    await d.session.start()
    await d.say([['de', 0, 1, 2]])
    await settled()
    expect(d.box()).toBe('Bitte ändere die')
    expect(d.session.snapshot().problem).toBeNull()
  })

  test('one that stays away: what was understood stays, the rest is kept, the person speaks on, and one press writes all of it in its order', async () => {
    let isAway = false
    const d = dictation({ answer: (request) => (isAway ? { ok: false, code: 'network', message: 'away' } : { ok: true, text: heardIn(request.samples), language: 'de' }) })
    await d.session.start()
    await d.say([['de', 0, 1, 2]])
    isAway = true
    await d.say([['de', 3, 4], ['de', 5, 6, 7]])
    expect(d.box()).toBe('Bitte ändere die')
    expect(d.session.snapshot()).toMatchObject({ phase: 'listening', waiting: 2, problem: { kind: 'speech', code: 'network', message: 'away' } })
    const before = d.asked.length
    await d.say([['de', 8, 9]])
    expect(d.asked.length, 'nobody is asked while they are away').toBe(before)
    isAway = false
    d.session.tryAgain()
    await settled()
    await settled()
    await settled()
    expect(d.box()).toBe('Bitte ändere die Rundung in total.ts und starte')
    expect(d.session.snapshot()).toMatchObject({ waiting: 0, problem: null })
  })

  test('somebody slow: it says that the words are being worked at until the last one is there', async () => {
    const answers: Array<(heard: Heard) => void> = []
    const d = dictation({ answer: () => new Promise<Heard>((resolve) => { answers.push(resolve) }) })
    const isWorking = () => d.session.snapshot().isWorking
    await d.session.start()
    expect(isWorking()).toBe(false)
    await d.say([['de', 0, 1, 2]])
    expect(isWorking()).toBe(true)
    await d.say([['de', 3, 4]])
    expect(d.session.snapshot()).toMatchObject({ isWorking: true, waiting: 2, pending: '' })
    for (let i = 0; i < 2; i++) {
      expect(isWorking()).toBe(true)
      answers[i]!({ ok: true, text: `Satz ${i + 1}.`, language: 'de' })
      await settled()
    }
    expect(d.box()).toBe('Satz 1. Satz 2')
    expect(isWorking()).toBe(false)
  })

  test('the pieces that a service refused go to the model on this computer', async () => {
    const d = dictation({ answer: () => ({ ok: false, code: 'budget' }) })
    await d.session.start()
    await d.say([['es', 0, 1, 2]])
    expect(d.session.snapshot().problem).toEqual({ kind: 'speech', code: 'budget' })
    const here: Float32Array[] = []
    d.session.use({ isMetered: false, atOnce: 1, hear: async ({ samples }) => { here.push(samples); return { ok: true, text: heardIn(samples), language: 'es' } } })
    await settled()
    expect(d.box()).toBe('Mira el archivo')
    await d.say([['es', 3, 4]])
    await d.session.stop()
    expect(d.box()).toBe('Mira el archivo punto corrige')
    expect(d.asked).toHaveLength(1)
  })

  test('stopping in the middle of a sentence writes what was said until then, and waits for it', async () => {
    const d = dictation()
    await d.session.start()
    await d.say([['de', 0, 1, 2]], 0)
    await d.session.stop()
    expect(d.box()).toBe('Bitte ändere die')
    expect(d.isOpen()).toBe(false)
  })

  test('cancelling keeps what is written and drops the rest', async () => {
    const d = dictation()
    await d.session.start()
    await d.say([['de', 0, 1]])
    await d.say([['de', 2, 3]], 0.4)
    d.session.cancel()
    await settled()
    expect(d.box()).toBe('Bitte ändere')
    expect(d.isOpen()).toBe(false)
    expect(d.asked.at(-1)!.signal.aborted).toBe(true)
    expect(d.session.snapshot()).toMatchObject({ phase: 'stopped', pending: '' })
  })

  test('a microphone that is pulled out ends it with what was said', async () => {
    const d = dictation()
    await d.session.start()
    await d.say([['ja', 0, 1, 2]], 0)
    d.gone()
    await settled()
    await settled()
    expect(d.box()).toBe('この コードを 見て')
    expect(d.session.snapshot()).toMatchObject({ phase: 'stopped', problem: { kind: 'gone' } })
  })

  test('no microphone, or none allowed, is said and nothing is asked', async () => {
    for (const [name, why] of [['NotAllowedError', 'denied'], ['NotFoundError', 'missing'], ['NotReadableError', 'busy'], ['TypeError', 'unavailable']] as const) {
      const d = dictation({ deps: { capture: () => Promise.reject(new DOMException('no', name)) } })
      await d.session.start()
      expect(d.session.snapshot()).toMatchObject({ phase: 'stopped', problem: { kind: 'microphone', why } })
      expect(d.asked).toHaveLength(0)
    }
  })

  test('a long pause ends nothing, five minutes without a word do', async () => {
    const d = dictation()
    await d.session.start()
    await d.say([['de', 0, 1]])
    const minute = new Float32Array(SPEECH_RATE * 60)
    for (let i = 0; i < 4; i++) await d.sound(minute, SPEECH_RATE)
    expect(d.session.snapshot().phase).toBe('listening')
    await d.say([['de', 2, 3]])
    expect(d.box()).toBe('Bitte ändere die Rundung')
    for (let i = 0; i < QUIET_STOP_SECONDS / 60 + 1; i++) await d.sound(minute, SPEECH_RATE)
    expect(d.session.snapshot()).toMatchObject({ phase: 'stopped', problem: { kind: 'quiet' } })
    expect(d.isOpen()).toBe(false)
  })

  test('a room that hears nothing writes nothing, also when a service answers something', async () => {
    const d = dictation({ answer: () => ({ ok: true, text: '', language: null }) })
    await d.session.start()
    await d.say([['de', 0, 1]])
    await d.session.stop()
    expect(d.box()).toBe('')
  })
})
