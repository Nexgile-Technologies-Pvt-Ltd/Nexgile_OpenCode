/** What the list of findings gets from the packages, who hears of a new weakness, and the repair of what the answer shows (SCN-4). */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { KINDS, npmLock, packagesWorld, type PackagesWorld, weak } from './packages-world.ts'

setDefaultTimeout(60_000)
let p: PackagesWorld
const DAY = 86_400_000
const P = () => p.f.ctx.members.A
const db = () => p.f.w.t.admin
beforeAll(async () => {
  p = await packagesWorld('packages-news')
  await p.flag('cloud.start_outside', true)
}, 120_000)
afterAll(() => p?.close())
const mine = new Set<string>()
const know = (...all: Array<ReturnType<typeof weak>>) => {
  for (const { id } of all) mine.add(id)
  p.advisories.put(...all)
}
beforeEach(async () => {
  await db()`delete from jobs`
  await db()`delete from notifications`
  await db()`delete from security_batches where org_id = ${p.f.org}`
  await db()`delete from repositories where org_id = ${p.f.org}`
  await db()`delete from security_package_notices`
  await db()`delete from advisories`
  await db()`delete from advisory_reads`
  p.advisories.remove(...mine)
  mine.clear()
})
const findings = async () => JSON.parse(JSON.stringify(await db()`
  select r.full_name as repository, f.title, f.severity, f.state, f.is_open as "isOpen", f.dependency, f.advisories, f.confidence, s.source_kind as source from security_findings f join repositories r on r.id = f.repository_id join security_finding_places s on s.finding_id = f.id
  where f.org_id = ${p.f.org} order by r.full_name, f.title, s.source_kind`)) as Array<Record<string, any>>
const messages = async () => JSON.parse(JSON.stringify(await db()`select user_id as "userId", payload from notifications where type = 'security.packages.hit' order by created_at, user_id`)) as Array<{ userId: string; payload: Record<string, unknown> }>
/** What is told of each new finding, as of those of every scanner. */
const told = async () => (await db()`select payload from jobs where kind = 'security.tell' and org_id = ${p.f.org}`).map((row: { payload: unknown }) => row.payload) as Array<Record<string, unknown>>
const heads = () => [P().owner.userId, P().admin.userId].sort()

describe('what the list of findings gets', () => {
  test('at the first look everything comes in quietly; a push that brings more is told like every new finding', async () => {
    know(weak('GHSA-2222-2222-2222', 'a', '1.0.1'), weak('GHSA-2222-2222-2223', 'b', null, { level: 'CRITICAL' }))
    const one = await p.repository('acme/a', { 'package-lock.json': npmLock('a@1.0.0!', 'top@1.0.0!>b@2.0.0', 'b@2.0.0', 'fine@1.0.0!') })
    await p.later(0)
    expect(await findings()).toMatchObject([
      { title: 'a: A made-up weakness of a', severity: 'high', state: 'new', dependency: { ecosystem: 'npm', name: 'a', version: '1.0.0', fixedIn: '1.0.1' }, advisories: ['GHSA-2222-2222-2222'], confidence: 'sure', source: 'advisory' },
      { title: 'b: A made-up weakness of b', severity: 'critical', dependency: { ecosystem: 'npm', name: 'b', version: '2.0.0', fixedIn: null } },
    ])
    expect([await told(), await messages()]).toEqual([[], []])
    know(weak('GHSA-2222-2222-2224', 'fine', '1.5.0'))
    await p.push(one.id, { 'package-lock.json': npmLock('a@1.0.0!', 'c@1.0.0!') })
    await p.work()
    // `b` went with the push, and what the database says today is read tomorrow
    expect((await findings()).map((row) => [row.title.slice(0, 1), row.state])).toEqual([['a', 'new'], ['b', 'repaired']])
    p.f.w.clock.now += 60_000
    await p.push(one.id, { 'package-lock.json': npmLock('a@1.0.0!', 'top@1.0.0!>b@2.0.0', 'b@2.0.0') })
    await p.work()
    expect(await told()).toMatchObject([{ repositoryId: one.id, why: 'taken', by: null, count: 1, worst: 'critical' }])
    expect([(await findings()).map((row) => [row.title.slice(0, 1), row.state]), await messages()]).toEqual([[['a', 'new'], ['b', 'new']], []])
  })
  test('nothing of a marked version comes into the list', async () => {
    know(weak('GHSA-2222-2222-2222', 'a', '1.0.1'))
    const one = await p.repository('acme/a', { 'package-lock.json': npmLock('a@1.0.1!') })
    one.host.push('old', { 'package-lock.json': npmLock('a@1.0.0!') }, 'main')
    await p.ask(P().editor, 'POST', '/versions', { repositoryId: one.id, type: 'branch', name: 'old' })
    await p.later(0)
    expect([await findings(), (await p.question('GHSA-2222-2222-2222')).items.map((hit) => [hit.place.name, hit.finding])]).toEqual([[], [['old', null]]])
  })
  test('what somebody said stays when the weakness is read again, and a weakness that is taken back is closed', async () => {
    know(weak('GHSA-2222-2222-2222', 'a', '1.0.1'), weak('GHSA-2222-2222-2223', 'a', '2.0.0'))
    await p.repository('acme/a', { 'package-lock.json': npmLock('a@1.0.0!') })
    await p.later(0)
    const [row] = await db()`select id, version from security_findings where org_id = ${p.f.org} and advisories @> array['GHSA-2222-2222-2222']`
    expect((await p.app.call(P().editor, 'POST', `/api/v1/orgs/${p.f.org}/security/findings/state`, { findings: [{ id: row.id, version: row.version }], state: 'not_a_problem', reason: 'never called' })).status).toBe(200)
    know(weak('GHSA-2222-2222-2222', 'a', '1.0.2'))
    p.advisories.put({ ...weak('GHSA-2222-2222-2223', 'a', '2.0.0'), withdrawn: '2026-12-01T00:00:00Z' } as never)
    await p.later(DAY + 60_000)
    expect((await findings()).map((one) => [one.advisories[0], one.state])).toEqual([['GHSA-2222-2222-2222', 'not_a_problem'], ['GHSA-2222-2222-2223', 'repaired']])
    const answer = await p.question('a before 2')
    expect([answer.items[0]!.finding!.state, answer.repairable, answer.weaknesses.map((one) => one.id)]).toEqual(['not_a_problem', 0, ['GHSA-2222-2222-2222']])
  })
  test('the same package in two files of a repository', async () => {
    know(weak('GHSA-2222-2222-2222', 'a', '1.0.1'))
    const one = await p.repository('acme/a', { 'package-lock.json': npmLock('a@1.0.0!'), 'web/package-lock.json': npmLock('a@0.9.0!') })
    await p.later(0)
    expect((await findings()).filter((row) => row.isOpen).map((row) => row.dependency.version).sort()).toEqual(['0.9.0', '1.0.0'])
    await p.push(one.id, { 'web/package-lock.json': npmLock('a@1.0.1!') })
    await p.work()
    expect((await p.question('GHSA-2222-2222-2222')).items.map((hit) => [hit.versions, hit.files, hit.finding?.state])).toEqual([[['1.0.0'], ['package-lock.json'], 'new']])
  })
})

describe('a weakness became known', () => {
  test('it hits two of 40 repositories: whoever looks after the security hears of it once', async () => {
    for (let i = 0; i < 40; i++) await p.repository(`acme/r${i}`, { 'package-lock.json': npmLock(i % 20 === 7 ? 'bad@1.0.0!' : 'bad@2.0.0!') })
    await p.later(0)
    know(weak('GHSA-2222-2222-2225', 'bad', '1.5.0', { level: 'CRITICAL' }), weak('GHSA-2222-2222-2226', 'bad', '1.6.0', { level: 'LOW' }))
    await p.later(DAY + 60_000)
    expect((await findings()).map((row) => [row.repository, row.severity])).toEqual([['acme/r27', 'critical'], ['acme/r27', 'low'], ['acme/r7', 'critical'], ['acme/r7', 'low']])
    expect((await messages()).map((one) => one.userId).sort()).toEqual(heads())
    expect((await messages()).map((one) => one.payload)).toEqual(Array(2).fill({ weaknesses: 1, repositories: 2, worst: 'critical' }))
    expect(await told()).toEqual([])
    // not again, whatever happens later
    for (let i = 0; i < 3; i++) await p.later(DAY + 60_000)
    expect(await messages()).toHaveLength(2)
  })
  test('the repositories were looked at a minute ago: what became known since is told in the next minute, and one look at a time is enough', async () => {
    await p.repository('acme/a', { 'package-lock.json': npmLock('bad@1.0.0!') })
    await p.later(0)
    know(weak('GHSA-2222-2222-2225', 'bad', '1.5.0', { level: 'CRITICAL' }))
    await db()`update advisory_reads set next_read_at = 'epoch'`
    await p.later(60_000)
    expect((await messages()).map((one) => one.payload)).toEqual(Array(2).fill({ weaknesses: 1, repositories: 1, worst: 'critical' }))
    // a look that is not over is not asked for a second time
    know(weak('GHSA-2222-2222-2226', 'bad', '1.6.0', { level: 'CRITICAL' }))
    await db()`update advisory_reads set next_read_at = 'epoch'`
    p.f.w.clock.now += 60_000
    await p.work({ kinds: KINDS.filter((kind) => kind !== 'security.packages_look') })
    p.f.w.clock.now += 60_000
    await p.work({ kinds: KINDS.filter((kind) => kind !== 'security.packages_look') })
    expect(await db()`select status from jobs where kind = 'security.packages_look' and status <> 'done'`).toHaveLength(1)
    await p.later(0)
    expect(await messages()).toHaveLength(4)
  })
  test('each hears of those that they may open', async () => {
    const closed = await p.repository('acme/closed', { 'package-lock.json': npmLock('bad@1.0.0!') })
    const open = await p.repository('acme/open', { 'package-lock.json': npmLock('bad@1.0.0!') })
    await db()`update repositories set private = (id = ${closed.id}) where id in (${closed.id}, ${open.id})`
    await p.later(0)
    await db()`insert into org_git_settings (org_id, agent_reads_person_access, updated_by, updated_at) values (${p.f.org}, true, ${P().owner.userId}, now()) on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      know(weak('GHSA-2222-2222-2225', 'bad', '1.5.0'))
      await p.later(DAY + 60_000)
      expect((await messages()).map((one) => one.payload)).toEqual(Array(2).fill({ weaknesses: 1, repositories: 1, worst: 'high' }))
    } finally {
      await db()`update org_git_settings set agent_reads_person_access = false where org_id = ${p.f.org}`
    }
  })
  test('what the organisation does not want to hear of, and what hits nobody, is not told', async () => {
    await p.repository('acme/a', { 'package-lock.json': npmLock('bad@1.0.0!', 'mild@1.0.0!') })
    await p.later(0)
    know(weak('GHSA-2222-2222-2225', 'mild', '1.5.0', { level: 'LOW' }), weak('GHSA-2222-2222-2226', 'bad', '0.5.0', { level: 'CRITICAL' }))
    await p.later(DAY + 60_000)
    expect([(await findings()).length, await messages()]).toEqual([1, []])
  })
  test('a system that nobody used before brings no news: its weaknesses are old', async () => {
    const one = await p.repository('acme/a', { 'package-lock.json': npmLock('a@1.0.0!') })
    await p.later(0)
    p.advisories.put(weak('PYSEC-2024-1', 'old-one', null, { ecosystem: 'PyPI' }))
    mine.add('PYSEC-2024-1')
    await p.later(DAY + 60_000)
    await p.push(one.id, { 'requirements.txt': 'old-one==1.0\n' })
    await p.work()
    await p.later(60_000)
    expect([(await findings()).map((row) => row.dependency.ecosystem), await messages()]).toEqual([['pypi'], []])
  })
  test('the worker dies between the look and the message: it is told once all the same', async () => {
    for (let i = 0; i < 6; i++) await p.repository(`acme/r${i}`, { 'package-lock.json': npmLock('bad@1.0.0!') })
    await p.later(0)
    know(weak('GHSA-2222-2222-2225', 'bad', '1.5.0', { level: 'CRITICAL' }))
    p.f.w.clock.now += DAY + 60_000
    const stop = new AbortController()
    const { record } = p.env.findings.audit
    let looked = 0
    ;(p.env.findings.audit as { record: unknown }).record = (...args: Parameters<typeof record>) => (++looked === 4 ? Promise.reject(new Error('killed')) : record.apply(p.env.findings.audit, args))
    const failed = await p.work({ signal: stop.signal })
    ;(p.env.findings.audit as { record: unknown }).record = record
    await p.later(10 * 60_000)
    await p.later(31 * 60_000)
    expect((await findings()).filter((row) => row.isOpen)).toHaveLength(6)
    expect([(await messages()).map((one) => one.payload), failed.length <= 2]).toEqual([Array(2).fill({ weaknesses: 1, repositories: 6, worst: 'critical' }), true])
  })
  test('with the switch off nothing is looked at and nobody is told', async () => {
    await p.repository('acme/a', { 'package-lock.json': npmLock('bad@1.0.0!') })
    await p.later(0)
    know(weak('GHSA-2222-2222-2225', 'bad', '1.5.0'))
    await p.flag('cloud.findings', false)
    try {
      await p.later(DAY + 60_000)
      expect([await findings(), await messages(), (await p.ask(P().owner, 'GET', '')).status]).toEqual([[], [], 403])
    } finally {
      await p.flag('cloud.findings', true)
    }
  })
})

describe('repair', () => {
  const repair = (body: unknown, who = P().editor) => p.ask(who, 'POST', '/repair', body)
  const three = async () => {
    const all = await Promise.all(['acme/a', 'acme/b', 'acme/c'].map((name) => p.repository(name, { 'package-lock.json': npmLock('left-stream@2.4.0!') })))
    await p.repository('acme/fine', { 'package-lock.json': npmLock('left-stream@2.4.1!') })
    await p.later(0)
    return all
  }
  test('three repositories are given to a thread each, and the answer after the merge is empty', async () => {
    know(weak('GHSA-2222-2222-2222', 'left-stream', '2.4.1'))
    const all = await three()
    const q = 'left-stream before 2.4.1'
    expect((await p.question(q)).repairable).toBe(3)
    const started = await repair({ q })
    expect([started.status, started.body.pieces.length, started.body.pieces.map((piece: any) => piece.packages)]).toEqual([201, 3, Array(3).fill([{ name: 'left-stream', from: ['2.4.0'], to: '2.4.1' }])])
    const answer = await p.question(q)
    expect([answer.repairable, answer.affected, answer.items.map((hit) => hit.finding!.isGiven)]).toEqual([0, 3, [true, true, true]])
    for (const one of all) await p.push(one.id, { 'package-lock.json': npmLock('left-stream@2.4.1!') })
    await p.work()
    expect([(await p.question(q)).affected, (await findings()).map((row) => row.state)]).toEqual([0, Array(3).fill('repaired')])
  })
  test('a package that no database names is written down in the name of the person, and is gone with its version', async () => {
    const all = await three()
    const q = 'left-stream before 2.4.1'
    const started = await repair({ q, repositoryIds: [all[0]!.id, all[1]!.id], note: 'Somebody took over the package.' })
    expect([started.status, started.body.pieces.length]).toEqual([201, 2])
    expect((await findings()).map((row) => [row.repository, row.title, row.severity, row.state, row.source, row.dependency.fixedIn])).toEqual(['acme/a', 'acme/b'].map((name) => [name, 'left-stream: versions that are not to be used any more', 'high', 'new', 'person', '2.4.1']))
    expect((await p.question(q)).repairable).toBe(1)
    await p.push(all[0]!.id, { 'package-lock.json': npmLock('left-stream@2.4.1!') })
    await p.work()
    expect((await findings()).map((row) => row.state)).toEqual(['repaired', 'new'])
  })
  test('pressed twice at the same moment it is started once', async () => {
    await three()
    const all = await Promise.all([1, 2, 3, 4].map(() => repair({ q: 'left-stream before 2.4.1' })))
    expect([new Set(all.map(({ status }) => status)), new Set(all.map(({ body }) => body.id)).size]).toEqual([new Set([201]), 1])
    expect([(await db()`select count(*)::int as n from security_batches where org_id = ${p.f.org}`)[0].n, (await findings()).length]).toEqual([1, 3])
  })
  test('no version is known to be good: the thread is told that, and no version is invented', async () => {
    know(weak('GHSA-2222-2222-2222', 'left-stream', null))
    await three()
    const started = await repair({ q: 'GHSA-2222-2222-2222' })
    expect([started.status, started.body.pieces.map((piece: any) => piece.packages[0].to)]).toEqual([201, [null, null, null, null]])
  })
  test('what cannot be repaired is refused in words', async () => {
    await three()
    for (const [body, status] of [[{ q: 'left-stream' }, 409], [{ q: 'left-stream before 1' }, 409], [{ q: 'left-stream before' }, 400], [{}, 400], [{ q: '' }, 400], [{ q: 'left-stream before 3', repositoryIds: [] }, 400], [{ q: 'left-stream before 3', repositoryIds: ['x'] }, 400], [{ q: 'left-stream before 3', repositoryIds: [Bun.randomUUIDv7()] }, 409]] as const) {
      const answer = await repair(body)
      expect([body, answer.status]).toEqual([body, status])
    }
    expect((await repair({ q: 'left-stream before 3' }, P().viewer)).status).toBe(403)
    await p.flag('cloud.start_outside', false)
    try {
      expect([(await repair({ q: 'left-stream before 3' })).status, (await p.question('left-stream before 3')).mayRepair]).toEqual([403, false])
    } finally {
      await p.flag('cloud.start_outside', true)
    }
    expect(await findings()).toEqual([])
  })
})
