/** The open database of weaknesses, read once a day (SCN-4): only what changed, never half of it, and with nobody's package named. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readAdvisories } from '../advisories.ts'
import { npmLock, packagesWorld, type PackagesWorld, weak } from './packages-world.ts'

setDefaultTimeout(60_000)
let p: PackagesWorld
const DAY = 86_400_000
beforeAll(async () => {
  p = await packagesWorld('packages-osv')
}, 120_000)
afterAll(() => p?.close())
const db = () => p.f.w.t.admin
beforeEach(async () => {
  await db()`delete from jobs`
  await db()`delete from advisories`
  await db()`delete from advisory_reads`
  await db()`delete from repositories where org_id = ${p.f.org}`
  p.advisories.state = 'ok'
  p.advisories.asked.length = 0
  p.f.told.length = 0
})
const reads = async () => ((await db()`select * from advisory_reads`) as Array<Record<string, any>>).sort((a, b) => (a.ecosystem < b.ecosystem ? -1 : 1))
const ids = async () => (await db()`select id from advisories where ecosystem = 'npm' order by id`).map(({ id }: { id: string }) => id)
const paths = () => p.advisories.asked.map(({ path }) => path)

test('only the systems that somebody uses are read, as whole files, and nothing says which packages', async () => {
  await p.repository('acme/a', { 'package-lock.json': npmLock('very-own-name@1.0.0!'), 'api/requirements.txt': 'other-own-name==1.0\n' })
  await p.later(0)
  expect(paths().sort()).toEqual(['/PyPI/all.zip', '/npm/all.zip'])
  const said = JSON.stringify(p.advisories.asked)
  expect(['very-own-name', 'other-own-name', 'acme', p.f.org].filter((word) => said.includes(word))).toEqual([])
  expect((await reads()).map((row) => [row.ecosystem, row.entries, row.problem, row.reading_until])).toEqual([['PyPI', 1, null, null], ['npm', 1, null, null]])
})
test('once a day, and only what changed is read again', async () => {
  p.advisories.put(weak('GHSA-aaaa-aaaa-aaaa', 'a', '2.0.0'), weak('GHSA-aaaa-aaaa-aaab', 'b', null))
  await p.repository('acme/a', { 'package-lock.json': npmLock('a@1.0.0!') })
  await p.later(0)
  expect(paths()).toEqual(['/npm/all.zip'])
  const [first] = await reads()
  await p.later(DAY - 60_000)
  expect(paths()).toHaveLength(1)
  // the same file: not loaded, and the page knows that it is fresh
  await p.later(120_000)
  expect([paths().length, p.advisories.asked[1]!.headers['if-none-match'], (await reads())[0]!.changed_at.getTime(), (await reads())[0]!.read_at.getTime()]).toEqual([2, first!.etag, first!.changed_at.getTime(), p.f.w.clock.now])
  const before = new Map((await db()`select id, xmin::text as at from advisories`).map((row: { id: string; at: string }) => [row.id, row.at]))
  p.advisories.put(weak('GHSA-aaaa-aaaa-aaaa', 'a', '3.0.0'))
  p.advisories.remove('GHSA-aaaa-aaaa-aaab')
  await p.later(DAY + 60_000)
  const after = new Map((await db()`select id, xmin::text as at from advisories`).map((row: { id: string; at: string }) => [row.id, row.at]))
  expect([await ids(), [...after].filter(([id, at]) => before.get(id) !== at).map(([id]) => id)]).toEqual([['GHSA-2222-cccc-6666', 'GHSA-aaaa-aaaa-aaaa'], ['GHSA-aaaa-aaaa-aaaa']])
  expect((await db()`select weak from advisory_ranges where advisory_id = 'GHSA-aaaa-aaaa-aaaa'`)[0].weak).toEqual({ versions: [], ranges: [[{ introduced: '0' }, { fixed: '3.0.0' }]] })
  p.advisories.remove('GHSA-aaaa-aaaa-aaaa')
})
const MANY = Array.from({ length: 40 }, (_, i) => `PYSEC-2026-${i + 1}`)
describe('a file that is not what it should be changes nothing, and says so until it is', () => {
  for (const [state, problem] of [['away', 'away'], ['broken', 'broken'], ['half', 'away'], ['emptied', 'smaller']] as const) {
    test(state, async () => {
      p.advisories.put(...MANY.map((id) => weak(id, 'a', '2.0.0')))
      await p.repository('acme/a', { 'package-lock.json': npmLock('a@1.0.0!') })
      await p.later(0)
      const known = await ids()
      expect(known).toHaveLength(41)
      const [good] = await reads()
      p.advisories.put(weak('GHSA-bbbb-bbbb-bbbc', 'a', '2.0.0'))
      p.advisories.state = state
      await p.later(DAY + 60_000)
      const [bad] = await reads()
      expect([await ids(), bad!.problem, bad!.read_at.getTime(), bad!.etag]).toEqual([known, problem, good!.read_at.getTime(), good!.etag])
      expect((await p.overview()).weaknesses).toEqual({ isOn: true, readAt: good!.read_at.toISOString(), problem })
      expect((await p.question('a before 2')).affected).toBe(1)
      // an hour later it is asked again; the problem keeps the moment at which it began
      await p.later(61 * 60_000)
      expect([(await reads())[0]!.problem, (await reads())[0]!.problem_at.getTime()]).toEqual([problem, bad!.problem_at.getTime()])
      p.advisories.state = 'ok'
      await p.later(61 * 60_000)
      expect([(await ids()).length, (await p.overview()).weaknesses]).toEqual([42, { isOn: true, readAt: new Date(p.f.w.clock.now).toISOString(), problem: null }])
      p.advisories.remove(...MANY, 'GHSA-bbbb-bbbb-bbbc')
    })
  }
})
test('entries that nobody can read: a few are passed over, and where it is most of them nothing changes', async () => {
  const odd = Array.from({ length: 5 }, (_, i) => Object.assign(weak(`GHSA-zzzz-zzzz-zzz${i + 2}`, 'a', '2.0.0'), { toJSON: () => 'no entry' }))
  await p.repository('acme/a', { 'package-lock.json': npmLock('a@1.0.0!') })
  await p.later(0)
  const known = await ids()
  p.advisories.put(weak('GHSA-bbbb-bbbb-bbbc', 'a', '2.0.0'), ...odd)
  await p.later(DAY + 60_000)
  expect([await ids(), (await reads())[0]!.problem]).toEqual([known, 'broken'])
  p.advisories.remove(...odd.slice(3).map(({ id }) => id))
  await p.later(61 * 60_000)
  expect([await ids(), (await reads())[0]!.problem]).toEqual([[...known, 'GHSA-bbbb-bbbb-bbbc'].sort(), null])
  p.advisories.remove('GHSA-bbbb-bbbb-bbbc', ...odd.map(({ id }) => id))
})
test('a reading that was broken off in the middle is done again, and two at the same moment are one', async () => {
  await p.repository('acme/a', { 'package-lock.json': npmLock('a@1.0.0!') })
  await p.later(0)
  for (let i = 0; i < 1_200; i++) p.advisories.put(weak(`MAL-2026-${i + 1}`, `bad-${i}`, null))
  const stop = new AbortController()
  let writes = 0
  const env = { ...p.env, db: new Proxy(p.env.db, { get: (of, key) => (key === 'system' ? (task: string, work: never, options: { name: string }) => (options.name === 'security.advisories_write' && ++writes === 2 ? stop.abort(new Error('killed')) : undefined, of.system(task as never, work, options)) : Reflect.get(of, key)) }) }
  await expect(readAdvisories(env, 'npm', stop.signal)).rejects.toThrow('killed')
  const [half] = await reads()
  const n = (await ids()).length
  expect([half!.etag, half!.reading_until, n > 1 && n < 1_201]).toEqual([null, null, true])
  const both = await Promise.all([readAdvisories(p.env, 'npm'), readAdvisories(p.env, 'npm')])
  expect(both.map((one) => (typeof one === 'object' ? 'waits' : one)).sort()).toEqual(['changed', 'waits'])
  expect((await ids()).length).toBe(1_201)
  p.advisories.remove(...Array.from({ length: 1_200 }, (_, i) => `MAL-2026-${i + 1}`))
})
test('without an address nothing is read, and the page says that', async () => {
  const env = { ...p.env, advisoriesUrl: null }
  expect(await readAdvisories(env, 'npm')).toBe('none')
})
