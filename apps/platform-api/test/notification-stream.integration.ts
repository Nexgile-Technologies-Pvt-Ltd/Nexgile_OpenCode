/**
 * The live notification stream against PostgreSQL (PLT-12 M3): Server-Sent Events of `me.notifications.stream` over
 * PLT-02's real listener. Latency after the producing commit (p95 over 100 notifications, printed), `retry`,
 * `Last-Event-ID`, the unread count, 5 streams a person (a sixth is 429), PLATFORM_SSE_MAX (503), the listener's
 * connection terminated (`event: resync` within 2 s, and a notification created meanwhile still arrives), another
 * person's stream carrying nothing of A, the keep-alive comment, signed out, shutdown; a row that commits after a newer
 * one still arrives.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { NotificationStreamEvents } from '@nexgile/platform-client'
import { createNotifier, type Notifier } from '../src/notifications/notify.ts'
import { Inbox } from '../src/notifications/inbox.ts'
import { NotificationStreams } from '../src/notifications/stream.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { dbAuthorizer } from '../src/authz/authorize.ts'
import { tellOpenPages } from '../src/notifications/open-pages.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let notifier: Notifier
beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'stream')
  notifier = createNotifier({ authorizer: dbAuthorizer(w.t.db), encryptForOrg: (tx, c, p) => w.deps.keys.encryptForOrg(tx, c, p), now: () => w.clock.now })
})
afterAll(async () => {
  await w?.deps.notificationStreams.close()
  await w?.close()
})

const A = () => ctx.orgA.id

interface Event {
  id?: string
  event?: string
  data?: unknown
  comment?: string
  retry?: number
}

/** An open stream: its events as they arrive. */
interface Open {
  status: number
  events: Event[]
  /** The first event (after those already seen) that `pred` accepts, within `ms`. */
  next(pred: (e: Event) => boolean, ms?: number): Promise<Event>
  done: Promise<void>
  cancel(): Promise<void>
}

async function open(who: Person | null, app: WorldApp = w, headers: Record<string, string> = {}, page?: string): Promise<Open> {
  const res = await app.fetch(`${BASE}/api/v1/me/notifications/stream${page === undefined ? '' : `?page=${page}`}`, { headers: { ...(who ? { cookie: who.cookie } : {}), ...headers } })
  const events: Event[] = []
  const waiters: Array<() => void> = []
  let seen = 0
  let done: Promise<void> = Promise.resolve()
  let cancel = async () => {}
  if (res.status === 200 && res.body) {
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    let buf = ''
    done = (async () => {
      for (;;) {
        const { value, done: end } = await reader.read().catch(() => ({ value: undefined, done: true }))
        if (end) break
        buf += value
        let i: number
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i)
          buf = buf.slice(i + 2)
          const e: Event = {}
          for (const line of block.split('\n')) {
            if (line.startsWith(':')) e.comment = line.slice(1).trim()
            else if (line.startsWith('id: ')) e.id = line.slice(4)
            else if (line.startsWith('event: ')) e.event = line.slice(7)
            else if (line.startsWith('data: ')) e.data = JSON.parse(line.slice(6))
            else if (line.startsWith('retry: ')) e.retry = Number(line.slice(7))
          }
          // every event matches the client's schema of its kind
          if (e.event) (NotificationStreamEvents as Record<string, { parse(v: unknown): unknown }>)[e.event]!.parse(e.data)
          events.push(e)
          for (const wake of waiters.splice(0)) wake()
        }
      }
      for (const wake of waiters.splice(0)) wake()
    })()
    cancel = () => reader.cancel().catch(() => {})
  } else {
    await res.text()
  }
  return {
    status: res.status,
    events,
    done,
    cancel,
    async next(pred, ms = 3000) {
      const deadline = Date.now() + ms
      for (;;) {
        for (let k = seen; k < events.length; k += 1) {
          if (pred(events[k]!)) {
            seen = k + 1
            return events[k]!
          }
        }
        const left = deadline - Date.now()
        if (left <= 0) throw new Error(`no matching event within ${ms} ms (got ${events.map((e) => e.event ?? e.comment ?? 'retry').join(', ')})`)
        await Promise.race([new Promise<void>((r) => waiters.push(r)), Bun.sleep(Math.min(left, 100))])
      }
    },
  }
}

/** A notification for `who` in A, committed; its id. */
async function notifyOne(who: Person, name = 'ws'): Promise<string> {
  const key = Bun.randomUUIDv7()
  await w.t.db.withOrg(A(), (tx) =>
    notifier.notify(tx, { type: 'workspace.failed', orgId: A(), recipients: [who.userId], payload: { workspaceId: Bun.randomUUIDv7(), workspaceName: name, reason: 'crash_loop' }, dedupeKey: key }),
  )
  const [row] = (await w.t.admin`select id from notifications where dedupe_key = ${key}`) as Array<{ id: string }>
  return row!.id
}

const isNotification = (id: string) => (e: Event) => e.event === 'notification' && e.id === id

describe('the stream', () => {
  test('starts with retry: 5000 and the unread count; a new notification arrives within 2 s of its commit (p95 over 100), followed by the count', async () => {
    const viewer = ctx.members.A.viewer
    const s = await open(viewer)
    expect(s.status).toBe(200)
    await s.next((e) => e.retry === 5000)
    await s.next((e) => e.event === 'unread')
    const times: number[] = []
    for (let i = 0; i < 100; i += 1) {
      const started = performance.now()
      const id = await notifyOne(viewer, `ws-${i}`)
      const e = await s.next(isNotification(id))
      times.push(performance.now() - started)
      expect((e.data as { type: string; orgId: string }).type).toBe('workspace.failed')
      expect((e.data as { orgId: string }).orgId).toBe(A())
    }
    const unread = await s.next((e) => e.event === 'unread')
    expect((unread.data as { count: number }).count).toBeGreaterThanOrEqual(1)
    times.sort((a, b) => a - b)
    const p95 = times[Math.ceil(0.95 * times.length) - 1]!
    console.log(`[notification-stream] commit to event: p50 ${times[49]!.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, max ${times.at(-1)!.toFixed(1)} ms over 100 notifications`)
    expect(p95).toBeLessThan(2000)
    await s.cancel()
  })

  test('with Last-Event-ID it first sends the newer rows, oldest first, then the count; another person (B) gets nothing of A', async () => {
    const editor = ctx.members.A.editor
    const first = await notifyOne(editor, 'one')
    const second = await notifyOne(editor, 'two')
    const third = await notifyOne(editor, 'three')
    const outsider = await open(ctx.members.B.owner)
    const s = await open(editor, w, { 'last-event-id': first })
    expect((await s.next((e) => e.event === 'notification')).id).toBe(second)
    expect((await s.next((e) => e.event === 'notification')).id).toBe(third)
    await s.next((e) => e.event === 'unread')
    const fourth = await notifyOne(editor, 'four')
    await s.next(isNotification(fourth))
    await Bun.sleep(300)
    expect(outsider.events.filter((e) => e.event === 'notification')).toEqual([])
    await Promise.all([s.cancel(), outsider.cancel()])
  })

  test('a notification whose transaction commits after a newer one still arrives (ids are taken before the commit; OPS-08 L9)', async () => {
    const editor = ctx.members.A.editor
    const s = await open(editor)
    await s.next((e) => e.event === 'unread')
    const earlyKey = Bun.randomUUIDv7()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let notified!: () => void
    const taken = new Promise<void>((r) => (notified = r))
    const early = w.t.db.withOrg(A(), async (tx) => {
      await notifier.notify(tx, { type: 'workspace.failed', orgId: A(), recipients: [editor.userId], payload: { workspaceId: Bun.randomUUIDv7(), workspaceName: 'early', reason: 'crash_loop' }, dedupeKey: earlyKey })
      notified()
      await gate
    })
    await taken
    await Bun.sleep(5)
    const late = await notifyOne(editor, 'late')
    await s.next(isNotification(late))
    release()
    await early
    const [row] = (await w.t.admin`select id from notifications where dedupe_key = ${earlyKey}`) as Array<{ id: string }>
    expect(row!.id < late).toBe(true)
    await s.next(isNotification(row!.id))
    await s.cancel()
  })

  test('a sixth concurrent stream of one person answers 429; signed out answers 401', async () => {
    const admin = ctx.members.A.admin
    const five = await Promise.all(Array.from({ length: 5 }, () => open(admin)))
    expect(five.map((s) => s.status)).toEqual([200, 200, 200, 200, 200])
    const sixth = await open(admin)
    expect(sixth.status).toBe(429)
    await Promise.all(five.map((s) => s.cancel()))
    await Bun.sleep(50)
    const again = await open(admin)
    expect(again.status).toBe(200)
    await again.cancel()
    expect((await open(null)).status).toBe(401)
  })

  test('a page that names itself has one stream, however often its network went away; another name is another page', async () => {
    const who = await w.signIn(`train-${Date.now().toString(36)}@a.test`)
    const [page, other] = [crypto.randomUUID(), crypto.randomUUID()]
    const beside = await open(who, w, {}, other)
    const all: Open[] = []
    for (let drop = 0; drop < 8; drop++) all.push(await open(who, w, {}, page))
    expect(all.map((s) => s.status)).toEqual(all.map(() => 200))
    await Promise.all(all.slice(0, -1).map((s) => s.done))
    for (const s of [beside, all.at(-1)!]) await s.next((e) => e.event === 'unread')
    expect((await open(who, w, {}, 'no name')).status).toBe(400)
    await Promise.all([beside, all.at(-1)!].map((s) => s.cancel()))
  })

  test('event: me within 2 s to every open page of whoever is out of the organisation, removed or by themselves, and to nobody else', async () => {
    const [gone, leaves] = [await w.signIn(`gone-${Date.now().toString(36)}@a.test`), await w.signIn(`leaves-${Date.now().toString(36)}@a.test`)]
    for (const who of [gone, leaves]) await addMember(w, A(), who, 'editor')
    const [first, second, other, owner] = [await open(gone), await open(gone), await open(leaves), await open(ctx.members.A.owner)]
    for (const s of [first, second, other, owner]) await s.next((e) => e.event === 'unread')
    const isMe = (e: Event) => e.event === 'me'
    // a change that is not kept says nothing
    await w.t.db.withOrg(A(), async (tx) => {
      await tellOpenPages(tx, [gone.userId])
      throw new Error('undone')
    }).catch(() => {})
    expect((await w.call(ctx.members.A.owner, 'DELETE', `/api/v1/orgs/${A()}/members/${gone.userId}`)).status).toBe(204)
    for (const s of [first, second]) expect(await s.next(isMe, 2000)).toEqual({ event: 'me', data: {} })
    // the page that hears it asks who they are, and the organisation is not among theirs any more
    expect((await w.call(gone, 'GET', '/api/v1/me')).body.memberships.map((m: { orgId: string }) => m.orgId)).not.toContain(A())
    expect((await w.call(leaves, 'DELETE', `/api/v1/orgs/${A()}/members/${leaves.userId}`)).status).toBe(204)
    await other.next(isMe, 2000)
    // the same stream goes on
    const after = await notifyOne(ctx.members.A.owner, 'after')
    await owner.next(isNotification(after))
    expect([first, second, other, owner].map((s) => s.events.filter(isMe).length)).toEqual([1, 1, 1, 0])
    await Promise.all([first, second, other, owner].map((s) => s.cancel()))
  })

  test('event: me to the others when the organisation is deleted: whoever deletes it is on the page that brings it back', async () => {
    const own = await twoOrgs(w, 'gone')
    const [owner, editor, stranger] = [await open(own.members.A.owner), await open(own.members.A.editor), await open(own.members.B.owner)]
    for (const s of [owner, editor, stranger]) await s.next((e) => e.event === 'unread')
    expect((await w.call(own.members.A.owner, 'DELETE', `/api/v1/orgs/${own.orgA.id}`, { confirmSlug: own.orgA.slug })).status).toBeLessThan(300)
    await editor.next((e) => e.event === 'me', 2000)
    expect([owner, stranger].flatMap((s) => s.events.filter((e) => e.event === 'me'))).toEqual([])
    await Promise.all([owner, editor, stranger].map((s) => s.cancel()))
  })

  test('with PLATFORM_SSE_MAX=2 a third stream on the instance answers 503 unavailable', async () => {
    const app = w.app({ config: { notifications: { ...w.config.notifications, sseMax: 2 } } })
    const a = await open(ctx.members.A.owner, app)
    const b = await open(ctx.members.A.viewer, app)
    const c = await open(ctx.members.A.editor, app)
    expect([a.status, b.status, c.status]).toEqual([200, 200, 503])
    await Promise.all([a.cancel(), b.cancel()])
    await app.deps.notificationStreams.close()
  })

  test('after pg_terminate_backend of the listener connection, open streams get event: resync within 2 s, and a notification created meanwhile still arrives', async () => {
    const owner = ctx.members.A.owner
    const s = await open(owner)
    await s.next((e) => e.event === 'unread')
    const pids = (await w.t.admin`select pid from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and query ilike 'listen%'`) as Array<{ pid: number }>
    expect(pids.length).toBeGreaterThanOrEqual(1)
    const started = performance.now()
    for (const { pid } of pids) await w.t.admin`select pg_terminate_backend(${pid})`
    const during = await notifyOne(owner, 'during the reconnect')
    await s.next((e) => e.event === 'resync', 2000)
    const resyncMs = performance.now() - started
    await s.next(isNotification(during), 4000)
    console.log(`[notification-stream] listener terminated: resync after ${resyncMs.toFixed(0)} ms; the notification made meanwhile arrived`)
    // and the stream keeps working afterwards
    const after = await notifyOne(owner, 'after')
    await s.next(isNotification(after), 3000)
    await s.cancel()
  })

  test('the first stream after a quiet spell (no stream open for longer than two beats) is not told to resync', async () => {
    const capture = createCapturingLogger()
    const streams = new NotificationStreams({ db: w.t.db, inbox: new Inbox(w.t.db), log: capture.logger, max: 10, heartbeatMs: 100 })
    const app = w.app({ deps: { notificationStreams: streams } })
    const owner = ctx.members.A.owner
    const first = await open(owner, app)
    await first.next((e) => e.event === 'unread')
    await first.cancel()
    await first.done
    for (let waited = 0; streams.size > 0 && waited < 2000; waited += 20) await Bun.sleep(20)
    expect(streams.size).toBe(0)
    // Longer than two beats with nothing open: no ping goes out meanwhile
    await Bun.sleep(500)
    const second = await open(owner, app)
    await second.next((e) => e.event === 'unread')
    // Several beats later: no resync, never polling, and the listener still delivers
    await Bun.sleep(500)
    expect(second.events.filter((e) => e.event === 'resync')).toEqual([])
    expect(streams.polling).toBe(false)
    expect(capture.entries().filter((r) => r.event === 'notification_stream_resync')).toEqual([])
    const id = await notifyOne(owner, 'after a quiet spell')
    await second.next(isNotification(id), 3000)
    await second.cancel()
    await streams.close()
  })

  test('what the person reads or archives on one device lowers the count on the other at once; nobody else hears of it, and a read that changes nothing is not told', async () => {
    const [who, other] = [ctx.members.A.viewer, ctx.members.A.editor]
    const [one, two] = [await notifyOne(who, 'one'), await notifyOne(who, 'two')]
    const phone = await open(who)
    const theirs = await open(other)
    const counts = (s: Open) => s.events.filter((e) => e.event === 'unread').map((e) => (e.data as { count: number }).count)
    const before = ((await phone.next((e) => e.event === 'unread')).data as { count: number }).count
    await theirs.next((e) => e.event === 'unread')
    const isUnread = (count: number) => (e: Event) => e.event === 'unread' && (e.data as { count: number }).count === count
    expect((await w.call(who, 'POST', '/api/v1/me/notifications/read', { ids: [one] })).body).toEqual({ updated: 1 })
    await phone.next(isUnread(before - 1))
    expect((await w.call(who, 'POST', '/api/v1/me/notifications/read', { ids: [one] })).body).toEqual({ updated: 0 })
    expect((await w.call(who, 'POST', `/api/v1/me/notifications/${two}/archive`)).status).toBe(200)
    await phone.next(isUnread(before - 2))
    await w.call(who, 'POST', '/api/v1/me/notifications/read', { all: true })
    if (before > 2) await phone.next(isUnread(0))
    await Bun.sleep(300)
    expect(counts(phone)).toEqual(before > 2 ? [before, before - 1, before - 2, 0] : [before, before - 1, before - 2])
    expect(counts(theirs)).toHaveLength(1)
    expect(phone.events.filter((e) => e.event === 'notification' || e.event === 'resync')).toEqual([])
    await Promise.all([phone.cancel(), theirs.cancel()])
  })

  test('a comment line keeps the stream open; shutdown ends every stream', async () => {
    const streams = new NotificationStreams({ db: w.t.db, inbox: new Inbox(w.t.db), log: createCapturingLogger().logger, max: 10, commentMs: 200 })
    const app = w.app({ deps: { notificationStreams: streams } })
    const s = await open(ctx.members.A.viewer, app)
    await s.next((e) => e.comment === 'keep-alive', 2000)
    expect(streams.size).toBe(1)
    await streams.close()
    await s.done
    expect(streams.size).toBe(0)
    expect((await open(ctx.members.A.viewer, app)).status).toBe(503)
  })
})
