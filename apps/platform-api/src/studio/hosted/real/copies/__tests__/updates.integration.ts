/**
 * A new version of a hosted Runtime (RDY-7), on a real PostgreSQL, the platform's fake of a place for machines and a made-up second place: said before, tried beside it with a copy, then in its place; one that does not work never answers
 * anybody; one that closes a hole comes sooner.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { STUDIO_HOSTED_COPIES as C } from '@nexgile/platform-client'
import { type HostedWorld, hostedWorld, IMAGE } from '../../__tests__/hosted-world.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
let all: HostedWorld
beforeAll(async () => {
  all = await hostedWorld({ hasCopies: true, config: { version: '1.15.0', watch: { places: [], promise: null, operators: ['operator@nexgile.test'], support: [] } } })
}, 120_000)
afterAll(() => all?.close())
afterEach(async () => {
  release('1.15.0')
  await all.clear()
  await all.w.t.admin`delete from email_outbox`
  await all.w.t.admin`delete from notifications`
})

const imageOf = (version: string): string => (version === '1.15.0' ? IMAGE : `${IMAGE.slice(0, IMAGE.indexOf('@'))}@sha256:${Bun.hash(version).toString(16).padStart(16, '0').repeat(4)}`)
/** The settings of the installation name this version now. */
function release(version: string, isSecurity = false): string {
  const image = imageOf(version)
  for (const config of [all.config, all.env.config, all.w.deps.config.hosted!]) Object.assign(config, { image, version, isSecurity })
  all.versions.set(image, version)
  return image
}
const rowOf = async (id: string) => (await all.w.t.admin`select * from studio_hosted where id = ${id}`)[0]!
const until = (id: string, isSo: () => Promise<boolean>) => all.run(id, '', all.env, isSo)
const updated = (id: string, ...states: string[]) => until(id, async () => states.includes((await all.w.t.admin`select state from studio_hosted_updates where hosted_id = ${id} order by announced_at desc, id desc limit 1`)[0]?.state ?? ''))
const again = () => all.w.t.admin`update user_sessions set authenticated_at = ${new Date(all.w.clock.now)}`
type Told = { what?: string; version?: string | null; at?: string; problem?: string | null }
const heardBy = async ({ userId }: { userId: string }): Promise<Array<[string, Told]>> =>
  (await all.w.t.admin`select type, payload from notifications where user_id = ${userId} and type in ('studio.hosted.update', 'studio.hosted.planned') order by created_at, id`).map(({ type, payload }: { type: string; payload: Told }) => [type.slice(14), payload])
const operatorsHeard = async (): Promise<Told[]> => (await all.w.t.admin`select data from email_outbox where template = 'studio.hosted.operators' order by created_at, id`).map(({ data }: { data: { payload: Told } }) => data.payload ?? data)
const machinesOf = (id: string) => [...all.host.sandboxes.values()].filter(({ request }) => request.labels['nexgile.workspace'] === id)
/** One that has worked for a while, with a whole copy that was tried. */
async function works(): Promise<string> {
  const id = await all.ready()
  await until(id, async () => (await all.copies()).tried !== null && all.host.volumes.size === 1)
  return id
}
/** Just before the announced time. */
async function near(id: string): Promise<void> {
  const [at] = await all.w.t.admin`select begins_at from studio_hosted_updates where hosted_id = ${id} and ended_at is null`
  await all.later(at!.begins_at.getTime() - all.w.clock.now - 5 * MINUTE)
  await until(id, async () => (await rowOf(id)).next_at.getTime() > all.w.clock.now + 30_000)
}
/** Sunday at two in the night in Berlin, in UTC. */
const inBerlin = (at: number): string => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
/** Sunday at two. In the night in which summer time begins there is no two o'clock, and it is three: these tests go on for weeks, so they meet it each March. */
const isWindow = (at: number): boolean => inBerlin(at) === 'Sun 02:00' || (inBerlin(at) === 'Sun 03:00' && inBerlin(at - 60_000) === 'Sun 01:59')

test('said at least 72 hours before, tried beside the Runtime with a copy of that moment, and then in its place', async () => {
  const { owner, admin } = all.c.members.A
  const id = await works()
  const began = all.w.clock.now
  expect(await all.copies()).toMatchObject({ version: '1.15.0', newest: null, update: null })
  const image = release('1.16.0')
  await updated(id, 'announced')
  const announced = (await all.copies()).update!
  expect(announced).toMatchObject({ from: '1.15.0', to: '1.16.0', isSecurity: false, askedBy: null, awayMs: null, state: 'announced' })
  expect((await all.copies()).newest).toBe('1.16.0')
  const at = Date.parse(announced.beginsAt)
  expect([at - began >= C.noticeHours * HOUR, at - began <= (C.noticeHours + 7 * 24 + 1) * HOUR, isWindow(at)]).toEqual([true, true, true])
  expect(await heardBy(admin)).toEqual([['update', { hostedId: id, what: 'planned', version: '1.16.0', at: announced.beginsAt } as Told]])

  // until then the version of now works, and nothing is made beside it
  await near(id)
  expect(all.host.sandboxes.size).toBe(1)
  await updated(id, 'checking')
  const [check] = await all.w.t.admin`select r.id::text as id, r.image, c.why, c.moment, r.to_kind from studio_hosted_restores r join studio_hosted_copies c on c.id = r.copy_id where r.kind = 'update'`
  expect(check).toMatchObject({ image, why: 'update', to_kind: 'point' })
  expect(check!.moment.getTime()).toBeGreaterThanOrEqual(at)
  await until(id, async () => machinesOf(check!.id)[0]?.phase === 'running')
  expect(machinesOf(check!.id)[0]!.request.image).toBe(image)
  // the page says that it is being checked, and the Runtime works
  expect((await all.copies()).update!.state).toBe('checking')
  expect((await all.look()).hosted!.state).toBe('ready')

  all.volumes.get(id)!.takenOver = { from: '1.15.0', runs: 200, conversations: 20, lost: 0 }
  await updated(id, 'done')
  await all.run(id, 'ready')
  const { update, lastUpdate, version, newest } = await all.copies()
  expect([update, version, newest]).toEqual([null, '1.16.0', null])
  expect(lastUpdate).toMatchObject({ id: announced.id, state: 'done', from: '1.15.0', to: '1.16.0', work: { runs: 200, conversations: 20, lost: 0 }, problem: null })
  expect(lastUpdate!.heldMs!).toBeLessThan(MINUTE)
  expect(machinesOf(id).map(({ request }) => request.image)).toEqual([image])
  expect((await rowOf(id)).space_id).toBeNull()
  expect((await heardBy(owner)).map(([type, { what }]) => [type, what])).toEqual([['update', 'planned'], ['update', 'done']])
  expect(await operatorsHeard()).toEqual([])
  // nothing is left of what it was tried with
  await until(id, async () => all.host.volumes.size === 1 && all.host.sandboxes.size === 1)
  // the time of an announced version is work of ours and not asked for
  expect((await all.call('GET', '/copies/history?of=updates&find=1.16')).body.updates).toMatchObject([{ id: announced.id, state: 'done' }])
}, 60_000)

test('people wait at the door while it changes, and nobody is refused', async () => {
  const id = await works()
  const { address } = (await all.look()).hosted!
  release('1.16.0')
  await updated(id, 'announced')
  await again()
  await all.change('POST', `/updates/${(await all.copies()).update!.id}/now`, {})
  const answers: Array<Promise<number>> = []
  let isOver = false
  const knocks = (async () => {
    while (!isOver) {
      answers.push(all.front(`${address}/areas`)!.then(async (answer) => (await answer.text(), answer.status)))
      await Bun.sleep(4)
    }
  })()
  await updated(id, 'done')
  await all.run(id, 'ready')
  isOver = true
  await knocks
  const statuses = await Promise.all(answers)
  expect(statuses.length).toBeGreaterThan(20)
  expect(new Set(statuses)).toEqual(new Set([200]))
}, 60_000)

describe('one that does not work', () => {
  for (const [what, fails] of [['the tables do not come over', 'tables'], ['the record is not whole', 'record'], ['it does not start', 'start'], ['the small run fails', 'run']] as const)
    test(`${what}: nothing was changed, and it is not tried again by itself`, async () => {
      const id = await works()
      release('1.16.0')
      all.brings.push({ fails })
      await updated(id, 'announced')
      await again()
      await all.change('POST', `/updates/${(await all.copies()).update!.id}/now`, {})
      await updated(id, 'failed')
      const { lastUpdate, version, newest, update } = await all.copies()
      expect([lastUpdate!.state, lastUpdate!.problem, version, newest, update]).toEqual(['failed', 'check', '1.15.0', '1.16.0', null])
      expect((await all.look()).hosted!.state).toBe('ready')
      expect(machinesOf(id).map(({ request }) => request.image)).toEqual([IMAGE])
      expect(await operatorsHeard()).toMatchObject([{ what: 'not_updated', problem: 'check', version: '1.16.0' }])
      expect((await heardBy(all.c.members.A.owner)).map(([, { what }]) => what)).toEqual(['planned', 'kept'])
      await all.later(DAY)
      await until(id, async () => (await rowOf(id)).next_at.getTime() > all.w.clock.now + 30_000)
      expect((await all.copies()).update).toBeNull()
      // the next one is announced as any other
      release('1.16.1')
      await updated(id, 'announced')
      expect((await all.copies()).update).toMatchObject({ from: '1.15.0', to: '1.16.1' })
    })

  test('it worked beside the Runtime and not in its place: the one of before takes the same volume again, and nobody was answered by the new one', async () => {
    const id = await works()
    const image = release('1.16.0')
    await updated(id, 'announced')
    await again()
    await all.change('POST', `/updates/${(await all.copies()).update!.id}/now`, {})
    const volume = all.volumes.get(id)!
    await updated(id, 'changing')
    volume.check = { check: 'failed', ms: null }
    all.came.length = 0
    const { address } = (await all.look()).hosted!
    const waits = all.front(`${address}/areas`)!
    await updated(id, 'back')
    volume.check = { check: 'passed', ms: 40 }
    await all.run(id, 'ready')
    expect((await waits).status).toBe(200)
    const names = new Set(machinesOf(id).map(({ request }) => request.name))
    expect(all.came.every(({ machine }) => names.has(machine))).toBe(true)
    expect(machinesOf(id).map(({ request }) => request.image)).toEqual([IMAGE])
    const { lastUpdate, version, newest } = await all.copies()
    expect([lastUpdate!.state, lastUpdate!.problem, version, newest]).toEqual(['back', 'start', '1.15.0', '1.16.0'])
    expect(await operatorsHeard()).toMatchObject([{ what: 'not_updated', problem: 'start' }])
    expect(image).not.toBe(IMAGE)
    expect((await rowOf(id)).space_id).toBeNull()
  })

  test('in its place it does not even answer', async () => {
    const id = await works()
    release('1.16.0')
    await updated(id, 'announced')
    await again()
    await all.change('POST', `/updates/${(await all.copies()).update!.id}/now`, {})
    await updated(id, 'changing')
    all.wrong.push('silent', 'silent', 'silent', 'silent')
    await updated(id, 'back')
    all.wrong.length = 0
    await all.run(id, 'ready')
    expect((await all.copies()).version).toBe('1.15.0')
  }, 30_000)

  test('there is no copy to try it with: it is put off twice, and then the Runtime stays as it is', async () => {
    const id = await works()
    release('1.16.0')
    await updated(id, 'announced')
    await again()
    await all.change('POST', `/updates/${(await all.copies()).update!.id}/now`, {})
    // the second place takes nothing: the machine says so of each copy
    all.copyFails.push('failed', 'failed', 'failed')
    await updated(id, 'failed')
    expect((await all.copies()).lastUpdate).toMatchObject({ state: 'failed', problem: 'copy' })
    expect((await all.look()).hosted!.state).toBe('ready')
  })
})

describe('when it comes', () => {
  test('one that closes a hole comes four hours after it is said, whatever the window is', async () => {
    const id = await works()
    release('1.15.1', true)
    const at = all.w.clock.now
    await updated(id, 'announced')
    const { update } = await all.copies()
    expect(update).toMatchObject({ isSecurity: true, to: '1.15.1' })
    expect(Math.round((Date.parse(update!.beginsAt) - at) / HOUR)).toBe(C.securityNoticeHours)
    expect((await heardBy(all.c.members.A.admin)).map(([, { what }]) => what)).toEqual(['security'])
    await near(id)
    await updated(id, 'done')
    expect(all.w.clock.now - at).toBeLessThan((C.securityNoticeHours + 1) * HOUR)
  })

  test('a newer one takes the place of the one that is announced, at the same time; the version of now again takes it back', async () => {
    const id = await works()
    release('1.16.0')
    await updated(id, 'announced')
    const first = (await all.copies()).update!
    release('1.16.1')
    await until(id, async () => (await all.copies()).update!.to === '1.16.1')
    expect((await all.copies()).update).toMatchObject({ id: first.id, beginsAt: first.beginsAt })
    // and when that one closes a hole, it comes sooner
    release('1.16.2', true)
    await until(id, async () => (await all.copies()).update!.to === '1.16.2')
    expect(Date.parse((await all.copies()).update!.beginsAt) - all.w.clock.now).toBeLessThanOrEqual(C.securityNoticeHours * HOUR)
    release('1.15.0')
    await until(id, async () => (await all.copies()).update === null)
    expect((await all.call('GET', '/copies/history?of=updates')).body.updates).toMatchObject([{ id: first.id, state: 'withdrawn' }])
  })

  test('another window: who may choose it, and what is announced moves with it', async () => {
    const { admin, editor } = all.c.members.A
    const id = await works()
    release('1.16.0')
    await updated(id, 'announced')
    const { update, edits } = await all.copies()
    const window = { day: 3, hour: 22, timeZone: 'America/New_York' }
    expect((await all.call('PUT', '/window', { was: edits, ...window }, editor)).status).toBe(403)
    expect((await all.call('PUT', '/window', { was: edits, ...window, timeZone: 'Mars/Olympus' }, admin)).status).toBe(400)
    const moved = await all.change('PUT', '/window', { was: edits, ...window }, admin)
    expect(moved.window).toMatchObject(window)
    const at = Date.parse(moved.update!.beginsAt)
    expect(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).format(at)).toBe('Wed, 22')
    expect(at - Date.parse(update!.announcedAt)).toBeGreaterThanOrEqual(C.noticeHours * HOUR)
    expect((await heardBy(admin)).map(([, { at }]) => at)).toEqual([update!.beginsAt, moved.update!.beginsAt])
    // two people at once: the second one is told
    expect((await all.call('PUT', '/window', { was: edits, day: 1, hour: 1, timeZone: 'UTC' })).body.error.details.reason).toBe('changed')
    // the same again changes nothing
    expect((await all.change('PUT', '/window', { was: moved.edits, ...window }, admin)).edits).toBe(moved.edits)
  })

  test('its tables take longer than whoever comes can wait: said once more, as time in which the Runtime is away', async () => {
    const id = await works()
    release('2.0.0')
    all.brings.push({ tablesMs: 20 * MINUTE })
    await updated(id, 'announced')
    await near(id)
    await updated(id, 'checking')
    await updated(id, 'announced')
    const { update } = await all.copies()
    expect(update!.awayMs!).toBeGreaterThanOrEqual(20 * MINUTE)
    expect([Date.parse(update!.beginsAt) - all.w.clock.now >= C.noticeHours * HOUR - 2 * MINUTE, isWindow(Date.parse(update!.beginsAt))]).toEqual([true, true])
    expect((await heardBy(all.c.members.A.admin)).map(([type]) => type)).toEqual(['update', 'planned'])
    const [planned] = await all.w.t.admin`select from_at, until_at, made_by from studio_hosted_windows where hosted_id = ${id} and kind = 'planned'`
    expect(planned!.from_at.toISOString()).toBe(update!.beginsAt)
    expect(planned!.until_at.getTime() - planned!.from_at.getTime()).toBeGreaterThanOrEqual(30 * MINUTE)
    // the second time it goes through
    all.brings.push({ tablesMs: 20 * MINUTE })
    await near(id)
    await updated(id, 'done')
    expect((await all.copies()).version).toBe('2.0.0')
  }, 30_000)

  test('"now" from an Owner alone, with a sign-in of the last minutes, and once', async () => {
    const { admin } = all.c.members.A
    const id = await works()
    release('1.16.0')
    await updated(id, 'announced')
    const { update } = await all.copies()
    await again()
    expect((await all.call('POST', `/updates/${update!.id}/now`, {}, admin)).status).toBe(403)
    expect((await all.call('POST', `/updates/${crypto.randomUUID()}/now`, {})).body.error.details.reason).toBe('not_announced')
    const now = await all.change('POST', `/updates/${update!.id}/now`, {})
    expect(now.update).toMatchObject({ askedBy: { id: all.c.members.A.owner.userId }, state: 'announced' })
    await updated(id, 'done')
    expect(all.w.clock.now - Date.parse(now.update!.beginsAt)).toBeLessThan(MINUTE)
    expect((await all.call('POST', `/updates/${update!.id}/now`, {})).body.error.details.reason).toBe('not_announced')
    const [audit] = await all.w.t.admin`select details from audit_events where target_id = ${id} and action = 'studio.hosted.update_asked'`
    expect(audit!.details).toEqual({ updateId: update!.id, version: '1.16.0' })
  })
})
