/** Copies of the platform that are killed at any place while they read a repository, compare it or read the weaknesses, and a database that is away (SCN-4). */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { readAdvisories } from '../advisories.ts'
import type { PackagesEnv } from '../env.ts'
import { lookAt } from '../look.ts'
import { readPlace } from '../read.ts'
import { npmLock, packagesWorld, type PackagesWorld, weak } from './packages-world.ts'

setDefaultTimeout(120_000)
let p: PackagesWorld
let deaths = 0
const DAY = 86_400_000
const db = () => p.f.w.t.admin
beforeAll(async () => {
  p = await packagesWorld('packages-killed')
}, 120_000)
afterAll(() => p?.close())
beforeEach(() => {
  deaths = 0
})

/**
 * A copy whose word is not heard any more after so many transactions, before or after the last one is kept. The `turn`s go through every place up to `most`
 * one after the other, so a run of this file dies at the same places as the one before.
 */
function killed(turn: number, most: number): PackagesEnv {
  let left = 1 + ((turn * 7) % most)
  const isKept = Math.floor(turn / most) % 2 === turn % 2
  const dying = (run: (...args: never[]) => Promise<unknown>) => async (...args: never[]) => {
    if (left-- <= 0) throw new Error('killed')
    const answer = await run(...args)
    if (left === 0 && isKept) throw new Error('killed')
    return answer
  }
  const gone = { ...p.env.db, withOrg: dying(p.env.db.withOrg.bind(p.env.db) as never), system: dying(p.env.db.system.bind(p.env.db) as never) } as unknown as PackagesEnv['db']
  return { ...p.env, db: gone, findings: { ...p.env.findings, db: gone } as PackagesEnv['findings'] }
}
const packages = async () => (await db()`select f.path, k.name || '@' || k.version as package from security_packages k join security_package_files f on f.id = k.file_id where k.org_id = ${p.f.org} order by 1, 2`).map((row: { path: string; package: string }) => `${row.path} ${row.package}`)

test('30 pushes, each reading killed twice: what stands in the files is what the answer knows, and each weakness once', async () => {
  p.advisories.put(weak('GHSA-2222-2222-2222', 'weak', '2.0.0'))
  const one = await p.repository('acme/a', { 'package-lock.json': npmLock('weak@1.0.0!') })
  await p.later(0)
  const [place] = await db()`select id from security_package_places where repository_id = ${one.id}`
  for (let round = 0; round < 30; round++) {
    p.f.w.clock.now += 60_000
    const isWeak = round % 2 === 1
    const files: Record<string, string | null> = {
      'package-lock.json': npmLock(`weak@${isWeak ? '1.0.0' : '2.0.0'}!`, `round@${round}.0.0!`), 'web/package-lock.json': npmLock(`web@${round}.0.0!`), 'api/package-lock.json': round % 3 === 0 ? null : npmLock(`api@${round}.0.0!`),
    }
    if (round === 0) delete files['api/package-lock.json']
    await p.push(one.id, files)
    for (let kill = 0; kill < 2; kill++) {
      await readPlace(killed(round * 2 + kill, 7), p.f.org, place.id).catch(() => void deaths++)
      await lookAt(killed(kill, 1), p.f.org, place.id).catch(() => void deaths++)
      p.f.w.clock.now += 20 * 60_000
    }
    await p.later(0)
    const api = round % 3 === 0 ? [] : [`api/package-lock.json api@${round}.0.0`]
    expect([round, await packages()]).toEqual([round, [...api, `package-lock.json round@${round}.0.0`, `package-lock.json weak@${isWeak ? '1.0.0' : '2.0.0'}`, `web/package-lock.json web@${round}.0.0`]])
    expect([round, (await db()`select state from security_findings where org_id = ${p.f.org}`).map((row: { state: string }) => row.state)]).toEqual([round, [isWeak ? 'new' : 'repaired']])
  }
  expect(deaths).toBeGreaterThan(20)
})

test('30 days, each reading of the weaknesses killed twice: every change of each day is there, and compared', async () => {
  const [org] = [p.f.org]
  await db()`delete from repositories where org_id = ${org}`
  await p.repository('acme/b', { 'package-lock.json': npmLock('daily@1.0.0!') })
  await p.later(0)
  const ids: string[] = []
  for (let day = 0; day < 30; day++) {
    p.f.w.clock.now += DAY + 60_000
    const id = `PYSEC-2026-${100 + day}`
    ids.push(id)
    // 600 entries take two statements; one of them hits
    p.advisories.put(weak(id, 'daily', '2.0.0'), ...Array.from({ length: 30 }, (_, i) => weak(`MAL-2026-${i + 1}`, `bad-${i}`, `${day + 1}.0.0`)))
    for (let kill = 0; kill < 2; kill++) {
      await readAdvisories(killed(day * 2 + kill, 5), 'npm').catch(() => void deaths++)
      p.f.w.clock.now += 30 * 60_000
    }
    await p.later(61 * 60_000)
    const [read] = await db()`select problem, coalesce(reading_until > ${new Date(p.f.w.clock.now)}, false) as held from advisory_reads where ecosystem = 'npm'`
    expect([day, read]).toEqual([day, { problem: null, held: false }])
    expect([day, (await p.question('daily before 2')).weaknesses.length, (await db()`select count(*)::int as n from security_findings where org_id = ${org}`)[0].n]).toEqual([day, Math.min(20, day + 1), day + 1])
    expect([day, (await db()`select weak from advisory_ranges where advisory_id = 'MAL-2026-7'`)[0].weak.ranges[0][1]]).toEqual([day, { fixed: `${day + 1}.0.0` }])
  }
  expect(deaths).toBeGreaterThan(20)
  p.advisories.remove(...ids, ...Array.from({ length: 30 }, (_, i) => `MAL-2026-${i + 1}`))
})

test('the database is away for half a minute: nothing is lost, and nobody is told that something broke', async () => {
  const one = await p.repository('acme/c', { 'package-lock.json': npmLock('there@1.0.0!') })
  await p.later(0)
  const away = async () => {
    throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
  }
  await p.push(one.id, { 'package-lock.json': npmLock('there@2.0.0!') })
  const [place] = await db()`select id from security_package_places where repository_id = ${one.id}`
  const env = { ...p.env, db: { ...p.env.db, withOrg: away, system: away } as never }
  for (const work of [() => readPlace(env, p.f.org, place.id), () => lookAt(env, p.f.org, place.id), () => readAdvisories(env, 'npm')]) await expect(work()).rejects.toThrow('ECONNREFUSED')
  await p.later(30_000)
  expect((await p.question('there')).items.map((hit) => hit.versions)).toEqual([['2.0.0']])
})
