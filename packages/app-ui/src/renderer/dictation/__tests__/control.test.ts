import { describe, expect, test } from 'bun:test'
import { hearTones, type MadeUpSentence, sayInTones } from '../../../../../../infra/dev/made-up-speech'
import { type ControlDeps, DictationControl } from '../control'
import type { CaptureEvents } from '../microphone'
import { SPEECH_RATE } from '../resample'
import type { Heard } from '../session'
import { type DictationSettings, readSettings } from '../settings'
import type { DictationWays } from '../source'

const heardIn = (samples: Float32Array): string => hearTones(samples, SPEECH_RATE).map(({ word }) => word).join(' ')
const settled = async () => { for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setTimeout(resolve, 0)) }

function page(options: { ways?: DictationWays; settings?: Partial<DictationSettings>; hasGpu?: boolean; here?: string[]; load?: () => Promise<void>; answer?: Heard; names?: string[] } = {}) {
  let events: CaptureEvents | null = null
  const settings: { now: DictationSettings } = { now: { ...readSettings(null), ...options.settings } }
  const here = new Set(options.here ?? [])
  const sent: Array<{ to: string; names: readonly string[] }> = []
  let box = ''
  const deps: ControlDeps = {
    host: {
      source: {
        ways: async () => options.ways ?? { connections: [{ slug: 'speech', name: 'Our speech service' }] },
        hear: async (to, { samples, names }) => { sent.push({ to, names }); return options.answer ?? { ok: true, text: heardIn(samples), language: 'de' } },
        names: async () => options.names ?? ['total.ts', 'applyVoucher'],
      },
      speech: {
        load: async ({ model }: { model: string }, onProgress?: (loaded: number, total: number) => void) => { onProgress?.(50, 100); await options.load?.(); here.add(model) },
        engine: ({ model }: { model: string }, asks: { names: () => readonly string[]; likely: () => readonly string[] }) => ({
          isMetered: false, atOnce: 1,
          hear: async ({ samples }: { samples: Float32Array }) => { sent.push({ to: `${model} ${asks.likely().join()}`, names: asks.names() }); return { ok: true as const, text: heardIn(samples), language: 'de' as const } },
        }),
      } as unknown as ControlDeps['host']['speech'],
    },
    settings: () => settings.now,
    change: (change) => { settings.now = { ...settings.now, ...change } },
    capture: async (_, given) => { events = given; return { stop: () => { events = null } } },
    hasGpu: async () => options.hasGpu ?? false,
    isModelHere: async ({ model }) => here.has(model),
    languages: () => ['de', 'en'],
    onWords: ({ end, text }) => { box += end + (text && box ? ' ' : '') + text },
  }
  const control = new DictationControl(deps)
  return {
    control, sent, settings,
    box: () => box,
    isListening: () => events !== null,
    async say(...sentences: MadeUpSentence[]) {
      const speech = sayInTones(sentences, { sampleRate: SPEECH_RATE })
      for (let at = 0; at < speech.length && events; at += 1_600) {
        events.onSamples(speech.slice(at, at + 1_600))
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
      }
    },
  }
}

describe('starting to dictate', () => {
  test('at the usual connection, with the names of the project', async () => {
    const p = page()
    await p.control.start()
    expect(p.control.snapshot()).toMatchObject({ phase: 'on', way: { kind: 'connection', slug: 'speech', name: 'Our speech service' } })
    await p.say(['de', 4, 5, 6, 7])
    expect(p.box()).toBe('in total.ts')
    expect(p.sent).toEqual([{ to: 'speech', names: expect.arrayContaining(['total.ts']) as unknown as string[] }])
    await p.control.stop()
    expect(p.isListening()).toBe(false)
    expect(p.control.snapshot()).toMatchObject({ phase: 'off', session: null, problem: null })
  })

  test('where no connection listens, a model is offered with its size, and nothing is fetched or recorded before somebody chooses it', async () => {
    const p = page({ ways: { connections: [], without: 'browser' } })
    await p.control.start()
    const asked = p.control.snapshot()
    expect(asked.phase).toBe('model')
    expect(p.isListening()).toBe(false)
    expect(asked.models.map(({ id, isHere, isProposed }) => [id, isHere, isProposed])).toEqual([['small', false, true], ['middle', false, false]])
    expect(asked.models[0]!.bytes).toBeGreaterThan(70e6)
    await p.control.useModel('small')
    expect(p.control.snapshot()).toMatchObject({ phase: 'on', way: { kind: 'browser', model: 'small' }, fetching: null })
    expect(p.settings.now).toMatchObject({ way: { kind: 'browser' }, model: 'small' })
    await p.say(['de', 0, 1])
    expect(p.box()).toBe('Bitte ändere')
    expect(p.sent[0]!.to).toBe('small de,en')
  })

  test('the largest one is offered only where a graphics card can run it, and Hindi gets one that understands it', async () => {
    const gpu = page({ ways: { connections: [] }, hasGpu: true })
    await gpu.control.start()
    expect(gpu.control.snapshot().models.map(({ id }) => id)).toEqual(['small', 'middle', 'large'])
    const hindi = page({ ways: { connections: [] }, settings: { language: 'hi' } })
    await hindi.control.start()
    expect(hindi.control.snapshot().models.find(({ isProposed }) => isProposed)!.id).toBe('middle')
  })

  test('a model that is here starts without a question', async () => {
    const p = page({ ways: { connections: [], without: 'reads' }, here: ['middle'] })
    await p.control.start()
    expect(p.control.snapshot()).toMatchObject({ phase: 'on', way: { kind: 'browser', model: 'middle' } })
  })

  test('what the person chose last is taken, and another connection when that one is gone or has no money left', async () => {
    const two = { connections: [{ slug: 'a', name: 'A' }, { slug: 'b', name: 'B' }] }
    const b = page({ ways: two, settings: { way: { kind: 'connection', slug: 'b' } } })
    await b.control.start()
    expect(b.control.snapshot().way).toMatchObject({ slug: 'b' })
    const gone = page({ ways: two, settings: { way: { kind: 'connection', slug: 'gone' } } })
    await gone.control.start()
    expect(gone.control.snapshot().way).toMatchObject({ slug: 'a' })
    const end = {} as never
    const spent = page({ ways: { connections: [{ slug: 'a', name: 'A', end }, { slug: 'b', name: 'B' }] } })
    await spent.control.start()
    expect(spent.control.snapshot().way).toMatchObject({ slug: 'b' })
    const browser = page({ ways: two, settings: { way: { kind: 'browser' }, model: 'small' }, here: ['small'] })
    await browser.control.start()
    expect(browser.control.snapshot().way).toEqual({ kind: 'browser', model: 'small' })
  })

  test('a download that fails is said, and can be tried again', async () => {
    let isAway = true
    const p = page({ ways: { connections: [] }, load: async () => { if (isAway) throw new Error('no network') } })
    await p.control.start()
    await p.control.useModel('small')
    expect(p.control.snapshot()).toMatchObject({ phase: 'model', modelProblem: 'no network', fetching: null })
    expect(p.settings.now.model).toBeNull()
    isAway = false
    await p.control.useModel('small')
    expect(p.control.snapshot().phase).toBe('on')
  })

  test('closing it while a model is fetched opens no microphone afterwards', async () => {
    let done!: () => void
    const p = page({ ways: { connections: [] }, load: () => new Promise<void>((resolve) => { done = resolve }) })
    await p.control.start()
    const fetching = p.control.useModel('small')
    await settled()
    expect(p.control.snapshot().fetching).toMatchObject({ model: 'small', loaded: 50 })
    p.control.cancel()
    done()
    await fetching
    expect(p.control.snapshot().phase).toBe('off')
    expect(p.isListening()).toBe(false)
    expect(p.settings.now.model).toBe('small')
  })
})

describe('while somebody dictates', () => {
  test('a service that refuses, then the model on this computer: nothing that was said is lost', async () => {
    const p = page({ answer: { ok: false, code: 'not_allowed', message: 'not allowed' }, here: ['small'] })
    await p.control.start()
    await p.say(['de', 0, 1, 2])
    expect(p.control.snapshot().session).toMatchObject({ waiting: 1, problem: { kind: 'speech', code: 'not_allowed' } })
    await p.control.useModel('small')
    await settled()
    expect(p.box()).toBe('Bitte ändere die')
    expect(p.control.snapshot()).toMatchObject({ phase: 'on', way: { kind: 'browser' } })
  })

  test('the language counts from the next words on, and is kept', async () => {
    const p = page()
    await p.control.start()
    p.control.setLanguage('ja')
    expect(p.settings.now.language).toBe('ja')
    await p.control.stop()
  })

  test('two presses start one dictation', async () => {
    const p = page()
    await Promise.all([p.control.start(), p.control.start()])
    expect(p.control.snapshot().phase).toBe('on')
    p.control.cancel()
    expect(p.isListening()).toBe(false)
  })
})

describe('what is stored', () => {
  test('anything else than settings is no settings', () => {
    expect(readSettings('x')).toEqual({ language: 'auto', way: null, model: null, deviceId: '' })
    expect(readSettings({ language: 'xx', way: { kind: 'connection' }, model: 'huge', deviceId: 4 })).toEqual({ language: 'auto', way: null, model: null, deviceId: '' })
    expect(readSettings({ language: 'de', way: { kind: 'connection', slug: 'a' }, model: 'large', deviceId: 'mic' })).toEqual({ language: 'de', way: { kind: 'connection', slug: 'a' }, model: 'large', deviceId: 'mic' })
  })
})

test('how loud it is changes ten times a second, and only whoever draws it hears of that', async () => {
  const p = page()
  let drawn = 0
  let loudness = 0
  p.control.subscribe(() => { drawn += 1 })
  p.control.onLoudness(() => { loudness += 1 })
  await p.control.start()
  const before = drawn
  await p.say(['de', 0, 1, 2, 3, 4, 5, 6, 7], ['de', 8, 9, 10, 2, 11])
  expect(loudness).toBeGreaterThan(60)
  expect(Math.max(...p.control.loudness())).toBeGreaterThan(0.2)
  // The seconds, the words, and that they are being worked at
  expect(drawn - before).toBeLessThan(loudness / 2)
  p.control.cancel()
  expect(p.control.loudness()).toEqual([])
})
