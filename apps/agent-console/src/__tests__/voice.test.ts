import { beforeEach, describe, expect, test } from 'bun:test'
import { Voice } from '../state/voice.ts'

/** A clock that goes on when the test says so. */
let now: number
let timers: Map<number, { at: number; run: () => void }>
let isShut: boolean
let voice: Voice
/** What came into the box, with the time: each sentence that is new there is read out once. */
let heard: string[]

const goOn = (ms: number): void => {
  const end = now + ms
  for (;;) {
    const next = [...timers].filter(([, { at }]) => at <= end).sort(([, a], [, b]) => a.at - b.at)[0]
    if (!next) break
    timers.delete(next[0])
    now = Math.max(now, next[1].at)
    next[1].run()
  }
  now = end
}

beforeEach(() => {
  now = 0
  timers = new Map()
  isShut = false
  heard = []
  let last = 0
  voice = new Voice({
    now: () => now,
    isShut: () => isShut,
    setTimer: (run, ms) => {
      timers.set(++last, { at: now + ms, run })
      return last
    },
    clearTimer: (timer) => void timers.delete(timer),
  })
  let seen = 0
  voice.subscribe(() => {
    const said = voice.get()
    if (said && said.id !== seen) heard.push(`${now}: ${said.sentences.join(' ')}`)
    seen = said?.id ?? seen
  })
})

describe('the voice of the Console', () => {
  test('says a sentence once, when the focus rests', () => {
    voice.moved()
    voice.say('It is done.')
    goOn(200)
    voice.moved()
    goOn(200)
    expect(heard).toEqual([])
    goOn(60_000)
    expect(heard).toEqual(['550: It is done.'])
  })

  test('waits for a page that is on its way, and then until the focus rests on its heading', () => {
    voice.say('It is done.')
    goOn(100)
    const isThere = voice.hold()
    goOn(900)
    expect(heard).toEqual([])
    isThere()
    voice.moved()
    goOn(349)
    expect(heard).toEqual([])
    goOn(1)
    expect(heard).toEqual(['1350: It is done.'])
    // said twice, it ends nothing twice
    isThere()
    goOn(60_000)
    expect(heard).toHaveLength(1)
  })

  test('waits no longer than five seconds for a page that does not come, and holds nothing back when nothing is to be said', () => {
    voice.hold()
    goOn(5000)
    voice.say('It is done.')
    goOn(4999)
    expect(heard).toEqual([])
    goOn(1)
    expect(heard).toEqual(['10000: It is done.'])
  })

  test('comes after the heading also when the page has taken longer than anybody waits otherwise', () => {
    const isThere = voice.hold()
    voice.say('It is done.')
    goOn(3000)
    isThere()
    voice.moved()
    goOn(349)
    expect(heard).toEqual([])
    goOn(1)
    expect(heard).toEqual(['3350: It is done.'])
  })

  test('waits for the last of two pages that are on their way', () => {
    const [one, other] = [voice.hold(), voice.hold()]
    voice.say('It is done.')
    one()
    goOn(500)
    expect(heard).toEqual([])
    other()
    goOn(350)
    expect(heard).toEqual(['850: It is done.'])
  })

  test('comes after a page that takes four steps, and longer than five seconds', () => {
    voice.say('It is done.')
    let isThere = voice.hold()
    for (let step = 0; step < 4; step += 1) {
      goOn(2000)
      // the next part begins to come before the last one has said that it is there, as on the page
      const isNextThere = voice.hold()
      isThere()
      voice.moved()
      isThere = isNextThere
    }
    expect(heard).toEqual([])
    isThere()
    goOn(350)
    expect(heard).toEqual(['8350: It is done.'])
  })

  test('waits no longer than 15 seconds for a page that goes on and on to ask', () => {
    voice.say('It is done.')
    for (let ms = 0; ms < 20_000; ms += 1000) {
      const isThere = voice.hold()
      goOn(1000)
      isThere()
    }
    expect(heard).toEqual(['15000: It is done.'])
  })

  test('says it after two seconds also to somebody who goes on and on', () => {
    voice.say('It is done.')
    for (let ms = 0; ms < 5000; ms += 100) {
      goOn(100)
      voice.moved()
    }
    expect(heard).toEqual(['2000: It is done.'])
  })

  test('says the same twice when it was done twice', () => {
    voice.say('It is done.')
    goOn(1000)
    voice.say('It is done.')
    goOn(1000)
    expect(heard).toEqual(['350: It is done.', '1350: It is done.'])
  })

  test('says both of two results that come together, in their order', () => {
    voice.say('The first is done.')
    voice.say('The second is done.')
    goOn(1000)
    expect(heard).toEqual(['350: The first is done. The second is done.'])
  })

  test('says only the newest of one place', () => {
    const from = {}
    voice.say('It is being checked.', { from })
    voice.say('It is done.', { from })
    voice.say('It is over.', { from: {} })
    voice.say('', { from: {} })
    goOn(1000)
    expect(heard).toEqual(['350: It is done. It is over.'])
  })

  test('says nothing of what was taken back in time', () => {
    const from = {}
    voice.say('The Runtime does not answer.', { from })
    voice.say('', { from })
    goOn(1000)
    expect(heard).toEqual([])
  })

  test('leaves out what holds no longer when its moment comes, and then says what the page has changed', () => {
    let isDone = false
    voice.say('Nothing was done: send it once more.', { isOutdated: () => isDone })
    goOn(200)
    isDone = true
    voice.say('Mia took it back.', { isAside: true })
    goOn(60_000)
    expect(heard).toEqual(['550: Mia took it back.'])
    voice.say('Nothing was done: send it once more.', { isOutdated: () => false })
    voice.say('Three more came.', { isAside: true })
    goOn(60_000)
    expect(heard.slice(1).map((one) => one.replace(/^\d+: /, ''))).toEqual(['Nothing was done: send it once more.'])
    voice.say('Nothing was done: send it once more.', { isOutdated: () => true })
    goOn(60_000)
    expect(heard).toHaveLength(2)
  })

  test('leaves out what the page has changed by itself when the person hears what became of what they did', () => {
    voice.say('Ada took it back.', { isAside: true })
    voice.say('You took it back.')
    goOn(1000)
    voice.say('Somebody else answered.', { isAside: true })
    goOn(1000)
    expect(heard).toEqual(['350: You took it back.', '1350: Somebody else answered.'])
  })

  test('waits until a dialog is closed, which shuts its box off', () => {
    isShut = true
    voice.say('It is done.')
    goOn(5000)
    expect(heard).toEqual([])
    isShut = false
    goOn(350)
    expect(heard).toEqual(['5250: It is done.'])
  })

  test('has nothing in its box when a dialog closes, so nothing is read out a second time', () => {
    voice.say('It is done.')
    goOn(1000)
    expect(voice.get()).not.toBeNull()
    voice.moved()
    expect(voice.get()).not.toBeNull()
    isShut = true
    voice.moved()
    expect(voice.get()).toBeNull()
  })

  test('does not hurry after a dialog that was open for long: what the screen reader says of the new place comes first there too', () => {
    voice.say('It is done.')
    isShut = true
    goOn(60_000)
    isShut = false
    voice.moved()
    goOn(340)
    expect(heard).toEqual([])
    goOn(20)
    expect(heard).toEqual(['60350: It is done.'])
  })

  test('leaves nothing behind for somebody who goes through the page later', () => {
    voice.say('It is done.')
    goOn(5000)
    expect(voice.get()).not.toBeNull()
    goOn(6000)
    expect(voice.get()).toBeNull()
    expect(timers.size).toBe(0)
  })
})
