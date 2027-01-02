/** Sponsors, last days and shared accounts, with the real tables, stops and record (GTW-7). */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { StopSwitches } from '../../stops/index.ts'
import { listAreaEvents, listTroubles, putConnection } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { type Identities, type IdentityInput, Identities as Watched, type SharedAccount } from '../index.ts'

const DAY = 86_400_000
const ADMIN = { kind: 'person', id: 'olivia' } as const
const AGENT = { kind: 'agent', package: 'refunds', id: 'refund-agent' } as const

let t: TestStore
let sql: SQL
let identities: Identities
let switches: StopSwitches
const clock = { at: 0, now: () => new Date(clock.at) }
beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 1 })
  for (const id of ['ann', 'bob', 'nils']) await sql`insert into people (id, issuer, subject, email, name, created_at) values (${id}, 'https://id.example.com', ${id}, ${`${id}@acme.test`}, ${id === 'ann' ? 'Ann Answers' : id}, now())`
  await t.store.inArea('finance', async (tx) => {
    for (const name of ['ledgerly', 'ledgerly-of-agent', 'mail']) await putConnection(tx, { name, kind: 'http', settings: {}, by: 'test', at: new Date('2026-12-01T00:00:00Z') })
  })
  switches = new StopSwitches({ store: t.store, clock })
  identities = new Watched({ store: t.store, clock, switches })
})
afterAll(async () => {
  await sql.close()
  await t.drop()
})
beforeEach(async () => {
  clock.at = Date.parse('2027-03-01T09:00:00Z')
  await sql.unsafe(`delete from identities; delete from stops; delete from troubles; delete from area_roles; update people set deactivated_at = null`)
  for (const person of ['ann', 'bob']) await give(person)
})

const give = (person: string) => sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', ${person}, 'operator', 'hand', 'test', now())`
const leave = (person: string) => sql`delete from area_roles where person_id = ${person}`
const put = (change: Partial<IdentityInput> = {}) => identities.put('finance', { ...AGENT, sponsor: 'ann', until: '2027-12-31', connections: { ledgerly: 'ledgerly' }, ...change }, ADMIN)
const after = async (days: number) => {
  clock.at += days * DAY
  await identities.round('finance')
}
const troubles = async () => (await t.store.inArea('finance', (tx) => listTroubles(tx))).map(({ code }) => code).sort()
const stops = async () => (await switches.list('finance')).map(({ covers, id, form, by }) => `${form} ${covers} ${id} ${by}`)
const stateOf = async (id = AGENT.id) => (await identities.list('finance')).identities.find((one) => one.id === id)?.state

describe('an identity', () => {
  test('is kept with its connections, changed as a whole, and stands in the record of the area', async () => {
    expect(await put({ connections: { ledgerly: 'ledgerly', mail: 'mail' } })).toEqual({ kind: 'kept', shared: [] })
    expect(await put({ sponsor: 'bob', until: '2027-06-30', connections: { ledgerly: 'ledgerly-of-agent' } })).toEqual({ kind: 'kept', shared: [] })
    expect((await identities.list('finance')).identities).toEqual([{
      ...AGENT, sponsor: 'bob', sponsorName: 'bob', sponsorIsHere: true, until: '2027-06-30', sponsorGoneAt: null, connections: { ledgerly: 'ledgerly-of-agent' }, changedBy: 'olivia', changedAt: clock.now(), state: 'active', pausesAt: null,
    }])
    expect(await identities.remove('finance', AGENT, ADMIN)).toBe(true)
    expect(await identities.remove('finance', AGENT, ADMIN)).toBe(false)
    expect((await identities.list('finance')).identities).toEqual([])
    const events = (await t.store.inArea('finance', (tx) => listAreaEvents(tx))).filter(({ type }) => type.startsWith('identity.')).slice(0, 3).reverse()
    expect(events.map(({ type, actor, details }) => [type, actor, details])).toEqual([
      ['identity.changed', ADMIN, { ...AGENT, sponsor: 'ann', until: '2027-12-31', connections: { ledgerly: 'ledgerly', mail: 'mail' } }],
      ['identity.changed', ADMIN, { ...AGENT, sponsor: 'bob', until: '2027-06-30', connections: { ledgerly: 'ledgerly-of-agent' } }],
      ['identity.removed', ADMIN, AGENT],
    ])
  })

  test('needs a person who is here, a day that is to come and at most a year away, and connections of the area', async () => {
    const refusals: Array<[Partial<IdentityInput>, string]> = [
      [{ sponsor: 'nils' }, 'sponsor'],
      [{ sponsor: 'nobody' }, 'sponsor'],
      [{ until: '2027-02-28' }, 'until'],
      [{ until: '2028-03-02' }, 'until'],
      [{ until: '2027-02-30' }, 'until'],
      [{ until: '2027-04-31' }, 'until'],
      [{ until: 'soon' }, 'until'],
      [{ until: '' }, 'until'],
      [{ connections: { ledgerly: 'crm' } }, 'connections'],
    ]
    for (const [change, field] of refusals) expect([change, await put(change)]).toMatchObject([change, { kind: 'refused', field }])
    await sql`update people set deactivated_at = now() where id = 'ann'`
    expect(await put()).toMatchObject({ kind: 'refused', field: 'sponsor' })
    expect((await identities.list('finance')).identities).toEqual([])
    // today is a day, and so is the last one of a year
    for (const until of ['2027-03-01', '2028-03-01']) expect((await put({ sponsor: 'bob', until })).kind).toBe('kept')
  })

  test('that shares an account with another one is allowed, and the operators are told', async () => {
    expect(await put({ connections: { ledgerly: 'ledgerly', mail: 'mail' } })).toMatchObject({ shared: [] })
    const shared: SharedAccount[] = [{ account: 'ledgerly', usedBy: [AGENT, { ...AGENT, id: 'second-agent' }] }]
    expect(await put({ id: 'second-agent' })).toEqual({ kind: 'kept', shared })
    expect((await identities.list('finance')).shared).toEqual(shared)
    const [trouble] = await t.store.inArea('finance', (tx) => listTroubles(tx))
    expect(trouble).toMatchObject({ code: 'identity.shared_account', about: { connection: 'ledgerly' }, message: expect.stringContaining('The same account of "ledgerly" is used by the agent "refund-agent" of "refunds" and the agent "second-agent" of "refunds".') })
    // as long as it is so, it stands there
    await identities.round('finance')
    expect(await troubles()).toEqual(['identity.shared_account'])
    expect(await put({ id: 'second-agent', connections: { ledgerly: 'ledgerly-of-agent' } })).toEqual({ kind: 'kept', shared: [] })
    expect(await troubles()).toEqual([])
    // two names of one package for one account are one user
    expect(await put({ connections: { ledgerly: 'ledgerly', mail: 'ledgerly' } })).toEqual({ kind: 'kept', shared: [] })
  })

  test('that uses the own accounts of people shares nothing with another one that does so too', async () => {
    const settings = { sign_in: { person: { authorize_url: 'https://desk.example.com/authorize', token_url: 'https://desk.example.com/token', client_id: 'agents' } } }
    await t.store.inArea('finance', (tx) => putConnection(tx, { name: 'desk', kind: 'http', settings, by: 'test', at: clock.now() }))
    expect(await put({ connections: { desk: 'desk', ledgerly: 'ledgerly' } })).toMatchObject({ shared: [] })
    expect(await put({ id: 'second-agent', connections: { desk: 'desk', ledgerly: 'ledgerly' } })).toMatchObject({ shared: [{ account: 'ledgerly' }] })
    expect((await identities.list('finance')).shared.map(({ account }) => account)).toEqual(['ledgerly'])
  })
})

describe('when the sponsor leaves', () => {
  for (const [how, go, back] of [
    ['the area', () => leave('ann'), () => give('ann')],
    ['the company', () => sql`update people set deactivated_at = now() where id = 'ann'`, () => sql`update people set deactivated_at = null where id = 'ann'`],
  ] as const) {
    test(`${how}: the operators hear it once, after 14 days the agent pauses, and it goes on when they are back`, async () => {
      await put()
      await go()
      await after(0)
      await after(1)
      expect([await troubles(), await stops(), await stateOf()]).toEqual([['identity.sponsor_gone'], [], 'sponsor_gone'])
      const [trouble] = await t.store.inArea('finance', (tx) => listTroubles(tx))
      expect(trouble).toMatchObject({ times: 1, message: 'Ann Answers answers for the agent "refund-agent" of "refunds" and has no access to this area any more. Name somebody else within 14 days. After that it pauses.' })
      await after(12.99)
      expect(await stops()).toEqual([])
      await after(0.01)
      await after(1)
      expect([await stops(), await stateOf()]).toEqual([['pause agent refund-agent server:identities'], 'paused'])
      await back()
      await after(0)
      // what is over stands in nobody's list any more
      expect([await troubles(), await stops(), await stateOf()]).toEqual([[], [], 'active'])
      // the next time counts from the beginning
      await go()
      await after(10)
      expect([await stops(), await stateOf()]).toEqual([[], 'sponsor_gone'])
    })
  }

  test('and somebody else is named: the pause ends at once', async () => {
    await put()
    await leave('ann')
    await after(0)
    await after(20)
    expect(await stops()).toHaveLength(1)
    expect(await troubles()).toEqual(['identity.sponsor_gone'])
    await put({ sponsor: 'bob' })
    expect([await troubles(), await stops(), await stateOf()]).toEqual([[], [], 'active'])
    // it was gone for ann, and not for bob
    await leave('bob')
    await after(0)
    expect(await stateOf()).toBe('sponsor_gone')
  })

  test('and only another connection is given: the 14 days go on', async () => {
    await put()
    await leave('ann')
    await after(0)
    clock.at += 10 * DAY
    expect(await put()).toMatchObject({ kind: 'refused', field: 'sponsor' })
    await after(4)
    expect(await stateOf()).toBe('paused')
  })
})

describe('the last day', () => {
  test('counts in the time zone of the area: the operators hear of it 14 days before, once, and the pause comes with the next day', async () => {
    await put({ until: '2027-03-20' })
    expect(await troubles()).toEqual([])
    clock.at = Date.parse('2027-03-06T22:59:59Z')
    await after(0)
    expect(await troubles()).toEqual([])
    // midnight in Berlin
    clock.at += 1000
    await after(0)
    await after(1)
    const [trouble] = await t.store.inArea('finance', (tx) => listTroubles(tx))
    expect(trouble).toMatchObject({ code: 'identity.ends_soon', times: 1, message: '2027-03-20 is the last day of the agent "refund-agent" of "refunds". After it, its runs wait. Give it a new one if it is still needed.' })
    clock.at = Date.parse('2027-03-20T22:59:59Z')
    await after(0)
    expect([await stops(), await stateOf()]).toEqual([[], 'active'])
    clock.at += 1000
    await after(0)
    expect([await stops(), await stateOf()]).toEqual([['pause agent refund-agent server:identities'], 'paused'])
    expect((await switches.list('finance'))[0]!.reason).toBe('The last day of the agent "refund-agent" of "refunds" was 2027-03-20. Give it a new one if it is still needed.')

    // a new day: it goes on, and its end is told again when it is near
    await put({ until: '2027-03-31' })
    expect([await stops(), await stateOf()]).toEqual([[], 'active'])
    const [again] = await t.store.inArea('finance', (tx) => listTroubles(tx))
    expect(again).toMatchObject({ code: 'identity.ends_soon', times: 2 })

    // a day that is far away: nothing ends soon
    await put()
    expect(await troubles()).toEqual([])
  })

  test('of a workflow holds the workflow', async () => {
    await put({ kind: 'workflow', id: 'refund', until: '2027-03-01' })
    await after(1)
    expect(await stops()).toEqual(['pause workflow refund server:identities'])
    await identities.remove('finance', { ...AGENT, kind: 'workflow', id: 'refund' }, ADMIN)
    // without an identity it gets to no system, so nothing has to be held
    expect(await stops()).toEqual([])
  })

  test('of one of two packages with the same agent holds both, until both are repaired', async () => {
    await put({ until: '2027-03-01' })
    await put({ package: 'claims', until: '2027-03-01', connections: {} })
    await after(1)
    expect(await stops()).toHaveLength(1)
    await put()
    expect([await stops(), (await switches.list('finance'))[0]!.id]).toEqual([['pause agent refund-agent server:identities'], AGENT.id])
    await put({ package: 'claims', connections: {} })
    expect(await stops()).toEqual([])
  })
})

test('a stop of a person stays, whatever becomes of the identity', async () => {
  await put({ until: '2027-03-01' })
  await switches.set('finance', { covers: 'agent', id: AGENT.id, form: 'pause', reason: 'Odd amounts.' }, { kind: 'person', id: 'bob' })
  await switches.set('finance', { covers: 'area', id: null, form: 'pause', reason: 'Quiet.' }, { kind: 'server', name: 'otto' })
  await after(1)
  expect(await stops()).toHaveLength(3)
  await put()
  expect((await stops()).sort()).toEqual(['pause agent refund-agent bob', 'pause area null server:otto'])
})

test('several programs that look at the same moment tell everything once and set one stop', async () => {
  await put({ until: '2027-03-10' })
  await put({ id: 'second-agent', until: '2027-03-01', connections: { ledgerly: 'ledgerly-of-agent' } })
  await sql`delete from troubles`
  await sql`update identities set told_until = null`
  await leave('ann')
  clock.at += DAY
  await Promise.all(Array.from({ length: 8 }, () => identities.round('finance')))
  const all = await t.store.inArea('finance', (tx) => listTroubles(tx))
  expect(all.map(({ code, times }) => `${code} ${times}`).sort()).toEqual(['identity.ends_soon 1', 'identity.sponsor_gone 1', 'identity.sponsor_gone 1'])
  expect(await stops()).toEqual(['pause agent second-agent server:identities'])
})
