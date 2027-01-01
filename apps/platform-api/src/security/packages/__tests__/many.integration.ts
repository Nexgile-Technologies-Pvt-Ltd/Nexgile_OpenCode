/** 300 repositories with 400,000 packages (SCN-4): every answer comes from the database, in less than a second. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { npmLock, packagesWorld, type PackagesWorld, weak } from './packages-world.ts'

setDefaultTimeout(180_000)
const REPOSITORIES = 300
const EACH = 1_334
let p: PackagesWorld
const db = () => p.f.w.t.admin
beforeAll(async () => {
  p = await packagesWorld('packages-many')
  // one is read as they all are, and the others are copies of its rows with other names
  const first = await p.repository('acme/r0', { 'package-lock.json': npmLock('left-stream@2.4.0!', 'chalk@5.0.0!') })
  await p.later(0)
  const org = p.f.org
  const [{ installation_id: installation }] = await db()`select installation_id from repositories where id = ${first.id}`
  await db()`insert into repositories select (r).* from (select jsonb_populate_record(r, jsonb_build_object('id', gen_random_uuid(), 'provider_repository_id', 'many-' || n, 'external_id', 'many-' || n, 'name', 'r' || n, 'full_name', 'acme/r' || n)) as r
    from repositories r, generate_series(1, ${REPOSITORIES - 1}) n where r.id = ${first.id}) x`.catch((error: Error) => {
    throw new Error(`${error.message} (${installation})`)
  })
  await db()`insert into security_package_places (org_id, id, repository_id, kind, ref_type, ref_name, commit_sha, read_at, first_read_at, next_read_at, reader, listing, advisories_at, created_at)
    select p.org_id, gen_random_uuid(), r.id, 'main', 'branch', 'main', p.commit_sha, p.read_at, p.first_read_at, p.next_read_at, p.reader, '[]', p.advisories_at, p.created_at from security_package_places p, repositories r where p.repository_id = ${first.id} and r.org_id = ${org} and r.id <> ${first.id}`
  await db()`insert into security_package_files select (f).* from (select jsonb_populate_record(f, jsonb_build_object('id', gen_random_uuid(), 'place_id', p.id, 'packages', ${EACH}::int)) as f from security_package_files f, security_package_places p where f.org_id = ${org} and p.org_id = ${org} and p.repository_id <> ${first.id}) x`
  // each package stands in many repositories, in versions that differ; only the first hundred are affected by what is asked
  await db()`insert into security_packages (org_id, file_id, ecosystem, name, name_key, version, is_direct, is_dev, is_git, through, since_at, is_since_least)
    select f.org_id, f.id, 'npm', 'package-' || i, 'package-' || i, (i % 7) || '.' || (f.n % 40) || '.0', i % 20 = 0, i % 3 = 0, false, case when i % 20 = 0 then null else array['package-' || (i - i % 20)] end, now(), true
    from (select *, row_number() over (order by id) as n from security_package_files where org_id = ${org} and place_id not in (select id from security_package_places where repository_id = ${first.id})) f, generate_series(0, ${EACH - 1}) i`
  await db()`analyze security_packages, security_package_files, security_package_places, repositories`
}, 180_000)
afterAll(() => p?.close())

const slowest = async (times: number, work: () => Promise<unknown>): Promise<number> => {
  const all: number[] = []
  for (let i = 0; i < times; i++) {
    const from = performance.now()
    await work()
    all.push(performance.now() - from)
  }
  all.sort((a, b) => a - b)
  return Math.round(all[Math.ceil(times * 0.95) - 1]!)
}

/** How often a Git server was asked for anything, over all repositories. */
const askedHosts = () => [...p.hosts.values()].reduce((sum, { calls }) => sum + [...calls.values()].reduce((a, b) => a + b, 0), 0)

test('a question over all of them', async () => {
  const answer = await p.question('package-40 before 5.10.0')
  expect(answer.of).toBe(REPOSITORIES)
  expect(answer.entries).toBeGreaterThan(398_000)
  // version 5.<n % 40>.0: ten of forty
  expect([answer.using, answer.affected, answer.items.length, answer.nextCursor !== null]).toEqual([299, 79, 79, false])
  const before = askedHosts()
  expect(before).toBeGreaterThan(0)
  const took = {
    range: await slowest(40, () => p.question('package-40 before 5.10.0')), nothing: await slowest(40, () => p.question('no-such before 1')), every: await slowest(20, () => p.question('package-41')), overview: await slowest(20, () => p.overview()),
    repositories: await slowest(20, () => p.repositories('?limit=50')),
  }
  console.info(`300 repositories, ${answer.entries} packages; p95 in ms: ${JSON.stringify(took)}`)
  for (const [what, ms] of Object.entries(took)) expect([what, ms < 1_000]).toEqual([what, true])
  // and nobody outside was asked
  expect(askedHosts()).toBe(before)
})
test('a weakness that hits every one of them: the list, the message and the repair', async () => {
  p.advisories.put(weak('GHSA-2222-2222-2222', 'package-41', null), weak('GHSA-2222-2222-2223', 'package-43', '1.0.0'))
  const from = performance.now()
  await p.later(86_400_000 + 60_000)
  console.info(`looked at all of them in ${Math.round(performance.now() - from)} ms`)
  const answer = await p.question('GHSA-2222-2222-2222')
  expect([answer.affected, answer.items.length, answer.nextCursor !== null]).toEqual([299, 100, true])
  expect(await slowest(20, () => p.question('GHSA-2222-2222-2222'))).toBeLessThan(1_000)
  expect((await p.overview()).news.map((one) => [one.id, one.repositories])).toEqual([['GHSA-2222-2222-2222', 299], ['GHSA-2222-2222-2223', 0]])
  expect((await db()`select distinct payload from notifications where type = 'security.packages.hit'`).map((row: { payload: unknown }) => row.payload)).toEqual([{ weaknesses: 1, repositories: 299, worst: 'high' }])
  const repaired = await (async () => {
    await p.flag('cloud.start_outside', true)
    const at = performance.now()
    const answer = await p.ask(p.f.ctx.members.A.editor, 'POST', '/repair', { q: 'GHSA-2222-2222-2222' })
    return [answer.status, answer.body.pieces?.length, performance.now() - at < 5_000]
  })()
  expect(repaired).toEqual([201, 299, true])
})
