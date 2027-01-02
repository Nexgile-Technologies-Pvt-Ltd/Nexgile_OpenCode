/**
 * WEB-15 step 4: the notification center. Leader election with a fake `navigator.locks`, forwarding over a fake
 * `BroadcastChannel`, the hand-over with `Last-Event-ID`, PLT-12's `retry:`, the 429 wait, the polling fallback after
 * three failed opens, `resync` on a reopen with nothing to resume from, and sign-out.
 */
import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_RETRY_MS,
  FAILURES_BEFORE_POLLING,
  NOTIFICATIONS_LOCK,
  NotificationCenter,
  POLL_INTERVAL_MS,
  RATE_LIMITED_RETRY_MS,
  type CenterEvent,
  type ChannelLike,
  type LockManagerLike,
  type NotificationCenterDeps,
} from '../stream'
import { streamWay } from '../stream-way'
import { item, itemId, refused, settle } from './fixtures'

/** One lock, granted in request order; released when the holder's promise settles. */
function fakeLocks() {
  const queue: Array<{ callback: () => Promise<void>; resolve(): void; reject(error: unknown): void; signal?: AbortSignal }> = []
  let held = false
  const names: string[] = []
  const grant = () => {
    if (held) return
    const next = queue.shift()
    if (!next) return
    held = true
    void next.callback().finally(() => {
      held = false
      next.resolve()
      grant()
    })
  }
  const locks: LockManagerLike = {
    request(name, options, callback) {
      names.push(name)
      return new Promise((resolve, reject) => {
        const entry = { callback, resolve: () => resolve(undefined), reject, signal: options.signal }
        options.signal?.addEventListener('abort', () => {
          const at = queue.indexOf(entry)
          if (at >= 0) {
            queue.splice(at, 1)
            reject(new DOMException('aborted', 'AbortError'))
          }
        })
        queue.push(entry)
        grant()
      })
    },
  }
  return { locks, names, waiting: () => queue.length }
}

/** BroadcastChannel between the tabs of one test: a message reaches every other open endpoint, later. */
function fakeHub() {
  const endpoints = new Set<{ listeners: Array<(event: { data: unknown }) => void> }>()
  const sent: unknown[] = []
  const channel = (): ChannelLike => {
    const me = { listeners: [] as Array<(event: { data: unknown }) => void> }
    endpoints.add(me)
    return {
      postMessage(message) {
        sent.push(message)
        const copy = structuredClone(message)
        for (const other of endpoints) {
          if (other === me) continue
          queueMicrotask(() => other.listeners.forEach(listener => listener({ data: copy })))
        }
      },
      addEventListener(_type, listener) {
        me.listeners.push(listener)
      },
      close() {
        endpoints.delete(me)
      },
    }
  }
  return { channel, sent }
}

/** Timers the test moves by hand. */
function fakeTimers() {
  let now = 0
  let nextId = 1
  const timers = new Map<number, { at: number; fn: () => void; ms: number }>()
  return {
    setTimeout(fn: () => void, ms: number) {
      const id = nextId++
      timers.set(id, { at: now + ms, fn, ms })
      return id
    },
    clearTimeout(handle: unknown) {
      timers.delete(handle as number)
    },
    pending: () => [...timers.values()].map(t => t.ms),
    async advance(ms: number) {
      now += ms
      for (const [id, timer] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > now) continue
        timers.delete(id)
        timer.fn()
        await settle(20)
      }
    },
  }
}

/** A stream body the test writes to. `isHeld`: something on the way keeps what the platform says to itself. */
function streamBody(isHeld = false) {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c
    },
  })
  const encoder = new TextEncoder()
  // PLT-12 says this at once
  if (!isHeld) controller.enqueue(encoder.encode(`retry: ${DEFAULT_RETRY_MS}\n\n`))
  return {
    response: new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    write(text: string) {
      controller.enqueue(encoder.encode(text))
    },
    end() {
      controller.close()
    },
  }
}

const notificationEvent = (n: number) => `id: ${itemId(n)}\nevent: notification\ndata: ${JSON.stringify(item(n))}\n\n`

interface Tab {
  center: NotificationCenter
  events: CenterEvent[]
  opens: Array<string | null>
  /** What the tab called itself each time. */
  pages: Array<string | undefined>
  streams: ReturnType<typeof streamBody>[]
  crumbs: Array<Record<string, string | number>>
  polls: { count: number }
  /** Who is told that the browser is online again, or that the computer woke up. */
  comesBack: Set<() => void>
}

function tab(shared: { locks: LockManagerLike | null; hub: ReturnType<typeof fakeHub>; timers: ReturnType<typeof fakeTimers> }, open?: (lastEventId: string | null, n: number) => Promise<Response>, visible = () => true): Tab {
  const events: CenterEvent[] = []
  const opens: Array<string | null> = []
  const pages: Array<string | undefined> = []
  const streams: ReturnType<typeof streamBody>[] = []
  const crumbs: Array<Record<string, string | number>> = []
  const polls = { count: 0 }
  const comesBack = new Set<() => void>()
  const deps: NotificationCenterDeps = {
    open: async (lastEventId, _signal, page) => {
      opens.push(lastEventId)
      pages.push(page)
      if (open) return open(lastEventId, opens.length - 1)
      const stream = streamBody()
      streams.push(stream)
      return stream.response
    },
    pollUnread: async () => {
      polls.count++
      return 42
    },
    locks: shared.locks,
    channel: shared.hub.channel,
    setTimeout: shared.timers.setTimeout,
    clearTimeout: shared.timers.clearTimeout,
    isVisible: visible,
    onVisibilityChange: () => () => undefined,
    onComesBack: l => (comesBack.add(l), () => void comesBack.delete(l)),
    breadcrumb: (message, data) => crumbs.push({ message, ...data }),
  }
  const center = new NotificationCenter(deps)
  center.subscribe(event => events.push(event))
  return { center, events, opens, pages, streams, crumbs, polls, comesBack }
}

describe('one stream a browser', () => {
  test('three tabs: one opens the stream, every tab gets its events, only that one leads', async () => {
    const { locks, names } = fakeLocks()
    const shared = { locks, hub: fakeHub(), timers: fakeTimers() }
    const tabs = [tab(shared), tab(shared), tab(shared)]
    tabs.forEach(t => t.center.start())
    await settle(20)
    expect(names).toEqual([NOTIFICATIONS_LOCK, NOTIFICATIONS_LOCK, NOTIFICATIONS_LOCK])
    expect(tabs.map(t => t.opens.length)).toEqual([1, 0, 0])
    expect(tabs.map(t => t.center.isLeader())).toEqual([true, false, false])

    tabs[0]!.streams[0]!.write(notificationEvent(1))
    tabs[0]!.streams[0]!.write('event: unread\ndata: {"count":1}\n\n')
    await settle(20)
    for (const t of tabs) {
      expect(t.events.filter(e => e.kind === 'notification')).toEqual([{ kind: 'notification', item: item(1), fresh: true }])
      // what a message on the screen is about is known here already (EVR-1)
      expect([item(1), item(2)].map(({ id }) => t.center.hasSeen(id))).toEqual([true, false])
      expect(t.events.filter(e => e.kind === 'unread')).toEqual([{ kind: 'unread', count: 1 }])
    }
  })

  test('a page from before a deploy still gets a notification with a field it does not know, without that field', async () => {
    const one = tab({ locks: null, hub: fakeHub(), timers: fakeTimers() })
    one.center.start()
    await settle(20)
    one.streams[0]!.write(`id: ${itemId(1)}\nevent: notification\ndata: ${JSON.stringify({ ...item(1), colour: 'blue' })}\n\n`)
    one.streams[0]!.write('event: unread\ndata: {"count":3,"urgent":1}\n\n')
    await settle(20)
    expect(one.events.filter(e => e.kind === 'notification')).toEqual([{ kind: 'notification', item: item(1), fresh: true }])
    expect(one.events.filter(e => e.kind === 'unread')).toEqual([{ kind: 'unread', count: 3 }])
  })

  test('when the leader closes, the next tab opens the stream with the last event id, and a repeated item is not fresh', async () => {
    const { locks } = fakeLocks()
    const shared = { locks, hub: fakeHub(), timers: fakeTimers() }
    const first = tab(shared)
    const second = tab(shared)
    first.center.start()
    second.center.start()
    await settle(20)
    first.streams[0]!.write(notificationEvent(1))
    await settle(20)
    first.center.stop()
    await settle(20)
    expect(second.center.isLeader()).toBe(true)
    expect(second.opens).toEqual([itemId(1)])
    // PLT-12 sends what came after that id; one the tabs saw already comes again from the catch-up
    second.streams[0]!.write(notificationEvent(1))
    second.streams[0]!.write(notificationEvent(2))
    await settle(20)
    const items = second.events.filter((e): e is Extract<CenterEvent, { kind: 'notification' }> => e.kind === 'notification')
    expect(items.map(e => [e.item.id, e.fresh])).toEqual([
      [itemId(1), true],
      [itemId(1), false],
      [itemId(2), true],
    ])
    // It heard a leader and has an id to resume from: no resync
    expect(second.events.some(e => e.kind === 'resync')).toBe(false)
  })

  test('a tab that takes over with nothing to resume from tells every store to read again (resync)', async () => {
    const { locks } = fakeLocks()
    const shared = { locks, hub: fakeHub(), timers: fakeTimers() }
    const first = tab(shared)
    const second = tab(shared)
    first.center.start()
    second.center.start()
    await settle(20)
    first.streams[0]!.write('event: unread\ndata: {"count":0}\n\n')
    await settle(20)
    first.center.stop()
    await settle(20)
    expect(second.opens).toEqual([null])
    expect(second.events.at(-1)).toEqual({ kind: 'resync' })
  })

  test('that the person is no member of an organisation any more reaches every tab of the browser', async () => {
    const { locks } = fakeLocks()
    const shared = { locks, hub: fakeHub(), timers: fakeTimers() }
    const [first, second] = [tab(shared), tab(shared)]
    first.center.start()
    second.center.start()
    await settle(20)
    first.streams[0]!.write('event: me\ndata: {}\n\n')
    await settle(20)
    expect([first, second].map(one => one.events.filter(e => e.kind === 'me').length)).toEqual([1, 1])
  })

  test('without navigator.locks each tab opens its own stream', async () => {
    const shared = { locks: null, hub: fakeHub(), timers: fakeTimers() }
    const a = tab(shared)
    const b = tab(shared)
    a.center.start()
    b.center.start()
    await settle(20)
    expect([a.opens.length, b.opens.length]).toEqual([1, 1])
    expect([a.center.isLeader(), b.center.isLeader()]).toEqual([true, true])
  })
})

describe('reconnects', () => {
  test("a stream that ends opens again after PLT-12's retry:", async () => {
    const shared = { locks: null, hub: fakeHub(), timers: fakeTimers() }
    const t = tab(shared)
    t.center.start()
    await settle(20)
    t.streams[0]!.write('retry: 5000\n\n')
    t.streams[0]!.end()
    await settle(20)
    expect(shared.timers.pending()).toEqual([DEFAULT_RETRY_MS])
    expect(t.crumbs.at(-1)).toEqual({ message: 'notifications_stream_reconnect', status: 0, code: 'closed', failures: 0 })
    await shared.timers.advance(DEFAULT_RETRY_MS)
    expect(t.opens).toEqual([null, null])
    // Reopened with nothing to resume from: the stores read again
    expect(t.events.filter(e => e.kind === 'resync')).toHaveLength(1)
  })

  test('online again, or awake: the leader opens the stream again at once, from the last event; the others and a stopped tab do nothing', async () => {
    const { locks } = fakeLocks()
    const shared = { locks, hub: fakeHub(), timers: fakeTimers() }
    const [first, second] = [tab(shared), tab(shared)]
    const back = async () => {
      for (const t of [first, second]) for (const l of [...t.comesBack]) l()
      await shared.timers.advance(0)
      await settle(20)
    }
    first.center.start()
    second.center.start()
    await settle(20)
    first.streams[0]!.write(notificationEvent(1))
    await settle(20)
    await back()
    expect([first.opens, second.opens]).toEqual([[null, itemId(1)], []])
    // the stream before is over: what it still brings is nobody's, and its end opens nothing; only the new one is watched for a sign of life
    expect(shared.timers.pending()).toEqual([streamWay.times.silentMs])
    first.streams[1]!.write(notificationEvent(2))
    await settle(20)
    expect(second.events.filter(e => e.kind === 'notification')).toHaveLength(2)
    first.center.stop()
    second.center.stop()
    expect(first.comesBack.size + second.comesBack.size).toBe(0)
  })

  test('online again while it is still asking, or waits for the next try: one open more, now; after a 429 it waits its time', async () => {
    const shared = { locks: null, hub: fakeHub(), timers: fakeTimers() }
    const answers: Array<(status: number) => void> = []
    const t = tab(shared, () => new Promise((_, reject) => answers.push(status => reject(Object.assign(new Error('no'), { status, code: 'network' })))))
    const back = async () => {
      for (const l of [...t.comesBack]) l()
      await shared.timers.advance(0)
      await settle(20)
    }
    t.center.start()
    await settle(20)
    await back()
    expect(t.opens).toHaveLength(2)
    answers[0]!(0)
    await settle(20)
    // the open that was given up says nothing
    expect([shared.timers.pending(), t.center.state.failures]).toEqual([[], 0])
    answers[1]!(0)
    await settle(20)
    expect(shared.timers.pending()).toEqual([DEFAULT_RETRY_MS])
    await back()
    expect(t.opens).toHaveLength(3)
    answers[2]!(429)
    await settle(20)
    await back()
    expect(t.opens).toHaveLength(3)
    expect(shared.timers.pending()).toEqual([RATE_LIMITED_RETRY_MS, POLL_INTERVAL_MS])
    t.center.stop()
  })

  test('a 429 (a sixth stream) waits 60 s and shows nothing, and the count is asked for at once', async () => {
    const shared = { locks: null, hub: fakeHub(), timers: fakeTimers() }
    const t = tab(shared, async () => {
      throw refused(429, 'rate_limited')
    })
    t.center.start()
    await settle(20)
    expect(shared.timers.pending()).toEqual([RATE_LIMITED_RETRY_MS, POLL_INTERVAL_MS])
    expect(t.crumbs).toEqual([{ message: 'notifications_stream_reconnect', status: 429, code: 'rate_limited', failures: 1 }])
    expect(t.events).toEqual([{ kind: 'degraded', degraded: true }, { kind: 'unread', count: 42 }])
  })

  test('each tab has one name for all its streams, with which the service ends the one before; one that does not know the word is asked without it', async () => {
    const shared = { locks: null, hub: fakeHub(), timers: fakeTimers() }
    const [one, other] = [tab(shared), tab(shared)]
    for (const t of [one, other]) t.center.start()
    await settle(20)
    one.streams[0]!.end()
    await settle(20)
    await shared.timers.advance(DEFAULT_RETRY_MS)
    expect(one.pages).toHaveLength(2)
    expect(one.pages[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(one.pages[1]).toBe(one.pages[0])
    expect(other.pages[0]).not.toBe(one.pages[0])
    for (const t of [one, other]) t.center.stop()

    const late: Tab = tab(shared, async (_id, n) => {
      if (n === 0) throw refused(400, 'validation_failed')
      const stream = streamBody()
      late.streams.push(stream)
      return stream.response
    })
    late.center.start()
    await settle(20)
    expect(late.pages).toEqual([expect.any(String), undefined])
    expect(late.center.state).toMatchObject({ failures: 0, degraded: false })
    late.center.stop()
  })

  test('a page that was sent nothing yet goes on from where its stream began, and so does a tab that takes over; nobody reads everything again', async () => {
    const { locks } = fakeLocks()
    const shared = { locks, hub: fakeHub(), timers: fakeTimers() }
    const [first, second] = [tab(shared), tab(shared)]
    for (const t of [first, second]) t.center.start()
    await settle(20)
    first.streams[0]!.write(`id: ${itemId(1)}\nevent: unread\ndata: {"count":3}\n\n`)
    await settle(20)
    for (const l of [...first.comesBack]) l()
    await shared.timers.advance(0)
    await settle(20)
    expect(first.opens).toEqual([null, itemId(1)])
    first.streams[1]!.write(`event: unread\ndata: {"count":3}\n\n`)
    await settle(20)
    first.center.stop()
    await settle(20)
    expect(second.opens).toEqual([itemId(1)])
    expect([...first.events, ...second.events].filter(e => e.kind === 'resync')).toEqual([])
    second.center.stop()
  })

  test('a stream without any sign of life for a minute is dead: it is opened again from the last notification', async () => {
    const shared = { locks: null, hub: fakeHub(), timers: fakeTimers() }
    const t = tab(shared)
    t.center.start()
    await settle(20)
    t.streams[0]!.write(notificationEvent(1))
    await settle(20)
    for (let i = 0; i < 4; i++) {
      await shared.timers.advance(25_000)
      t.streams[0]!.write(': keep-alive\n\n')
      await settle(20)
    }
    expect(t.opens).toHaveLength(1)
    await shared.timers.advance(60_000)
    await settle(20)
    await shared.timers.advance(0)
    await settle(20)
    expect(t.opens).toEqual([null, itemId(1)])
    expect(t.center.state).toMatchObject({ failures: 0, degraded: false })
    t.center.stop()
    expect(shared.timers.pending()).toEqual([])
  })

  test('three failed opens in a row: every tab polls the unread count every 60 s while visible; the stream back stops it', async () => {
    const { locks } = fakeLocks()
    const shared = { locks, hub: fakeHub(), timers: fakeTimers() }
    let down = true
    const leader = tab(shared, async (_id, n) => {
      if (down) throw refused(503, 'unavailable')
      const stream = streamBody()
      leader.streams.push(stream)
      void n
      return stream.response
    })
    const follower = tab(shared)
    leader.center.start()
    follower.center.start()
    await settle(20)
    for (let n = 1; n < FAILURES_BEFORE_POLLING; n++) await shared.timers.advance(DEFAULT_RETRY_MS)
    expect(leader.opens).toHaveLength(FAILURES_BEFORE_POLLING)
    expect(leader.center.state.degraded).toBe(true)
    await settle(20)
    expect(follower.center.state.degraded).toBe(true)
    // Polled at once (visible), then every 60 s
    expect(leader.polls.count).toBe(1)
    expect(follower.polls.count).toBe(1)
    expect(leader.events.filter(e => e.kind === 'unread')).toEqual([{ kind: 'unread', count: 42 }])
    // The fourth open comes after retry:, each one after it waits twice as long
    expect(shared.timers.pending()).toContain(DEFAULT_RETRY_MS)
    await shared.timers.advance(DEFAULT_RETRY_MS)
    expect(leader.opens).toHaveLength(FAILURES_BEFORE_POLLING + 1)
    expect(shared.timers.pending()).toContain(DEFAULT_RETRY_MS * 2)
    await shared.timers.advance(POLL_INTERVAL_MS)
    expect(leader.polls.count).toBeGreaterThanOrEqual(2)
    down = false
    await shared.timers.advance(POLL_INTERVAL_MS * 2)
    await settle(20)
    expect(leader.center.state.degraded).toBe(false)
    expect(follower.center.state.degraded).toBe(false)
    const polls = leader.polls.count
    await shared.timers.advance(POLL_INTERVAL_MS * 3)
    expect(leader.polls.count).toBe(polls)
  })

  test('a stream that opens and says nothing is held back on the way: every tab polls, and a stream that comes through stops it', async () => {
    const { locks } = fakeLocks()
    const shared = { locks, hub: fakeHub(), timers: fakeTimers() }
    let isHeld = true
    const leader = tab(shared, async () => {
      const stream = streamBody(isHeld)
      leader.streams.push(stream)
      return stream.response
    })
    const follower = tab(shared)
    leader.center.start()
    follower.center.start()
    await settle(20)
    await shared.timers.advance(5_000)
    await settle(20)
    expect([leader.center.state.degraded, follower.center.state.degraded, leader.polls.count, follower.polls.count]).toEqual([true, true, 1, 1])
    for (let minute = 0; minute < 3; minute++) {
      await shared.timers.advance(POLL_INTERVAL_MS)
      await settle(20)
    }
    expect([leader.center.state.degraded, leader.polls.count, follower.polls.count]).toEqual([true, 4, 4])
    expect(leader.opens.length).toBeGreaterThan(2)
    isHeld = false
    for (let minute = 0; minute < 2; minute++) {
      await shared.timers.advance(POLL_INTERVAL_MS)
      await settle(20)
    }
    expect([leader.center.state.degraded, follower.center.state.degraded]).toEqual([false, false])
    leader.center.stop()
    expect(shared.timers.pending()).toEqual([])
  })

  test('a 401 is left to the session (it signs the tab out): no retry', async () => {
    const shared = { locks: null, hub: fakeHub(), timers: fakeTimers() }
    const t = tab(shared, async () => {
      throw refused(401, 'unauthenticated')
    })
    t.center.start()
    await settle(20)
    expect(shared.timers.pending()).toEqual([])
  })
})

describe('between tabs and sign-out', () => {
  test("a tab's read and archive reach its own stores and the other tabs", async () => {
    const { locks } = fakeLocks()
    const shared = { locks, hub: fakeHub(), timers: fakeTimers() }
    const a = tab(shared)
    const b = tab(shared)
    a.center.start()
    b.center.start()
    await settle(20)
    b.center.publish({ kind: 'read', ids: 'all', orgId: null, at: '2026-12-01T12:00:00.000Z' })
    b.center.publish({ kind: 'archived', id: itemId(3) })
    await settle(20)
    for (const t of [a, b]) {
      expect(t.events).toContainEqual({ kind: 'read', ids: 'all', orgId: null, at: '2026-12-01T12:00:00.000Z' })
      expect(t.events).toContainEqual({ kind: 'archived', id: itemId(3) })
    }
  })

  test('a message that is not the center\'s, or a forwarded item that fails the schema, is ignored', async () => {
    const { locks } = fakeLocks()
    const hub = fakeHub()
    const shared = { locks, hub, timers: fakeTimers() }
    const a = tab(shared)
    a.center.start()
    await settle(20)
    const stranger = hub.channel()
    stranger.postMessage({ hello: 1 })
    stranger.postMessage({ v: 1, event: { kind: 'notification', item: { id: 'x' }, fresh: true } })
    await settle(20)
    expect(a.events).toEqual([])
  })

  test('stop closes the stream, leaves the election and forgets the ids; start again joins again', async () => {
    const { locks, waiting } = fakeLocks()
    const shared = { locks, hub: fakeHub(), timers: fakeTimers() }
    const a = tab(shared)
    const b = tab(shared)
    a.center.start()
    b.center.start()
    await settle(20)
    expect(waiting()).toBe(1)
    b.center.stop()
    await settle(20)
    expect(waiting()).toBe(0)
    a.center.stop()
    await settle(20)
    expect(a.center.state.role).toBe('stopped')
    a.center.start()
    await settle(20)
    expect(a.center.isLeader()).toBe(true)
    expect(a.opens).toEqual([null, null])
  })
})
