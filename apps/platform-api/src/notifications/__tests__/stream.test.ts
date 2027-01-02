/**
 * The notification stream's order rules without a database (PLT-12; the out-of-order loss OPS-08's L9 found): rows
 * commit out of id order, so a stream skips only ids it sent, and a catch-up reads from a slack before the newest id
 * it sent, never below where it started.
 */
import { describe, expect, test } from 'bun:test'
import { DbUnavailableError, type Db } from '@nexgile/db'
import type { Inbox, NotificationItem } from '../inbox.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { NotificationStreams, STREAM_CATCH_UP, STREAM_CATCH_UP_SLACK_MS, STREAM_READS_AT_ONCE, STREAMS_PER_USER, uuidV7Floor } from '../stream.ts'

const USER = '01a26186-765b-70ee-b135-6411b70fd348'
const T0 = 1_781_000_000_000

/** A UUIDv7 of moment `ms` with `n` in its random part. */
function idAt(ms: number, n: number): string {
  const hex = ms.toString(16).padStart(12, '0')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7000-8000-${n.toString(16).padStart(12, '0')}`
}

const item = (id: string): NotificationItem => ({ id, orgId: USER, type: 'workspace.failed', createdAt: new Date(T0), readAt: null, actor: null, resource: null, payload: {} })

/** `isHeard`: the listener works, and no beat comes while a test runs (on a machine that stands still for two of 20 ms the listener would count as lost). Without it no ping is heard: after two beats the streams poll. */
function world({ isHeard = false } = {}) {
  const rows: string[] = []
  let deliver: (payload: string) => void = () => {}
  const db = {
    listen: async (_channel: string, onPayload: (p: string) => void, opts?: { onListen?: () => void }) => {
      deliver = onPayload
      opts?.onListen?.()
      return { unlisten: async () => {} }
    },
    notify: async (_channel: string, payload: string) => { if (isHeard) deliver(payload) },
  } as unknown as Db
  const inbox = {
    latestId: () => made.latest(),
    unreadCount: async () => rows.length,
    newer: async (_user: string, o: { afterId?: string | null; ids?: readonly string[]; limit: number }) =>
      [...rows]
        .sort()
        .filter((id) => (!o.afterId || id > o.afterId) && (!o.ids || o.ids.includes(id)))
        .slice(0, o.limit)
        .map(item),
  } as unknown as Inbox
  const hub = new NotificationStreams({ db, inbox, log: createCapturingLogger({ level: 'error' }).logger, max: 10, heartbeatMs: isHeard ? 60_000 : 20, pollMs: 20, commentMs: 60_000 })
  const made = { rows, hub, live: (id: string) => deliver(`${USER}:${id}`), latest: async (): Promise<string | null> => [...rows].sort().at(-1) ?? null }
  return made
}

async function until(isSo: () => boolean) {
  for (const end = Date.now() + 4_000; Date.now() < end && !isSo();) await Bun.sleep(5)
}

async function reader(body: ReadableStream<Uint8Array>) {
  const sent: string[] = []
  const r = body.getReader()
  const decoder = new TextDecoder()
  void (async () => {
    let buf = ''
    for (;;) {
      const { value, done } = await r.read().catch(() => ({ value: undefined, done: true as const }))
      if (done) return
      buf += decoder.decode(value, { stream: true })
      for (const m of buf.matchAll(/^id: (\S+)\nevent: notification$/gm)) if (!sent.includes(m[1]!)) sent.push(m[1]!)
    }
  })()
  return { sent, cancel: () => r.cancel().catch(() => {}) }
}

describe('uuidV7Floor', () => {
  test('is the smallest id of the moment backMs earlier', () => {
    expect(uuidV7Floor(idAt(T0, 77), 60_000)).toBe(idAt(T0 - 60_000, 0))
    expect(uuidV7Floor(idAt(T0, 77), 60_000) < idAt(T0 - 59_999, 0)).toBe(true)
    expect(uuidV7Floor(idAt(5, 1), 60_000)).toBe(idAt(0, 0))
  })
})

describe('somebody who leaves while their stream begins', () => {
  test('keeps no place, neither of their own nor of this instance', async () => {
    const w = world()
    for (let i = 0; i < 12; i++) {
      const gone = new AbortController()
      const beginning = w.hub.stream(USER, null, gone.signal)
      gone.abort()
      expect(await new Response(await beginning).text()).toBe('')
    }
    expect(w.hub.size).toBe(0)
    const s = await reader(await w.hub.stream(USER, null, new AbortController().signal))
    expect(w.hub.size).toBe(1)
    await s.cancel()
    await w.hub.close()
  })
})

describe('a page whose network went away again and again', () => {
  const PAGE = '0b0f6a52-6a7e-4a8e-9a50-2f1b4f7c9d11'
  const open = (w: ReturnType<typeof world>, user = USER, page: string | undefined = PAGE) => w.hub.stream(user, null, new AbortController().signal, undefined, page)

  test('has one stream: a new one ends the one before, and nobody else’s', async () => {
    const w = world({ isHeard: true })
    const COLLEAGUE = USER.replace(/8$/, '9')
    const theirs = await reader(await open(w, COLLEAGUE))
    const nameless = await reader(await w.hub.stream(USER, null, new AbortController().signal))
    const all: ReadableStream<Uint8Array>[] = []
    for (let drop = 0; drop < STREAMS_PER_USER + 3; drop++) all.push(await open(w))
    expect(w.hub.size).toBe(3)
    for (const ended of all.slice(0, -1)) expect(await new Response(ended).text()).toStartWith('retry: ')
    const last = await reader(all.at(-1)!)
    const id = idAt(T0, 1)
    w.rows.push(id)
    w.live(id)
    await until(() => last.sent.length + nameless.sent.length === 2)
    expect([last.sent, nameless.sent, theirs.sent]).toEqual([[id], [id], []])
    // it is no way around the limit, and with every place taken the page still gets its own again
    for (let i = 2; i < STREAMS_PER_USER; i++) await open(w, USER, crypto.randomUUID())
    await expect(open(w, USER, crypto.randomUUID())).rejects.toMatchObject({ code: 'rate_limited' })
    await open(w)
    expect(w.hub.size).toBe(STREAMS_PER_USER + 1)
    await w.hub.close()
  })

  test('of two requests that came one after the other the later one stays, also when the earlier one is ready last', async () => {
    const w = world({ isHeard: true })
    const ready: (() => void)[] = []
    w.latest = () => new Promise((done) => ready.push(() => done(null)))
    const [first, second] = [open(w), open(w)]
    await until(() => ready.length === 2)
    ready[1]!()
    const late = await second
    ready[0]!()
    expect(await new Response(await first).text()).toBe('')
    expect(w.hub.size).toBe(1)
    await late.cancel()
    expect(w.hub.size).toBe(0)
    await w.hub.close()
  })
})

test('a page that was sent nothing yet resumes from where its stream began, also when its person never had a notification', async () => {
  const w = world({ isHeard: true })
  const began = async (after: string | null) => {
    const gone = new AbortController()
    const text = new Response(await w.hub.stream(USER, after, gone.signal)).text()
    await Bun.sleep(20)
    gone.abort()
    return await text
  }
  const idOf = (text: string) => /^id: (\S+)\nevent: unread$/m.exec(text)?.[1]
  const first = idOf(await began(null))!
  w.rows.push(idAt(T0, 1))
  const caughtUp = await began(first)
  expect(caughtUp).toContain(`id: ${idAt(T0, 1)}\nevent: notification\n`)
  // what a stream that goes on says is not where it started
  expect(idOf(caughtUp)).toBeUndefined()
  const second = idOf(await began(null))!
  expect(second).toBe(idAt(T0, 1))
  w.rows.push(idAt(T0, 2))
  const next = await began(second)
  expect([next.includes(idAt(T0, 1)), next.includes(`id: ${idAt(T0, 2)}\nevent: notification\n`)]).toEqual([false, true])
  await w.hub.close()
})

describe('read on another device', () => {
  test('every open stream of the person is told the new count, and nothing else', async () => {
    const w = world({ isHeard: true })
    const bodies = [await w.hub.stream(USER, null, new AbortController().signal), await w.hub.stream(USER, null, new AbortController().signal)]
    const said = bodies.map((body) => {
      const lines: string[] = []
      void (async () => {
        for await (const part of body.pipeThrough(new TextDecoderStream() as never) as unknown as AsyncIterable<string>) lines.push(...part.split('\n').filter((line) => line.startsWith('event:') || line.startsWith('data:')))
      })()
      return lines
    })
    const count = ['event: unread', 'data: {"count":0}']
    const areTold = async () => {
      for (const until = Date.now() + 4_000; Date.now() < until && said.some((lines) => lines.length < count.length);) await Bun.sleep(5)
      for (const lines of said) expect(lines.splice(0)).toEqual(count)
    }
    await areTold() // what each begins with
    w.live('read')
    w.live('something else')
    await areTold()
    await Bun.sleep(10)
    expect(said).toEqual([[], []])
    await w.hub.close()
  })
})

describe('the stream with rows committing out of id order', () => {
  test('live: an older id that commits after a newer one is still sent, and nothing twice', async () => {
    const w = world()
    w.rows.push(idAt(T0, 1))
    const s = await reader(await w.hub.stream(USER, null, new AbortController().signal))
    const newer = idAt(T0 + 2_000, 1)
    const older = idAt(T0 + 1_000, 1)
    w.rows.push(newer)
    w.live(newer)
    w.rows.push(older)
    w.live(older)
    w.live(newer)
    await Bun.sleep(30)
    expect(s.sent).toEqual([newer, older])
    await s.cancel()
    await w.hub.close()
  })

  test('polling: a catch-up finds an older id that committed late, within the slack; never one from before the stream started', async () => {
    const w = world()
    const before = idAt(T0, 1)
    w.rows.push(before)
    const s = await reader(await w.hub.stream(USER, null, new AbortController().signal))
    const newer = idAt(T0 + 2_000, 1)
    w.rows.push(newer)
    w.live(newer)
    // The pings are lost: the hub polls; a row taken before `newer` commits now
    await Bun.sleep(80)
    expect(w.hub.polling).toBe(true)
    const late = idAt(T0 + 1_000, 1)
    const tooOld = idAt(T0 + 2_000 - STREAM_CATCH_UP_SLACK_MS - 1, 1)
    w.rows.push(late, tooOld)
    await Bun.sleep(80)
    expect(s.sent).toEqual([newer, late])
    await s.cancel()
    await w.hub.close()
  })

  test('Last-Event-ID resumes after that id exactly: the rows before it are not sent again', async () => {
    const w = world()
    const ids = [idAt(T0, 1), idAt(T0 + 1, 1), idAt(T0 + 2, 1)]
    w.rows.push(...ids)
    const s = await reader(await w.hub.stream(USER, ids[0]!, new AbortController().signal))
    await Bun.sleep(30)
    expect(s.sent).toEqual([ids[1], ids[2]])
    await s.cancel()
    await w.hub.close()
  })
})

test('of more than it brings, a stream that goes on sends the first ones and has the page read the rest, and goes on from the newest', async () => {
  const w = world({ isHeard: true })
  const ids = Array.from({ length: STREAM_CATCH_UP + 31 }, (_, n) => idAt(T0 + n, 1))
  const went = async (after: string, meanwhile = () => {}) => {
    const gone = new AbortController()
    const text = new Response(await w.hub.stream(USER, after, gone.signal)).text()
    await Bun.sleep(20)
    meanwhile()
    await Bun.sleep(20)
    gone.abort()
    const all = await text
    return { all, sent: [...all.matchAll(/^id: (\S+)\nevent: notification$/gm)].map(([, id]) => id) }
  }
  w.rows.push(...ids)
  const late = idAt(T0 + 500, 2)
  const many = await went(ids[0]!, () => {
    w.rows.push(late)
    w.live(late)
  })
  expect(many.sent).toEqual([...ids.slice(1, STREAM_CATCH_UP + 1), late])
  // after the last of them, and the place to go on from with it
  expect(many.all.split('event: resync')).toHaveLength(2)
  expect(many.all.split('event: resync')[1]).toContain(`id: ${ids.at(-1)}\nevent: unread\n`)
  expect(many.all.indexOf('event: resync')).toBeGreaterThan(many.all.indexOf(ids[STREAM_CATCH_UP]!))
  // a page that misses fewer is sent each of them, and reads nothing again
  const few = await went(ids[40]!)
  expect([few.sent.length, few.sent.at(-1), few.all.includes('resync')]).toEqual([STREAM_CATCH_UP - 9, late, false])
  await w.hub.close()
})

describe('many streams when the database was away (LST-4)', () => {
  const person = (n: number) => idAt(T0, 1_000 + n)

  /** `people` with one open page each. The reads take a moment, as those of a database do. */
  async function many(people: number) {
    const state = { isAway: false, isHeard: true, now: 0, most: 0, reads: 0 }
    const rows: string[] = []
    let deliver: (payload: string) => void = () => {}
    let connected: () => void = () => {}
    const db = {
      listen: async (_channel: string, onPayload: (p: string) => void, opts?: { onListen?: () => void }) => {
        deliver = onPayload
        connected = () => opts?.onListen?.()
        connected()
        return { unlisten: async () => {} }
      },
      notify: async (_channel: string, payload: string) => { if (state.isHeard) deliver(payload) },
    } as unknown as Db
    const ask = async <T,>(answer: () => T): Promise<T> => {
      state.reads++
      state.most = Math.max(state.most, ++state.now)
      await Bun.sleep(1)
      state.now--
      if (state.isAway) throw new DbUnavailableError('connection', 'The database is away')
      return answer()
    }
    const inbox = {
      latestId: async () => null,
      unreadCount: () => ask(() => rows.length),
      newer: (_user: string, o: { afterId?: string | null; ids?: readonly string[] }) =>
        ask(() => rows.filter((id) => (!o.afterId || id > o.afterId) && (!o.ids || o.ids.includes(id))).map(item)),
    } as unknown as Inbox
    const { logger, entries } = createCapturingLogger()
    const hub = new NotificationStreams({ db, inbox, log: logger, max: 10_000, heartbeatMs: 20, pollMs: 20, commentMs: 60_000 })
    const pages = []
    for (let n = 0; n < people; n++) pages.push(await reader(await hub.stream(person(n), null, new AbortController().signal)))
    await Bun.sleep(30)
    Object.assign(state, { most: 0, reads: 0 })
    return { state, rows, hub, pages, live: (n: number, id: string) => deliver(`${person(n)}:${id}`), reconnect: () => connected(), failures: () => entries().filter((e) => e.event === 'notification_stream_failed') }
  }

  test('each of them reads what it missed, a few at a time', async () => {
    const w = await many(300)
    const missed = idAt(T0 + 5_000, 1)
    w.rows.push(missed)
    w.reconnect()
    for (let i = 0; i < 200 && w.pages.some((page) => page.sent.length === 0); i++) await Bun.sleep(5)
    expect(w.pages.every((page) => page.sent.length === 1 && page.sent[0] === missed)).toBe(true)
    expect(w.state.most).toBeLessThanOrEqual(STREAM_READS_AT_ONCE)
    await w.hub.close()
  })

  test('while it is away only a few of them ask it, the log says it once, and nothing that came meanwhile is lost', async () => {
    const w = await many(300)
    w.state.isAway = true
    // what the listener still told of, and could not be read
    const told = idAt(T0 + 5_000, 1)
    w.rows.push(told)
    w.live(7, told)
    await Bun.sleep(20)
    w.state.isHeard = false
    await Bun.sleep(200)
    expect(w.hub.polling).toBe(true)
    // about ten looks of a few streams, and not ten times three hundred
    expect(w.state.reads).toBeLessThan(200)
    expect(w.failures().map(({ streams }) => streams)).toEqual([300])
    Object.assign(w.state, { isAway: false, isHeard: true })
    for (let i = 0; i < 200 && w.pages.some((page) => page.sent.length === 0); i++) await Bun.sleep(5)
    expect(w.pages.every((page) => page.sent.length === 1)).toBe(true)
    await w.hub.close()
  })

  test('a read that failed while the listener went on is made good at the next look', async () => {
    const w = await many(3)
    w.state.isAway = true
    const told = idAt(T0 + 5_000, 1)
    w.rows.push(told)
    w.live(1, told)
    await Bun.sleep(50)
    expect(w.pages[1]!.sent).toEqual([])
    w.state.isAway = false
    for (let i = 0; i < 100 && w.pages[1]!.sent.length === 0; i++) await Bun.sleep(5)
    expect(w.pages[1]!.sent).toEqual([told])
    expect(w.hub.polling).toBe(false)
    await w.hub.close()
  })
})
