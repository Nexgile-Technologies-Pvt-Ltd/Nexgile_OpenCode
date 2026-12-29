/** OBS-5: the email of each Monday about all Runtimes: who gets it, when, once, and with which numbers. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { tellOfAllRuntimes, WEEKLY_FROM_HOUR } from '../weekly.ts'
import { allWorld, DAY, type AllWorld } from './all-world.ts'

setDefaultTimeout(120_000)
const TYPE = 'studio.all_runtimes.weekly'
let s: AllWorld
let isOn = true
let [monday, now] = [0, 0]
/** So many days before that Monday. */
const day = (ago = 0): string => new Date(monday - ago * DAY).toISOString().slice(0, 10)

beforeAll(async () => {
  s = await allWorld('obs5mail')
}, 120_000)
beforeEach(async () => {
  isOn = true
  await s.clear()
  await s.w.t.admin`delete from email_outbox where template = ${TYPE}`
  await s.w.t.admin`delete from notification_preferences where type = ${TYPE}`
  // the last Monday before today, at the hour from which the emails go: the clock of the world stays, because sign-ins end
  const today = new Date(s.w.clock.now)
  monday = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - ((today.getUTCDay() + 6) % 7 || 7), WEEKLY_FROM_HOUR)
  now = monday
})
afterAll(async () => {
  await s?.w.deps.studioLink.close()
  await s?.close()
}, 60_000)

const send = () => tellOfAllRuntimes({ db: s.w.t.db, now: () => now, notifier: s.w.deps.notifier, logger: { warn: (message: string) => { throw new Error(message) } } as never, places: s.w.deps.packagePlaces, enabled: () => isOn })
const want = (who: Person, orgId: string | null = s.A, enabled = true) => s.w.call(who, 'PUT', '/api/v1/me/notification-preferences', { items: [{ orgId, type: TYPE, channel: 'email', enabled }] }).then(({ status }) => expect(status).toBe(200))
interface Mail { userId: string; orgId: string; data: Record<string, any> }
const mails = async (): Promise<Mail[]> => {
  const rows = (await s.w.t.admin`select user_id as "userId", org_id as "orgId", data from email_outbox where template = ${TYPE} order by created_at, id`) as Array<{ userId: string; orgId: string; data: any }>
  return rows.map((row) => ({ ...row, data: row.data.data ?? row.data }))
}

test('nobody gets it who did not ask for it; who did gets it once on a Monday, with the seven days until Sunday beside those before', async () => {
  const { owner, viewer } = s.c.members.A
  const [north, south] = [await s.connect('North', [{ id: 'finance' }]), await s.connect('South', [{ id: 'finance' }])]
  await north.numbers({ day: day(1), started: 10, failed: 2, costUsd: '4' }, { day: day(9), started: 5, costUsd: '1.5' }, { day: day(), started: 900, costUsd: '900' })
  await south.now([{ id: 'finance' }], ['cost'])
  await south.numbers({ day: day(7), started: 30, failed: 1, keptBack: ['cost'] })
  expect(await send()).toEqual({ sent: 0, failed: 0 })
  await want(viewer)
  await want(owner, null)
  await want(s.c.members.B.owner, s.B)
  expect(await send()).toEqual({ sent: 2, failed: 0 })
  expect(await send()).toEqual({ sent: 0, failed: 0 })
  const all = await mails()
  expect(all.map(({ userId, orgId }) => [userId, orgId]).sort()).toEqual([[owner.userId, s.A], [viewer.userId, s.A]].sort())
  expect(all[0]!.data).toMatchObject({ from: day(7), to: day(1), runtimes: 2, notReached: 0, runs: 40, runsBefore: 5, failed: 3, costUsd: '4', costBefore: '1.5', without: 1, nobody: 0, behind: 0 })
  // the worker comes each hour, and the next one goes in a week
  now += 5 * 3_600_000
  expect(await send()).toEqual({ sent: 0, failed: 0 })
  now += 7 * DAY
  expect((await send()).sent).toBe(2)
})

test('not before the hour, and on no other day', async () => {
  await want(s.c.members.A.viewer)
  await s.connect('North', [{ id: 'finance' }])
  now = monday - 1
  expect((await send()).sent).toBe(0)
  for (let later = 1; later < 7; later++) {
    now = monday + later * DAY
    expect([later, (await send()).sent]).toEqual([later, 0])
  }
  now = monday + 7 * DAY
  expect((await send()).sent).toBe(1)
})

test('what somebody said for this organisation holds before what they said for all; a switch that is off sends nothing', async () => {
  const { owner, viewer } = s.c.members.A
  await s.connect('North', [{ id: 'finance' }])
  await want(owner, null)
  await want(owner, s.A, false)
  await want(viewer)
  isOn = false
  expect((await send()).sent).toBe(0)
  isOn = true
  expect((await send()).sent).toBe(1)
  expect((await mails()).map(({ userId }) => userId)).toEqual([viewer.userId])
})

test('somebody of a unit gets the sums of what they see, and nothing when they see no Runtime', async () => {
  const [insider, outsider] = [await s.member('insider', 'viewer'), await s.member('outsider', 'viewer')]
  const unitId = await s.unit('Finance', null, [[insider, 'look']])
  const program = await s.connect('Finance only', [{ id: 'finance' }], unitId)
  await program.numbers({ day: day(1), started: 7 })
  for (const who of [insider, outsider]) await want(who)
  expect((await send()).sent).toBe(1)
  expect((await mails()).map(({ userId, data }) => [userId, data.runs])).toEqual([[insider.userId, 7]])
})

test('an organisation where no Runtime ever said a word sends nothing; two workers at the same time send one', async () => {
  const { viewer } = s.c.members.A
  await want(viewer)
  await s.ok(s.c.members.A.admin, 'POST', '/runtimes', { name: 'Not yet' })
  expect((await send()).sent).toBe(0)
  await s.connect('North', [{ id: 'finance' }])
  await Promise.all([send(), send(), send()])
  expect(await mails()).toHaveLength(1)
})
