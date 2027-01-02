/** SPC-02 step 11, the browser side: subscribeProjectEvents on a fake EventSource. */
import { describe, expect, test } from 'bun:test'
import { AGENTS_AT_WORK_EVENT, SPECS_EVENTS_READ_MS_MAX, SPECS_STREAM_ALIVE_EVENT } from '@nexgile/platform-client'
import {
  noteOwnRole,
  parseProjectEvent,
  projectEventsUrl,
  READ_BEFORE_MS,
  sharedProjectStreams,
  STREAM_ALIVE_EVENT,
  subscribeProjectEvents,
  tellMissed,
  tellProjectEvent,
  type EventSourceLike,
  type ProjectEvent,
  type ProjectEventsStatus,
  type SubscribeProjectEventsOptions,
  notePageIsAbout,
  notePageRead,
} from '../events.ts'
import { CROWD_ELSEWHERE_GAP_MS, CROWD_GAP_MS } from '../crowd.ts'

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
  /** The address without the page's own name, which is another one in each run. */
  readonly url: string
  readonly window: string | undefined
  constructor(
    url: string,
    readonly init: { withCredentials: boolean },
  ) {
    this.window = /[?&]window=([^&]+)/.exec(url)?.[1]
    this.url = url.replace(/[?&]window=[^&]+/, '')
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

/** An address without the time since the page began to read, which has tests of its own. */
const address = (es: FakeEventSource | undefined) => es?.url.replace(/[?&]readMs=[0-9]+$/, '')

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

describe('subscribeProjectEvents', () => {
  test('connects with credentials, passes each event on, and ignores what is not an event', () => {
    FakeEventSource.made = []
    const seen: ProjectEvent[] = []
    const statuses: ProjectEventsStatus[] = []
    const sub = subscribeProjectEvents(ORG, PROJECT, (e) => seen.push(e), { EventSource: FakeEventSource, baseUrl: 'http://api.test/', onStatus: (s) => statuses.push(s) })
    const es = FakeEventSource.made[0] as FakeEventSource
    expect(address(es)).toBe(`http://api.test/api/v1/orgs/${ORG}/spec-projects/${PROJECT}/events`)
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

  test('tells each subscriber when the server refused the stream, and not when a connection dropped', () => {
    FakeEventSource.made = []
    const refused: string[] = []
    const first = subscribeProjectEvents(ORG, PROJECT, () => {}, { EventSource: FakeEventSource, onRefused: () => refused.push('first') })
    const second = subscribeProjectEvents(ORG, PROJECT, () => {}, { EventSource: FakeEventSource, onRefused: () => refused.push('second') })
    const es = FakeEventSource.made[0] as FakeEventSource
    es.open()
    es.drop()
    expect(refused).toEqual([])
    es.fail()
    expect(refused).toEqual(['first', 'second'])
    first.close()
    second.close()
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
    // two changes at the same moment: the one with the lower number came second, and the next source goes on after the other
    second.send(JSON.stringify(event('44')))
    second.send(JSON.stringify(event('43')))
    expect(seen).toEqual(['41', '42', '44', '43'])
    // an error before the first open backs off longer each time
    second.fail()
    await tick(30)
    expect(FakeEventSource.made).toHaveLength(3)
    expect(FakeEventSource.made[2]?.url).toEndWith('/events?lastEventId=44')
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

  test('an event that the page found out by itself reaches every subscriber of the project, and what it resumes from stays', async () => {
    FakeEventSource.made = []
    const heard: string[] = []
    const options = { EventSource: FakeEventSource, backoff: { minMs: 1, maxMs: 1 }, random: () => 0 }
    const subs = [subscribeProjectEvents(ORG, PROJECT, (e) => heard.push(`one ${e.id}`), options), subscribeProjectEvents(ORG, PROJECT, (e) => heard.push(`two ${e.id}`), options)]
    const stream = FakeEventSource.made[0] as FakeEventSource
    stream.open()
    stream.send(JSON.stringify(event('7')))
    tellProjectEvent(event('99') as ProjectEvent, ORG, PROJECT, FakeEventSource)
    tellProjectEvent(event('100') as ProjectEvent, ORG, DOC, FakeEventSource)
    expect(heard).toEqual(['one 7', 'two 7', 'one 99', 'two 99'])
    stream.fail()
    await tick(20)
    expect(FakeEventSource.made.at(-1)?.url).toEndWith('lastEventId=7')
    for (const sub of subs) sub.close()
    tellProjectEvent(event('101') as ProjectEvent, ORG, PROJECT, FakeEventSource)
    expect(heard).toHaveLength(4)
  })

  test('names the role that the page read last for its person, in this project only, and shares the stream as before', async () => {
    FakeEventSource.made = []
    const project = '018f0000-0000-7000-8000-0000000000aa'
    noteOwnRole(project, 'editor')
    const one = subscribeProjectEvents(ORG, project, () => undefined, { EventSource: FakeEventSource, backoff: { minMs: 1, maxMs: 1 }, random: () => 0 })
    noteOwnRole(project, 'viewer')
    const two = subscribeProjectEvents(ORG, project, () => undefined, { EventSource: FakeEventSource })
    const other = subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource })
    expect(FakeEventSource.made.map((es) => address(es)?.replace(/^.*\/spec-projects\//, ''))).toEqual([`${project}/events?role=editor`, `${PROJECT}/events`])
    const first = FakeEventSource.made[0] as FakeEventSource
    first.open()
    first.send(JSON.stringify(event('7')))
    first.fail()
    await tick(20)
    expect(FakeEventSource.made.at(-1)?.url).toEndWith(`${project}/events?lastEventId=7&role=viewer`)
    for (const sub of [one, two, other]) sub.close()
  })
})

describe('what changes while the page is still loading (a work item stayed on the status of a moment before)', () => {
  /** A subscriber with a clock of its own; `tab` can be hidden from the start. */
  function page(over: Partial<SubscribeProjectEventsOptions> = {}) {
    FakeEventSource.made = []
    const clock = { ms: 5_000_000 }
    const statuses: ProjectEventsStatus[] = []
    const sub = subscribeProjectEvents(ORG, PROJECT, () => {}, {
      EventSource: FakeEventSource,
      now: () => clock.ms,
      onStatus: (s) => statuses.push(s),
      backoff: { minMs: 1, maxMs: 1 },
      ...over,
    })
    return { clock, statuses, sub, query: () => new URL(FakeEventSource.made.at(-1)!.url, 'http://h').search, last: () => FakeEventSource.made.at(-1) as FakeEventSource }
  }

  test('a new stream names how long ago the page began to read; one that opens in time needs no second read', () => {
    const p = page()
    expect(p.query()).toBe(`?readMs=${READ_BEFORE_MS}`)
    p.clock.ms += READ_BEFORE_MS
    p.last().open()
    expect(p.statuses).toEqual(['connecting', 'open'])
    p.sub.close()
  })

  test('a page that was read before it could listen: the first stream tells what came since, and the page needs no second read', () => {
    const readAt = 5_000_000 - 1_200
    notePageRead(PROJECT, readAt)
    // a part of the page opens the stream, before the page itself listens
    const part = page()
    expect(part.query()).toBe(`?readMs=${1_200 + READ_BEFORE_MS}`)
    const stream = part.last()
    const whole = page({ readAt })
    expect(FakeEventSource.made).toHaveLength(0)
    stream.open()
    expect(part.statuses).toEqual(['connecting', 'open'])
    expect(whole.statuses).toEqual(['connecting', 'open'])
    whole.sub.close()
    part.sub.close()
    // it was for that stream only
    const next = page()
    expect(next.query()).toBe(`?readMs=${READ_BEFORE_MS}`)
    next.sub.close()
  })

  test('a page that was read before a stream of others began, or before one that is open: it reads once more, and the others do not', () => {
    const readAt = 5_000_000 - 1_200
    const part = page()
    const stream = part.last()
    const whole = page({ readAt })
    stream.open()
    expect(part.statuses).toEqual(['connecting', 'open'])
    expect(whole.statuses).toEqual(['reconnecting', 'connecting', 'open'])
    notePageRead(PROJECT, readAt)
    const later = page({ readAt })
    expect(later.statuses).toEqual(['reconnecting', 'open'])
    for (const one of [later, whole, part]) one.sub.close()
    // nobody opened a stream for that note, and it does not wait for the next one
    const next = page()
    expect(next.query()).toBe(`?readMs=${READ_BEFORE_MS}`)
    next.sub.close()
    // a page that opens the stream itself needs no note
    const alone = page({ readAt })
    expect(alone.query()).toBe(`?readMs=${1_200 + READ_BEFORE_MS}`)
    alone.last().open()
    expect(alone.statuses).toEqual(['connecting', 'open'])
    alone.sub.close()
  })

  test('a request that waited longer than that for a free connection: the pages read once more, and only once', () => {
    const p = page()
    p.clock.ms += READ_BEFORE_MS + 1
    p.last().open()
    expect(p.statuses).toEqual(['connecting', 'reconnecting', 'open'])
    p.clock.ms += 60_000
    // the browser's own new connection: it says so itself
    p.last().drop()
    p.last().open()
    expect(p.statuses).toEqual(['connecting', 'reconnecting', 'open', 'reconnecting', 'open'])
    p.sub.close()
  })

  test('an error answer before the first event: the next stream names the whole time since the page began to read', async () => {
    const p = page()
    p.clock.ms += 2_500
    p.last().fail()
    await tick(20)
    expect(FakeEventSource.made).toHaveLength(2)
    expect(p.query()).toBe(`?readMs=${2_500 + READ_BEFORE_MS}`)
    p.clock.ms += 5_000
    p.last().open()
    // said by the error answer and by the new request, and not a third time
    expect(p.statuses).toEqual(['connecting', 'reconnecting', 'reconnecting', 'open'])
    p.sub.close()
  })

  test('the time has a longest value, and a clock that was set back does not make it negative', async () => {
    const late = page()
    late.clock.ms += 3_600_000
    late.last().fail()
    await tick(20)
    expect(late.query()).toBe(`?readMs=${SPECS_EVENTS_READ_MS_MAX}`)
    late.sub.close()

    const back = page()
    back.clock.ms -= 3_600_000
    back.last().fail()
    await tick(20)
    expect(back.query()).toBe(`?readMs=${READ_BEFORE_MS}`)
    back.sub.close()
  })

  test('a stream that goes on from an event does not name it: what came after that event is sent anyway', async () => {
    const p = page()
    p.last().open()
    p.last().send(JSON.stringify(event('41')))
    p.last().fail()
    await tick(20)
    expect(p.query()).toBe('?lastEventId=41')
    p.clock.ms += 5_000
    p.last().open()
    expect(p.statuses).toEqual(['connecting', 'open', 'reconnecting', 'reconnecting', 'open'])
    p.sub.close()
  })

  test('the pages of one project share a stream whenever they began', () => {
    const p = page()
    const again = subscribeProjectEvents(ORG, PROJECT, () => {}, { EventSource: FakeEventSource, now: () => p.clock.ms + 700 })
    expect(FakeEventSource.made).toHaveLength(1)
    again.close()
    p.sub.close()
  })
})

describe('one stream per project on a page (SAG-09 follow-up: six open requests to one host queued the chat’s Cancel)', () => {
  test('subscribers of one project share one EventSource; a later one hears its status at once; the last close closes it', () => {
    FakeEventSource.made = []
    const a: string[] = []
    const b: string[] = []
    const statusA: ProjectEventsStatus[] = []
    const statusB: ProjectEventsStatus[] = []
    const subA = subscribeProjectEvents(ORG, PROJECT, (e) => a.push(e.id), { EventSource: FakeEventSource, onStatus: (s) => statusA.push(s) })
    const es = FakeEventSource.made[0] as FakeEventSource
    es.open()
    es.send(JSON.stringify(event('1')))
    const subB = subscribeProjectEvents(ORG, PROJECT, (e) => b.push(e.id), { EventSource: FakeEventSource, onStatus: (s) => statusB.push(s) })
    const subC = subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource })
    expect(FakeEventSource.made).toHaveLength(1)
    expect(sharedProjectStreams(FakeEventSource)).toBe(1)
    es.send(JSON.stringify(event('2')))
    expect(a).toEqual(['1', '2'])
    expect(b).toEqual(['2'])
    es.drop()
    expect(statusA).toEqual(['connecting', 'open', 'reconnecting'])
    expect(statusB).toEqual(['open', 'reconnecting'])
    subA.close()
    subC.close()
    expect(es.closed).toBe(false)
    expect(statusA.at(-1)).toBe('closed')
    es.open()
    es.send(JSON.stringify(event('3')))
    expect(a).toEqual(['1', '2'])
    expect(b).toEqual(['2', '3'])
    subB.close()
    subB.close()
    expect(es.closed).toBe(true)
    expect(statusB).toEqual(['open', 'reconnecting', 'open', 'closed'])
    expect(sharedProjectStreams(FakeEventSource)).toBe(0)
    // after the last one closed, the next subscriber opens a new stream
    subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource }).close()
    expect(FakeEventSource.made).toHaveLength(2)
  })

  test('another project, another API origin and a subscriber with its own lastEventId each get their own stream', () => {
    FakeEventSource.made = []
    const subs = [
      subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource }),
      subscribeProjectEvents(ORG, DOC, () => undefined, { EventSource: FakeEventSource }),
      subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource, baseUrl: 'http://api.test' }),
      subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource, lastEventId: '5' }),
      subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource, baseUrl: '/' }),
    ]
    expect(FakeEventSource.made.map(address)).toEqual([
      `/api/v1/orgs/${ORG}/spec-projects/${PROJECT}/events`,
      `/api/v1/orgs/${ORG}/spec-projects/${DOC}/events`,
      `http://api.test/api/v1/orgs/${ORG}/spec-projects/${PROJECT}/events`,
      `/api/v1/orgs/${ORG}/spec-projects/${PROJECT}/events?lastEventId=5`,
    ])
    expect(sharedProjectStreams(FakeEventSource)).toBe(3)
    for (const s of subs) s.close()
    expect(FakeEventSource.made.every((e) => e.closed)).toBe(true)
    expect(sharedProjectStreams(FakeEventSource)).toBe(0)
  })

  test('a shared stream resumes from the last event after an error answer, for every subscriber', async () => {
    FakeEventSource.made = []
    const a: string[] = []
    const b: string[] = []
    const opts = { EventSource: FakeEventSource, backoff: { minMs: 5, maxMs: 20 }, random: () => 0 }
    const subA = subscribeProjectEvents(ORG, PROJECT, (e) => a.push(e.id), opts)
    const subB = subscribeProjectEvents(ORG, PROJECT, (e) => b.push(e.id), opts)
    const first = FakeEventSource.made[0] as FakeEventSource
    first.open()
    first.send(JSON.stringify(event('41')))
    first.fail()
    await tick(30)
    const second = FakeEventSource.made[1] as FakeEventSource
    expect(second.url).toEndWith('/events?lastEventId=41')
    second.send(JSON.stringify(event('42')))
    expect(a).toEqual(['41', '42'])
    expect(b).toEqual(['41', '42'])
    subA.close()
    subB.close()
    expect(second.closed).toBe(true)
  })

  test('a subscriber that throws does not keep the event from the others; its error is thrown on its own', () => {
    FakeEventSource.made = []
    const thrown: (() => void)[] = []
    const queue = globalThis.queueMicrotask
    globalThis.queueMicrotask = (cb: () => void) => void thrown.push(cb)
    try {
      const b: string[] = []
      const subA = subscribeProjectEvents(ORG, PROJECT, () => { throw new Error('page broke') }, { EventSource: FakeEventSource })
      const subB = subscribeProjectEvents(ORG, PROJECT, (e) => b.push(e.id), { EventSource: FakeEventSource })
      ;(FakeEventSource.made[0] as FakeEventSource).send(JSON.stringify(event('7')))
      expect(b).toEqual(['7'])
      expect(thrown).toHaveLength(1)
      expect(() => thrown[0]?.()).toThrow('page broke')
      subA.close()
      subB.close()
    } finally {
      globalThis.queueMicrotask = queue
    }
  })
})

describe('what agents do in the project (SHL-4)', () => {
  /** A source as a browser has it: an event with a name goes to who listens for that name, and never to `onmessage`. */
  class NamedEventSource extends FakeEventSource {
    private readonly listeners = new Map<string, Array<() => void>>()
    addEventListener(name: string, listener: () => void) {
      this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener])
    }
    sendNamed(name: string) {
      for (const listener of this.listeners.get(name) ?? []) listener()
    }
  }
  const last = () => FakeEventSource.made.at(-1) as NamedEventSource

  test('an event with a name of its own reaches who asked for it over the shared stream, and nobody else’s onEvent', () => {
    FakeEventSource.made = []
    const heard: string[] = []
    const plain = subscribeProjectEvents(ORG, PROJECT, (e) => heard.push(`plain ${e.id}`), { EventSource: NamedEventSource })
    const agents = subscribeProjectEvents(ORG, PROJECT, (e) => heard.push(`agents ${e.id}`), { EventSource: NamedEventSource, onAgentsAtWork: () => heard.push('at work') })
    expect(FakeEventSource.made).toHaveLength(1)
    last().open()
    last().sendNamed(AGENTS_AT_WORK_EVENT)
    last().sendNamed('an-event-of-next-year')
    last().send(JSON.stringify(event('7')))
    expect(heard).toEqual(['at work', 'plain 7', 'agents 7'])
    agents.close()
    last().sendNamed(AGENTS_AT_WORK_EVENT)
    expect(heard).toHaveLength(3)
    plain.close()
  })

  test('after an error answer the new stream hears it too, and resumes from the last document event', async () => {
    FakeEventSource.made = []
    let heard = 0
    const sub = subscribeProjectEvents(ORG, PROJECT, () => {}, { EventSource: NamedEventSource, backoff: { minMs: 1, maxMs: 1 }, onAgentsAtWork: () => heard++ })
    last().open()
    last().send(JSON.stringify(event('41')))
    last().sendNamed(AGENTS_AT_WORK_EVENT)
    last().fail()
    await Bun.sleep(20)
    expect(FakeEventSource.made).toHaveLength(2)
    expect(last().url).toContain('lastEventId=41')
    last().open()
    last().sendNamed(AGENTS_AT_WORK_EVENT)
    expect(heard).toBe(2)
    sub.close()
  })
})

describe('a tab nobody sees holds no stream (six open tabs took all six connections a browser gives one host over HTTP/1.1)', () => {
  const tab = (state: 'visible' | 'hidden') => {
    const listeners = new Set<() => void>()
    return {
      listeners,
      hidden: () => state === 'hidden',
      onChange: (l: () => void) => {
        listeners.add(l)
        return () => void listeners.delete(l)
      },
      turn: (to: 'visible' | 'hidden') => {
        state = to
        for (const l of [...listeners]) l()
      },
    }
  }
  const openNow = () => FakeEventSource.made.filter((e) => !e.closed)

  test('a hidden tab closes its stream after a while; shown again, it resumes from the last event and its pages read again', async () => {
    FakeEventSource.made = []
    const seen: string[] = []
    const statuses: ProjectEventsStatus[] = []
    const visibility = tab('visible')
    const sub = subscribeProjectEvents(ORG, PROJECT, (e) => seen.push(e.id), { EventSource: FakeEventSource, visibility, hiddenCloseMs: 20, onStatus: (s) => statuses.push(s) })
    const first = FakeEventSource.made[0] as FakeEventSource
    first.open()
    first.send(JSON.stringify(event('41')))
    visibility.turn('hidden')
    expect(openNow()).toHaveLength(1)
    await tick(40)
    expect(openNow()).toHaveLength(0)
    visibility.turn('visible')
    expect(openNow().map((e) => e.url)).toEqual([`/api/v1/orgs/${ORG}/spec-projects/${PROJECT}/events?lastEventId=41`])
    const second = openNow()[0] as FakeEventSource
    second.open()
    second.send(JSON.stringify(event('42')))
    expect(seen).toEqual(['41', '42'])
    expect(statuses).toEqual(['connecting', 'open', 'reconnecting', 'open'])
    sub.close()
    expect(openNow()).toHaveLength(0)
    expect(visibility.listeners.size).toBe(0)
  })

  test('a look at another tab and back keeps the stream', async () => {
    FakeEventSource.made = []
    const visibility = tab('visible')
    const sub = subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource, visibility, hiddenCloseMs: 20 })
    visibility.turn('hidden')
    visibility.turn('visible')
    await tick(40)
    expect(FakeEventSource.made).toHaveLength(1)
    expect(openNow()).toHaveLength(1)
    sub.close()
  })

  test('a tab opened in the background makes its first stream when it is shown, and its pages read what they missed', () => {
    FakeEventSource.made = []
    const statuses: ProjectEventsStatus[] = []
    const later: ProjectEventsStatus[] = []
    const visibility = tab('hidden')
    const sub = subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource, visibility, onStatus: (s) => statuses.push(s) })
    const subLater = subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource, visibility, onStatus: (s) => later.push(s) })
    expect(FakeEventSource.made).toHaveLength(0)
    visibility.turn('visible')
    expect(FakeEventSource.made).toHaveLength(1)
    ;(FakeEventSource.made[0] as FakeEventSource).open()
    expect(statuses).toEqual(['connecting', 'reconnecting', 'open'])
    expect(later).toEqual(['connecting', 'reconnecting', 'open'])
    sub.close()
    subLater.close()
    expect(openNow()).toHaveLength(0)
  })

  test('a hidden tab does not go on trying after an error answer, and a closed one opens nothing when it is shown', async () => {
    FakeEventSource.made = []
    const visibility = tab('visible')
    const sub = subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource, visibility, hiddenCloseMs: 5, backoff: { minMs: 30, maxMs: 30 }, random: () => 0 })
    ;(FakeEventSource.made[0] as FakeEventSource).fail()
    visibility.turn('hidden')
    await tick(60)
    expect(FakeEventSource.made).toHaveLength(1)
    visibility.turn('visible')
    expect(FakeEventSource.made).toHaveLength(2)
    visibility.turn('hidden')
    sub.close()
    await tick(20)
    visibility.turn('visible')
    expect(FakeEventSource.made).toHaveLength(2)
    expect(openNow()).toHaveLength(0)
  })
})

describe('a page that is online again, or whose computer woke up', () => {
  const network = () => {
    const listeners = new Set<() => void>()
    return { listeners, comesBack: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)), back: () => { for (const l of [...listeners]) l() } }
  }

  test('a stream that was open is opened again from the last event, and its pages read again', () => {
    FakeEventSource.made = []
    const { comesBack, back, listeners } = network()
    const statuses: ProjectEventsStatus[] = []
    const sub = subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource, comesBack, onStatus: (s) => statuses.push(s) })
    FakeEventSource.made[0]!.open()
    FakeEventSource.made[0]!.send(JSON.stringify(event('41')))
    back()
    expect(FakeEventSource.made.map((s) => [s.closed, address(s)?.split('?')[1] ?? ''])).toEqual([[true, ''], [false, 'lastEventId=41']])
    FakeEventSource.made[1]!.open()
    expect(statuses).toEqual(['connecting', 'open', 'reconnecting', 'open'])
    sub.close()
    expect(listeners.size).toBe(0)
  })

  test('one that waits after an error answer does not wait any longer, and opens once', async () => {
    FakeEventSource.made = []
    const { comesBack, back } = network()
    const sub = subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource, comesBack, backoff: { minMs: 20, maxMs: 20 } })
    FakeEventSource.made[0]!.fail()
    back()
    expect(FakeEventSource.made).toHaveLength(2)
    await tick(40)
    expect(FakeEventSource.made).toHaveLength(2)
    sub.close()
    back()
    expect(FakeEventSource.made).toHaveLength(2)
  })

  test('a hidden tab sleeps on: it opens its stream when it is shown', async () => {
    FakeEventSource.made = []
    const { comesBack, back } = network()
    let hidden = true
    const changes = new Set<() => void>()
    const sub = subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource, comesBack, visibility: { hidden: () => hidden, onChange: (l) => (changes.add(l), () => void changes.delete(l)) } })
    back()
    expect(FakeEventSource.made).toHaveLength(0)
    hidden = false
    for (const l of changes) l()
    expect(FakeEventSource.made).toHaveLength(1)
    sub.close()
  })
})

describe('a download from the page (Firefox and Safari end its connections and say nothing)', () => {
  const starts = () => {
    const listeners = new Set<() => void>()
    return { listeners, onStart: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)), start: () => { for (const l of [...listeners]) l() } }
  }

  test('the stream is opened again twice, from the last event, and its pages read again', async () => {
    FakeEventSource.made = []
    const statuses: ProjectEventsStatus[] = []
    const downloads = starts()
    const sub = subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource, downloads, afterDownloadMs: [10, 40], onStatus: (s) => statuses.push(s) })
    const [first] = FakeEventSource.made as [FakeEventSource]
    first.open()
    first.send(JSON.stringify(event('41')))
    downloads.start()
    expect(FakeEventSource.made).toHaveLength(1)
    await tick(25)
    expect(FakeEventSource.made.map((e) => e.closed)).toEqual([true, false])
    const second = FakeEventSource.made[1] as FakeEventSource
    expect(second.url).toEndWith('?lastEventId=41')
    second.open()
    // the old one is not heard any more
    first.fail()
    expect(statuses).toEqual(['connecting', 'open', 'reconnecting', 'open'])
    await tick(40)
    expect(FakeEventSource.made.map((e) => e.closed)).toEqual([true, true, false])
    await tick(60)
    expect(FakeEventSource.made).toHaveLength(3)
    sub.close()
    expect(downloads.listeners.size).toBe(0)
  })

  test('a closed stream stays closed, a hidden tab sleeps on, and one that waits after an error answer keeps its turn', async () => {
    for (const how of ['close', 'hide', 'fail'] as const) {
      FakeEventSource.made = []
      const downloads = starts()
      let hidden = false
      const changed = new Set<() => void>()
      const visibility = { hidden: () => hidden, onChange: (l: () => void) => (changed.add(l), () => void changed.delete(l)) }
      const sub = subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource, downloads, visibility, hiddenCloseMs: 1, afterDownloadMs: [15, 25], backoff: { minMs: 60_000, maxMs: 60_000 } })
      downloads.start()
      if (how === 'close') sub.close()
      if (how === 'hide') {
        hidden = true
        for (const l of changed) l()
      }
      if (how === 'fail') (FakeEventSource.made[0] as FakeEventSource).fail()
      await tick(50)
      expect([how, FakeEventSource.made.length]).toEqual([how, 1])
      sub.close()
    }
  })

  test('in the browser: a click on a link to a file, or a page that is left and stays; no other click', async () => {
    const at = { document: new EventTarget(), window: new EventTarget() }
    const before = { document: Object.getOwnPropertyDescriptor(globalThis, 'document'), window: Object.getOwnPropertyDescriptor(globalThis, 'window') }
    const click = (selectorOf: string | null) => {
      const e = new Event('click')
      Object.defineProperty(e, 'target', { value: { closest: (selector: string) => (selectorOf !== null && selector.split(', ').includes(selectorOf) ? {} : null) } })
      at.document.dispatchEvent(e)
    }
    for (const name of ['document', 'window'] as const) Object.defineProperty(globalThis, name, { value: at[name], configurable: true, writable: true })
    try {
      for (const [start, streams] of [[() => click('a[download]'), 2], [() => click('a[href*="/api/"]'), 2], [() => at.window.dispatchEvent(new Event('beforeunload')), 2], [() => click(null), 1]] as const) {
        FakeEventSource.made = []
        const sub = subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: FakeEventSource, afterDownloadMs: [5] })
        start()
        await tick(20)
        expect(FakeEventSource.made).toHaveLength(streams)
        sub.close()
        click('a[download]')
        await tick(20)
        expect(FakeEventSource.made).toHaveLength(streams)
      }
    } finally {
      for (const name of ['document', 'window'] as const) {
        const was = before[name]
        if (was) Object.defineProperty(globalThis, name, was)
        else delete (globalThis as Record<string, unknown>)[name]
      }
    }
  })
})

test('what a page asked for found no server: once there is one, everybody who follows a project on an open stream reads again', () => {
  FakeEventSource.made = []
  const heard: string[] = []
  const follow = (project: string, name: string) => subscribeProjectEvents(ORG, project, () => undefined, { EventSource: FakeEventSource, onStatus: (s) => heard.push(`${name} ${s}`) })
  const subs = [follow(PROJECT, 'list'), follow(PROJECT, 'menu'), follow(DOC, 'other project')]
  FakeEventSource.made[0]!.open()
  heard.length = 0
  tellMissed(FakeEventSource)
  // the other one's stream is not open yet: it says so itself when it is
  expect(heard).toEqual(['list reconnecting', 'menu reconnecting', 'list open', 'menu open'])
  for (const one of subs) one.close()
  heard.length = 0
  tellMissed(FakeEventSource)
  tellMissed(undefined)
  expect(heard).toEqual([])
})

describe('a stream that is dead, refused or held back (#2563: the page stood still and did not say so)', () => {
  class Living extends FakeEventSource {
    private readonly named = new Map<string, (ev?: { data?: string }) => void>()
    addEventListener(type: string, listener: (ev?: { data?: string }) => void) {
      this.named.set(type, listener)
    }
    alive() {
      this.named.get(STREAM_ALIVE_EVENT)?.({ data: '1' })
    }
    agents() {
      this.named.get(AGENTS_AT_WORK_EVENT)?.({ data: '{}' })
    }
  }
  const T = 20
  const page = (over: Partial<SubscribeProjectEventsOptions> = {}) => {
    FakeEventSource.made = []
    const clock = { ms: 1_790_000_000_000 }
    const heard: string[] = []
    const statuses: ProjectEventsStatus[] = []
    const eyes = { hidden: false, tell: () => {} }
    const sub = subscribeProjectEvents(ORG, PROJECT, (e) => heard.push(e.id), {
      EventSource: Living,
      now: () => clock.ms,
      random: () => 0,
      backoff: { minMs: 60_000, maxMs: 60_000 },
      lifeTimes: { askEveryMs: T, silentMs: 10_000, againMs: 10_000 },
      hiddenCloseMs: 0,
      visibility: { hidden: () => eyes.hidden, onChange: (listener) => ((eyes.tell = listener), () => undefined) },
      onStatus: (s) => statuses.push(s),
      onAgentsAtWork: () => heard.push('agents'),
      ...over,
    })
    const made = () => FakeEventSource.made as Living[]
    /** What the page asked where no stream tells it, without what every address has. */
    const asked = () => made().filter((es) => es.url.includes('once=true'))
    return { clock, heard, statuses, eyes, sub, made, asked, show: (isShown: boolean) => ((eyes.hidden = !isShown), eyes.tell()) }
  }
  /** Waits for the next time that the page asks. */
  const nextAsked = async (p: ReturnType<typeof page>) => {
    const before = p.asked().length
    for (let i = 0; i < 100 && p.asked().length === before; i++) await tick(2)
    expect(p.asked()).toHaveLength(before + 1)
    return p.asked().at(-1)!
  }

  test('all streams of a page name the same window; one beside the shared stream has a name of its own, and a question has none', async () => {
    const p = page()
    const own = subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: Living, lastEventId: '5' })
    const [first, beside] = p.made()
    expect(first!.window).toMatch(/^[0-9a-f-]{36}$/)
    expect(beside!.window).toMatch(/^[0-9a-f-]{36}$/)
    expect(beside!.window).not.toBe(first!.window)
    own.close()
    expect((await nextAsked(p)).window).toBeUndefined()
    p.sub.close()
    subscribeProjectEvents(ORG, PROJECT, () => undefined, { EventSource: Living }).close()
    expect(p.made().at(-1)!.window).toBe(first!.window)
  })

  test('a stream that is refused: the page asks what changed since it knew, and nobody reads again what they know', async () => {
    const p = page()
    p.made()[0]!.fail()
    expect(p.statuses).toEqual(['connecting', 'reconnecting'])
    p.clock.ms += 5_000
    const first = await nextAsked(p)
    expect(first.url).toEndWith(`/events?readMs=${5_000 + READ_BEFORE_MS}&once=true`)
    first.send(JSON.stringify(event('7')))
    first.agents()
    expect(first.closed).toBe(false)
    first.alive()
    expect(first.closed).toBe(true)
    expect(p.heard).toEqual(['7', 'agents'])
    expect(p.statuses).toEqual(['connecting', 'reconnecting', 'open'])

    p.clock.ms += 3_000
    const second = await nextAsked(p)
    expect(second.url).toEndWith(`/events?lastEventId=7&readMs=${3_000 + READ_BEFORE_MS}&once=true`)
    second.alive()
    expect(p.statuses).toHaveLength(3)

    // the service is away for a moment: the page says so, and reads once more when it is answered again
    const third = await nextAsked(p)
    third.drop()
    expect(third.closed).toBe(true)
    expect(p.statuses.slice(3)).toEqual(['reconnecting'])
    ;(await nextAsked(p)).alive()
    expect(p.statuses.slice(3)).toEqual(['reconnecting', 'open'])
    p.sub.close()
    const all = p.made().length
    await tick(3 * T)
    expect(p.made()).toHaveLength(all)
  })

  test('a question that gets no answer is given up with the next one', async () => {
    const p = page()
    const first = await nextAsked(p)
    const second = await nextAsked(p)
    expect([first.closed, second.closed]).toEqual([true, false])
    expect(p.statuses).toEqual(['connecting', 'reconnecting'])
    p.sub.close()
    expect(second.closed).toBe(true)
  })

  test('a stream that is held back: the page asks, and its first sign of life ends that; the pages read once more', async () => {
    const p = page()
    const stream = p.made()[0]!
    ;(await nextAsked(p)).alive()
    expect(p.statuses).toEqual(['connecting', 'open'])
    stream.open()
    stream.alive()
    expect(p.statuses).toEqual(['connecting', 'open', 'reconnecting', 'open'])
    const all = p.made().length
    await tick(3 * T)
    expect(p.made()).toHaveLength(all)
    p.sub.close()
  })

  test('a stream that lives is asked nothing beside', async () => {
    const p = page()
    p.made()[0]!.open()
    p.made()[0]!.alive()
    await tick(3 * T)
    expect(p.made()).toHaveLength(1)
    expect(p.statuses).toEqual(['connecting', 'open'])
    p.sub.close()
  })

  test('a stream that gives no sign of life any more is opened again from its last event; each sign gives it time', async () => {
    const p = page({ lifeTimes: { askEveryMs: 10_000, silentMs: 60, againMs: 10_000 } })
    const stream = p.made()[0]!
    stream.open()
    stream.alive()
    stream.send(JSON.stringify(event('9')))
    for (let i = 0; i < 4; i++) {
      await tick(30)
      stream.alive()
    }
    expect(p.made()).toHaveLength(1)
    await tick(90)
    expect(stream.closed).toBe(true)
    expect(p.made().map((es) => es.url.split('?')[1]).at(-1)).toBe('lastEventId=9')
    expect(p.made()).toHaveLength(2)
    p.made()[1]!.open()
    expect(p.statuses).toEqual(['connecting', 'open', 'reconnecting', 'open'])
    p.sub.close()
  })

  test('one that never gave any is tried again after a longer time, and the page that is answered does not hear of it', async () => {
    const p = page({ lifeTimes: { askEveryMs: T, silentMs: 10_000, againMs: 70 } })
    ;(await nextAsked(p)).alive()
    for (let i = 0; i < 100 && p.made().filter((es) => !es.url.includes('once')).length < 2; i++) {
      await tick(2)
      p.asked().at(-1)!.alive()
    }
    expect(p.made()[0]!.closed).toBe(true)
    expect(p.statuses).toEqual(['connecting', 'open'])
    p.sub.close()
  })

  test('a tab that nobody sees asks nothing; shown again, it opens a stream first', async () => {
    const p = page()
    p.made()[0]!.fail()
    ;(await nextAsked(p)).alive()
    p.show(false)
    await tick(T / 2)
    const all = p.made().length
    await tick(4 * T)
    expect(p.made()).toHaveLength(all)
    p.show(true)
    expect(p.made()).toHaveLength(all + 1)
    expect(p.made().at(-1)!.url).not.toContain('once')
    expect(p.statuses.at(-1)).toBe('reconnecting')
    p.sub.close()
  })

  describe('a server that is a release older than the page refuses what it does not know', () => {
    const streams = (p: ReturnType<typeof page>) => p.made().filter((es) => !es.url.includes('once=true'))
    const other = (baseUrl: string) => subscribeProjectEvents(ORG, '01a2273d-97a2-7000-9e62-0000000000b2', () => undefined, { EventSource: Living, baseUrl })

    test('the stream and the question were refused: the next stream goes without these words, and counts as alive when it is open', async () => {
      const p = page({ baseUrl: 'http://older.test', lifeTimes: { askEveryMs: T, silentMs: 2 * T, againMs: 2 * T } })
      p.made()[0]!.fail()
      expect(p.made()[0]!.window).toBeDefined()
      p.clock.ms += 1_000
      ;(await nextAsked(p)).fail()
      const [, plain] = streams(p)
      expect(plain!.window).toBeUndefined()
      expect(plain!.url).toEndWith(`/events?readMs=${1_000 + READ_BEFORE_MS}`)
      plain!.open()
      plain!.send(JSON.stringify(event('7')))
      expect(p.heard).toEqual(['7'])
      expect(p.statuses.at(-1)).toBe('open')
      // it says nothing for long, and that is no reason to open it again or to ask
      const all = p.made().length
      await tick(5 * T)
      expect(p.made()).toHaveLength(all)
      expect(plain!.closed).toBe(false)

      // another project on the same page knows it already; the newer server is there again and says so
      const late = other('http://older.test')
      expect(p.made().at(-1)!.window).toBeUndefined()
      p.made().at(-1)!.open()
      p.made().at(-1)!.alive()
      late.close()
      other('http://older.test').close()
      expect(p.made().at(-1)!.window).toBeDefined()
      p.sub.close()
    })

    test('the newer server is back and the line drops: the next stream has its name again, and the page reads what it may have missed', async () => {
      const p = page({ baseUrl: 'http://back.test' })
      p.made()[0]!.fail()
      ;(await nextAsked(p)).fail()
      const plain = streams(p).at(-1)!
      plain.open()
      plain.send(JSON.stringify(event('7')))
      // the older one is still there: the browser opens the stream again by itself
      const all = p.made().length
      plain.drop()
      plain.open()
      expect(p.made()).toHaveLength(all)
      expect(plain.closed).toBe(false)
      plain.alive()
      p.statuses.splice(0)
      plain.drop()
      expect(plain.closed).toBe(true)
      const named = streams(p).at(-1)!
      expect(named).not.toBe(plain)
      expect(named.window).toBe(p.made()[0]!.window!)
      expect(named.url).toContain('lastEventId=7')
      named.open()
      expect([...new Set(p.statuses)]).toEqual(['reconnecting', 'open'])
      // with its name it is the browser's again
      named.alive()
      const then = p.made().length
      named.drop()
      expect(p.made()).toHaveLength(then)
      p.sub.close()
    })

    test('the newer server is back and refuses the stream: the next one waits its turn, as after every refusal', async () => {
      const p = page({ baseUrl: 'http://full.test', backoff: { minMs: 1, maxMs: 1 } })
      p.made()[0]!.fail()
      const question = await nextAsked(p)
      streams(p).at(-1)!.fail()
      question.fail()
      const plain = streams(p).at(-1)!
      plain.open()
      plain.alive()
      const before = streams(p).length
      plain.fail()
      expect(streams(p)).toHaveLength(before)
      for (let i = 0; i < 100 && streams(p).length === before; i++) await tick(2)
      expect(streams(p).at(-1)!.window).toBeDefined()
      p.sub.close()
    })

    test('refused without these words too: they come back with the next stream', async () => {
      const p = page({ baseUrl: 'http://out.test', backoff: { minMs: 1, maxMs: 1 } })
      p.made()[0]!.fail()
      const question = await nextAsked(p)
      streams(p).at(-1)!.fail()
      question.fail()
      expect(streams(p).at(-1)!.window).toBeUndefined()
      const before = streams(p).length
      streams(p).at(-1)!.fail()
      for (let i = 0; i < 100 && streams(p).length === before; i++) await tick(2)
      expect(streams(p).at(-1)!.window).toBeDefined()
      p.sub.close()
    })

    test('a question alone that is refused, or gets lost beside a refused stream, changes nothing', async () => {
      const p = page({ baseUrl: 'http://lost.test' })
      ;(await nextAsked(p)).fail()
      expect(streams(p)).toHaveLength(1)
      p.made()[0]!.fail()
      ;(await nextAsked(p)).drop()
      expect(streams(p)).toHaveLength(1)
      other('http://lost.test').close()
      expect(p.made().at(-1)!.window).toBeDefined()
      p.sub.close()
    })
  })

  test('the name of the sign is the one that the server uses', () => {
    expect(STREAM_ALIVE_EVENT).toBe(SPECS_STREAM_ALIVE_EVENT)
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
    expect(projectEventsUrl('', ORG, PROJECT, null, 'viewer', 2_000)).toBe(`/api/v1/orgs/${ORG}/spec-projects/${PROJECT}/events?role=viewer&readMs=2000`)
  })
})

describe('in a crowd (crowd.ts)', () => {
  /** A clock whose timers a test runs by hand. */
  const handClock = () => {
    const waiting = new Set<() => void>()
    return {
      clock: { now: () => 0, random: () => 0.5, after: (_ms: number, run: () => void) => (waiting.add(run), () => void waiting.delete(run)) },
      waiting,
      run() {
        for (const run of [...waiting]) {
          waiting.delete(run)
          run()
        }
      },
    }
  }
  const crowded = (id: string, over: Partial<ProjectEvent> = {}) => JSON.stringify(event(id, { type: 'comment.changed', verb: 'specs.comment.created', objectType: 'comment', objectId: `thread-${id}`, pages: 50, ...over }))

  test('an event that many pages hear is told later, one without a number at once', () => {
    FakeEventSource.made = []
    const { clock, waiting, run } = handClock()
    const seen: string[] = []
    const s = subscribeProjectEvents(ORG, PROJECT, (e) => seen.push(e.id), { EventSource: FakeEventSource, crowdClock: clock })
    const es = FakeEventSource.made[0]!
    es.open()
    es.send(crowded('5'))
    es.send(crowded('6'))
    expect(seen).toEqual([])
    expect(waiting.size).toBe(1)
    run()
    expect(seen).toEqual(['5', '6'])
    es.send(crowded('7'))
    es.send(JSON.stringify(event('8')))
    expect(seen).toEqual(['5', '6', '7', '8'])
    expect(waiting.size).toBe(0)
    // a drop meanwhile goes on after the last one that came, told or not
    es.send(crowded('9'))
    es.fail()
    s.close()
    expect(waiting.size).toBe(0)
    run()
    expect(seen).toEqual(['5', '6', '7', '8'])
  })

  test('a subscriber that shows the very thing hears of it at once, and not once more with the others', () => {
    FakeEventSource.made = []
    const { clock, run } = handClock()
    const comments: string[] = []
    const page: string[] = []
    const a = subscribeProjectEvents(ORG, PROJECT, (e) => page.push(e.id), { EventSource: FakeEventSource, crowdClock: clock })
    const b = subscribeProjectEvents(ORG, PROJECT, (e) => comments.push(e.id), { EventSource: FakeEventSource, atOnce: (e) => e.documentId === DOC })
    expect(FakeEventSource.made).toHaveLength(1)
    const es = FakeEventSource.made[0]!
    es.open()
    es.send(crowded('5'))
    es.send(crowded('6', { documentId: undefined }))
    expect([comments, page]).toEqual([['5'], []])
    run()
    expect([comments, page]).toEqual([['5', '6'], ['5', '6']])
    a.close()
    b.close()
  })

  test('a page of one thing hears of its changes first, and of all others later; a list hears of all of them first, and sums of none', () => {
    FakeEventSource.made = []
    let now = 0
    const waiting = new Set<{ at: number; run: () => void }>()
    const clock = { now: () => now, random: () => 0, after: (ms: number, run: () => void) => {
      const one = { at: now + ms, run }
      waiting.add(one)
      return () => void waiting.delete(one)
    } }
    const pass = (ms: number) => {
      const until = now + ms
      for (let next = [...waiting].sort((a, b) => a.at - b.at)[0]; next && next.at <= until; next = [...waiting].sort((a, b) => a.at - b.at)[0]) {
        waiting.delete(next)
        now = next.at
        next.run()
      }
      now = until
    }
    const page: string[] = []
    const sums: string[] = []
    const list: string[] = []
    const all = { EventSource: FakeEventSource, crowdClock: clock }
    const subscribed = [
      subscribeProjectEvents(ORG, PROJECT, (e) => page.push(e.id), all),
      subscribeProjectEvents(ORG, PROJECT, (e) => sums.push(e.id), { ...all, isAbout: () => false }),
      subscribeProjectEvents(ORG, PROJECT, (e) => list.push(e.id), { ...all, isAbout: () => true }),
    ]
    const es = FakeEventSource.made[0]!
    es.open()
    const isOver = notePageIsAbout(PROJECT, [DOC, 'spec-1'])
    es.send(crowded('5'))
    es.send(crowded('6', { documentId: 'doc-2' }))
    es.send(crowded('7', { documentId: undefined, specId: 'spec-1' }))
    // what somebody may do here is about every page
    es.send(crowded('8', { documentId: undefined, objectType: 'member' }))
    pass(0)
    expect([page, sums, list]).toEqual([['5', '7', '8'], [], ['5', '6', '7', '8']])
    pass(50 * CROWD_ELSEWHERE_GAP_MS)
    // each of them once
    expect([page, sums, list]).toEqual([['5', '7', '8', '6'], ['5', '6', '7', '8'], ['5', '6', '7', '8']])
    // a change of the person's own brings all that waits, wherever it was
    es.send(crowded('9', { documentId: 'doc-2' }))
    es.send(JSON.stringify(event('10', { documentId: 'doc-2' })))
    expect([page.slice(4), sums.slice(4), list.slice(4)]).toEqual([['9', '10'], ['9', '10'], ['9', '10']])
    // the next page of the tab is a list
    isOver()
    es.send(crowded('11', { documentId: 'doc-2' }))
    pass(50 * CROWD_GAP_MS)
    expect([page.at(-1), sums.at(-1)]).toEqual(['11', '10'])
    for (const one of subscribed) one.close()
    expect(waiting.size).toBe(0)
  })

  test('what agents do is told later too when many pages hear it', () => {
    FakeEventSource.made = []
    const { clock, run } = handClock()
    let told = 0
    class Named extends FakeEventSource {
      listener: ((ev?: { data?: string }) => void) | null = null
      addEventListener(type: string, listener: (ev?: { data?: string }) => void) {
        if (type === AGENTS_AT_WORK_EVENT) this.listener = listener
      }
    }
    const s = subscribeProjectEvents(ORG, PROJECT, () => {}, { EventSource: Named, crowdClock: clock, onAgentsAtWork: () => told++ })
    const es = FakeEventSource.made[0] as Named
    es.open()
    // the server of today says nothing, the one before this change neither, and what cannot be read counts as nothing
    es.listener?.({ data: '{}' })
    es.listener?.()
    es.listener?.({ data: 'x' })
    es.listener?.({ data: 'null' })
    expect(told).toBe(4)
    es.listener?.({ data: '{"pages":50}' })
    es.listener?.({ data: '{"pages":50}' })
    expect(told).toBe(4)
    run()
    expect(told).toBe(5)
    s.close()
  })

  test('a number of pages that is none is left out', () => {
    expect(parseProjectEvent(JSON.stringify({ ...event('5'), specId: 'spec-1' }))).toEqual({ ...event('5'), specId: 'spec-1' })
    expect(parseProjectEvent(JSON.stringify({ ...event('5'), specId: 7 }))).toEqual(event('5'))
    for (const pages of [0, -1, 1.5, '50', null, Number.NaN]) expect(parseProjectEvent(JSON.stringify({ ...event('5'), pages }))).toEqual(event('5'))
    expect(parseProjectEvent(JSON.stringify({ ...event('5'), pages: 50 }))).toEqual({ ...event('5'), pages: 50 })
  })
})

describe('what events.ts loads (SPC-16: the web Specs area imports it on every project page)', () => {
  test('only its backoff, its coming back and the pace of a crowd, never the co-editing provider or yjs', async () => {
    const source = await Bun.file(new URL('../events.ts', import.meta.url)).text()
    const imports = [...source.matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].map(m => m[1])
    expect(imports).toEqual(['./backoff.ts', './comes-back.ts', './crowd.ts'])
    for (const one of imports) expect(await Bun.file(new URL(`../${one}`, import.meta.url)).text()).not.toMatch(/^import\s(?!type\s)/m)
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
