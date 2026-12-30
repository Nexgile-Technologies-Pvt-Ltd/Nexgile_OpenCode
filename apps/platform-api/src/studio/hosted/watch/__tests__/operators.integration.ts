/**
 * Who of Nexgile sees what (RDY-8). Without a door that two people of the customer opened, nobody of ours sees anything that is in a hosted Runtime, whatever their role; with one, each look stands in the record of the
 * customer before the person of ours has it. And what our people see and write without a door: which Runtimes there are, their breaks, and planned work. The limits of each size stand here too.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { type HostedDoorsForSupport, type StudioHostedDoor, STUDIO_HOSTED_LOOKS, STUDIO_HOSTED_MOST } from '@nexgile/platform-client'
import type { Person } from '../../../../../test/helpers/two-orgs.ts'
import { NOTHING_USED } from '../../real/__tests__/hosted-world.ts'
import { closeDoors } from '../help.ts'
import { HOUR, MINUTE, monthOf } from '../rule.ts'
import { asPromised, OPERATOR, SUPPORT, watchWorld, type WatchWorld } from './watch-world.ts'

let world: WatchWorld
let kim: Person
let operator: Person
const iso = (at: number) => new Date(at).toISOString()
beforeAll(async () => {
  world = await watchWorld()
  kim = await world.all.w.signIn(SUPPORT)
  operator = await world.all.w.signIn(OPERATOR)
}, 120_000)
afterAll(() => world?.close())
afterEach(() => world.clear())

const me = async (who: Person, method: string, rest: string, body?: unknown) => asPromised(method, `/api/v1/me/${rest}`, await world.all.w.call(who, method, `/api/v1/me/${rest}`, body))
const audited = async (action: string) => (await world.all.w.t.admin`select actor_type as type, actor_id as id, details from audit_events where action = ${action} and org_id = ${world.all.c.orgA.id} order by occurred_at, id`) as unknown as Array<{ type: string; id: string | null; details: Record<string, unknown> }>
const mailsTo = async (email: string) => (await world.all.w.t.admin`select template from email_outbox where to_address = ${email} order by created_at`).map(({ template }: { template: string }) => template)

describe('a door for the support', () => {
  const ASK = { person: SUPPORT, reason: 'The runs of the area stop after the first step.', hours: 2, withTexts: false, areas: [] as string[] }
  const ask = (body: object = {}, who = world.all.c.members.A.owner) => world.all.call('POST', '/help', { ...ASK, ...body }, who)
  const look = (door: string, query = 'what=numbers', who = kim) => me(who, 'GET', `hosted-doors/${door}/look?${query}`)
  const doors = async (who = kim) => ((await me(who, 'GET', 'hosted-doors')).body as HostedDoorsForSupport).doors
  let id: string
  beforeEach(async () => {
    id = await world.all.ready()
  })
  /** An administrator of the Runtime says it there. */
  function there(doorId: string, state: 'open' | 'ended', why: 'administrator' | 'refused' | 'time' | null = null) {
    const now = world.all.w.clock.now
    const at = world.all.volumes.get(id)!.doors.get(doorId)!
    Object.assign(at, state === 'open' ? { state, openedAt: iso(now), until: iso(now + at.told.hours * HOUR) } : { state, endedWhy: why })
  }
  const hear = async () => {
    await world.all.later(61_000)
    await world.all.settle(id)
    await world.all.run(id, '', undefined, async () => (await world.all.w.t.admin`select count(*)::int as n from studio_hosted where id = ${id} and next_at > ${new Date(world.all.w.clock.now)}`)[0].n === 1)
  }
  /** Its machine is looked at now, and not at its next round in a minute. */
  const isDue = async () => (await world.all.w.t.admin`select next_at <= ${new Date(world.all.w.clock.now)} as due from studio_hosted where id = ${id}`)[0].due as boolean
  const now = async (): Promise<StudioHostedDoor[]> => (await world.state()).doors
  async function open(body: object = {}): Promise<string> {
    const { status, body: said, text } = await ask(body)
    if (status !== 201) throw new Error(text)
    const door = said.doors[0].id as string
    await hear()
    there(door, 'open')
    await hear()
    expect((await now()).find((one) => one.id === door)?.state).toBe('open')
    return door
  }

  test('nobody of ours reads anything without one: not the support, not an operator, not whoever knows its id', async () => {
    expect(await doors()).toEqual([])
    const { body } = await ask()
    const door = body.doors[0].id
    await hear()
    expect(await doors()).toMatchObject([{ id: door, state: 'asked', until: null, organization: world.all.c.orgA.name, region: 'EU, Frankfurt', reason: ASK.reason }])
    // it was asked for, and nobody in the Runtime said yes
    for (const what of ['what=numbers', 'what=log', 'what=runs&area=service']) expect((await look(door, what)).status).toBe(409)
    expect((await look(door)).body.error.details.reason).toBe('closed')
    there(door, 'open')
    for (const who of [operator, world.all.c.members.A.owner, world.all.c.members.B.owner]) for (const rest of ['hosted-doors', `hosted-doors/${door}/look?what=numbers`]) expect((await me(who, 'GET', rest)).status).toBe(404)
    // another one of the support, for whom it is not
    const lee = await world.all.w.signIn('lee@nexgile.test')
    expect([(await doors(lee)).length, (await look(door, 'what=numbers', lee)).status]).toEqual([0, 404])
    expect((await look(crypto.randomUUID())).status).toBe(404)
    expect(world.all.volumes.get(id)!.looked).toEqual([])
    expect(await audited('studio.hosted.help_looked')).toEqual([])
  })

  test('two people of the customer open it, it says so to everybody, each look is written down, and one press ends it', async () => {
    const { A } = world.all.c.members
    await hear()
    expect(await isDue()).toBe(false)
    const { status, body } = await ask({ withTexts: true, areas: ['service', 'service'] })
    expect([status, await isDue()]).toEqual([201, true])
    expect(body.doors).toMatchObject([{ person: { email: SUPPORT }, reason: ASK.reason, withTexts: true, areas: ['service'], hours: 2, state: 'asked', askedBy: { id: A.owner.userId }, openedAt: null, until: null, looks: 0 }])
    const door = body.doors[0].id as string
    await hear()
    expect(world.all.volumes.get(id)!.doors.get(door)!.told).toMatchObject({ id: door, person: body.doors[0].person.name, reason: ASK.reason, withTexts: true, areas: ['service'], hours: 2, ended: null })
    there(door, 'open')
    const until = world.all.volumes.get(id)!.doors.get(door)!.until!
    await hear()
    expect(await now()).toMatchObject([{ id: door, state: 'open', until }])
    expect(await mailsTo(SUPPORT)).toEqual(['studio.hosted.help_open'])
    const [heard, ...others] = await world.all.w.t.admin`select user_id as who, payload ->> 'what' as what from notifications where type = 'studio.hosted.help'`
    expect([heard, others.length]).toMatchObject([{ who: A.owner.userId, what: 'open' }, 0])
    for (const query of ['what=numbers', 'what=log', 'what=runs&area=service', 'what=run&area=service&id=run-1']) {
      const seen = await look(door, query)
      expect([seen.status, seen.body.text, seen.headers.get('cache-control')]).toEqual([200, `what ${new URLSearchParams(query).get('what')} shows`, 'no-store'])
    }
    expect(world.all.volumes.get(id)!.looked.map(({ query }) => query.what)).toEqual(['numbers', 'log', 'runs', 'run'])
    const written = await audited('studio.hosted.help_looked')
    expect(written.map(({ type, id, details }) => [type, id, details.what, details.area, details.id])).toEqual([
      ['user', kim.userId, 'numbers', null, null], ['user', kim.userId, 'log', null, null], ['user', kim.userId, 'runs', 'service', null], ['user', kim.userId, 'run', 'service', 'run-1'],
    ])
    expect((await now())[0]).toMatchObject({ looks: 4, lookedAt: expect.any(String) })
    // everybody of the organisation sees who may look
    expect((await world.state(A.viewer)).doors).toMatchObject([{ person: { email: SUPPORT }, looks: 4 }])
    const ended = await world.all.call('POST', '/help/end', { doorId: door }, A.owner)
    expect([ended.status, ended.body.doors, await isDue()]).toEqual([200, [], true])
    expect((await look(door)).status).toBe(404)
    expect(world.all.volumes.get(id)!.looked).toHaveLength(4)
    await hear()
    expect(world.all.volumes.get(id)!.doors.get(door)!.state).toBe('ended')
    expect((await world.all.call('GET', '/help')).body.doors).toMatchObject([{ id: door, state: 'ended', endedWhy: 'owner', looks: 4 }])
    // twice is once
    expect((await world.all.call('POST', '/help/end', { doorId: door })).status).toBe(200)
    expect((await audited('studio.hosted.help_ended')).length).toBe(1)
  })

  test('without texts opens no text, whatever is asked', async () => {
    const door = await open()
    for (const query of ['what=runs&area=service', 'what=run&area=service&id=x', 'what=conversations&area=service', 'what=conversation&area=service&id=x']) {
      const { status, body } = await look(door, query)
      expect([status, body.error.details.reason]).toEqual([409, 'no_texts'])
    }
    for (const query of ['what=runs', 'what=run&area=service', 'what=everything', '']) expect((await look(door, query)).status).toBe(400)
    expect(world.all.volumes.get(id)!.looked).toEqual([])
  })

  test('ends by itself: its time, a day without an answer, the end in the Runtime, a person who left', async () => {
    const { A } = world.all.c.members
    const door = await open({ hours: 1 })
    expect(await closeDoors(world.env)).toBe(0)
    await world.all.later(HOUR)
    expect((await look(door)).status).toBe(404)
    expect(await closeDoors(world.env)).toBe(1)
    expect((await world.all.call('GET', '/help')).body.doors[0]).toMatchObject({ endedWhy: 'time' })

    const { body } = await ask()
    await hear()
    await world.all.later(24 * HOUR)
    expect(await closeDoors(world.env)).toBe(1)
    expect((await world.all.call('GET', '/help')).body.doors[0]).toMatchObject({ id: body.doors[0].id, endedWhy: 'unanswered' })

    for (const why of ['refused', 'administrator'] as const) {
      const next = why === 'refused' ? (await ask()).body.doors[0].id : await open()
      await hear()
      there(next, 'ended', why)
      await hear()
      expect(await now()).toEqual([])
      expect((await world.all.call('GET', '/help')).body.doors[0]).toMatchObject({ id: next, endedWhy: why })
    }

    // the Owner who asked is no Owner any more
    const last = await open()
    const org = world.all.c.orgA.id
    await world.all.w.t.admin`update memberships set role = 'owner' where org_id = ${org} and user_id = ${A.admin.userId}`
    await world.all.w.t.admin`update memberships set role = 'editor' where org_id = ${org} and user_id = ${A.owner.userId}`
    try {
      expect((await look(last)).status).toBe(404)
      expect(await closeDoors(world.env)).toBe(1)
      expect((await world.all.call('GET', '/help', undefined, A.viewer)).body.doors[0]).toMatchObject({ id: last, endedWhy: 'left' })
    } finally {
      await world.all.w.t.admin`update memberships set role = 'owner' where org_id = ${org} and user_id = ${A.owner.userId}`
      await world.all.w.t.admin`update memberships set role = 'admin' where org_id = ${org} and user_id = ${A.admin.userId}`
    }
  })

  test('is closed for a person who is not of our support any more, and with the end of the Runtime', async () => {
    const door = await open()
    const { watch } = world.all.config
    const before = watch.support
    Object.assign(watch, { support: ['lee@nexgile.test'] })
    try {
      expect((await look(door)).status).toBe(404)
      expect(await closeDoors(world.env)).toBe(1)
    } finally {
      Object.assign(watch, { support: before })
    }
    expect((await world.all.call('GET', '/help')).body.doors[0]).toMatchObject({ endedWhy: 'person' })
    const other = await open()
    const { hosted } = await world.all.look()
    await world.all.ok('POST', '/leave', { was: hosted!.edits })
    await world.all.ok('POST', '/end', { hostedId: id })
    expect((await look(other)).status).toBe(404)
    expect(await closeDoors(world.env)).toBe(1)
    const [row] = await world.all.w.t.admin`select ended_why as why from studio_hosted_doors where id = ${other}`
    expect(row.why).toBe('runtime')
  })

  test('only an Owner asks and ends, for somebody of the support, and at most ten', async () => {
    const { A, B } = world.all.c.members
    for (const who of [A.admin, A.editor, A.viewer]) expect((await ask({}, who)).status).toBe(403)
    expect((await world.all.call('POST', '/help', ASK, B.owner)).status).toBe(404)
    for (const [body, path] of [[{ person: 'nobody@nexgile.test' }, 'person'], [{ person: OPERATOR }, 'person'], [{ reason: ' ' }, 'reason'], [{ hours: 9 }, 'hours'], [{ hours: 0 }, 'hours'], [{ withTexts: true }, 'areas'], [{ areas: ['service'] }, 'areas']] as const) {
      const { status, body: said } = await ask(body)
      expect([body, status, JSON.stringify(said.error.details).includes(path)]).toEqual([body, 400, true])
    }
    const { status, body } = await ask()
    expect(status).toBe(201)
    const again = await ask()
    expect([again.status, again.body.error.details.reason]).toEqual([409, 'is_there'])
    for (const who of [A.admin, A.editor]) expect((await world.all.call('POST', '/help/end', { doorId: body.doors[0].id }, who)).status).toBe(403)
    expect((await world.all.call('POST', '/help/end', { doorId: crypto.randomUUID() })).status).toBe(404)
    // an Owner who signed in long ago has to do it again
    await world.all.w.t.admin`update user_sessions set authenticated_at = authenticated_at - interval '1 hour' where user_id = ${A.owner.userId}`
    const old = await ask({ person: 'lee@nexgile.test' })
    expect([old.status, old.body.error.code]).toEqual([401, 'reauth_required'])
  })
})

describe('the operators', () => {
  test('see which Runtimes there are, write what a break was, and nobody else finds the page', async () => {
    const id = await world.all.ready()
    await world.all.later(world.minute() + MINUTE - world.all.w.clock.now)
    await world.minutes(id, 'uuupppuuu')
    const { body: list } = await me(operator, 'GET', 'hosted?find=')
    expect(list.runtimes).toMatchObject([{ id, organization: world.all.c.orgA.name, region: 'EU, Frankfurt', state: 'ready', now: 'up', down: 3, toWrite: 1, size: 'small' }])
    expect(list.places).toEqual([{ name: 'Frankfurt', lastAt: expect.any(String) }, { name: 'Paris', lastAt: expect.any(String) }])
    expect((await me(operator, 'GET', 'hosted?find=nothing-has-this-name')).body.runtimes).toEqual([])
    const { body: one } = await me(operator, 'GET', `hosted/${id}`)
    expect(one.breaks).toMatchObject([{ minutes: 3, why: null }])
    const at = `hosted/${id}/breaks/${one.breaks[0].id}`
    const words = { was: null, why: 'The database changed over to its second copy.', done: 'The Runtime now waits for it and does not stop.' }
    expect((await me(operator, 'PUT', at, words)).body.breaks[0]).toMatchObject({ why: words.why, done: words.done, writtenAt: expect.any(String) })
    expect((await me(operator, 'PUT', at, words)).status).toBe(409)
    expect((await me(operator, 'PUT', at, { ...words, why: '' })).status).toBe(400)
    expect((await world.state(world.all.c.members.A.viewer)).lastBreak).toMatchObject({ why: words.why, done: words.done })
    expect((await me(operator, 'GET', 'hosted?find=')).body.runtimes[0].toWrite).toBe(0)
    expect((await audited('admin.studio_hosted_explained')).at(-1)).toMatchObject({ id: operator.userId })
    // nothing of what is in it, and no address of a customer
    expect(JSON.stringify([list, one])).not.toMatch(/sha256|door|secret|hosted\.localhost|agents-admins/i)
    for (const who of [kim, world.all.c.members.A.owner, world.all.c.members.B.owner]) {
      for (const [method, rest, body] of [['GET', 'hosted?find='], ['GET', `hosted/${id}`], ['PUT', at, words], ['POST', 'hosted-windows', { region: 'eu', hostedId: null, from: iso(world.minute() + 80 * HOUR), until: iso(world.minute() + 81 * HOUR), note: 'x' }], ['POST', `hosted/${id}/windows/${crypto.randomUUID()}/withdraw`, {}]] as const)
        expect([rest, (await me(who, method, rest, body)).status]).toEqual([rest, 404])
    }
    expect((await world.all.w.call(null, 'GET', '/api/v1/me/hosted?find=')).status).toBe(401)
  })

  test('announce work at least three days before, once, and may take it back until it begins', async () => {
    const id = await world.all.ready()
    const from = world.minute() + 73 * HOUR
    const plan = { region: 'eu', hostedId: null, from: iso(from), until: iso(from + HOUR), note: 'A newer database' }
    expect((await me(operator, 'POST', 'hosted-windows', { ...plan, from: iso(world.minute() + 71 * HOUR) })).status).toBe(400)
    expect((await me(operator, 'POST', 'hosted-windows', { ...plan, region: 'mars' })).status).toBe(400)
    expect((await me(operator, 'POST', 'hosted-windows', { ...plan, hostedId: id })).status).toBe(400)
    expect((await me(operator, 'POST', 'hosted-windows', { ...plan, until: iso(from + 25 * HOUR) })).status).toBe(400)
    const first = await me(operator, 'POST', 'hosted-windows', plan)
    expect([first.status, first.body]).toEqual([201, { announced: 1 }])
    expect((await me(operator, 'POST', 'hosted-windows', plan)).body).toEqual({ announced: 0 })
    const [heard] = await world.all.w.t.admin`select count(distinct user_id)::int as people, count(*)::int as n from notifications where type = 'studio.hosted.planned'`
    expect(heard).toEqual({ people: 2, n: 2 })
    const { planned } = await world.state(world.all.c.members.A.viewer)
    expect(planned).toMatchObject([{ from: plan.from, until: plan.until, note: plan.note }])
    const withdraw = () => me(operator, 'POST', `hosted/${id}/windows/${planned[0]!.id}/withdraw`, {})
    expect((await withdraw()).body.windows).toEqual([])
    expect((await withdraw()).status).toBe(404)
    await me(operator, 'POST', 'hosted-windows', plan)
    await world.all.later(from + MINUTE - world.all.w.clock.now)
    const begun = (await world.state()).planned[0]!
    const late = await me(operator, 'POST', `hosted/${id}/windows/${begun.id}/withdraw`, {})
    expect([late.status, late.body.error.details.reason]).toEqual([409, 'has_begun'])
  })
})

test('what the support may ask for in Studio is what the Runtime knows, look by look', async () => {
  const { HELP_LOOKS } = await import('../../../../../../agent-runtime/src/help-doors.ts')
  expect([...STUDIO_HOSTED_LOOKS]).toEqual([...HELP_LOOKS])
})

describe('the limits of its size', () => {
  const type = 'studio.hosted.limit'
  const said = async () => (await world.all.w.t.admin`select distinct payload ->> 'what' as use, (payload ->> 'level')::int as percent from notifications where type = ${type} order by 1, 2`).map(({ use, percent }: { use: string; percent: number }) => [use, percent])
  async function uses(id: string, more: object) {
    Object.assign(world.all.volumes.get(id)!, { used: { ...NOTHING_USED, ...more } })
    await world.all.later(61_000)
    await world.all.run(id, '', undefined, async () => (await world.all.w.t.admin`select count(*)::int as n from studio_hosted where id = ${id} and next_at > ${new Date(world.all.w.clock.now)}`)[0].n === 1)
  }

  test('are the ones that the machine has', async () => {
    const { SIZES } = await import('../../../../../../agent-runtime/src/hosted/machine.ts')
    for (const [size, { calls, ...most }] of Object.entries(STUDIO_HOSTED_MOST)) expect([size, { ...most, callsInAMinute: calls }]).toEqual([size, SIZES[size as 'small'].limits])
    expect(Object.keys(STUDIO_HOSTED_MOST)).toEqual(Object.keys(SIZES))
  })

  test('are told at 80 and at 100 of a hundred, once, and shown beside what it takes', async () => {
    const id = await world.all.ready()
    const { bytes } = STUDIO_HOSTED_MOST.small
    await uses(id, { bytes: { now: bytes * 0.79, limit: bytes } })
    expect(await said()).toEqual([])
    await uses(id, { bytes: { now: bytes * 0.8, limit: bytes }, people: { now: 41, limit: 50 } })
    await uses(id, { bytes: { now: bytes * 0.85, limit: bytes }, people: { now: 41, limit: 50 } })
    expect(await said()).toEqual([['people', 80], ['storage', 80]])
    await uses(id, { bytes: { now: bytes * 1.02, limit: bytes }, people: { now: 41, limit: 50 }, runs: { now: 25, most: 25, waiting: 7, limit: 25 }, calls: { most: 600, refused: 12, limit: 600 } })
    expect(await said()).toContainEqual(['storage', 100])
    const { used } = await world.state(world.all.c.members.A.viewer)
    expect(used).toMatchObject({ runs: { now: 25, most: 25, peak: 25, waiting: 7 }, storage: { now: bytes * 1.02, most: bytes }, people: { now: 41, most: 50 }, calls: { now: 600, most: 600, refused: 12 } })
  })

  test('a smaller size that has no room for what is there is refused, with the reason', async () => {
    const id = await world.all.ready({ size: 'medium' })
    const { medium, small } = STUDIO_HOSTED_MOST
    const smaller = async () => world.all.call('POST', '/size', { was: (await world.all.look()).hosted!.edits, size: 'small' })
    await uses(id, { bytes: { now: small.bytes + 1, limit: medium.bytes }, people: { now: 10, limit: medium.people } })
    const first = await smaller()
    expect([first.status, first.body.error.details.reason]).toEqual([409, 'too_much_storage'])
    await uses(id, { bytes: { now: 10, limit: medium.bytes }, people: { now: small.people + 1, limit: medium.people } })
    const second = await smaller()
    expect([second.status, second.body.error.details.reason]).toEqual([409, 'too_much_people'])
    await uses(id, { bytes: { now: 10, limit: medium.bytes }, people: { now: small.people, limit: medium.people } })
    expect((await smaller()).status).toBe(200)
    expect(monthOf(world.all.w.clock.now)).toMatch(/^\d{4}-\d{2}$/)
  })
})
