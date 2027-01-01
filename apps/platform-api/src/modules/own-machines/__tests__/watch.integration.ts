/**
 * MCH-10 (#2335): what is told of machines while nobody has the page open (../watch.ts), against PostgreSQL: a real connection that ends and a report with a full
 * disk, and the times around each limit with rows that are put as they would be.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { PROTOCOLS } from '../wire/messages.ts'
import { AWAY_AGAIN_MS, DISK_WARN, TELL_AWAY_MS, watchMachines, type MachinesWatchDeps } from '../watch.ts'
import { machinesWorld, until, type MachinesWorld } from './machines-world.ts'

setDefaultTimeout(30_000)

const MINUTE = 60_000
let m: MachinesWorld
let isOn = true
const log = createCapturingLogger({ env: 'test', version: 'test' })
const A = () => m.ctx.orgA.id
const B = () => m.ctx.orgB.id
/** One version of the program was the first; so that there is an older one, the platform asks for the second here. */
const wants = PROTOCOLS as { min: number }
const NEW = wants.min + 1
const OLD = wants.min
beforeAll(async () => {
  m = await machinesWorld('wat')
})
afterAll(async () => m?.close())
const whileNewer = async (then: () => Promise<void>) => {
  wants.min = NEW
  try {
    await then()
  } finally {
    wants.min = OLD
  }
}
beforeEach(async () => {
  isOn = true
  await m.w.t.admin`delete from notifications`
  await m.w.t.admin`update own_machines set removed_at = now(), line_id = null, line_run = null, line_address = null, line_since = null, line_seen_at = null where removed_at is null`
})

const deps = (over: Partial<MachinesWatchDeps> = {}): MachinesWatchDeps => ({ notifier: m.w.deps.notifier, logger: log.logger, now: () => m.w.clock.now, enabled: () => isOn, ...over })
/** The time goes on a little with each look. */
const look = async (over?: Partial<MachinesWatchDeps>) => ((m.w.clock.now += 1), (await watchMachines(deps(over), m.w.t.db)).told)
interface Told {
  type: string
  payload: { machineId: string; name: string; more?: number; since?: string; percent?: number; version?: string }
  userId: string
}
/** One entry for each person who was told. */
const told = async (orgId = A()): Promise<Told[]> => [...((await m.w.t.admin`select type, payload, user_id::text as "userId" from notifications where org_id = ${orgId} order by created_at, type, user_id`) as Told[])]
const typesTold = async (orgId = A()) => [...new Set((await told(orgId)).map((t) => t.type))]
/** The people of the organisation who may look after its machines. */
const administrators = async (orgId = A()) => ((await m.w.t.admin`select user_id::text as id from memberships where org_id = ${orgId} and role in ('owner', 'admin') order by user_id`) as Array<{ id: string }>).map((r) => r.id)

/** A machine that is connected now and has nothing wrong with it, but for what is said. Times are minutes before now. */
async function machine(name: string, over: { orgId?: string; heard?: number; connected?: boolean; disk?: number | null; protocol?: number; paused?: boolean; emptied?: boolean } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const { orgId = A(), heard = 0, connected = heard === 0, disk = 40, protocol = PROTOCOLS.min, paused = false, emptied = false } = over
  const at = new Date(m.w.clock.now - heard * MINUTE)
  const load = disk === null ? null : JSON.stringify({ processors: 1, memory: 1, disk, diskFreeGiB: 100 })
  await m.w.t.admin`
    insert into own_machines (org_id, id, name, system, system_version, facts, labels, isolation, version, protocol, load, paired_at, paused_at, emptied_at, line_id, line_run, line_address, line_since, line_seen_at, last_seen_at)
    values (${orgId}, ${id}, ${name}, 'linux', 'Debian', '{}'::jsonb, '{}', 'container', '1.0.0', ${protocol}, ${load}::text::jsonb, ${new Date(m.w.clock.now - 600 * MINUTE)}, ${paused || emptied ? at : null}, ${emptied ? at : null},
      ${connected ? crypto.randomUUID() : null}, ${connected ? crypto.randomUUID() : null}, ${connected ? 'http://10.0.0.1:1' : null}, ${connected ? at : null}, ${connected ? at : null}, ${at})`
  return id
}
const put = (id: string, minutesAgo: number, disk = 40) =>
  m.w.t.admin`update own_machines set line_id = ${crypto.randomUUID()}, line_run = ${crypto.randomUUID()}, line_address = 'http://10.0.0.1:1', line_since = ${new Date(m.w.clock.now - minutesAgo * MINUTE)}, line_seen_at = ${new Date(m.w.clock.now - minutesAgo * MINUTE)},
    last_seen_at = ${new Date(m.w.clock.now - minutesAgo * MINUTE)}, load = ${JSON.stringify({ processors: 1, memory: 1, disk, diskFreeGiB: 100 })}::text::jsonb where id = ${id}`

describe('a machine that is away', () => {
  test('is told of after ten minutes and not before, once, to the owners and admins, with its name and since when', async () => {
    const since = new Date(m.w.clock.now - 9.9 * MINUTE).toISOString()
    const id = await machine('build-02', { heard: 9.9, connected: false })
    await machine('build-01')
    expect(await look()).toBe(0)
    m.w.clock.now += 0.2 * MINUTE
    const people = await administrators()
    expect(people.length).toBeGreaterThan(1)
    expect(await look()).toBe(people.length)
    const all = await told()
    expect(all.map((t) => t.userId).sort()).toEqual(people)
    for (const one of all) expect(one).toMatchObject({ type: 'machine.away', payload: { machineId: id, name: 'build-02', since } })
    expect(all[0]!.payload).not.toHaveProperty('more')
    for (const minutes of [1, 120, 600]) {
      m.w.clock.now += minutes * MINUTE
      await put((await m.w.t.admin`select id from own_machines where name = 'build-01' and removed_at is null`)[0].id, 0)
      expect(await look()).toBe(0)
    }
  })

  test('is told of again when it was back meanwhile, and at most once an hour when it comes and goes', async () => {
    const id = await machine('flicker', { heard: 11, connected: false })
    expect(await look()).toBeGreaterThan(0)
    // away for eleven minutes, back for a moment, five times: 55 minutes
    for (let i = 0; i < 5; i++) {
      await put(id, 0)
      m.w.clock.now += 11 * MINUTE
      expect(await look()).toBe(0)
    }
    m.w.clock.now += AWAY_AGAIN_MS - 55 * MINUTE + 1
    expect(await look()).toBeGreaterThan(0)
    expect(await look()).toBe(0)
  })

  test('that goes on and off each minute was never away for ten', async () => {
    const id = await machine('each-minute')
    for (let i = 0; i < 30; i++) {
      m.w.clock.now += MINUTE
      if (i % 2) await put(id, 0)
      expect(await look()).toBe(0)
    }
  })

  test('is expected to be while it is paused, and one that was never heard of counts from its pairing', async () => {
    await machine('paused', { heard: 60, connected: false, paused: true })
    await machine('emptied', { heard: 60, connected: false, emptied: true })
    expect(await look()).toBe(0)
    const never = await machine('never', { heard: 0, connected: false })
    await m.w.t.admin`update own_machines set last_seen_at = null, paired_at = ${new Date(m.w.clock.now - TELL_AWAY_MS + 1_000)} where id = ${never}`
    expect(await look()).toBe(0)
    m.w.clock.now += 2_000
    expect(await look()).toBeGreaterThan(0)
    expect((await told())[0]!.payload).toMatchObject({ name: 'never' })
  })

  test('a copy of the service that died leaves its connection behind: the time of the last sign counts', async () => {
    const id = await machine('left')
    m.w.clock.now += 10.5 * MINUTE
    // line_id is still there, nobody cleared it
    expect(await look()).toBeGreaterThan(0)
    expect((await told())[0]!.payload.machineId).toBe(id)
  })

  test('with others is one notice, that names the first and counts the rest', async () => {
    for (const name of ['press-10', 'press-2', 'press-3']) await machine(name, { heard: 12, connected: false })
    await machine('press-4')
    await look()
    const all = await told()
    expect(all).toHaveLength((await administrators()).length)
    expect(all[0]!.payload).toMatchObject({ name: 'press-2', more: 2 })
  })
})

describe('a disk', () => {
  test(`is told of over ${DISK_WARN} percent, once, and again only after it was under 80`, async () => {
    const id = await machine('store', { disk: DISK_WARN })
    expect(await look()).toBe(0)
    await put(id, 0, 86)
    expect(await look()).toBeGreaterThan(0)
    expect((await told())[0]).toMatchObject({ type: 'machine.disk_full', payload: { machineId: id, name: 'store', percent: 86 } })
    for (const disk of [97, 84, 80, 88, 81, 99]) {
      await put(id, 0, disk)
      expect(await look()).toBe(0)
    }
    await put(id, 0, 79)
    expect(await look()).toBe(0)
    await put(id, 0, 86)
    expect(await look()).toBeGreaterThan(0)
  })

  test('is that of now: nothing is said of what a machine said before it was away, or while it is emptied; a paused one still counts', async () => {
    await machine('gone', { disk: 99, heard: 5 })
    await machine('emptied', { disk: 99, emptied: true })
    await m.w.t.admin`update own_machines set line_id = gen_random_uuid(), line_run = gen_random_uuid(), line_address = 'http://10.0.0.1:1', line_since = now(), line_seen_at = ${new Date(m.w.clock.now)} where name = 'emptied' and removed_at is null`
    await machine('fresh', { disk: null })
    expect(await look()).toBe(0)
    const id = await machine('paused', { disk: 90 })
    await m.w.t.admin`update own_machines set paused_at = ${new Date(m.w.clock.now)} where id = ${id}`
    expect(await look()).toBeGreaterThan(0)
    expect((await told()).every((t) => t.payload.name === 'paused')).toBe(true)
  })
})

test('a program that is too old is told of once, and again when a newer one ran in between', () => whileNewer(async () => {
  const id = await machine('old', { protocol: OLD })
  await machine('new', { protocol: NEW })
  expect(await look()).toBeGreaterThan(0)
  expect((await told())[0]).toMatchObject({ type: 'machine.outdated', payload: { machineId: id, version: '1.0.0' } })
  expect(await look()).toBe(0)
  await m.w.t.admin`update own_machines set protocol = ${NEW} where id = ${id}`
  expect(await look()).toBe(0)
  await m.w.t.admin`update own_machines set protocol = ${OLD} where id = ${id}`
  expect(await look()).toBeGreaterThan(0)
}))

test('all that is wrong with one machine is said, each with its own words', () => whileNewer(async () => {
  const id = await machine('all', { protocol: OLD, disk: 96 })
  await look()
  expect((await typesTold()).sort()).toEqual(['machine.disk_full', 'machine.outdated'])
  m.w.clock.now += 11 * MINUTE
  await look()
  expect((await typesTold()).sort()).toEqual(['machine.away', 'machine.disk_full', 'machine.outdated'])
  expect((await told()).every((t) => t.payload.machineId === id)).toBe(true)
}))

describe('nobody is told', () => {
  test('of a machine that was removed, while the switch is off, or in an organisation that is suspended or being deleted; afterwards they are', async () => {
    const id = await machine('quiet', { heard: 20, connected: false })
    await m.w.t.admin`update own_machines set removed_at = now() where id = ${id}`
    expect(await look()).toBe(0)
    await m.w.t.admin`update own_machines set removed_at = null where id = ${id}`
    isOn = false
    expect(await look()).toBe(0)
    isOn = true
    await m.w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'abuse', suspended_by = 'operator' where id = ${A()}`
    expect(await look()).toBe(0)
    await m.w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${A()}`
    expect(await look()).toBeGreaterThan(0)
  })

  test('of the machines of another organisation, and a mistake in one keeps nobody else from their notice', async () => {
    await machine('ours', { heard: 20, connected: false })
    await machine('theirs', { orgId: B(), heard: 20, connected: false })
    const { notifier } = m.w.deps
    const broken = { notify: ((tx, input) => (input.orgId === A() ? Promise.reject(new Error('made up')) : notifier.notify(tx, input))) as typeof notifier.notify }
    expect(await look({ notifier: broken })).toBe((await administrators(B())).length)
    expect(await told()).toEqual([])
    expect((await told(B())).every((t) => t.payload.name === 'theirs')).toBe(true)
    // what failed was not written as told
    expect(await look()).toBe((await administrators()).length)
    expect((await told()).every((t) => t.payload.name === 'ours')).toBe(true)
  })

  test('twice, when two copies of the service look at the same moment', async () => {
    await machine('twice', { heard: 20, connected: false, disk: 99 })
    const both = await Promise.all([look(), look(), look()])
    const people = (await administrators()).length
    expect(both.reduce((a, b) => a + b, 0)).toBe(people)
    expect(await told()).toHaveLength(people)
  })
})

test('with a real connection: the disk that the program reports, and its end', async () => {
  const program = await m.program({ name: 'real', report: () => ({ load: { processors: 1, memory: 1, disk: 91, diskFreeGiB: 30 } }) })
  const id = program.identity.machineId
  await until(async () => (await m.shown(id)).load?.disk === 91, 5_000, 'its report')
  await look()
  expect((await told())[0]).toMatchObject({ type: 'machine.disk_full', payload: { machineId: id, name: 'real', percent: 91 } })
  await program.stop()
  await until(async () => (await m.shown(id)).state === 'away', 5_000, 'its end')
  expect(await typesTold()).toEqual(['machine.disk_full'])
  m.w.clock.now += TELL_AWAY_MS + 1
  await look()
  expect((await typesTold()).sort()).toEqual(['machine.away', 'machine.disk_full'])
})
