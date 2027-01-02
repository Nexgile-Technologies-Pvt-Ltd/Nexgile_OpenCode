/** The stream of changes of the company map (CMP-4). */
import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from 'bun:test'
import { PlatformApiError, type CompanyMapEvent, type PlatformClient } from '@nexgile/platform-client'
import { StreamWay } from '../../notifications/stream-way'
import { platform } from '../../shell/platform'
import { noticingClient } from '../../shell/unread-answers'
import { MapLive } from '../live'

/** A server whose streams a test writes into and ends. `isHeld`: something on the way keeps to itself what it says. */
function server(answers: (() => never)[] = [], on: { isHeld?: boolean } = {}) {
  const opened: { lastEventId: string | null; window: string; page: string | null; signal: AbortSignal; send(text: string): void; end(): void }[] = []
  const asked: (string | null)[] = []
  const open = async ({ lastEventId, window, page }: { lastEventId: string | null; window: string; page: string | null }, signal: AbortSignal) => {
    asked.push(page)
    const no = answers.shift()
    if (no) no()
    let out!: ReadableStreamDefaultController<Uint8Array>
    const body = new ReadableStream<Uint8Array>({ start: (controller) => { out = controller } })
    opened.push({ lastEventId, window, page, signal, send: (text) => out.enqueue(new TextEncoder().encode(text)), end: () => out.close() })
    // as the service greets each stream
    if (!on.isHeld) opened.at(-1)!.send('retry: 3000\n: connected\n\n')
    return new Response(body)
  }
  const live = new MapLive(open, new StreamWay())
  const subscribe = live.subscribe.bind(live)
  live.subscribe = (listener) => {
    const end = subscribe(listener)
    ends.push(end)
    return end
  }
  return { opened, asked, live }
}
/** What still listens when a test is over, so that the next one is alone. */
const ends: (() => void)[] = []
const no = (status: number) => () => { throw Object.assign(new Error('no'), { status }) }
const changed = (id: string, revision = 2): CompanyMapEvent => ({ type: 'entry', kind: 'number', id, change: 'written', revision, by: null })
const line = (event: unknown, id?: number) => `${id === undefined ? '' : `id: ${id}\n`}data: ${JSON.stringify(event)}\n\n`
/** What is already done, without waiting for a timer. */
const settle = async () => { for (let at = 0; at < 20; at++) await Promise.resolve() }

const page = new EventTarget() as EventTarget & { visibilityState: string }
const before = globalThis.document
beforeEach(() => { jest.useFakeTimers(); page.visibilityState = 'visible'; globalThis.document = page as unknown as Document })
afterEach(() => { for (const end of ends.splice(0)) end(); jest.useRealTimers(); globalThis.document = before })

describe('the stream of the map', () => {
  test('is one for everybody who listens, and ends with the last of them', async () => {
    const { opened, live } = server()
    const heard: string[] = []
    const first = live.subscribe((event) => heard.push(`a ${event.type}`))
    const second = live.subscribe((event) => heard.push(`b ${event.type}`))
    await settle()
    expect(opened).toHaveLength(1)
    opened[0]!.send(line(changed('turnover'), 7))
    await settle()
    expect(heard).toEqual(['a entry', 'b entry'])
    first()
    expect(opened[0]!.signal.aborted).toBe(false)
    second()
    expect(opened[0]!.signal.aborted).toBe(true)
  })

  test('goes on where it stopped after the line was gone, and says nothing twice', async () => {
    const { opened, live } = server()
    const heard: CompanyMapEvent[] = []
    live.subscribe((event) => heard.push(event))
    await settle()
    opened[0]!.send(line(changed('turnover'), 7))
    await settle()
    opened[0]!.end()
    await settle()
    jest.advanceTimersByTime(3_000)
    await settle()
    expect(opened.map(({ lastEventId }) => lastEventId)).toEqual([null, '7'])
    expect(heard).toEqual([changed('turnover')])
  })

  test('has everything read again after a gap that nobody can fill', async () => {
    const { opened, live } = server()
    const heard: CompanyMapEvent[] = []
    live.subscribe((event) => heard.push(event))
    await settle()
    opened[0]!.end()
    await settle()
    jest.advanceTimersByTime(3_000)
    await settle()
    expect(opened).toHaveLength(2)
    expect(heard).toEqual([{ type: 'map' }])
  })

  test('waits longer after each failure, and asks no more when the right is gone', async () => {
    const { opened, live } = server([no(503), no(503), no(403)])
    live.subscribe(() => {})
    await settle()
    jest.advanceTimersByTime(3_000); await settle()
    jest.advanceTimersByTime(5_999); await settle()
    expect(opened).toHaveLength(0)
    jest.advanceTimersByTime(1); await settle()
    jest.advanceTimersByTime(600_000); await settle()
    expect(opened).toHaveLength(0)
  })

  test('passes over what it does not know', async () => {
    const { opened, live } = server()
    const heard: CompanyMapEvent[] = []
    live.subscribe((event) => heard.push(event))
    await settle()
    opened[0]!.send(`: alive\n\n${line({ type: 'later' })}data: {\n\n${line({ type: 'map' })}`)
    await settle()
    expect(heard).toEqual([{ type: 'map' }])
  })

  test('is let go in a page that nobody looks at, and comes back with it', async () => {
    const { opened, live } = server()
    live.subscribe(() => {})
    await settle()
    page.visibilityState = 'hidden'
    page.dispatchEvent(new Event('visibilitychange'))
    jest.advanceTimersByTime(59_999)
    expect(opened[0]!.signal.aborted).toBe(false)
    jest.advanceTimersByTime(1)
    expect(opened[0]!.signal.aborted).toBe(true)
    page.visibilityState = 'visible'
    page.dispatchEvent(new Event('visibilitychange'))
    await settle()
    expect(opened).toHaveLength(2)
  })

  test('stays closed in a page that nobody looks at when the computer wakes up or is online again, until somebody looks', async () => {
    const browser = globalThis as { window?: unknown }
    const was = browser.window
    browser.window = new EventTarget()
    try {
      const { opened, live } = server()
      const end = live.subscribe(() => {})
      await settle()
      ;(browser.window as EventTarget).dispatchEvent(new Event('online'))
      await settle()
      expect(opened).toHaveLength(2)
      page.visibilityState = 'hidden'
      page.dispatchEvent(new Event('visibilitychange'))
      jest.advanceTimersByTime(60_000)
      ;(browser.window as EventTarget).dispatchEvent(new Event('online'))
      await settle()
      expect([opened.length, opened[1]!.signal.aborted]).toEqual([2, true])
      page.visibilityState = 'visible'
      page.dispatchEvent(new Event('visibilitychange'))
      await settle()
      expect(opened).toHaveLength(3)
      end()
    } finally {
      browser.window = was
    }
  })

  test('names its page each time, so that the service ends the one it had before; a platform that does not know the word is asked without it', async () => {
    const { opened, live } = server()
    live.subscribe(() => {})
    for (let drop = 0; drop < 4; drop++) {
      await settle()
      opened.at(-1)!.end()
      await settle()
      jest.advanceTimersByTime(3_000)
    }
    await settle()
    expect([opened.length, new Set(opened.map(({ page }) => page)).size, opened[0]!.page]).toEqual([5, 1, expect.any(String)])

    // a release is taken back, and the newer one comes again: dead lines would be counted there without the name
    const older = server([no(400), () => undefined as never, no(400)])
    older.live.subscribe(() => {})
    await settle()
    expect([older.asked, older.opened.length]).toEqual([[expect.any(String), null], 1])
    older.opened[0]!.end()
    await settle()
    jest.advanceTimersByTime(3_000)
    await settle()
    expect(older.asked.slice(2)).toEqual([older.asked[0]!, null])
    older.opened[1]!.end()
    await settle()
    jest.advanceTimersByTime(3_000)
    await settle()
    expect([older.asked.slice(4), older.opened.length]).toEqual([[older.asked[0]!], 3])
    const other = server()
    other.live.subscribe(() => {})
    await settle()
    expect(other.opened[0]!.page).not.toBe(opened[0]!.page)
  })

  test('without a stream everything is read again each half minute, for as long as somebody looks, and no more once there is one (#2563)', async () => {
    // there is no place for one more, for two minutes
    const { opened, live } = server(Array.from({ length: 6 }, () => no(429)))
    const heard: string[] = []
    const end = live.subscribe((event) => heard.push(event.type))
    const pass = async (seconds: number) => { for (let at = 0; at < seconds; at++) { jest.advanceTimersByTime(1_000); await settle() } }
    await settle()
    await pass(29)
    expect(heard).toEqual([])
    await pass(1)
    expect(heard).toEqual(['map'])
    await pass(60)
    expect([heard.length, opened.length]).toEqual([3, 0])
    page.visibilityState = 'hidden'
    await pass(60)
    expect(heard).toHaveLength(3)
    page.visibilityState = 'visible'
    await pass(60)
    expect(opened).toHaveLength(1)
    const before = heard.length
    for (let at = 0; at < 4; at++) { opened[0]!.send(': heartbeat\n\n'); await settle(); await pass(25) }
    expect(heard).toHaveLength(before)
    end()
    await pass(120)
    expect([heard.length, opened.length]).toEqual([before, 1])
  })

  test('where something on the way holds streams back it reads again in the same way, and opens one more stream only after some minutes', async () => {
    const { opened, live } = server([], { isHeld: true })
    const heard: string[] = []
    const lines: unknown[] = []
    live.hearLine({ onLine: (window) => lines.push(window), onPeople: () => {} })
    live.subscribe((event) => heard.push(event.type))
    await settle()
    for (let at = 0; at < 120; at++) { jest.advanceTimersByTime(1_000); await settle() }
    expect([opened.length, opened[0]!.signal.aborted, heard, lines]).toEqual([1, true, ['map', 'map', 'map', 'map'], []])
    // somebody was away and looks again: they do not wait for the next half minute
    jest.advanceTimersByTime(5_000)
    page.visibilityState = 'hidden'
    page.dispatchEvent(new Event('visibilitychange'))
    page.visibilityState = 'visible'
    page.dispatchEvent(new Event('visibilitychange'))
    expect(heard).toHaveLength(5)
  })

  test('what the page could not read, because nobody answered, is read again once somebody does, and not after the last one went', async () => {
    const windowBefore = globalThis.window
    globalThis.window = new EventTarget() as never
    const answers = spyOn(platform, 'call').mockRejectedValue(new Error('away'))
    const unread = noticingClient({ call: () => Promise.reject(new PlatformApiError({ message: 'no', status: 0, code: 'network', method: 'GET' })) } as unknown as PlatformClient)
    const reads = () => (unread.call as unknown as () => Promise<unknown>)().catch(() => {})
    const pass = async (seconds: number) => { for (let at = 0; at < seconds; at++) { jest.advanceTimersByTime(1_000); await settle() } }
    try {
      const way = { isHeld: false }
      const { opened, live } = server([], way)
      const heard: string[] = []
      const end = live.subscribe((event) => heard.push(event.type))
      await settle()
      opened[0]!.send(line(changed('turnover'), 7))
      await reads()
      await pass(20)
      expect(heard).toEqual(['entry'])
      answers.mockResolvedValue({} as never)
      await pass(5)
      expect(heard).toEqual(['entry', 'map'])
      // the line is dead and nobody says so: the next stream says nothing either, which is not because streams are held back
      way.isHeld = true
      await pass(50)
      expect(opened).toHaveLength(2)
      await pass(10)
      heard.length = 0
      way.isHeld = false
      await reads()
      await pass(15)
      expect([opened.length, heard.includes('map')]).toEqual([3, true])
      opened[2]!.send(line(changed('turnover', 3), 8))
      await settle()
      expect(heard.at(-1)).toBe('entry')
      await reads()
      end()
      heard.length = 0
      await pass(60)
      expect(heard).toEqual([])
    } finally {
      answers.mockRestore()
      globalThis.window = windowBefore
    }
  })

  test('nobody who may not read the map any more is asked to read it again', async () => {
    const { live } = server([no(403)])
    const heard: string[] = []
    live.subscribe((event) => heard.push(event.type))
    await settle()
    jest.advanceTimersByTime(120_000)
    expect(heard).toEqual([])
  })

  test('has a name for each stream, and tells who looks only to whoever asks for it', async () => {
    const { opened, live } = server()
    const heard: string[] = []
    const people = { type: 'people', people: [{ id: '00000000-0000-4000-8000-0000000000a1', name: 'Mia', open: ['object/order'] }], more: 0 } as const
    const stop = live.subscribe((event) => heard.push(event.type))
    await settle()
    // somebody who comes later hears the name at once
    const lines: unknown[] = []
    const deaf = live.hearLine({ onLine: (window) => lines.push(window), onPeople: (event) => lines.push(event.people[0]?.name) })
    opened[0]!.send(line(people, 1))
    await settle()
    expect([heard, lines]).toEqual([[], [opened[0]!.window, 'Mia']])
    opened[0]!.end()
    await settle()
    jest.advanceTimersByTime(3_000)
    await settle()
    expect(opened[1]!.window).not.toBe(opened[0]!.window)
    expect(lines.slice(2)).toEqual([null, opened[1]!.window])
    stop()
    expect(lines.at(-1)).toBe(null)
    deaf()
  })
})
