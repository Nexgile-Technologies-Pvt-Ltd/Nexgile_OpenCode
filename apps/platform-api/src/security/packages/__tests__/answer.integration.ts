/** The question itself (SCN-4): which repositories have a package in a version that is affected, through what, since when, and who looks after it. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { PackageAnswer } from '@nexgile/platform-client'
import { npmLock, packagesWorld, type PackagesWorld, weak } from './packages-world.ts'

setDefaultTimeout(60_000)
let p: PackagesWorld
const DAY = 86_400_000
const P = () => p.f.ctx.members.A
const db = () => p.f.w.t.admin
beforeAll(async () => {
  p = await packagesWorld('packages-answer')
  await p.flag('cloud.start_outside', true)
}, 120_000)
afterAll(() => p?.close())
/** Nothing is there but what the test makes. */
const fresh = async () => {
  await db()`delete from jobs`
  await db()`delete from repositories where org_id = ${p.f.org}`
  p.f.told.length = 0
}
const who = (answer: PackageAnswer) => answer.items.map((hit) => [hit.repository.fullName, hit.place.name, hit.isAffected, hit.versions.join(' ') || hit.asks.join(' ')])

describe('one repository after the other', () => {
  let shop: Awaited<ReturnType<PackagesWorld['repository']>>
  beforeAll(async () => {
    await fresh()
    p.changedAt.clear()
    shop = await p.repository('acme/shop', { 'package-lock.json': npmLock('left-stream@2.4.0!', 'chalk@5.0.0!', 'colour@1.0.0'), CODEOWNERS: '* @acme/shop-team\n' })
    await p.repository('acme/api', { 'package-lock.json': npmLock('event-pipe@1.0.0!>left-stream@2.3.9', 'left-stream@2.3.9') })
    await p.repository('acme/site', { 'package-lock.json': npmLock('left-stream@2.4.1!') })
    await p.repository('acme/none', { 'package-lock.json': npmLock('chalk@5.0.0!') })
    await p.later(0)
  })

  test('a range: which, in which versions, through what, since when and who looks after it', async () => {
    const answer = await p.question('left-stream before 2.4.1')
    expect(answer).toMatchObject({ asked: { kind: 'package', system: null, name: 'left-stream', everyVersion: false }, affected: 2, maybe: 0, of: 4, using: 3, systems: ['npm'], entries: 7, others: null, nextCursor: null, repairable: 2 })
    expect(answer.items.map(({ repository, versions, through, isDirect, owners, fixedIn, files, isSinceLeast }) => [repository.fullName, versions, through, isDirect, owners, fixedIn, files, isSinceLeast])).toEqual([
      ['acme/api', ['2.3.9'], ['event-pipe 1.0.0'], false, [], '2.4.1', ['package-lock.json'], true],
      ['acme/shop', ['2.4.0'], [], true, ['@acme/shop-team'], '2.4.1', ['package-lock.json'], true],
    ])
    expect(answer.seconds).toBeLessThan(1)
  })
  test('every way to write it gives the same answer', async () => {
    const one = who(await p.question('left-stream before 2.4.1'))
    for (const q of ['left-stream < 2.4.1', 'left-stream <2.4.1', 'npm:left-stream before 2.4.1', '  left-stream   BEFORE 2.4.1 ', 'Left-Stream before 2.4.1', 'left-stream up to 2.4.0']) expect([q, who(await p.question(q))]).toEqual([q, one])
  })
  test('without a range everything is shown, and nothing is offered to be repaired', async () => {
    const answer = await p.question('left-stream')
    expect([answer.asked, answer.affected, answer.repairable, answer.items.map((hit) => hit.fixedIn)]).toEqual([{ kind: 'package', system: null, name: 'left-stream', everyVersion: true }, 3, 0, [null, null, null]])
  })
  test('a range with an exception', async () => {
    expect(who(await p.question('left-stream before 2.4.2 except 2.4.0'))).toEqual([['acme/api', 'main', 'yes', '2.3.9'], ['acme/site', 'main', 'yes', '2.4.1']])
  })
  test('nothing of it, nothing that can be understood, and an unknown number', async () => {
    expect(await p.question('no-such-package before 9')).toMatchObject({ affected: 0, maybe: 0, using: 0, items: [], systems: [], asked: { kind: 'package', name: 'no-such-package' } })
    expect(await p.question('left-stream before')).toMatchObject({ asked: { kind: 'unclear', why: 'range' }, items: [], affected: 0 })
    expect(await p.question('GHSA-9999-9999-9999')).toMatchObject({ asked: { kind: 'weakness', id: 'GHSA-9999-9999-9999', isKnown: false }, items: [] })
  })
  test('a question that is no question is refused, and a page that does not exist is empty', async () => {
    for (const q of ['', '%20', 'x'.repeat(501)]) expect([q.length, (await p.ask(P().viewer, 'GET', `/answer?q=${q}`)).status]).toEqual([q.length, 400])
    expect((await p.ask(P().viewer, 'GET', '/answer?q=left-stream&limit=0')).status).toBe(400)
    expect((await p.ask(P().viewer, 'GET', '/answer?q=left-stream&limit=101')).status).toBe(400)
    for (const cursor of ['AA', 'AAAA', '%00', 'nonsense', Buffer.from('1\0zzz').toString('base64url')]) expect([cursor, (await p.ask(P().viewer, 'GET', `/answer?q=left-stream&cursor=${cursor}`)).status]).toEqual([cursor, 200])
    for (const q of ['left-stream%00', '%00', "a' or 1=1 --", '%F0%9F%98%80 before 1', '%5Cu0000', '%ED%A0%80']) expect([q, [200, 400].includes((await p.ask(P().viewer, 'GET', `/answer?q=${encodeURIComponent(decodeURIComponentSafe(q))}`)).status)]).toEqual([q, true])
    for (const [cursor, status] of [['AA', 400], ['nonsense', 200]] as const) expect([cursor, (await p.ask(P().viewer, 'GET', `/repositories?cursor=${cursor}`)).status]).toEqual([cursor, status])
    expect((await p.ask(P().viewer, 'GET', '/repositories?q=%00')).status).toBeLessThan(500)
  })
  test('since when: the push that brought it, and the day before which it was there already', async () => {
    p.f.w.clock.now += 3 * DAY
    await p.push(shop.id, { 'package-lock.json': npmLock('left-stream@2.4.0!', 'chalk@5.0.0!', 'new-one@1.0.0!') })
    const at = new Date(p.f.w.clock.now).toISOString()
    await p.later(0)
    const [old] = (await p.question('left-stream before 2.4.1')).items.filter((hit) => hit.repository.id === shop.id)
    const [added] = (await p.question('new-one')).items
    expect([old!.isSinceLeast, Date.parse(old!.since) < Date.parse(at), added!.isSinceLeast, added!.since]).toEqual([true, true, false, at])
  })
  test('one page after the other, in the same order, and none twice', async () => {
    const all = who(await p.question('left-stream'))
    const pages: unknown[] = []
    let cursor: string | null = null
    do {
      const page: PackageAnswer = await p.question('left-stream', P().viewer, `&limit=1${cursor ? `&cursor=${cursor}` : ''}`)
      expect([page.items.length, page.affected]).toEqual([1, 3])
      pages.push(...who(page))
      cursor = page.nextCursor
    } while (cursor)
    expect(pages).toEqual(all)
  })
})

describe('special packages', () => {
  beforeAll(fresh)
  test('the same name in two systems: both are shown, and the system can be named', async () => {
    await p.repository('acme/web', { 'package-lock.json': npmLock('requests@2.0.0!') })
    await p.repository('acme/job', { 'requirements.txt': 'requests==2.0.0\n' })
    await p.later(0)
    expect(await p.question('requests before 3')).toMatchObject({ systems: ['PyPI', 'npm'], affected: 2 })
    expect(who(await p.question('pypi:requests before 3'))).toEqual([['acme/job', 'main', 'yes', '2.0.0']])
    expect(who(await p.question('npm:requests before 3'))).toEqual([['acme/web', 'main', 'yes', '2.0.0']])
  })
  test('a package under another name, and one from a repository', async () => {
    const lock = JSON.parse(npmLock('plain@1.0.0!'))
    lock.packages[''].dependencies = { plain: '1.0.0', other: 'npm:real-name@^2.0.0', fork: 'github:acme/fork#abc' }
    lock.packages['node_modules/other'] = { name: 'real-name', version: '2.0.0' }
    lock.packages['node_modules/fork'] = { version: '1.5.0', resolved: 'git+ssh://git@github.com/acme/fork.git#0123456789012345678901234567890123456789' }
    await p.repository('acme/alias', { 'package-lock.json': JSON.stringify(lock) })
    await p.later(0)
    expect(who(await p.question('real-name before 3'))).toEqual([['acme/alias', 'main', 'yes', '2.0.0']])
    expect((await p.question('other before 3')).items).toEqual([])
    const fork = await p.question('fork before 2')
    expect([fork.affected, fork.maybe, fork.repairable, who(fork)]).toEqual([0, 1, 0, [['acme/alias', 'main', 'maybe', '1.5.0']]])
    expect((await p.question('fork before 1')).items).toEqual([])
  })
  test('only what is asked for is known: it may be affected, unless it cannot be', async () => {
    await p.repository('acme/loose', { 'requirements.txt': 'flask>=2.0\njinja2>=3,<4\n' })
    await p.later(0)
    expect((await p.question('flask before 2.3')).items.map((hit) => [hit.isAffected, hit.versions, hit.asks, hit.fixedIn])).toEqual([['maybe', [], ['>=2.0'], null]])
    expect((await p.question('jinja2 before 3')).items).toEqual([])
  })
  test('Maven: with the group, and without it', async () => {
    await p.repository('acme/java', { 'gradle.lockfile': '# This is a Gradle generated file\norg.made.up:log-core:2.14.1=runtimeClasspath\norg.other:log-core:2.17.1=runtimeClasspath\nempty=\n' })
    await p.later(0)
    expect((await p.question('log-core before 2.17.1')).items.map((hit) => [hit.name, hit.versions])).toEqual([['org.made.up:log-core', ['2.14.1']]])
    expect((await p.question('org.made.up:log-core before 2.17.1 except 2.12.4')).affected).toBe(1)
    expect((await p.question('org.made.up:log-core before 2.17.1 except 2.14.1')).affected).toBe(0)
    expect((await p.question('log-core')).items.map((hit) => hit.name)).toEqual(['org.made.up:log-core', 'org.other:log-core'])
  })
  test('small and large letters: a name that is written just so is taken, and else the one that is there', async () => {
    await p.repository('acme/old', { 'package-lock.json': npmLock('JSONStream@1.3.5!') })
    await p.later(0)
    expect(who(await p.question('jsonstream before 2'))).toEqual([['acme/old', 'main', 'yes', '1.3.5']])
    await p.repository('acme/old-2', { 'package-lock.json': npmLock('jsonstream@1.0.0!') })
    await p.later(0)
    expect(who(await p.question('jsonstream before 2'))).toEqual([['acme/old-2', 'main', 'yes', '1.0.0']])
    expect(who(await p.question('JSONStream before 2'))).toEqual([['acme/old', 'main', 'yes', '1.3.5']])
  })
})

describe('a version that is marked', () => {
  let one: Awaited<ReturnType<PackagesWorld['repository']>>
  const mark = (name: string, type = 'branch', by = P().editor) => p.ask(by, 'POST', '/versions', { repositoryId: one.id, type, name })
  beforeAll(async () => {
    await fresh()
    one = await p.repository('acme/product', { 'package-lock.json': npmLock('left-stream@2.5.0!') })
    one.host.push('release-1', { 'package-lock.json': npmLock('left-stream@2.0.0!') }, 'main')
    await p.later(0)
  })
  test('is read at once, and the answer says which version has it', async () => {
    expect((await p.question('left-stream before 2.4.1')).items).toEqual([])
    const marked = await mark('release-1')
    expect([marked.status, marked.body.places.map((place: { kind: string; name: string; isReading: boolean }) => [place.kind, place.name, place.isReading])]).toEqual([201, [['main', 'main', false], ['marked', 'release-1', true]]])
    await p.later(0)
    const answer = await p.question('left-stream before 2.4.1')
    expect([who(answer), answer.affected, answer.of, answer.repairable, answer.items[0]!.finding]).toEqual([[['acme/product', 'release-1', 'yes', '2.0.0']], 1, 1, 0, null])
    // and after each push
    await p.push(one.id, { 'package-lock.json': npmLock('left-stream@2.4.1!') }, 'release-1')
    await p.later(0)
    expect((await p.question('left-stream before 2.4.1')).items).toEqual([])
  })
  test('twice is once, the default branch is read anyway, and a repository of somebody else is not there', async () => {
    expect([(await mark('release-1')).body.places.length, (await mark('main')).body.places.length]).toEqual([2, 2])
    expect((await p.ask(P().editor, 'POST', '/versions', { repositoryId: Bun.randomUUIDv7(), type: 'branch', name: 'x' })).status).toBe(404)
    for (const body of [{}, { repositoryId: one.id, type: 'branch', name: '  ' }, { repositoryId: one.id, type: 'fork', name: 'x' }, { repositoryId: one.id, type: 'branch', name: 'x'.repeat(256) }, { repositoryId: one.id, type: 'branch', name: 'x', more: 1 }]) expect((await p.ask(P().editor, 'POST', '/versions', body)).status).toBe(400)
    expect((await mark('release-1', 'branch', P().viewer)).status).toBe(403)
  })
  test('one that the host does not know says so', async () => {
    const { body } = await mark('no-such-branch')
    await p.later(0)
    const place = (await p.repositories()).items[0]!.places.find(({ name }) => name === 'no-such-branch')!
    expect([place.problem, place.isReading, place.packages]).toEqual(['not_found', false, 0])
    expect((await p.repositories('?unread=true')).total).toBe(1)
    const gone = await p.ask(P().editor, 'DELETE', `/versions/${place.id}`)
    expect([gone.status, (await p.ask(P().editor, 'DELETE', `/versions/${place.id}`)).status, (await p.repositories('?unread=true')).total, body.places.length]).toEqual([204, 404, 0, 3])
    const rows = await db()`select action from audit_events where org_id = ${p.f.org} and target_id = ${one.id} and action like 'security.version%' order by occurred_at, id`
    expect(rows.map((row: { action: string }) => row.action)).toEqual(['security.version_marked', 'security.version_marked', 'security.version_unmarked'])
  })
  test('the default branch is not taken out, and at most 20 are marked, also when many press at once', async () => {
    const main = (await p.repositories()).items[0]!.places.find(({ kind }) => kind === 'main')!
    expect((await p.ask(P().editor, 'DELETE', `/versions/${main.id}`)).status).toBe(404)
    const all = await Promise.all(Array.from({ length: 24 }, (_, i) => mark(`v${i}`, 'tag')))
    expect(Object.fromEntries([...Map.groupBy(all, ({ status }) => status)].map(([status, same]) => [status, same.length]))).toEqual({ 201: 19, 422: 5 })
    expect(all.find(({ status }) => status === 422)!.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'marked_versions', max: 20 } })
    expect((await p.repositories()).items[0]!.places).toHaveLength(21)
  })
})

describe('only what somebody may open', () => {
  const only = (value: boolean) => db()`
    insert into org_git_settings (org_id, agent_reads_person_access, updated_by, updated_at) values (${p.f.org}, ${value}, ${P().owner.userId}, now()) on conflict (org_id) do update set agent_reads_person_access = ${value}`
  let shut: Awaited<ReturnType<PackagesWorld['repository']>>
  let free: Awaited<ReturnType<PackagesWorld['repository']>>
  beforeAll(async () => {
    await fresh()
    shut = await p.repository('acme/very-secret', { 'package-lock.json': npmLock('left-stream@2.0.0!', 'own-secret-package@1.0.0!'), 'web/yarn.lock': '<<<<<<< ours\na\n=======\nb\n>>>>>>> theirs\n' })
    free = await p.repository('acme/free', { 'package-lock.json': npmLock('left-stream@2.0.0!') })
    await db()`update repositories set private = false where id = ${free.id}`
    await p.later(0)
    await only(true)
  })
  afterAll(async () => {
    await only(false)
  })

  test('a repository that is closed to them is in no answer, number, list or file; how many there are is said to an administrator', async () => {
    for (const [person, others] of [[P().viewer, null], [P().editor, null], [P().admin, 1], [P().owner, 1]] as const) {
      const answer = await p.question('left-stream before 2.4.1', person)
      expect([who(answer), answer.affected, answer.of, answer.using, answer.entries, answer.others, answer.repairable]).toEqual([[['acme/free', 'main', 'yes', '2.0.0']], 1, 1, 1, 1, others, 1])
      expect(await p.question('own-secret-package', person)).toMatchObject({ items: [], using: 0, systems: [], affected: 0, others })
      const overview = await p.overview(person)
      expect([overview.repositories, overview.entries, overview.unread, overview.hasOthers, overview.problem]).toEqual([1, 1, { files: 0, repositories: 0, named: [] }, others !== null, 'not_linked'])
      const said = JSON.stringify([answer, overview, await p.repositories('', person), (await p.ask(person, 'GET', '/repositories?q=secret')).body])
      expect([said.includes('very-secret'), said.includes(shut.id)]).toEqual([false, false])
    }
  })
  test('nor by its address', async () => {
    const [place] = await db()`select id from security_package_places where repository_id = ${shut.id}`
    for (const answer of [
      p.ask(P().owner, 'GET', `/versions/${place.id}/file`), p.ask(P().owner, 'POST', `/versions/${place.id}/reading`), p.ask(P().owner, 'DELETE', `/versions/${place.id}`), p.ask(P().owner, 'POST', '/versions', { repositoryId: shut.id, type: 'branch', name: 'x' }),
    ]) expect((await answer).status).toBe(404)
  })
})

describe('the first page', () => {
  beforeAll(fresh)
  test('an organisation without repositories, and one whose repositories wait', async () => {
    const empty = { repositories: 0, read: 0, waiting: 0, entries: 0, unread: { files: 0, repositories: 0, named: [] }, weaknesses: { isOn: true, readAt: null, problem: null }, news: [], problem: null, hasOthers: false, mayMark: true, mayRepair: true }
    expect(await p.overview()).toEqual(empty)
    expect(await p.overview(P().viewer)).toEqual({ ...empty, mayMark: false, mayRepair: false })
    expect(await p.repositories()).toEqual({ items: [], nextCursor: null, total: 0 })
    await p.repository('acme/b', { 'package-lock.json': npmLock('a@1.0.0!') })
    expect(await p.overview()).toMatchObject({ repositories: 1, read: 0, waiting: 1 })
    expect((await p.question('a')).of).toBe(0)
    await p.later(0)
    expect(await p.overview()).toMatchObject({ repositories: 1, read: 1, waiting: 0, entries: 1 })
  })
  test('what became known since yesterday: with the repositories that it hits, and without', async () => {
    p.f.w.clock.now += 2 * DAY
    await p.repository('acme/c', { 'package-lock.json': npmLock('a@1.0.0!', 'quiet@5.0.0!') })
    await p.later(0)
    expect((await p.overview()).news).toEqual([])
    p.advisories.put(weak('GHSA-cccc-cccc-ccc2', 'a', '1.0.1'), weak('GHSA-cccc-cccc-ccc3', 'quiet', '4.0.0', { level: 'MODERATE' }), weak('GHSA-cccc-cccc-ccc4', 'nobody-has-it', '9.0.0', { level: 'CRITICAL' }))
    await p.later(DAY + 60_000)
    const known = new Date(p.f.w.clock.now).toISOString()
    expect((await p.overview(P().owner)).news).toEqual([
      { id: 'GHSA-cccc-cccc-ccc2', system: 'npm', name: 'a', severity: 'high', isMalicious: false, summary: 'A made-up weakness of a', knownSince: known, repositories: 2, toldAt: known },
      { id: 'GHSA-cccc-cccc-ccc3', system: 'npm', name: 'quiet', severity: 'medium', isMalicious: false, summary: 'A made-up weakness of quiet', knownSince: known, repositories: 0, toldAt: null },
    ])
    // When the owners were told is said to those who are told
    expect((await p.overview(P().viewer)).news.map((one) => one.toldAt)).toEqual([null, null])
    const answer = await p.question('GHSA-cccc-cccc-ccc2')
    expect([answer.asked, answer.affected, answer.weaknesses, answer.items.map((hit) => [hit.fixedIn, hit.finding?.state])]).toEqual([
      { kind: 'weakness', id: 'GHSA-cccc-cccc-ccc2', isKnown: true }, 2, [{ id: 'GHSA-cccc-cccc-ccc2', ids: ['GHSA-cccc-cccc-ccc2'], url: 'https://osv.dev/vulnerability/GHSA-cccc-cccc-ccc2', severity: 'high', isMalicious: false, summary: 'A made-up weakness of a', publishedAt: '2026-11-20T08:00:00.000Z', packages: [{ system: 'npm', name: 'a' }] }],
      [['1.0.1', 'new'], ['1.0.1', 'new']],
    ])
    expect((await p.question('ghsa-CCCC-cccc-ccc2')).affected).toBe(2)
    await p.later(DAY + 60_000)
    expect((await p.overview()).news).toEqual([])
  })
  test('the same weakness under two names is one, whichever somebody types', async () => {
    p.advisories.put(weak('GHSA-ffff-ffff-fff2', 'a', '1.0.1', { aliases: ['CVE-2026-99001'] }), weak('MAL-2026-777', 'a', '1.0.5', { aliases: ['CVE-2026-99001'] }))
    await p.later(DAY + 60_000)
    for (const id of ['CVE-2026-99001', 'GHSA-ffff-ffff-fff2', 'MAL-2026-777']) expect((await p.question(id)).weaknesses).toMatchObject([{ id: 'GHSA-ffff-ffff-fff2', ids: ['GHSA-ffff-ffff-fff2', 'CVE-2026-99001', 'MAL-2026-777'], isMalicious: true }])
    expect((await p.question('CVE-2026-99001')).items.map((hit) => hit.fixedIn)).toEqual(['1.0.5', '1.0.5'])
  })
})

function decodeURIComponentSafe(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}
