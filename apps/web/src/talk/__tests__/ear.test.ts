import { describe, expect, test } from 'bun:test'
import { isEcho } from '@nexgile/shared/talk'
import { SPEECH_RATE } from '@/dictation/resample'
import type { Heard, SpeechRequest } from '@/dictation/session'
import { hearTones, sayWords } from '../../../../../infra/dev/made-up-speech'
import { Ear, EAR_RULES, type EarDeps, type NotHeard, type Said } from '../ear'

const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
const heardIn = (samples: Float32Array): string => hearTones(samples, SPEECH_RATE).map(({ word }) => word).join(' ')
const quiet = (seconds: number) => new Float32Array(Math.round(seconds * SPEECH_RATE))
/** A tone that is no word: music, or a fan. */
const noise = (seconds: number) => Float32Array.from({ length: Math.round(seconds * SPEECH_RATE) }, (_, i) => 0.25 * Math.sin((2 * Math.PI * 130 * i) / SPEECH_RATE))
const over = (a: Float32Array, b: Float32Array) => a.map((value, i) => value + (b[i] ?? 0))

function ear(options: Partial<EarDeps> & { answer?: (request: SpeechRequest, count: number) => Promise<Heard> | Heard; isMetered?: boolean } = {}) {
  const { answer = (request) => ({ ok: true, text: heardIn(request.samples), language: 'en' }), isMetered = true, ...deps } = options
  const turns: Said[] = []
  const words: string[] = []
  const voices: boolean[] = []
  const loud: boolean[] = []
  const failed: NotHeard[] = []
  const waits: boolean[] = []
  const asked: SpeechRequest[] = []
  const it = new Ear({
    engine: { isMetered, atOnce: 2, hear: async (request) => { asked.push(request); return answer(request, asked.length) } },
    language: 'auto', isSpeaking: () => false, isOwnVoice: () => false, askedIn: () => null, wait: async () => {},
    onVoice: (one) => void voices.push(one), onWords: (text) => void words.push(text), onTurn: (said) => void turns.push(said), onLoud: (one) => void loud.push(one), onWaiting: (one) => void waits.push(one), onFailed: (why) => void failed.push(why),
    ...deps,
  })
  const sound = async (samples: Float32Array, part = 1_600) => {
    for (let at = 0; at < samples.length; at += part) {
      it.push(samples.slice(at, at + part))
      await settled()
    }
  }
  return { it, turns, words, voices, loud, failed, waits, asked, sound, say: (said: readonly string[], pauseSeconds = 0) => sound(sayWords(said, { sampleRate: SPEECH_RATE, pauseSeconds })) }
}

describe('when a turn is over', () => {
  test('a whole sentence: half a second later, and its text was asked for once, at the breath', async () => {
    const e = ear()
    await e.say(['What waits for me?'])
    expect(e.turns).toEqual([])
    await e.sound(quiet(0.4))
    expect(e.turns).toEqual([])
    await e.sound(quiet(0.3))
    expect(e.turns).toEqual([{ text: 'What waits for me?', language: 'en' }])
    expect(e.asked).toHaveLength(1)
    await e.sound(quiet(3))
    expect(e.turns).toHaveLength(1)
    expect(e.asked).toHaveLength(1)
  })

  test('a short answer is heard in the language of the question; a long sentence, or the language that the person chose, is not touched by it', async () => {
    const e = ear({ askedIn: () => 'de' })
    await e.say(['Ja, bitte.'], 1.5)
    expect(e.asked.map(({ language }) => language)).toEqual(['de'])
    await e.say(Array.from({ length: 20 }, (_, i) => (i % 2 ? 'How far is the export?' : 'and')), 1.5)
    expect(e.asked.filter(({ samples }) => samples.length > EAR_RULES.answerSeconds * SPEECH_RATE).map(({ language }) => language)).toContain('auto')
    const chosen = ear({ language: 'fr', askedIn: () => 'de' })
    await chosen.say(['Ja, bitte.'], 1.5)
    expect(chosen.asked.map(({ language }) => language)).toEqual(['fr'])
  })

  test('a sentence that goes on waits longer, and both halves are one turn', async () => {
    const e = ear()
    await e.say(['Tell it:'])
    await e.sound(quiet(1.6))
    expect(e.turns).toEqual([])
    await e.say(['only new ones.'])
    await e.sound(quiet(0.8))
    expect(e.turns.map(({ text }) => text)).toEqual(['Tell it: only new ones.'])
  })

  test('who never goes on is heard all the same, and two sentences with a real pause are two turns', async () => {
    const e = ear()
    await e.say(['Tell it:'])
    await e.sound(quiet(2.7))
    expect(e.turns.map(({ text }) => text)).toEqual(['Tell it:'])
    await e.say(['Yes.'])
    await e.sound(quiet(1))
    await e.say(['No.'])
    await e.sound(quiet(1))
    expect(e.turns.map(({ text }) => text)).toEqual(['Tell it:', 'Yes.', 'No.'])
  })

  test('a minute without a breath arrives whole: nothing is lost where it was cut, and nothing is there twice', async () => {
    const e = ear()
    const said = Array.from({ length: 200 }, (_, i) => ['and', 'use the blue one.', 'I am still thinking'][i % 3]!)
    await e.say(said)
    expect(e.turns).toEqual([])
    await e.sound(quiet(3))
    expect(e.turns).toHaveLength(1)
    expect(e.turns[0]!.text).toBe(said.join(' '))
  }, 20_000)
})

describe('what is no turn', () => {
  test('a cough, and a noise without words', async () => {
    const e = ear()
    await e.sound(noise(0.08))
    await e.sound(quiet(2))
    expect(e.asked).toHaveLength(0)
    await e.sound(noise(1))
    expect(e.voices).toEqual([true])
    await e.sound(quiet(2))
    expect(e.turns).toEqual([])
    expect(e.voices).toEqual([true, false])
  })

  test('the voice of the answer, back out of the loudspeaker; who speaks after it is heard', async () => {
    let reads = 'You have two things: how far is the export? Okay. Use the blue one.'
    const e = ear({ isSpeaking: () => reads !== '', isOwnVoice: (text) => isEcho(text, reads) })
    await e.say(['How far is the export?'])
    await e.sound(quiet(1.2))
    expect(e.turns).toEqual([])
    expect(e.words.filter(Boolean)).toEqual([])
    reads = ''
    await e.say(['Stop.'])
    await e.sound(quiet(1))
    expect(e.turns.map(({ text }) => text)).toEqual(['Stop.'])
  })

  test('what was said before the microphone went off, and nothing is asked for while it is off', async () => {
    const e = ear()
    await e.say(['Tell it:'])
    e.it.setDeaf(true)
    await e.say(['only new ones.'], 2)
    expect(e.turns).toEqual([])
    expect(e.words.at(-1) ?? '').toBe('')
    const before = e.asked.length
    e.it.setDeaf(false)
    await e.sound(quiet(3))
    expect(e.turns).toEqual([])
    expect(e.asked).toHaveLength(before)
    await e.say(['Yes.'])
    await e.sound(quiet(1))
    expect(e.turns.map(({ text }) => text)).toEqual(['Yes.'])
  })
})

describe('words while somebody speaks', () => {
  test('a long sentence shows its words after a few seconds, and is asked for seldom', async () => {
    const e = ear()
    await e.say(Array.from({ length: 50 }, () => 'and')) // 14 seconds
    expect(e.words[0]).toMatch(/^and and/)
    expect(e.asked.length).toBeLessThanOrEqual(5)
    expect(e.turns).toEqual([])
  })

  test('who interrupts the answer is known after a second', async () => {
    const e = ear({ isSpeaking: () => true })
    await e.say(Array.from({ length: 3 }, () => 'and'))
    expect(e.words).toEqual([])
    await e.say(Array.from({ length: 2 }, () => 'and'))
    expect(e.words[0]).toMatch(/^and and and/)
  })
})

describe('where it is never quiet', () => {
  test('it says so, and a sentence ends when its words have not changed for a while', async () => {
    const e = ear({ answer: ({ samples }) => ({ ok: true, text: heardIn(samples), language: 'en' }) })
    const said = sayWords(['What waits for me?', 'and', 'How far is the export?'], { sampleRate: SPEECH_RATE, pauseSeconds: 0 })
    const all = new Float32Array(SPEECH_RATE * 20)
    all.set(said, SPEECH_RATE * 2)
    // Music: now louder, now softer, and never quiet
    await e.sound(over(all, noise(20).map((value, i) => value * (0.4 + 0.3 * Math.sin((2 * Math.PI * 3 * i) / SPEECH_RATE)))))
    expect(e.loud[0]).toBe(true)
    expect(e.turns.map(({ text }) => text)).toEqual(['What waits for me? and How far is the export?'])
    await e.sound(quiet(2))
    expect(e.loud.at(-1)).toBe(false)
  })

  test('the button sends what was said until now', async () => {
    const e = ear()
    await e.say(['What is new?', 'and'])
    e.it.sendNow()
    await settled()
    await settled()
    expect(e.turns.map(({ text }) => text)).toEqual(['What is new? and'])
    e.it.sendNow()
    expect(e.turns).toHaveLength(1)
  })
})

describe('when the text does not come', () => {
  test('a service that is away for a moment is asked again, and the turn is there once', async () => {
    const e = ear({ answer: ({ samples }, count) => (count < 3 ? { ok: false, code: 'busy', message: '' } : { ok: true, text: heardIn(samples), language: 'en' }) })
    await e.say(['How much did it cost?'])
    await e.sound(quiet(1))
    expect(e.turns.map(({ text }) => text)).toEqual(['How much did it cost?'])
    expect(e.failed).toEqual([])
  })

  test('a service that stays away: the page hears it once, the sound is kept, and a second try sends it', async () => {
    let isAway = true
    const e = ear({ answer: ({ samples }) => (isAway ? { ok: false, code: 'network', message: '' } : { ok: true, text: heardIn(samples), language: 'en' }) })
    await e.say(['How much did it cost?'])
    await e.sound(quiet(3))
    expect(e.failed.map(({ code }) => code)).toEqual(['network'])
    expect(e.turns).toEqual([])
    isAway = false
    e.it.tryAgain()
    await settled()
    await settled()
    expect(e.turns.map(({ text }) => text)).toEqual(['How much did it cost?'])
  })

  test('a used budget is not tried again', async () => {
    const e = ear({ answer: () => ({ ok: false, code: 'not_allowed', message: '' }) })
    await e.say(['How much did it cost?'])
    await e.sound(quiet(3))
    expect(e.asked).toHaveLength(1)
    expect(e.failed).toHaveLength(1)
  })

  test('an answer that comes after the turn was dropped says nothing', async () => {
    let answer!: (heard: Heard) => void
    const e = ear({ answer: () => new Promise((resolve) => { answer = resolve }) })
    await e.say(['Yes.'])
    await e.sound(quiet(0.5))
    e.it.drop()
    answer({ ok: true, text: 'Yes.', language: 'en' })
    await e.sound(quiet(2))
    expect(e.turns).toEqual([])
    expect(e.words.filter(Boolean)).toEqual([])
  })
})

test('the rules are in an order that makes sense', () => {
  expect(EAR_RULES.interruptSeconds).toBeLessThan(EAR_RULES.betweenSeconds)
  expect(EAR_RULES.betweenSeconds).toBeLessThan(EAR_RULES.loudSeconds)
})

describe('answers that come late', () => {
  /** Each request waits until the test answers it. */
  function held() {
    const open: Array<{ request: SpeechRequest; says: (text: string) => Promise<void> }> = []
    const e = ear({ answer: (request) => new Promise((resolve) => void open.push({ request, says: async (text) => { resolve({ ok: true, text, language: 'en' }); await settled(); await settled() } })) })
    return { ...e, open }
  }
  const long = Array.from({ length: 50 }, (_, i) => (i % 2 ? 'How far is the export?' : 'and'))

  test('no more than two are on their way, however long somebody speaks', async () => {
    const e = held()
    let most = 0
    for (let i = 0; i < 4; i++) { await e.say(long); most = Math.max(most, e.open.filter(({ request }) => !request.signal.aborted).length) }
    expect(most).toBe(2)
  })

  test('the text of a shorter part that comes after that of the whole does not stand in its place', async () => {
    const e = held()
    await e.say(long.slice(0, 26))
    await e.say(long.slice(0, 26))
    expect(e.open).toHaveLength(2)
    await e.open[1]!.says('All of it')
    await e.open[0]!.says('A part')
    expect(e.words.at(-1)).toBe('All of it')
  })

  test('what was asked for before the microphone went off is no turn afterwards', async () => {
    const e = held()
    await e.say(['What waits for me?'], 1)
    e.it.setDeaf(true)
    e.it.setDeaf(false)
    await e.open[0]!.says('What waits for me?')
    await e.sound(quiet(2))
    expect(e.turns).toEqual([])
    expect(e.words.filter(Boolean)).toEqual([])
  })

  test('somebody has finished and there is no text yet: it says so after a while, and no longer once it is there', async () => {
    const e = held()
    await e.say(['What waits for me?'], 1)
    expect(e.waits).toEqual([])
    await e.sound(quiet(1))
    expect(e.waits).toEqual([true])
    await e.open[0]!.says('What waits for me?')
    await e.sound(quiet(0.2))
    expect(e.waits).toEqual([true, false])
    expect(e.turns).toHaveLength(1)
  })

  test('the pause comes: a request for a part is given up, so that only the whole one costs', async () => {
    const e = held()
    await e.say(long.slice(0, 14))
    expect(e.open.map(({ request }) => request.signal.aborted)).toEqual([false])
    await e.sound(quiet(0.5))
    expect(e.open.map(({ request }) => request.signal.aborted)).toEqual([true, false])
  })
})
