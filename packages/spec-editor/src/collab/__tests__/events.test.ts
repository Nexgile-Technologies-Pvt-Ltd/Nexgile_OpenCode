/** SPC-02 step 11, the browser side: subscribeProjectEvents on a fake EventSource. */
import { describe, expect, test } from 'bun:test'
import { parseProjectEvent, projectEventsUrl, subscribeProjectEvents, type EventSourceLike, type ProjectEvent, type ProjectEventsStatus } from '../events.ts'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const PROJECT = '01a2273d-97a2-7000-9e62-0000000000b1'
const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'

const event = (id: string, over: Partial<ProjectEvent> = {}): ProjectEvent => ({
  id,
  type: 'document.changed',
  verb: 'specs.document.changed',
  objectType: 'document',
  objectId: DOC,
  documentId: DOC,
  at: '2026-11-29T08:34:00.000Z',
  ...over,
})

class FakeEventSource implements EventSourceLike {
  static made: FakeEventSource[] = []
  readyState = 0
  onopen: ((ev: unknown) => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  closed = false
  constructor(
    readonly url: string,
    readonly init: { withCredentials: boolean },
  ) {
    FakeEventSource.made.push(this)
  }
  open() {
    this.readyState = 1
    this.onopen?.({})
  }
  send(data: string) {
    this.onmessage?.({ data })
  }
  /** A dropped connection the browser reconnects itself (readyState back to connecting). */
  drop() {
    this.readyState = 0
    this.onerror?.({})
  }
  /** An error answer: the browser closes the source for good. */
  fail() {
    this.readyState = 2
    this.onerror?.({})
  }
  close() {
    this.closed = true
    this.readyState = 2
  }
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

describe('subscribeProjectEvents', () => {
  test('connects with credentials, passes each event on, and ignores what is not an event', () => {
    FakeEventSource.made = []
    const seen: ProjectEvent[] = []
    const statuses: ProjectEventsStatus[] = []
    const sub = subscribeProjectEvents(ORG, PROJECT, (e) => seen.push(e), { EventSource: FakeEventSource, baseUrl: 'http://api.test/', onStatus: (s) => statuses.push(s) })
    const es = FakeEventSource.made[0] as FakeEventSource
    expect(es.url).toBe(`http://api.test/api/v1/orgs/${ORG}/spec-projects/${PROJECT}/events`)
    expect(es.init).toEqual({ withCredentials: true })
    es.open()
    es.send(JSON.stringify(event('7')))
    es.send('not json')
    es.send(JSON.stringify({ ...event('8'), id: 'x' }))
    es.send(JSON.stringify(event('9', { documentId: undefined, type: 'comment.changed', objectType: 'comment' })))
    expect(seen.map((e) => [e.id, e.type])).toEqual([
      ['7', 'document.changed'],
      ['9', 'comment.changed'],
    ])
    expect(seen[1]).not.toHaveProperty('documentId')
    sub.close()
    expect(es.closed).toBe(true)
    expect(statuses).toEqual(['connecting', 'open', 'closed'])
  })

  test('a dropped connection is the browser’s to resume; an error answer makes a new source with ?lastEventId= after a backoff', async () => {
    FakeEventSource.made = []
    const seen: string[] = []
    const sub = subscribeProjectEvents(ORG, PROJECT, (e) => seen.push(e.id), { EventSource: FakeEventSource, backoff: { minMs: 5, maxMs: 20 }, random: () => 0 })
    const first = FakeEventSource.made[0] as FakeEventSource
    first.open()
    first.send(JSON.stringify(event('41')))
    first.drop()
    await tick(30)
    expect(FakeEventSource.made).toHaveLength(1)
    first.fail()
    expect(first.closed).toBe(true)
    await tick(30)
    const second = FakeEventSource.made[1] as FakeEventSource
    expect(second.url).toBe(`/api/v1/orgs/${ORG}/spec-projects/${PROJECT}/events?lastEventId=41`)
    second.send(JSON.stringify(event('42')))
    expect(seen).toEqual(['41', '42'])
    // an error before the first open backs off longer each time
    second.fail()
    await tick(30)
    expect(FakeEventSource.made).toHaveLength(3)
    sub.close()
    ;(FakeEventSource.made[2] as FakeEventSource).fail()
    await tick(60)
    expect(FakeEventSource.made).toHaveLength(3)
  })

  test('a page that kept its last event resumes from it', () => {
    FakeEventSource.made = []
    subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource, lastEventId: '100' }).close()
    expect(FakeEventSource.made[0]?.url).toEndWith('/events?lastEventId=100')
  })
})

describe('parseProjectEvent and projectEventsUrl', () => {
  test('an event has string fields and a decimal id; documentId is optional', () => {
    expect(parseProjectEvent(JSON.stringify(event('1')))).toEqual(event('1'))
    expect(parseProjectEvent(JSON.stringify({ ...event('1'), documentId: 5 }))).toBeNull()
    expect(parseProjectEvent(JSON.stringify({ ...event('1'), verb: undefined }))).toBeNull()
    expect(parseProjectEvent('[]')).toBeNull()
    expect(parseProjectEvent('null')).toBeNull()
  })

  test('the URL escapes its ids and only takes a decimal lastEventId', () => {
    expect(projectEventsUrl('', 'a/b', 'c', 'x')).toBe('/api/v1/orgs/a%2Fb/spec-projects/c/events')
    expect(projectEventsUrl('http://h', ORG, PROJECT, '12')).toBe(`http://h/api/v1/orgs/${ORG}/spec-projects/${PROJECT}/events?lastEventId=12`)
  })
})

describe('what events.ts loads (SPC-16: the web Specs area imports it on every project page)', () => {
  test('only its backoff, never the co-editing provider or yjs', async () => {
    const source = await Bun.file(new URL('../events.ts', import.meta.url)).text()
    const imports = [...source.matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].map(m => m[1])
    expect(imports).toEqual(['./backoff.ts'])
    const backoff = await Bun.file(new URL('../backoff.ts', import.meta.url)).text()
    expect(backoff).not.toMatch(/^import\s/m)
  })

  test('the provider still exports the same backoff', async () => {
    const provider = await import('../provider.ts')
    const backoff = await import('../backoff.ts')
    expect(provider.backoffDelay).toBe(backoff.backoffDelay)
    expect(backoff.backoffDelay(0, 500, 30_000, () => 0)).toBe(500)
    expect(backoff.backoffDelay(3, 500, 30_000, () => 1)).toBe(4_000)
    expect(backoff.backoffDelay(30, 500, 30_000, () => 0.5)).toBe(22_500)
  })
})
