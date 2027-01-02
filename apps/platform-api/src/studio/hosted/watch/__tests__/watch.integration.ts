/**
 * How often a hosted Runtime was there (RDY-8): the measurements of two places come in through the front of the platform, as the programs send them, and people see the break, hear of it and find it in the month. The calculator of
 * the customer (`scripts/hosted-uptime.py`) has the same number each time.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { oneAfterTheOther } from '../../../../../test/helpers/at-once.ts'
import { Measure } from '../../../../../../../infra/hosted/measure/measure.ts'
import { settleSilent } from '../jobs.ts'
import { DAY, HOUR, MINUTE, monthOf, startOfMonth } from '../rule.ts'
import { dropOld, holdWatched, keptFrom } from '../store.ts'
import { sendMessages } from '../tell.ts'
import { KEYS, watchWorld, type WatchWorld } from './watch-world.ts'

const CALCULATOR = resolve(import.meta.dir, '../../../../../../../scripts/hosted-uptime.py')
const folder = mkdtempSync(join(tmpdir(), 'uptime-'))
let world: WatchWorld
beforeAll(async () => {
  world = await watchWorld()
}, 120_000)
afterAll(() => world?.close())
afterEach(() => world.clear())

const iso = (at: number) => new Date(at).toISOString()
/** To this time, with the sign-in of everybody still good. */
const until = (at: number) => world.all.later(at - world.all.w.clock.now)
/** One that works, a few seconds before a full minute. */
async function ready(at?: number): Promise<string> {
  if (at !== undefined) await until(at)
  const id = await world.all.ready()
  await until(world.minute() + MINUTE)
  return id
}
async function calculated(month: string): Promise<Record<string, unknown>> {
  const file = join(folder, `measurements-${month}.csv`)
  await Bun.write(file, await world.csv(month))
  const child = Bun.spawn(['python3', '-I', CALCULATOR, '--json', file], { stdout: 'pipe', stderr: 'inherit' })
  return JSON.parse(await new Response(child.stdout).text())
}
/** What the page shows of a month, and what the customer works out from the raw measurements, are the same. */
async function sameNumber(month = monthOf(world.all.w.clock.now)) {
  const shown = (await world.state()).months.find((one) => one.month === month)!
  const own = await calculated(month)
  expect({ month, uptime: own.uptime, up: own.up, down: own.down, partly: own.partly }).toEqual({ month, uptime: shown.uptime === null ? null : (shown.uptime / 100).toFixed(2), up: shown.up, down: shown.down, partly: shown.partly })
  return shown
}

describe('a break', () => {
  test('of three minutes is found within two, told once at its beginning and once at its end, shown with its times, and counted into the month', async () => {
    const id = await ready()
    await world.minutes(id, 'uuuuu')
    expect(await world.state()).toMatchObject({ now: 'up', since: null, places: ['Frankfurt', 'Paris'], promise: 9_990, lastBreak: null })
    expect(await world.told()).toEqual([])
    const began = world.minute()
    await world.minutes(id, 'p')
    // the report of the first bad minute is enough: both places say it 20 seconds after it began
    expect(await world.told()).toEqual([{ type: 'studio.hosted.break', until: null, minutes: 1, who: 2 }])
    const [mail] = await world.all.w.t.admin`select created_at from email_outbox where template = 'studio.hosted.break'`
    expect(mail).toBeDefined()
    const during = await world.state()
    expect(during).toMatchObject({ now: 'down', since: iso(began), lastBreak: { from: iso(began), until: null, minutes: 1, what: 'page', places: ['Frankfurt', 'Paris'], cause: null, why: null } })
    await world.minutes(id, 'ph', 'hh')
    const ended = world.minute()
    await world.minutes(id, 'uu')
    // it is over after three good minutes
    expect(await world.state()).toMatchObject({ now: 'down' })
    expect(await world.told()).toHaveLength(1)
    await world.minutes(id, 'uu')
    expect(await world.told()).toEqual([{ type: 'studio.hosted.break', until: null, minutes: 1, who: 2 }, { type: 'studio.hosted.break', until: iso(ended), minutes: 3, who: 2 }])
    const after = await world.state()
    expect(after).toMatchObject({ now: 'up', since: null, lastBreak: { from: iso(began), until: iso(ended), minutes: 3 } })
    const shown = await sameNumber(monthOf(began))
    expect(shown).toMatchObject({ down: 3, up: 9, uptime: 7_500, breaks: 1, isWhole: false })
    expect(after.days.at(-1)).toMatchObject({ down: 3 })
    expect(await world.breaks()).toMatchObject({ total: 1, next: null, breaks: [{ id: after.lastBreak!.id, minutes: 3 }] })
    // the same reports once more change nothing, and tell nobody
    for (const place of ['fra', 'par'] as const) expect((await world.report(place, { runtimes: [{ id, from: iso(began), looks: 'uuu', ms: [1, 1, 1] }] })).status).toBe(200)
    expect(await world.told()).toHaveLength(2)
    expect((await world.state()).lastBreak).toEqual(after.lastBreak)
  })

  test('is none while one place still reaches it, and none when a place is broken itself', async () => {
    const id = await ready()
    await world.minutes(id, 'uuppppuu', 'uuuuuuuu')
    // Frankfurt is not in order itself, and later it is silent
    await world.minutes(id, 'xxxx    ', 'uuuuuuuu')
    expect(await world.told()).toEqual([])
    expect(await sameNumber()).toMatchObject({ down: 0, up: 16, partly: 4, uptime: 10_000, breaks: 0 })
    // the only one that is in order does not reach it: that counts
    await world.minutes(id, 'xx', 'cc')
    expect(await world.told()).toHaveLength(1)
    expect((await world.state()).lastBreak).toMatchObject({ what: 'check', places: ['Paris'] })
  })

  test('is found with one place that says nothing at all, and within two minutes', async () => {
    const id = await ready()
    await world.minutes(id, 'uuuu', 'uuuu')
    await world.minutes(id, '    ', 'uuuu')
    expect(await world.told()).toEqual([])
    const began = world.minute()
    await world.minutes(id, ' ', 'p')
    expect(await world.told()).toHaveLength(1)
    expect(world.minute() - began).toBeLessThan(2 * MINUTE)
  })

  test('over the end of a month counts into both', async () => {
    const month = monthOf(world.all.w.clock.now)
    const next = startOfMonth(monthOf(startOfMonth(month) + 32 * DAY))
    const id = await ready(next - 5 * MINUTE)
    while (world.minute() < next - 2 * MINUTE) await world.minutes(id, 'u')
    await world.minutes(id, 'pppppuuu')
    expect(await world.told()).toHaveLength(2)
    expect(await sameNumber(month)).toMatchObject({ down: 2, breaks: 1 })
    expect(await sameNumber(monthOf(next))).toMatchObject({ down: 3, up: 3, breaks: 1 })
    const { days } = await world.state()
    expect(days.slice(-2).map(({ down }) => down)).toEqual([2, 3])
  })

  test('that a late report takes back stays on the page with no minute, and people hear that it was none', async () => {
    const id = await ready()
    await world.minutes(id, 'uuu')
    const began = world.minute()
    // Frankfurt is cut off, and sends later what it saw
    await world.minutes(id, '    ', 'uuuu')
    await world.minutes(id, '   ', 'ppp')
    expect(await world.told()).toHaveLength(1)
    await world.minutes(id, '    ', 'uuuu')
    expect(await world.told()).toHaveLength(2)
    expect((await sameNumber()).down).toBe(3)
    expect((await world.report('fra', { runtimes: [{ id, from: iso(began), looks: 'u'.repeat(11), ms: Array(11).fill(30) }] })).status).toBe(200)
    expect(await sameNumber()).toMatchObject({ down: 0, partly: 3, breaks: 0 })
    expect((await world.state()).lastBreak).toMatchObject({ minutes: 0 })
    expect(await world.told()).toHaveLength(2)
  })

  test('that a late report makes shorter is shorter on the page, and nobody hears of its end twice', async () => {
    const id = await ready()
    await world.minutes(id, 'uuu')
    const began = world.minute()
    await world.minutes(id, '    ', 'pppu')
    await world.minutes(id, '    ', 'uuuu')
    expect(await world.told()).toHaveLength(2)
    expect((await world.report('fra', { runtimes: [{ id, from: iso(began), looks: 'xxuu', ms: [0, 0, 30, 30] }] })).status).toBe(200)
    expect((await world.state()).lastBreak).toMatchObject({ from: iso(began), until: iso(began + 2 * MINUTE), minutes: 2 })
    expect(await sameNumber()).toMatchObject({ down: 2, partly: 1, breaks: 1 })
    expect(await world.told()).toHaveLength(2)
  })

  test('that two copies of the platform hear of at the same moment is one', async () => {
    const id = await ready()
    await world.minutes(id, 'uuu')
    const from = world.minute()
    await world.all.later(20_000)
    const answers = await Promise.all((['fra', 'par', 'fra', 'par'] as const).map((place) => world.report(place, { runtimes: [{ id, from: iso(from), looks: 'p', ms: [0] }] })))
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200])
    expect(await world.told()).toHaveLength(1)
    expect((await world.breaks()).total).toBe(1)
  })
})

describe('the program of the places (infra/hosted/measure)', () => {
  test('finds a machine that is dead for three minutes, and it is told, shown and counted within two', async () => {
    const id = await ready()
    const { all } = world
    const { clock } = all.w
    /** The program as it is, at the real way in and at the door of the Runtime. Its waiting moves the clock. */
    const program = (key: string) =>
      new Measure({ platform: 'http://studio.localhost', key, others: ['https://one.test/', 'https://two.test/'], state: mkdtempSync(join(folder, 'place-')) }, {
        now: () => clock.now, log: () => {},
        sleep: async (ms) => {
          const until = clock.now + Math.max(0, ms)
          await Bun.sleep(ms > 0 ? 20 : 0)
          if (ms > 1_000) clock.now = Math.max(clock.now, until)
        },
        fetch: async (address, init) => (address.endsWith('.test/') ? new Response('fine') : ((await all.front(address, init)) ?? new Response(null, { status: 404 }))),
      })
    const places = [program(KEYS.fra), program(KEYS.par)]
    const minute = async () => {
      const at = world.minute()
      await Promise.all(places.map((one) => one.minute(at)))
      await until(at + MINUTE)
    }
    for (let i = 0; i < 3; i++) await minute()
    expect((await world.state()).now).toBe('up')
    const machine = all.volumes.get(id)!
    const died = clock.now
    machine.isDead = true
    await minute()
    expect(await world.told()).toEqual([{ type: 'studio.hosted.break', until: null, minutes: 1, who: 2 }])
    expect(clock.now - died).toBeLessThan(2 * MINUTE)
    await minute()
    await minute()
    machine.isDead = false
    for (let i = 0; i < 3; i++) await minute()
    expect(await world.told()).toMatchObject([{ until: null }, { minutes: 3 }])
    expect(await sameNumber()).toMatchObject({ up: 6, down: 3, uptime: 6_666, breaks: 1 })
  })
})

describe('what counts neither way', () => {
  test('the customer has taken the check package out: the page and the health count alone', async () => {
    const id = await ready()
    await world.minutes(id, 'nnnn')
    expect(await sameNumber()).toMatchObject({ down: 0, up: 4 })
    await world.minutes(id, 'pp')
    expect(await world.told()).toHaveLength(1)
  })

  test('planned work, and every minute after its end counts', async () => {
    const id = await ready()
    await world.minutes(id, 'uuu')
    const from = world.minute() + 2 * MINUTE
    const org = world.all.c.orgA.id
    await world.all.w.t.admin`insert into studio_hosted_windows (org_id, id, hosted_id, kind, from_at, until_at, note, made_at) values (${org}, ${Bun.randomUUIDv7()}, ${id}, 'planned', ${new Date(from)}, ${new Date(from + 3 * MINUTE)}, 'A newer database', ${new Date(from - 73 * HOUR)})`
    expect((await world.state()).planned).toMatchObject([{ note: 'A newer database', from: iso(from) }])
    await world.minutes(id, 'uuppp')
    expect(await world.told()).toEqual([])
    expect((await world.state()).now).toBe('unknown')
    await world.minutes(id, 'ppuuu')
    expect(await world.told()).toMatchObject([{ until: null, minutes: 1 }, { until: iso(from + 5 * MINUTE), minutes: 2 }])
    expect(await sameNumber()).toMatchObject({ down: 2, planned: 3 })
  })

  test('one that is stopped while somebody works out how it was is stopped for them, too', async () => {
    const { w, c } = world.all
    const id = await ready()
    await world.minutes(id, 'u')
    const seen = await oneAfterTheOther(
      w,
      (tx) => tx`select from studio_hosted_watch where hosted_id = ${id} for no key update`,
      () => w.t.db.withOrg(c.orgA.id, (tx) => holdWatched(tx, id)),
      (tx) => tx`update studio_hosted set state = 'stopped', stopped_why = 'key_away' where id = ${id}`,
    )
    expect(seen?.state).toBe('stopped')
  })

  test('the customer changes the size, and stands it still', async () => {
    const { all } = world
    const id = await ready()
    await world.minutes(id, 'uuu')
    const { hosted } = await all.look()
    await all.ok('POST', '/size', { was: hosted!.edits, size: 'medium' })
    await all.run(id, 'changing')
    expect((await world.state()).now).toBe('asked')
    // it does not answer while its machine is made anew
    await world.minutes(id, 'pp')
    await all.run(id, 'ready')
    await world.minutes(id, 'uu')
    expect(await sameNumber()).toMatchObject({ asked: 3, down: 0, up: 4 }) // the minute in which it was ready again is one that the change touched
    // the end that an Owner wants
    await all.ok('POST', '/leave', { was: (await all.look()).hosted!.edits })
    await until(world.minute() + 10 * MINUTE)
    expect((await world.state()).now).toBe('stopped')
    expect(await settleSilent(world.env)).toBe(1)
    expect((await sameNumber()).stopped).toBeGreaterThanOrEqual(9)
    expect(await world.told()).toEqual([])
  })

  test('minutes that nobody measured', async () => {
    const id = await ready()
    await world.minutes(id, 'uuu')
    await until(world.minute() + 30 * MINUTE)
    expect((await world.state()).now).toBe('unknown')
    expect(await settleSilent(world.env)).toBe(1)
    expect(await settleSilent(world.env)).toBe(0)
    expect(await sameNumber()).toMatchObject({ up: 3, down: 0, uptime: 10_000 })
  })
})

describe("the customer's own address", () => {
  const set = (body: object, who = world.all.c.members.A.admin) => world.all.call('PUT', '/state/told', { was: null, email: null, url: null, ...body }, who)

  test('hears of the beginning and of the end, signed, and again until it takes it', async () => {
    const id = await ready()
    const { status, body } = await set({ email: 'alarm@acme.test', url: world.shop.url })
    expect([status, body.secret]).toEqual([200, expect.stringMatching(/^whsec_[A-Za-z0-9+/=]{44}$/)])
    expect(body.watch.told).toMatchObject({ email: 'alarm@acme.test', url: world.shop.url, last: null })
    // it is shown this once, and nobody who only looks sees where it goes
    expect((await world.state(world.all.c.members.A.viewer)).told).toBeNull()
    expect(JSON.stringify(await world.state())).not.toContain(body.secret)
    expect((await world.all.call('POST', '/state/told/try', {}, world.all.c.members.A.admin)).status).toBe(200)
    await sendMessages(world.env)
    expect(JSON.parse(world.shop.got[0]!.body)).toMatchObject({ type: 'runtime.test', data: { runtime: expect.stringMatching(/^http:\/\/[a-z0-9]+\.eu\.hosted\.localhost/) } })
    expect((await world.state()).told!.last).toMatchObject({ problem: null, isWaiting: false })
    await world.minutes(id, 'uuup')
    world.shop.status = 500
    await sendMessages(world.env)
    expect((await world.state()).told!.last).toMatchObject({ problem: 'HTTP 500', isWaiting: true })
    world.shop.status = 204
    expect(await sendMessages(world.env)).toBe(0)
    await world.all.later(11_000)
    expect(await sendMessages(world.env)).toBe(1)
    const [first, second] = world.shop.got.slice(1)
    expect(second!.headers.get('webhook-id')).toBe(first!.headers.get('webhook-id'))
    const [key, at, signature] = [Buffer.from(body.secret.slice(6), 'base64'), second!.headers.get('webhook-timestamp'), second!.headers.get('webhook-signature')]
    expect(signature).toBe(`v1,${createHmac('sha256', key).update(`${second!.headers.get('webhook-id')}.${at}.${second!.body}`).digest('base64')}`)
    expect(JSON.parse(second!.body)).toMatchObject({ type: 'runtime.break.began', data: { began: expect.any(String) } })
    await until(world.minute() + MINUTE)
    await world.minutes(id, 'uuuu')
    await sendMessages(world.env)
    expect(JSON.parse(world.shop.got.at(-1)!.body)).toMatchObject({ type: 'runtime.break.ended', data: { minutes: 1 } })
    expect((await world.all.w.t.admin`select count(*)::int as n from email_outbox where template = 'studio.hosted.elsewhere'`)[0].n).toBe(3)
  })

  test('is given up after a day, and what waits for an address of before is not sent to the new one', async () => {
    const id = await ready()
    const { body } = await set({ url: world.shop.url })
    world.shop.status = 500
    await world.minutes(id, 'uuup')
    for (let i = 0; i < 60 && (await sendMessages(world.env)) + 1 > 0; i++) {
      const [row] = await world.all.w.t.admin`select next_at from studio_hosted_messages where next_at is not null`
      if (!row) break
      await until(Math.max(world.all.w.clock.now, row.next_at.getTime()))
    }
    expect((await world.state()).told!.last).toMatchObject({ problem: 'HTTP 500', isWaiting: false })
    expect(world.shop.got.length).toBeGreaterThan(20)
    expect(world.shop.got.length).toBeLessThan(50)
    await world.all.call('POST', '/state/told/try', {})
    const got = world.shop.got.length
    expect((await set({ was: body.watch.told.changedAt, url: `${world.shop.url}/new` })).body.secret).toMatch(/^whsec_/)
    expect(await sendMessages(world.env)).toBe(0)
    expect(world.shop.got).toHaveLength(got)
  })

  test('the same change again from the same person is a press after a lost answer: nobody else is blamed, and a new secret is not lost', async () => {
    await ready()
    const first = (await set({ url: world.shop.url })).body
    const again = await set({ url: world.shop.url })
    expect([again.status, again.body.secret, again.body.watch.told]).toEqual([200, first.secret, first.watch.told])
    // who has read the answer of the first one is not shown it once more
    expect((await set({ was: first.watch.told.changedAt, url: world.shop.url })).body.secret).toBeNull()
    // nor whoever changes the email only
    const was = first.watch.told.changedAt
    await world.all.later(1_000)
    expect((await set({ was, email: 'alarm@acme.test', url: world.shop.url })).body.secret).toBeNull()
    expect(await set({ was, email: 'alarm@acme.test', url: world.shop.url })).toMatchObject({ status: 200, body: { secret: null } })
    // somebody else, something else, and a press much later meet what stands there
    expect((await set({ was, email: 'alarm@acme.test', url: world.shop.url }, world.all.c.members.A.owner)).status).toBe(409)
    expect((await set({ was, url: world.shop.url })).status).toBe(409)
    await world.all.later(11 * MINUTE)
    expect((await set({ was, email: 'alarm@acme.test', url: world.shop.url })).status).toBe(409)
  })

  test('two people change it at the same moment: the second one hears of it', async () => {
    const id = await ready()
    const answers = await Promise.all([set({ email: 'one@acme.test' }), set({ email: 'two@acme.test' }, world.all.c.members.A.owner)])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(answers.find(({ status }) => status === 409)!.body.error.details.reason).toBe('changed')
    for (const url of ['ftp://acme.test/x', 'http://acme.test/x', 'https://name:word@acme.test/x', 'nothing']) expect((await set({ url })).status).toBe(400)
    expect((await set({ email: 'x@acme.test' }, world.all.c.members.A.editor)).status).toBe(403)
    const written = await world.all.w.t.admin`select details from audit_events where action = 'studio.hosted.told_changed' and target_id = ${id}`
    expect(written.map(({ details }: { details: unknown }) => details)).toEqual([{ byMail: true, byAddress: false, signsAnew: false }])
  })
})

describe('the way in of the places', () => {
  const at = (path: string, init: RequestInit = {}) => world.all.front(`http://studio.localhost/api/studio-hosted/places${path}`, init)!
  const key = { authorization: `Bearer ${KEYS.fra}` }

  test('names the addresses to measure and nothing of a customer', async () => {
    const id = await ready()
    const list = await world.list('fra')
    expect(list).toEqual({ place: 'fra', at: iso(world.all.w.clock.now), runtimes: [{ id, address: expect.stringMatching(/^http:\/\/[a-z0-9]+\.eu\.hosted\.localhost/) }] })
    expect(JSON.stringify(list)).not.toContain(world.all.c.orgA.name)
  })

  test('is shut for everybody else, and each wrong report is said', async () => {
    const id = await ready()
    for (const headers of [new Headers(), new Headers({ authorization: 'Bearer nothing' }), new Headers({ authorization: `Bearer ${KEYS.fra}x` })]) expect((await at('/list', { headers })).status).toBe(401)
    expect((await at('/list', { method: 'POST', headers: key })).status).toBe(405)
    expect((await at('/results', { headers: key })).status).toBe(405)
    expect((await at('/other', { headers: key })).status).toBe(404)
    const from = iso(world.minute())
    const wrong: Array<[unknown, number]> = [
      ['{', 400], ['', 400], [{}, 422], [{ runtimes: [{ id: 'x', from, looks: 'u', ms: [1] }] }, 422], [{ runtimes: [{ id, from, looks: 'uu', ms: [1] }] }, 422], [{ runtimes: [{ id, from, looks: 'q', ms: [1] }] }, 422],
      [{ runtimes: [{ id, from: iso(world.minute() + 1), looks: 'u', ms: [1] }] }, 422], [{ runtimes: [], more: 1 }, 422], [' '.repeat(4 * 1024 * 1024 + 1), 413],
    ]
    for (const [body, status] of wrong) expect([JSON.stringify(body).slice(0, 60), (await world.report('fra', body)).status]).toEqual([JSON.stringify(body).slice(0, 60), status])
    // one that nobody knows, and minutes of tomorrow, are left out without a word
    const some = await world.report('fra', { runtimes: [{ id: crypto.randomUUID(), from, looks: 'p', ms: [1] }, { id, from: iso(world.minute() + DAY), looks: 'p', ms: [1] }] })
    expect([some.status, await some.json()]).toEqual([200, { taken: 0 }])
    let last = 0
    for (let i = 0; i < 80; i++) last = (await at('/list', { headers: { authorization: 'Bearer wrong' }, ip: '10.9.9.9' } as RequestInit)).status
    expect(last).toBe(429)
  })

  test('the small run goes through the door of the Runtime with the key of a place alone, and the machine never sees that key', async () => {
    const id = await ready()
    const { runtimes } = await world.list('par')
    const ask = (headers: Record<string, string>, method = 'GET') => world.all.front(`${runtimes[0].address}/.nexgile/check`, { method, headers })!
    const answer = await ask(key)
    expect([answer.status, await answer.json()]).toEqual([200, { check: 'passed', ms: 40 }])
    for (const [headers, method] of [[{}, 'GET'], [{ authorization: 'Bearer nothing-that-anybody-knows-here-1' }, 'GET'], [key, 'POST']] as const) expect((await ask(headers, method)).status).toBe(404)
    for (const path of ['/.nexgile/state', '/.nexgile/spec', '/.nexgile/help']) expect((await world.all.front(`${runtimes[0].address}${path}`, { headers: key })!).status).toBe(404)
    expect(world.all.volumes.get(id)!.looked).toEqual([])
  })
})

describe('who sees it', () => {
  test('everybody who sees Studio, nobody of another organisation, and nobody while the switch is off', async () => {
    const { all } = world
    const { A, B } = all.c.members
    expect((await all.call('GET', '/state')).status).toBe(404)
    await ready()
    for (const who of [A.owner, A.admin, A.editor, A.viewer]) expect((await all.call('GET', '/state', undefined, who)).status).toBe(200)
    for (const rest of ['/state', '/state/breaks', `/state/months/${monthOf(all.w.clock.now)}`, '/help']) {
      expect((await all.call('GET', rest, undefined, B.owner)).status).toBe(404)
      expect((await all.call('GET', rest, undefined, null)).status).toBe(401)
    }
    expect((await all.call('GET', '/state', undefined, B.owner, all.c.orgB.id)).status).toBe(404)
    for (const month of ['2020-01', '2026-13', 'x']) expect([404, 400]).toContain((await all.call('GET', `/state/months/${month}`)).status)
    expect((await all.call('GET', '/state/breaks?after=nonsense')).status).toBe(400)
  })
})

describe('a long time', () => {
  test('a thousand breaks are read page by page, found by a word and a day, and thirteen months stay', async () => {
    const id = await ready()
    const { all } = world
    const org = all.c.orgA.id
    const now = all.w.clock.now
    await all.w.t.admin`update studio_hosted set ready_at = ${new Date(now - 400 * DAY)} where id = ${id}`
    await all.w.t.admin`
      insert into studio_hosted_breaks (org_id, id, hosted_id, began_at, ended_at, minutes, what, places, cause, cause_text, done_text, written_at, told)
      select ${org}, gen_random_uuid(), ${id}, at, at + interval '3 minutes', 3, 'p', '["fra","par"]'::jsonb, case when n % 2 = 0 then 'slow' end, case when n % 10 = 0 then 'The database changed over ' || n end, case when n % 10 = 0 then 'It has more room' end, case when n % 10 = 0 then at end, 'ended'
      from (select n, ${new Date(now)}::timestamptz - n * interval '9 hours' as at from generate_series(1, 1000) as n) as all_of_them`
    const began = performance.now()
    const first = await world.breaks()
    expect([first.total, first.breaks.length, performance.now() - began < 500]).toEqual([1_000, 50, true])
    const seen = new Set(first.breaks.map((one) => one.id))
    for (let next = first.next; next; ) {
      const page = await world.breaks(`?after=${next}`)
      for (const one of page.breaks) seen.add(one.id)
      next = page.next
    }
    expect(seen.size).toBe(1_000)
    expect((await world.breaks('?find=database%20changed')).total).toBe(100)
    expect((await world.breaks(`?find=${iso(now - 9 * HOUR).slice(0, 10)}`)).total).toBeGreaterThan(0)
    expect((await world.breaks('?find=100%25')).total).toBe(0)
    expect((await world.state()).months).toHaveLength(14)
    await all.w.t.db.system('studio.hosted', (tx) => dropOld(tx, now), { name: 'test.drop_old' })
    const [left] = await all.w.t.admin`select min(began_at) as at from studio_hosted_breaks`
    expect(left.at.getTime()).toBeGreaterThanOrEqual(keptFrom(now))
  })
})
