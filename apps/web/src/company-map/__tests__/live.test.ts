/** The stream of changes of the company map (CMP-4). */
import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'
import type { CompanyMapEvent } from '@nexgile/platform-client'
import { MapLive } from '../live'

/** A server whose streams a test writes into and ends. */
function server(answers: (() => never)[] = []) {
  const opened: { lastEventId: string | null; signal: AbortSignal; send(text: string): void; end(): void }[] = []
  const open = async (lastEventId: string | null, signal: AbortSignal) => {
    const no = answers.shift()
    if (no) no()
    let out!: ReadableStreamDefaultController<Uint8Array>
    const body = new ReadableStream<Uint8Array>({ start: (controller) => { out = controller } })
    opened.push({ lastEventId, signal, send: (text) => out.enqueue(new TextEncoder().encode(text)), end: () => out.close() })
    return new Response(body)
  }
  return { opened, live: new MapLive(open) }
}
const changed = (id: string, revision = 2): CompanyMapEvent => ({ type: 'entry', kind: 'number', id, change: 'written', revision, by: null })
const line = (event: unknown, id?: number) => `${id === undefined ? '' : `id: ${id}\n`}data: ${JSON.stringify(event)}\n\n`
/** What is already done, without waiting for a timer. */
const settle = async () => { for (let at = 0; at < 20; at++) await Promise.resolve() }

const page = new EventTarget() as EventTarget & { visibilityState: string }
const before = globalThis.document
beforeEach(() => { jest.useFakeTimers(); page.visibilityState = 'visible'; globalThis.document = page as unknown as Document })
afterEach(() => { jest.useRealTimers(); globalThis.document = before })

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
    const no = (status: number) => () => { throw Object.assign(new Error('no'), { status }) }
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
})
