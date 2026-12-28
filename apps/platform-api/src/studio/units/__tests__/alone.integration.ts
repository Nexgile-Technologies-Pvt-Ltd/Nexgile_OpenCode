/**
 * ORG-3 on PostgreSQL: the last administrator of a unit goes, may do less, or gives it up, and those who look after what is above it hear so once.
 * Run by `bun run test:platform studio/units` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { registerStudioUnitLeavers } from '../alone.ts'
import { unitsWorld, type UnitsWorld } from './units-world.ts'

setDefaultTimeout(120_000)

let s: UnitsWorld
let isOn = true
let forget = () => {}
let [olivia, adam, victor, erik, fiona, amir] = [] as Person[]
beforeAll(async () => {
  s = await unitsWorld('units-alone')
  ;({ owner: olivia, admin: adam, viewer: victor } = s.c.members.A)
  ;[erik, fiona, amir] = [await s.member('erik', 'editor'), await s.member('fiona', 'editor'), await s.member('amir', 'editor')]
  forget = registerStudioUnitLeavers({ notifier: s.w.deps.notifier, enabled: () => isOn })
})
afterAll(async () => { forget(); await s?.close() })
beforeEach(async () => {
  s.w.clock.now += 61_000
  isOn = true
  await s.clear()
  await s.w.t.admin`delete from notifications`
  for (const who of [erik, fiona, amir]) {
    await s.w.t.admin`delete from memberships where org_id = ${s.A} and user_id = ${who.userId}`
    await addMember(s.w, s.A, who, 'editor')
  }
})

const told = async () => {
  const names = new Map([[olivia, 'olivia'], [adam, 'adam'], [victor, 'victor'], [erik, 'erik'], [fiona, 'fiona'], [amir, 'amir']].map(([who, name]) => [(who as Person).userId, name as string]))
  const rows = (await s.w.t.admin`select user_id::text as who, payload->>'name' as unit, payload->>'personName' as person, payload->>'unitId' as id from notifications where type = 'studio.unit.no_administrator'`) as Array<{ who: string; unit: string; person: string | null; id: string }>
  return rows.map(({ who, unit }) => [unit, names.get(who)]).sort()
}
const leave = async (who: Person, by = olivia) => expect((await s.w.call(by, 'DELETE', `/api/v1/orgs/${s.A}/members/${who.userId}`)).status).toBe(204)

describe('the last administrator of a unit leaves', () => {
  test('those of the unit above are asked, each once, and nobody else', async () => {
    const europe = await s.unit('Europe', null, [[erik, 'manage'], [amir, 'people'], [victor, 'manage']])
    const finance = await s.unit('Finance', europe, [[fiona, 'manage']])
    await s.unit('Spain', finance)
    await leave(fiona)
    // Victor may only look in the organisation, so his place does not make him an administrator
    expect(await told()).toEqual([['Finance', 'amir'], ['Finance', 'erik']])
    const [row] = (await s.w.t.admin`select payload from notifications where type = 'studio.unit.no_administrator' limit 1`) as Array<{ payload: unknown }>
    expect(row!.payload).toEqual({ unitId: finance, name: 'Finance', personName: expect.any(String) })
    // whoever is asked opens the unit, and can say who does it now
    expect((await s.look(finance, amir)).unit.runs).toBe('people')
  })

  test('the next unit above that has somebody, and at the top the Owners and Admins', async () => {
    const europe = await s.unit('Europe', null, [[erik, 'manage']])
    const finance = await s.unit('Finance', europe)
    const spain = await s.unit('Spain', finance, [[fiona, 'people']])
    expect(spain).toBeString()
    await leave(fiona, fiona)
    expect(await told()).toEqual([['Spain', 'erik']])
    await leave(erik, adam)
    expect(await told()).toEqual([['Europe', 'adam'], ['Europe', 'olivia'], ['Spain', 'erik']])
  })

  test('one person, several units: each is said, to whoever is above it', async () => {
    const europe = await s.unit('Europe', null, [[erik, 'manage']])
    await s.unit('Finance', europe, [[fiona, 'manage']])
    await s.unit('Asia', null, [[fiona, 'manage']])
    await leave(fiona)
    expect(await told()).toEqual([['Asia', 'adam'], ['Asia', 'olivia'], ['Finance', 'erik']])
  })

  test('while somebody else looks after it, by themselves or through a group, nobody is asked', async () => {
    const [europe, asia] = [await s.unit('Europe', null, [[erik, 'manage'], [fiona, 'people']]), await s.unit('Asia', null, [[fiona, 'manage']])]
    await s.ok(olivia, 'POST', `/units/${asia}/people`, { kind: 'group', id: await s.group('Asia leads', [amir]), may: 'manage' })
    expect(europe).toBeString()
    await leave(fiona)
    expect(await told()).toEqual([])
    // the group has nobody after Amir
    await leave(amir)
    expect(await told()).toEqual([['Asia', 'adam'], ['Asia', 'olivia']])
  })

  test('who only works in a unit is no administrator of it, and a unit that had none before is not said again', async () => {
    const europe = await s.unit('Europe', null, [[fiona, 'release']])
    await s.unit('Finance', europe, [[fiona, 'change']])
    await leave(fiona)
    expect(await told()).toEqual([])
  })

  test('with the switch off no notice leads to a page that is not there', async () => {
    await s.unit('Europe', null, [[fiona, 'manage']])
    isOn = false
    await leave(fiona)
    expect(await told()).toEqual([])
  })
})

describe('without leaving', () => {
  const role = async (who: Person, to: string) => expect((await s.w.call(olivia, 'PATCH', `/api/v1/orgs/${s.A}/members/${who.userId}`, { role: to })).status).toBeLessThan(300)

  test('a role that only lets them look: they look after nothing any more', async () => {
    await s.unit('Europe', null, [[fiona, 'manage']])
    await role(fiona, 'admin')
    expect(await told()).toEqual([])
    await role(fiona, 'viewer')
    expect(await told()).toEqual([['Europe', 'adam'], ['Europe', 'olivia']])
  })

  test('somebody gives up their own place: the one above is asked, and not whoever takes it from another', async () => {
    const europe = await s.unit('Europe', null, [[erik, 'manage']])
    const finance = await s.unit('Finance', europe)
    const own = await s.give(finance, fiona, 'manage')
    await s.ok(fiona, 'PATCH', `/units/${finance}/people/${own}`, { may: 'change', was: 'manage' })
    expect(await told()).toEqual([['Finance', 'erik']])
    await s.w.t.admin`delete from notifications`
    // Erik knows what he does himself
    const amirs = await s.give(finance, amir, 'manage')
    expect((await s.call(erik, 'DELETE', `/units/${finance}/people/${amirs}`)).status).toBe(204)
    expect(await told()).toEqual([])
  })
})
