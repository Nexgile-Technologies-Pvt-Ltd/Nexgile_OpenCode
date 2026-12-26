/** The last day of an access key comes (#1680): the operators read it before, and a program does not stand still without a word. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { addAccessKey, type AreaTx, listTroubles, noteTrouble, revokeAccessKey, touchAccessKey } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { tellKeyEnds } from '../index.ts'

const DAY = 86_400_000
const START = Date.parse('2027-03-01T09:00:00Z')

let t: TestStore
let sql: SQL
let area: string
let count = 0
const clock = { at: START, now: () => new Date(clock.at) }
const inArea = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea(area, work)
const round = () => tellKeyEnds({ store: t.store, clock }, area)
const after = async (days: number) => {
  clock.at += days * DAY
  await round()
}
const onDay = (days: number) => new Date(START + days * DAY)

type NewKey = Partial<Parameters<typeof addAccessKey>[1]> & { ends?: number; used?: number | null }
/** `ends` and `used`: so many days after the start of the test. It was made a year before its end. */
async function key(id: string, { ends = 30, used = 0, ...more }: NewKey = {}): Promise<void> {
  const endsAt = onDay(ends)
  await inArea((tx) => addAccessKey(tx, { id: `${area}-${id}`, name: id, hash: `${area}/${id}`, start: 'nxr_abc123', role: 'operator', by: 'olivia', at: new Date(endsAt.getTime() - 365 * DAY), endsAt, ...more }))
  if (used !== null) await use(id, used)
}
const use = (id: string, days: number) => t.store.asAdministrator((tx) => touchAccessKey(tx, area, `${area}-${id}`, onDay(days)))
const told = async () => (await inArea((tx) => listTroubles(tx, { limit: 100 }))).map(({ about, message, times }) => ({ key: about.key!.slice(area.length + 1), state: about.state, message, times })).sort((a, b) => (a.key < b.key ? -1 : 1))
const names = async () => (await told()).map(({ key: name, state }) => `${name} ${state}`)

beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 1 })
  await sql`insert into people (id, issuer, subject, email, name, created_at) values ('olivia', 'https://id.example.com', 'olivia', 'olivia@acme.test', 'Olivia Owner', now())`
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  clock.at = START
  area = `area-${++count}`
  await sql`insert into areas (id, name, time_zone, settings, created_at) values (${area}, ${area}, 'Europe/Berlin', '{}', now())`
})

describe('14 days before', () => {
  test('the operators read which key it is, of whom, when it was used last, what stops, and what to do; once, whatever comes with it meanwhile', async () => {
    await key('Build server', { ends: 30, used: 15 })
    await after(15)
    expect(await told()).toEqual([])
    await after(1)
    const [one] = await told()
    expect(one).toEqual({
      key: 'Build server', state: 'ends', times: 1,
      message: 'The access key "Build server" (nxr_abc123…) of a program with the role operator, made by Olivia Owner, ends on 2027-03-31 at 11:00 (Europe/Berlin). It was in use on 2027-03-16. From then on each call with it is refused. An administrator makes a new one on the page "People and keys" and gives it to whoever uses this one. Then take this one back there.',
    })
    const [entry] = await inArea((tx) => listTroubles(tx))
    expect(await inArea((tx) => noteTrouble(tx, entry!.id, { by: 'olivia', at: clock.now(), times: 1 }))).toBe(true)
    for (let days = 17; days < 30; days++) {
      await use('Build server', days)
      await after(1)
    }
    expect(await told()).toEqual([])
    expect(await inArea((tx) => listTroubles(tx, { withNoted: true }))).toMatchObject([{ times: 1, message: one!.message }])
  })

  test('the key of a worker and the one of an agent of another kit say what stands still', async () => {
    await key('prices', { role: 'worker', worker: { connection: 'prices', functions: ['computeTax'] }, ends: 10 })
    await key('clerk', { role: 'agent', agent: { package: 'refund', agent: 'refund-clerk', workflow: 'refunds' }, ends: 10, by: 'somebody-gone' })
    await round()
    const [clerk, prices] = (await told()).map(({ message }) => message)
    expect(clerk).toContain('of the agent "refund-clerk" of the package "refund", which was built with another kit, made by somebody-gone, ends on 2027-03-11')
    expect(clerk).toContain('From then on each call with it is refused, and the cases of the agent stay where they are.')
    expect(prices).toContain('of an action worker for "prices", made by Olivia Owner, ends on 2027-03-11')
    expect(prices).toContain('From then on each call with it is refused, and the calls of its functions wait for another worker.')
  })

  test('two keys with the same name are two, and one that is taken back is gone from the list', async () => {
    await key('first', { name: 'Build server', start: 'nxr_first1' })
    await key('second', { name: 'Build server', start: 'nxr_second' })
    await after(20)
    expect((await told()).map(({ key: id, message }) => [id, message.slice(0, 41)])).toEqual([['first', 'The access key "Build server" (nxr_first1'], ['second', 'The access key "Build server" (nxr_second']])
    await inArea((tx) => revokeAccessKey(tx, `${area}-first`, { by: 'olivia', at: clock.now() }))
    await round()
    expect(await names()).toEqual(['second ends'])
  })

  test('no news: a key that nothing came with, or not for a long time, one that was made for a few days, and one of another area', async () => {
    await key('never', { ends: 10, used: null })
    await key('long ago', { ends: 10, used: -100 })
    await key('each quarter', { ends: 10, used: -99 })
    await key('for a try', { ends: 10, at: onDay(-4) })
    await key('for a month', { ends: 10, at: onDay(-4.01) })
    const here = area
    area = `area-${++count}`
    await sql`insert into areas (id, name, time_zone, settings, created_at) values (${area}, ${area}, 'Asia/Tokyo', '{}', now())`
    await key('of others', { ends: 10 })
    await round()
    expect(await names()).toEqual(['of others ends'])
    expect((await told())[0]!.message).toContain('ends on 2027-03-11 at 18:00 (Asia/Tokyo)')
    area = here
    expect(await told()).toEqual([])
    await round()
    expect(await names()).toEqual(['each quarter ends', 'for a month ends'])
  })

  test('many keys, and several programs at the same moment: each is said once', async () => {
    await Promise.all(Array.from({ length: 40 }, (_, index) => key(`key ${String(index).padStart(2, '0')}`, { ends: 5 })))
    await Promise.all(Array.from({ length: 6 }, round))
    const all = await told()
    expect([all.length, new Set(all.map(({ times }) => times))]).toEqual([40, new Set([1])])
  })
})

describe('when it is over', () => {
  test('a key that was in use until then is told once more, and is gone after 14 days', async () => {
    await key('Build server', { ends: 30 })
    await after(20)
    expect(await names()).toEqual(['Build server ends'])
    await use('Build server', 29.5)
    await after(9.99)
    expect(await names()).toEqual(['Build server ends'])
    await after(0.01)
    expect(await told()).toEqual([{
      key: 'Build server', state: 'ended', times: 1,
      message: 'The access key "Build server" (nxr_abc123…) of a program with the role operator, made by Olivia Owner, ended on 2027-03-31 at 11:00 (Europe/Berlin). It was in use on 2027-03-30. Since then each call with it is refused. An administrator makes a new one on the page "People and keys" and gives it to whoever used this one.',
    }])
    await after(13.99)
    expect(await names()).toEqual(['Build server ended'])
    await after(0.01)
    expect(await told()).toEqual([])
  })

  test('one whose program got another key in time is no news any more', async () => {
    await key('changed in time', { ends: 30, used: 22.9 })
    await key('used to the end', { ends: 30, used: 23 })
    await after(29)
    expect(await names()).toEqual(['changed in time ends', 'used to the end ends'])
    await after(1)
    expect(await names()).toEqual(['used to the end ended'])
  })

  test('one that was made for a few days too, when it was used', async () => {
    await key('for a try', { ends: 3, at: onDay(0), used: 2 })
    await key('not used', { ends: 3, at: onDay(0), used: null })
    await after(2)
    expect(await told()).toEqual([])
    await after(1)
    expect(await names()).toEqual(['for a try ended'])
  })
})
