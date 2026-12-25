/** What the program deletes by itself, once a day. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { addStudioCounts, addTrouble, listTroubles, listUntoldDays, noteTrouble, rolesInAreas, setGroupRoles } from '@nexgile/agent-runtime/store'
import { ManualClock, until } from '@nexgile/agent-runtime/testing'
import { cleaning } from '../cleaning.ts'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const clock = new ManualClock('2027-01-04T08:00:00.000Z')
let t: TestInstallation
let program: Program
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start({ clock, parts: (base) => [cleaning(base)] })
})
afterAll(() => t.drop())

const cleaned = () => t.lines.filter((line) => line.event === 'cleaned')
/** So many days later, day by day. */
async function pass(days: number): Promise<void> {
  // the part that asks the sign-in service wakes up often; this one once a day
  for (let day = 0; day < days; day++) {
    const before = cleaned().length
    await clock.jump(new Date(clock.now().getTime() + DAY))
    await until('it has cleaned', () => cleaned().length > before)
  }
}

test('sessions 30 days after their end, roles of groups after 90 days without the person, problems 90 days after somebody took note, numbers for Studio after 400 days', async () => {
  const { store } = program.runtime
  await until('it has cleaned at the start', () => cleaned().length === 1)
  const at = clock.now()
  const gone = await addPerson(program, 'gone', { finance: ['auditor'] })
  const here = await addPerson(program, 'here', {}, { endsAt: new Date(at.getTime() + 200 * DAY) })
  await store.asAdministrator(async (tx) => {
    for (const { id } of [gone, here]) await setGroupRoles(tx, id, [{ area: 'finance', role: 'approver' }], at)
  })
  const [noted, open] = await store.inArea('finance', async (tx) => {
    const one = await addTrouble(tx, { code: 'model.gone', about: { model: 'a' }, message: 'x', at })
    const two = await addTrouble(tx, { code: 'model.gone', about: { model: 'b' }, message: 'x', at })
    await noteTrouble(tx, one.id, { by: here.id, at, times: 1 })
    return [one.id, two.id]
  })
  await store.inArea('finance', (tx) => addStudioCounts(tx, [370, 0].map((days) => ({ at: new Date(at.getTime() - days * DAY), package: 'refunds', started: 1, ended: null, costUsd: '0' }))))
  const studioDays = () => store.asAdministrator(async (tx) => (await listUntoldDays(tx, 10)).map(({ day }) => day))
  const sessions = async () => (await t.owner`select person_id from sign_ins order by 1`).map((row: { person_id: string }) => row.person_id)
  const roles = (id: string) => store.asAdministrator(async (tx) => (await rolesInAreas(tx, id)).map(({ role }) => role).sort())
  const troubles = () => store.inArea('finance', async (tx) => (await listTroubles(tx, { withNoted: true })).map(({ id }) => id).sort())

  await pass(30)
  expect(await sessions()).toEqual([gone.id, here.id].sort())
  expect(await studioDays()).toEqual(['2025-12-30', '2027-01-04'])
  await pass(2)
  expect(await sessions()).toEqual([here.id])
  expect(await studioDays()).toEqual(['2027-01-04'])
  await pass(57)
  expect((await call(program, here, 'GET', '/api/v1/me')).status).toBe(200)
  expect(await roles(gone.id)).toEqual(['approver', 'auditor'])
  expect(await troubles()).toEqual([noted, open].sort())
  await pass(3)
  // what somebody was given by hand is only taken by hand
  expect(await roles(gone.id)).toEqual(['auditor'])
  expect(await roles(here.id)).toEqual(['approver'])
  expect(await troubles()).toEqual([open])
}, 30_000)

test('a database that is away for a moment: it tries again after an hour', async () => {
  await t.owner`alter table troubles rename to troubles_away`
  await clock.jump(new Date(clock.now().getTime() + DAY))
  await until('it has failed', () => t.lines.some((line) => line.event === 'cleaning_failed'))
  await t.owner`alter table troubles_away rename to troubles`
  const before = cleaned().length
  await clock.jump(new Date(clock.now().getTime() + HOUR))
  await until('it has cleaned', () => cleaned().length > before)
})
