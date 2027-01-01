import { describe, expect, test } from 'bun:test'
import { NoSound, type Mouth, Voice } from '../voice'

const settled = async (times = 6) => { for (let i = 0; i < times; i++) await new Promise<void>((resolve) => setTimeout(resolve, 0)) }

/** A mouth whose sentences end when the test says so. */
function mouth(name: string, log: string[], fails: (text: string) => NoSound | null = () => null) {
  const reading: Array<() => void> = []
  const soft: boolean[] = []
  const it: Mouth = {
    prepare(text, language, signal) {
      log.push(`${name} prepares ${text} (${language})`)
      return {
        async play(onStart) {
          const why = fails(text)
          if (why) throw why
          log.push(`${name} reads ${text}`)
          onStart()
          await new Promise<void>((resolve) => {
            reading.push(resolve)
            signal.addEventListener('abort', () => resolve())
          })
        },
      }
    },
    soften: (isSoft) => void soft.push(isSoft),
    loudness: () => 0.5,
  }
  return { it, soft, next: async () => { reading.shift()?.(); await settled() } }
}

function voice(options: { fails?: (text: string) => NoSound | null; browserFails?: boolean; isBrowserOnly?: boolean } = {}) {
  const log: string[] = []
  const events: string[] = []
  let now = 0
  const service = mouth('service', log, options.fails)
  const browser = mouth('browser', log, options.browserFails ? () => new NoSound({ code: 'browser' }) : undefined)
  const it = new Voice(options.isBrowserOnly ? null : service.it, browser.it, {
    onSpeaking: (isSpeaking) => void events.push(isSpeaking ? 'speaks' : 'quiet'), onOver: (code) => void events.push(code), onMute: () => void events.push('mute'),
  }, () => now)
  return { it, log, events, service, browser, later: (ms: number) => { now += ms } }
}
const failed = (code: 'failed' | 'no_voice' | 'budget' | 'limit' | 'elsewhere') => new NoSound({ code, end: null } as never)

describe('a sentence that breaks off in the middle', () => {
  test('is not said once more by the browser, and the next one is', async () => {
    const log: string[] = []
    const broken: Mouth = {
      prepare: (text) => ({ async play(onStart) { onStart(); log.push(`service reads ${text}`); throw failed('failed') } }),
      soften: () => {}, loudness: () => 0,
    }
    const browser = mouth('browser', log)
    const it = new Voice(broken, browser.it, { onSpeaking: () => {}, onOver: () => {}, onMute: () => {} }, () => 0)
    for (const text of ['One.', 'Two.', 'Three.', 'Four.']) it.say({ text, language: 'en' })
    await settled(20)
    const read = log.filter((line) => line.includes('reads'))
    expect(read.filter((line) => line.startsWith('browser'))).toEqual([`browser reads ${['One.', 'Two.', 'Three.', 'Four.'][read.length - 1]}`])
    expect(new Set(read.map((line) => line.split('reads ')[1])).size).toBe(read.length)
  })
})

describe('sentences one after the other', () => {
  test('in their order, the next one is fetched while one is read, and it says when it begins and when it is quiet', async () => {
    const v = voice()
    const begun: string[] = []
    for (const text of ['One.', 'Two.', 'Three.']) v.it.say({ text, language: 'en', onStart: () => void begun.push(text) })
    await settled()
    expect(v.log).toEqual(['service prepares One. (en)', 'service reads One.', 'service prepares Two. (en)'])
    expect(begun).toEqual(['One.'])
    await v.service.next()
    expect(v.log.slice(3)).toEqual(['service reads Two.', 'service prepares Three. (en)'])
    await v.service.next()
    await v.service.next()
    expect(begun).toEqual(['One.', 'Two.', 'Three.'])
    expect(v.events).toEqual(['speaks', 'quiet'])
    expect(v.it.isSpeaking).toBe(false)
  })

  test('stopped: silent at once, nothing of the rest is read, and what comes after it is', async () => {
    const v = voice()
    for (const text of ['One.', 'Two.', 'Three.']) v.it.say({ text, language: 'en' })
    await settled()
    expect(v.it.stop()).toEqual(['One.'])
    await settled()
    expect(v.events).toEqual(['speaks', 'quiet'])
    v.it.say({ text: 'Four.', language: 'de' })
    await settled()
    expect(v.log.filter((line) => line.includes('reads'))).toEqual(['service reads One.', 'service reads Four.'])
  })

  test('something said right after the stop is read, though the old one has not ended yet', async () => {
    const v = voice()
    v.it.say({ text: 'One.', language: 'en' })
    await settled()
    v.it.stop()
    v.it.say({ text: 'Two.', language: 'en' })
    await settled()
    expect(v.log.filter((line) => line.includes('reads'))).toEqual(['service reads One.', 'service reads Two.'])
    await v.service.next()
    await v.service.next()
    expect(v.events.at(-1)).toBe('quiet')
  })
})

describe('when the service gives no voice', () => {
  test('one sentence that fails is read by the browser, the next one by the service again', async () => {
    const v = voice({ fails: (text) => (text === 'One.' ? failed('failed') : null) })
    v.it.say({ text: 'One.', language: 'en' })
    v.it.say({ text: 'Two.', language: 'en' })
    await settled()
    await v.browser.next()
    expect(v.log.filter((line) => line.includes('reads'))).toEqual(['browser reads One.', 'service reads Two.'])
  })

  test('twice: the browser until the end of the talk', async () => {
    const v = voice({ fails: () => failed('failed') })
    for (const text of ['One.', 'Two.', 'Three.']) v.it.say({ text, language: 'en' })
    await settled()
    for (let i = 0; i < 3; i++) await v.browser.next()
    expect(v.log.filter((line) => line.includes('reads'))).toEqual(['browser reads One.', 'browser reads Two.', 'browser reads Three.'])
    expect(v.log.filter((line) => line.startsWith('service prepares'))).toHaveLength(2)
    expect(v.events).toEqual(['speaks', 'quiet'])
  })

  for (const code of ['no_voice', 'budget'] as const) test(`${code}: at once`, async () => {
    const v = voice({ fails: () => failed(code) })
    for (const text of ['One.', 'Two.']) v.it.say({ text, language: 'en' })
    await settled()
    await v.browser.next()
    expect(v.log.filter((line) => line.includes('reads'))).toEqual(['browser reads One.', 'browser reads Two.'])
  })

  for (const code of ['limit', 'elsewhere'] as const) test(`${code}: the talk is over, and nothing more is read`, async () => {
    const v = voice({ fails: () => failed(code) })
    for (const text of ['One.', 'Two.']) v.it.say({ text, language: 'en' })
    await settled()
    expect(v.events).toEqual(['speaks', code, 'quiet'])
    expect(v.log.filter((line) => line.includes('reads'))).toEqual([])
  })

  test('the browser has no voice either: the page hears it, and whoever asked for a sentence goes on', async () => {
    const v = voice({ isBrowserOnly: true, browserFails: true })
    let isBegun = false
    v.it.say({ text: 'One.', language: 'en', onStart: () => { isBegun = true } })
    await settled()
    expect(v.events).toEqual(['speaks', 'mute', 'quiet'])
    expect(isBegun).toBe(true)
  })
})

describe('what was read lately', () => {
  test('is what an echo is compared with: what is read now, and what ended a moment ago', async () => {
    const v = voice()
    v.it.say({ text: 'One.', language: 'en' })
    v.it.say({ text: 'Two.', language: 'en' })
    await settled()
    expect(v.it.recent(300)).toBe('One.')
    v.later(1_000)
    await v.service.next()
    expect(v.it.recent(300)).toBe('One. Two.')
    v.later(500)
    expect(v.it.recent(300)).toBe('Two.')
    expect(v.it.recent(600)).toBe('One. Two.')
    await v.service.next()
    v.later(5_000)
    expect(v.it.recent(300)).toBe('')
  })

  test('softer while somebody may speak, and loud again after a stop', async () => {
    const v = voice()
    v.it.say({ text: 'One.', language: 'en' })
    await settled()
    v.it.soften(true)
    expect(v.service.soft).toEqual([true])
    v.it.stop()
    expect(v.service.soft).toEqual([true, false])
    expect(v.it.loudness()).toBe(0.5)
  })
})
