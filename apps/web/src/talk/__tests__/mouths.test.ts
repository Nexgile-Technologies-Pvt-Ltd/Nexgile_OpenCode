import { describe, expect, test } from 'bun:test'
import { BrowserMouth, type Synthesis, voiceFor } from '../browser-mouth'
import { ServiceMouth } from '../service-mouth'
import { NoSound } from '../voice'

const later = (ms = 5) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** A loudspeaker whose clock the test moves. */
class MadeUpContext {
  currentTime = 0
  state: AudioContextState = 'running'
  played: Array<{ at: number; values: number[]; isStopped: boolean }> = []
  wakes = true
  destination = {}
  resumed = 0
  async resume() { this.resumed += 1; if (this.wakes) this.state = 'running' }
  createGain() { return { gain: { value: 1, setTargetAtTime(value: number) { this.value = value } }, connect() {} } }
  createAnalyser() { return { fftSize: 0, connect() {}, getFloatTimeDomainData: (into: Float32Array) => into.fill(0.25) } }
  createBuffer(_: number, length: number, rate: number) {
    const channel = new Float32Array(length)
    return { duration: length / rate, channel, copyToChannel: (values: Float32Array) => channel.set(values) }
  }
  createBufferSource() {
    const played = this.played
    const mark = { at: -1, values: [] as number[], isStopped: false }
    return {
      buffer: null as null | { channel: Float32Array }, onended: null, connect() {},
      start(at: number) { mark.at = at; mark.values = [...this.buffer!.channel]; played.push(mark) },
      stop() { mark.isStopped = true },
    }
  }
}
const sound = (values: readonly number[]) => new Uint8Array(Int16Array.from(values).buffer)
const spoken = (...parts: Uint8Array[]) => new Response(new ReadableStream({ start(at) { for (const part of parts) at.enqueue(part); at.close() } }), { headers: { 'content-type': 'audio/pcm' } })

function service(answer: () => Promise<Response>) {
  const context = new MadeUpContext()
  const asked: string[] = []
  const mouth = new ServiceMouth(context as unknown as AudioContext, async (text, language) => { asked.push(`${language}: ${text}`); return answer() })
  return { context, asked, mouth }
}

describe('the voice of a service', () => {
  test('every value is played once and in its place, wherever the sound was cut on its way', async () => {
    const values = [100, -200, 300, -400, 500, 16_384]
    const bytes = sound(values)
    for (let at = 1; at < bytes.length; at++) {
      const { context, mouth } = service(async () => spoken(bytes.slice(0, at), bytes.slice(at)))
      context.currentTime = 1
      const reading = mouth.prepare('One.', 'en', new AbortController().signal).play(() => {})
      await later(1)
      context.currentTime = 10
      await reading
      expect(context.played.flatMap(({ values: part }) => part)).toEqual(values.map((value) => value / 32_768))
      // No gap between two parts, and none over the other
      const [first, second] = context.played
      if (second) expect(second.at).toBeCloseTo(first!.at + first!.values.length / 24_000, 6)
    }
  })

  test('it is over when it was played, not when it has arrived; stopped, it is silent at once', async () => {
    const { context, mouth, asked } = service(async () => spoken(sound(new Array(24_000).fill(1_000))))
    const stop = new AbortController()
    let isOver = false
    let isBegun = false
    const reading = mouth.prepare('One.', 'de', stop.signal).play(() => { isBegun = true }).then(() => { isOver = true })
    await later(20)
    expect([isBegun, isOver]).toEqual([true, false])
    stop.abort()
    await reading
    expect(context.played.every(({ isStopped }) => isStopped)).toBe(true)
    expect(asked).toEqual(['de: One.'])
  })

  test('a refusal says why', async () => {
    const { mouth } = service(async () => Response.json({ code: 'budget', end: null }))
    const why = await mouth.prepare('One.', 'en', new AbortController().signal).play(() => {}).catch((error: unknown) => error)
    expect(why).toBeInstanceOf(NoSound)
    expect((why as NoSound).why.code).toBe('budget')
  })

  for (const [name, answer] of [
    ['an answer without any sound', async () => spoken()], ['a page of a proxy', async () => new Response('<html>', { headers: { 'content-type': 'text/html' } })], ['no line', async () => { throw new TypeError('network') }],
  ] as const) test(`${name} is no voice`, async () => {
    const { mouth } = service(answer)
    const why = await mouth.prepare('One.', 'en', new AbortController().signal).play(() => {}).then(() => null, (error: unknown) => error)
    expect(why).toBeInstanceOf(Error)
  })

  test('a browser that keeps the sound standing: woken, and where that does not help the other voice has its turn', async () => {
    const wakes = service(async () => spoken(sound([1, 2])))
    wakes.context.state = 'suspended'
    const reading = wakes.mouth.prepare('One.', 'en', new AbortController().signal).play(() => {})
    await later(1)
    wakes.context.currentTime = 1
    await reading
    expect(wakes.context.resumed).toBe(1)

    const sleeps = service(async () => spoken(sound([1, 2])))
    Object.assign(sleeps.context, { state: 'suspended', wakes: false })
    expect(await sleeps.mouth.prepare('One.', 'en', new AbortController().signal).play(() => {}).then(() => null, (error: unknown) => error)).toBeInstanceOf(NoSound)
  })

  test('a clock that stands still does not hold the talk for ever', async () => {
    const { mouth } = service(async () => spoken(sound(new Array(2_400).fill(1))))
    await mouth.prepare('One.', 'en', new AbortController().signal).play(() => {})
  }, 8_000)
})

describe('the voice of the browser', () => {
  const voice = (lang: string, change: Partial<SpeechSynthesisVoice> = {}) => ({ lang, name: lang, localService: false, default: false, voiceURI: lang, ...change }) as SpeechSynthesisVoice
  type Words = SpeechSynthesisUtterance & { text: string }
  function browser(voices: SpeechSynthesisVoice[], behaves: (words: Words) => void) {
    const spoke: Words[] = []
    let cancelled = 0
    const synthesis = { getVoices: () => voices, resume() {}, cancel: () => { cancelled += 1 }, speak: (words: Words) => { spoke.push(words); behaves(words) } } as unknown as Synthesis
    return { mouth: new BrowserMouth(synthesis, (text) => ({ text, volume: 1 }) as Words), spoke, cancelled: () => cancelled }
  }
  const starts = (words: Words) => queueMicrotask(() => words.onstart?.({} as never))

  test('takes a voice of the language, one of this computer first', () => {
    const own = voice('de_DE', { localService: true })
    expect(voiceFor([voice('en-US'), voice('de-AT', { default: true }), own], 'de')).toBe(own)
    expect(voiceFor([voice('en-US')], 'de')).toBeNull()
    expect(voiceFor([], 'de')).toBeNull()
  })

  test('reads, and stops in the middle', async () => {
    const b = browser([voice('de-DE')], starts)
    const stop = new AbortController()
    let isBegun = false
    const reading = b.mouth.prepare('Guten Tag.', 'de', stop.signal).play(() => { isBegun = true })
    await later(1)
    expect(isBegun).toBe(true)
    expect(b.spoke[0]).toMatchObject({ text: 'Guten Tag.', lang: 'de-DE' })
    expect(b.mouth.loudness()).toBeGreaterThan(0)
    stop.abort()
    await reading
    expect(b.cancelled()).toBe(1)
    expect(b.mouth.loudness()).toBe(0)
  })

  test('voices that come a moment later are waited for; none at all, and an error, are no voice', async () => {
    const voices: SpeechSynthesisVoice[] = []
    const b = browser(voices, (words) => queueMicrotask(() => { words.onstart?.({} as never); words.onend?.({} as never) }))
    const reading = b.mouth.prepare('Hello.', 'en', new AbortController().signal).play(() => {})
    await later(50)
    voices.push(voice('en-GB'))
    await reading
    expect(b.spoke).toHaveLength(1)
    await expect(browser([voice('fr-FR')], starts).mouth.prepare('Hello.', 'en', new AbortController().signal).play(() => {})).rejects.toBeInstanceOf(NoSound)
    await expect(browser([voice('en-GB')], (words) => queueMicrotask(() => words.onerror?.({} as never))).mouth.prepare('Hello.', 'en', new AbortController().signal).play(() => {})).rejects.toBeInstanceOf(NoSound)
    await expect(new BrowserMouth(null).prepare('Hello.', 'en', new AbortController().signal).play(() => {})).rejects.toBeInstanceOf(NoSound)
  })
})
