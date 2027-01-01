/** EVR-1: the devices of a person, "it arrived", what an organisation allows, and what is kept how long. Run by `bun run test:platform push/__tests__/devices`. */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PushOrgSettings, PushState } from '@nexgile/platform-client'
import { addMember, uniqueEmail, type Person } from '../../../../test/helpers/two-orgs.ts'
import { runPushCleanup } from '../jobs.ts'
import type { FakeBrowser } from '../../../../test/fakes/fake-push.ts'
import { pushWorld, type PushWorld, type Shown } from './world.ts'

setDefaultTimeout(60_000)
const DAY = 86_400_000

let p: PushWorld
let anna: Person
beforeAll(async () => {
  p = await pushWorld('dev')
}, 120_000)
afterAll(async () => p?.close(), 60_000)
beforeEach(async () => {
  p.w.clock.now += 2 * 3_600_000
  anna = await person('anna')
})

async function person(name: string): Promise<Person> {
  const who = await p.app.signIn(uniqueEmail(name, 'push.test'))
  await addMember(p.w, p.ctx.orgA.id, who, 'editor')
  return who
}
const call = (who: Person | null, method: string, path: string, body?: unknown) => p.app.call(who, method, `/api/v1${path}`, body)
const state = async (who: Person): Promise<PushState> => PushState.parse((await call(who, 'GET', '/me/push')).body)
const audits = async (who: Person) => (await p.w.t.admin`select action, details, org_id as "orgId" from audit_events where actor_id = ${who.userId} and action like 'user.push%' order by occurred_at, id`) as Array<{ action: string; details: unknown; orgId: string | null }>
const input = (browser: FakeBrowser, publicKey: string, more: Record<string, unknown> = {}) => ({ publicKey, subscription: browser.subscription, kind: 'phone', system: 'android', browser: 'chrome', timeZone: 'Europe/Berlin', ...more })

describe('a device', () => {
  test('is allowed, listed without its address, and ended; both are in the audit log', async () => {
    const { device, browser } = await p.allow(anna)
    const s = await state(anna)
    expect(s.devices).toEqual([device])
    expect(device).toMatchObject({ kind: 'phone', system: 'android', browser: 'chrome', isThis: true, lastSentAt: null, lastArrivedAt: null, ended: null })
    expect(s.orgs).toEqual([{ orgId: p.ctx.orgA.id, shows: 'line' }])
    expect(s.settings).toEqual({ quiet: false, quietFrom: 1140, quietTo: 450, quietWeekend: false, timeZone: 'Europe/Berlin', shows: 'waits' })
    expect(JSON.stringify(s)).not.toContain(browser.id)
    // nowhere in the clear either
    const [row] = (await p.w.t.admin`select sealed, endpoint_hash from push_devices where id = ${device.id}`) as [{ sealed: Uint8Array; endpoint_hash: Uint8Array }]
    for (const secret of [browser.id, browser.subscription.keys.auth, browser.subscription.keys.p256dh]) expect(Buffer.from(row.sealed).includes(secret)).toBe(false)
    expect((await call(anna, 'DELETE', `/me/push/devices/${device.id}`)).body).toEqual({ ended: true })
    expect((await state(anna)).devices).toEqual([])
    expect((await call(anna, 'DELETE', `/me/push/devices/${device.id}`)).status).toBe(404)
    expect(await audits(anna)).toEqual([
      { action: 'user.push_device_allowed', details: { kind: 'phone', system: 'android', browser: 'chrome' }, orgId: null },
      { action: 'user.push_device_ended', details: {}, orgId: null },
    ])
  })

  test('the same browser again is the same device, in a new session too, and no second line in the audit log', async () => {
    const { device, browser } = await p.allow(anna)
    const { publicKey } = await state(anna)
    p.w.clock.now += 60_000
    const again = await p.app.signIn(anna.email)
    const res = await call(again, 'POST', '/me/push/devices', input(browser, publicKey!, { browser: 'edge' }))
    expect(res.body.device).toMatchObject({ id: device.id, isThis: true, browser: 'edge', allowedAt: device.allowedAt })
    expect((await state(anna)).devices).toMatchObject([{ id: device.id, isThis: false }])
    expect(await audits(anna)).toHaveLength(1)
  })

  test('another address of the same session stands in the place of the one before', async () => {
    const before = await p.allow(anna)
    const now = await p.allow(anna)
    expect((await state(anna)).devices.map((d) => d.id)).toEqual([now.device.id])
    expect(now.device.id).not.toBe(before.device.id)
    expect(await audits(anna)).toHaveLength(1)
  })

  test('a browser that comes back after a sign-out is one device in the list, and only the person can say that it is theirs', async () => {
    const startOf = (browser: FakeBrowser) => createHash('sha256').update(browser.subscription.endpoint).digest('hex').slice(0, 16)
    const before = await p.allow(anna)
    const other = await p.allow(await p.app.signIn(anna.email))
    expect((await call(anna, 'POST', '/auth/sign-out', {})).status).toBeLessThan(300)
    anna = await p.app.signIn(anna.email)
    expect((await state(anna)).devices).toHaveLength(2)
    // somebody else who says so takes nothing away
    const ben = await person('ben')
    await p.allow(ben, { before: startOf(before.browser) })
    expect((await state(anna)).devices.map((d) => d.id).sort()).toEqual([before.device.id, other.device.id].sort())
    p.w.clock.now += 60_000
    const now = await p.allow(anna, { before: startOf(before.browser) })
    expect((await state(anna)).devices.map((d) => ({ id: d.id, ended: d.ended }))).toEqual([now.device.id, other.device.id].map((id) => ({ id, ended: null })))
    // the person allowed two browsers, and one of them came back
    expect((await audits(anna)).filter((a) => a.action === 'user.push_device_allowed')).toHaveLength(2)
    // one that is not known any more is no mistake, and one that is no mark is
    expect((await p.allow(anna, { before: 'f'.repeat(16) })).device).toMatchObject({ isThis: true })
    const { publicKey } = await state(anna)
    expect((await call(anna, 'POST', '/me/push/devices', input(now.browser, publicKey!, { before: "' or 1=1 --" }))).status).toBe(400)
  })

  test('a browser in which somebody else signs in is theirs, and the one before gets nothing there', async () => {
    const { browser } = await p.allow(anna)
    const ben = await person('ben')
    const { publicKey } = await state(ben)
    expect((await call(ben, 'POST', '/me/push/devices', input(browser, publicKey!))).status).toBe(200)
    expect((await state(anna)).devices).toEqual([])
    const ws = await p.workspace(anna)
    await p.threadSays(ws, 'thread.needs_you', 't-1')
    await p.after(2000)
    expect(browser.messages).toHaveLength(0)
  })

  test('the twenty-first takes the place of the one that was seen longest ago', async () => {
    const ids: string[] = []
    for (let i = 0; i < 21; i++) {
      p.w.clock.now += 10 * 60_000
      ids.push((await p.allow(i === 20 ? anna : await p.app.signIn(anna.email))).device.id)
    }
    const left = (await state(anna)).devices.map((d) => d.id)
    expect(left).toHaveLength(20)
    expect(left).not.toContain(ids[0])
    expect(left).toContain(ids[20])
  })

  test('a browser in which the notifications are paused gets none until then, and none of that time afterwards; the others do', async () => {
    const { device, browser } = await p.allow(anna)
    const phone = await p.allow(await p.app.signIn(anna.email))
    const { publicKey } = await state(anna)
    const pause = async (until: number | null) => (await call(anna, 'POST', '/me/push/devices', input(browser, publicKey!, { pausedUntil: until && new Date(until).toISOString() }))).body.device
    const until = p.w.clock.now + 3_600_000
    expect(await pause(until)).toMatchObject({ id: device.id, pausedUntil: new Date(until).toISOString() })
    expect((await state(anna)).devices.map((d) => d.pausedUntil).sort()).toEqual([new Date(until).toISOString(), null])
    const ws = await p.workspace(anna)
    await p.threadSays(ws, 'thread.needs_you', 't-1')
    await p.after(2000)
    expect([browser.messages.length, phone.browser.messages.length]).toEqual([0, 1])
    // nobody else is told where every device is paused, and it stays in the inbox
    expect((await call(anna, 'DELETE', `/me/push/devices/${phone.device.id}`)).status).toBe(200)
    await p.threadSays(ws, 'thread.needs_you', 't-2')
    await p.after(2000)
    expect((await p.messages(anna)).at(-1)).toMatchObject({ status: 'dropped', why: 'paused' })
    // the hour is over
    await p.after(3_600_000)
    expect(browser.messages).toHaveLength(0)
    expect((await state(anna)).devices[0]).toMatchObject({ pausedUntil: null })
    await p.threadSays(ws, 'thread.needs_you', 't-3')
    await p.after(2000)
    expect(browser.messages).toHaveLength(1)
    // paused again and gone on before the time; a pause of a year is one of a day
    await pause(p.w.clock.now + 3_600_000)
    expect(await pause(null)).toMatchObject({ pausedUntil: null })
    expect(Date.parse((await pause(p.w.clock.now + 365 * DAY)).pausedUntil)).toBe(p.w.clock.now + DAY)
    // it can still be tried: the person asks for that one
    expect((await call(anna, 'POST', `/me/push/devices/${device.id}/try`)).body.result).toBe('sent')
    expect((await call(anna, 'POST', '/me/push/devices', input(browser, publicKey!, { pausedUntil: 'soon' }))).status).toBe(400)
  })

  test("nobody sees, tries or ends somebody else's", async () => {
    const { device } = await p.allow(anna)
    for (const who of [await person('ben'), await p.app.signIn(p.ctx.members.B.owner.email)]) {
      expect((await state(who)).devices).toEqual([])
      expect((await call(who, 'DELETE', `/me/push/devices/${device.id}`)).status).toBe(404)
      expect((await call(who, 'POST', `/me/push/devices/${device.id}/try`)).status).toBe(404)
    }
    expect((await state(anna)).devices).toHaveLength(1)
  })
})

describe('what is refused', () => {
  test.each([
    ['an address of the network of the service', 'http://10.0.0.1/x'],
    ['its own address', 'http://localhost:8080/api/v1/me'],
    ['a host that only looks like a push service', 'https://fcm.googleapis.com.evil.test/x'],
    ['a push service behind an @', 'https://fcm.googleapis.com@evil.test/x'],
    ['a push service in the fragment', 'https://evil.test/#fcm.googleapis.com'],
    ['another port', 'https://fcm.googleapis.com:8443/x'],
    ['no TLS', 'http://fcm.googleapis.com/x'],
    ['a file', 'file:///etc/passwd'],
    ['no address', 'x'],
  ])('%s', async (_name, endpoint) => {
    const { publicKey } = await state(anna)
    const browser = p.fake.browser(publicKey!)
    const before = p.fake.requests
    const res = await call(anna, 'POST', '/me/push/devices', { ...input(browser, publicKey!), subscription: { ...browser.subscription, endpoint } })
    expect(res.status).toBe(400)
    expect(p.fake.requests).toBe(before)
    expect((await state(anna)).devices).toEqual([])
  })

  test('keys that are none: a point off the curve, a short secret; and a key that is not used any more', async () => {
    const { publicKey } = await state(anna)
    const browser = p.fake.browser(publicKey!)
    const { keys, endpoint } = browser.subscription
    const off = Buffer.from(keys.p256dh, 'base64url')
    off[40]! ^= 1
    for (const bad of [{ ...keys, p256dh: off.toString('base64url') }, { ...keys, auth: 'AAAA' }, { ...keys, p256dh: '' }]) {
      expect((await call(anna, 'POST', '/me/push/devices', { ...input(browser, publicKey!), subscription: { endpoint, keys: bad } })).status).toBe(400)
    }
    const old = p.fake.browser(publicKey!).subscription.keys.p256dh
    const res = await call(anna, 'POST', '/me/push/devices', input(browser, old))
    expect(res.status).toBe(409)
    expect(res.body.error.details).toEqual({ reason: 'push_key' })
  })

  test('settings that make no sense', async () => {
    const good = { quiet: true, quietFrom: 1140, quietTo: 450, quietWeekend: false, timeZone: 'Europe/Berlin', shows: 'waits' }
    expect((await call(anna, 'PUT', '/me/push/settings', good)).status).toBe(200)
    for (const bad of [{ quietFrom: 1440 }, { quietTo: -1 }, { quietFrom: 450 }, { timeZone: 'Mars/Crater' }, { timeZone: "x'; drop table" }, { shows: 'all' }, { more: 1 }]) {
      expect((await call(anna, 'PUT', '/me/push/settings', { ...good, ...bad })).status).toBe(400)
    }
    expect((await state(anna)).settings).toEqual(good as never)
  })

  test('without a session, and without the CSRF token', async () => {
    expect((await call(null, 'GET', '/me/push')).status).toBe(401)
    const { publicKey } = await state(anna)
    const body = input(p.fake.browser(publicKey!), publicKey!)
    expect((await call(null, 'POST', '/me/push/devices', body)).status).toBe(401)
    expect((await p.app.call({ cookie: anna.cookie, csrfToken: 'wrong' }, 'POST', '/api/v1/me/push/devices', body)).status).toBe(403)
  })

  test('while the switch is off: nothing is told and nothing is taken, but a device can be ended', async () => {
    const { device } = await p.allow(anna)
    await p.flag(false)
    try {
      expect(await state(anna)).toEqual({ isOn: false, publicKey: null, devices: [], settings: null, orgs: [] })
      const browser = p.fake.browser('x')
      expect((await call(anna, 'POST', '/me/push/devices', input(browser, browser.subscription.keys.p256dh))).status).toBe(403)
      expect((await call(anna, 'POST', `/me/push/devices/${device.id}/try`)).status).toBe(403)
      expect((await call(await p.app.signIn(p.ctx.members.A.owner.email), 'GET', `/orgs/${p.ctx.orgA.id}/settings/push`)).status).toBe(403)
      expect((await call(anna, 'DELETE', `/me/push/devices/${device.id}`)).status).toBe(200)
    } finally {
      await p.flag(true)
    }
  })
})

describe('trying a device', () => {
  test('sends one message that says nothing, and the device says that it arrived, without a session', async () => {
    const { device, browser } = await p.allow(anna)
    const res = await call(anna, 'POST', `/me/push/devices/${device.id}/try`)
    expect(res.body).toEqual({ result: 'sent', at: new Date(p.w.clock.now).toISOString() })
    expect(browser.messages).toHaveLength(1)
    const m = browser.messages[0]!.payload as Shown
    expect(m.path).toBe('/account/notifications')
    p.w.clock.now += 3000
    expect((await call(null, 'POST', '/push/arrived', { t: m.arrived })).body).toEqual({ ok: true })
    expect((await state(anna)).devices[0]).toMatchObject({ lastSentAt: res.body.at, lastArrivedAt: new Date(p.w.clock.now).toISOString() })
  })

  test('a browser that gave it up is off the list; a push service that is away is said', async () => {
    const { device, browser } = await p.allow(anna)
    browser.refuses = { status: 500, times: 1 }
    expect((await call(anna, 'POST', `/me/push/devices/${device.id}/try`)).body.result).toBe('later')
    browser.refuses = { status: 410 }
    expect((await call(anna, 'POST', `/me/push/devices/${device.id}/try`)).body.result).toBe('gone')
    expect((await call(anna, 'POST', `/me/push/devices/${device.id}/try`)).status).toBe(404)
  })

  test('ten in ten minutes', async () => {
    const { device } = await p.allow(anna)
    const statuses: number[] = []
    for (let i = 0; i < 11; i++) statuses.push((await call(anna, 'POST', `/me/push/devices/${device.id}/try`)).status)
    expect(statuses).toEqual([...Array(10).fill(200), 429])
  })

  test('a token that somebody made up or changed says nothing', async () => {
    const { device, browser } = await p.allow(anna)
    await call(anna, 'POST', `/me/push/devices/${device.id}/try`)
    const token = (browser.messages[0]!.payload as Shown).arrived
    const other = (await p.allow(await person('ben'))).device
    // the last letter but one: the last one says four bits of its six, so an "A" that becomes a "B" there is the same signature
    const changed = `${token.slice(0, -2)}${token.at(-2) === 'A' ? 'B' : 'A'}${token.at(-1)}`
    for (const bad of [token.replace(device.id, other.id), changed, 'x', '....', token.replace('.try.', `.${Bun.randomUUIDv7()}/${Bun.randomUUIDv7()}.`)]) {
      expect((await call(null, 'POST', '/push/arrived', { t: bad })).status).toBe(404)
    }
    expect((await call(null, 'POST', '/push/arrived', { t: 'x'.repeat(301) })).status).toBe(400)
    expect((await state(anna)).devices[0]!.lastArrivedAt).toBeNull()
  })
})

describe('what an organisation allows', () => {
  const path = () => `/orgs/${p.ctx.orgA.id}/settings/push`

  test('its admins set it, members read it, nobody else does; the change is in the audit log once', async () => {
    const admin = await p.app.signIn(p.ctx.members.A.admin.email)
    expect(PushOrgSettings.parse((await call(anna, 'GET', path())).body)).toEqual({ shows: 'line' })
    expect((await call(anna, 'PUT', path(), { shows: 'waits' })).status).toBe(403)
    expect((await call(await p.app.signIn(p.ctx.members.B.owner.email), 'PUT', path(), { shows: 'waits' })).status).toBe(404)
    expect((await call(admin, 'PUT', path(), { shows: 'all' })).status).toBe(400)
    for (const shows of ['waits', 'waits', 'line']) expect((await call(admin, 'PUT', path(), { shows })).body).toEqual({ shows })
    const rows = (await p.w.t.admin`select details from audit_events where action = 'org.push_shows_changed' and org_id = ${p.ctx.orgA.id} order by occurred_at, id`) as Array<{ details: unknown }>
    expect(rows.map((r) => r.details)).toEqual([{ shows: 'waits' }, { shows: 'line' }])
  })

  test('one that keeps names out of its emails keeps them out of here, until its admins say otherwise', async () => {
    const admin = await p.app.signIn(p.ctx.members.A.admin.email)
    await p.w.t.admin`update organizations set settings = '{"notifications": {"emailDetail": "minimal"}}' where id = ${p.ctx.orgA.id}`
    expect((await call(anna, 'GET', path())).body).toEqual({ shows: 'waits' })
    expect((await state(anna)).orgs[0]!.shows).toBe('waits')
    await call(admin, 'PUT', path(), { shows: 'line' })
    expect((await call(anna, 'GET', path())).body).toEqual({ shows: 'line' })
    const [org] = (await p.w.t.admin`select settings from organizations where id = ${p.ctx.orgA.id}`) as [{ settings: { notifications: unknown } }]
    expect(org.settings.notifications).toEqual({ emailDetail: 'minimal', pushShows: 'line' })
  })
})

describe('the keys', () => {
  test('a new key: devices of the old one still get messages, and subscribe again; after a leak they get none', async () => {
    const { browser, device } = await p.allow(anna)
    const before = (await state(anna)).publicKey
    await p.app.deps.push.keys.rotate()
    const after = (await state(anna)).publicKey
    expect(after).not.toBe(before)
    expect((await call(anna, 'POST', `/me/push/devices/${device.id}/try`)).body.result).toBe('sent')
    expect(browser.messages).toHaveLength(1)
    const now = await p.allow(anna)
    expect(await p.app.deps.push.keys.rotate({ leaked: true })).toMatchObject({ ended: expect.any(Number) })
    expect((await call(anna, 'POST', `/me/push/devices/${now.device.id}/try`)).status).toBe(404)
    expect((await state(anna)).devices).toMatchObject([{ id: now.device.id, ended: { why: 'key' } }])
  })
})

describe('the daily cleanup', () => {
  test('messages after 30 days, what they were about after 7, ended devices after 30, devices of sessions that ended at once', async () => {
    const ws = await p.workspace(anna)
    const { device } = await p.allow(anna)
    await p.threadSays(ws, 'thread.needs_you', 't-1')
    await p.after(2000)
    const left = async () => ({
      messages: Number(((await p.w.t.admin`select count(*) as n from push_messages where user_id = ${anna.userId}`) as [{ n: number }])[0].n),
      payloads: Number(((await p.w.t.admin`select count(payload) as n from push_messages where user_id = ${anna.userId}`) as [{ n: number }])[0].n),
      devices: (((await p.w.t.admin`select ended_why, sealed is null as gone from push_devices where id = ${device.id}`) as Array<{ ended_why: string | null; gone: boolean }>)[0] ?? null) as { ended_why: string | null; gone: boolean } | null,
    })
    const at = p.w.clock.now
    await runPushCleanup(p.w.t.db, new Date(at + 6 * DAY))
    expect(await left()).toEqual({ messages: 1, payloads: 1, devices: { ended_why: null, gone: false } })
    await p.w.t.admin`update user_sessions set revoked_at = ${new Date(at)} where user_id = ${anna.userId}`
    await runPushCleanup(p.w.t.db, new Date(at + 8 * DAY))
    expect(await left()).toEqual({ messages: 1, payloads: 0, devices: { ended_why: 'signed_out', gone: true } })
    await runPushCleanup(p.w.t.db, new Date(at + 39 * DAY))
    expect(await left()).toEqual({ messages: 0, payloads: 0, devices: null })
  })
})
