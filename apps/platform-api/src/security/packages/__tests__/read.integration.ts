/** What is read of a repository after a push, and what when something is in the way (SCN-4). */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { GitHubError, GitHubNotFoundError, GitHubRateLimitError } from '../../../modules/git/github/client.ts'
import { readPlace } from '../read.ts'
import { npmLock, packagesWorld, type PackagesWorld } from './packages-world.ts'

setDefaultTimeout(60_000)
let p: PackagesWorld
beforeAll(async () => {
  p = await packagesWorld('packages-read')
}, 120_000)
afterAll(() => p?.close())
const DAY = 86_400_000
const rows = async (repositoryId: string) =>
  (await p.f.w.t.admin`select f.path, k.name, k.version, k.asks, k.is_direct, k.through, k.since_at, k.is_since_least from security_packages k join security_package_files f on f.id = k.file_id join security_package_places a on a.id = f.place_id where a.repository_id = ${repositoryId} order by f.path, k.name, k.version`) as Array<Record<string, any>>
const brief = async (id: string) => (await rows(id)).map((row) => `${row.path} ${row.name}@${row.version || row.asks}`)

describe('a repository', () => {
  test('is read without anybody asking, after each push again, and only what changed', async () => {
    const shop = await p.repository('acme/shop', { 'package-lock.json': npmLock('left-stream@2.4.0!', 'deep@1.0.0'), 'README.md': 'hello', 'api/requirements.txt': 'flask==3.0.0\nrequests>=2\n' })
    p.changedAt.set(`${shop.id}:package-lock.json`, new Date('2026-06-01T10:00:00Z'))
    expect(await p.work()).toEqual([])
    expect(await brief(shop.id)).toEqual(['api/requirements.txt flask@3.0.0', 'api/requirements.txt requests@>=2', 'package-lock.json deep@1.0.0', 'package-lock.json left-stream@2.4.0'])
    // it was there at the first reading, and the file is as old as that
    expect((await rows(shop.id)).filter((row) => row.path === 'package-lock.json').map((row) => [row.since_at.toISOString(), row.is_since_least])).toEqual([['2026-06-01T10:00:00.000Z', true], ['2026-06-01T10:00:00.000Z', true]])
    const reads = shop.host.blobReads.length
    p.f.after(DAY / 2)
    expect(await p.push(shop.id, { 'package-lock.json': npmLock('left-stream@2.4.1!', 'deep@1.0.0') })).toHaveLength(1)
    expect(await p.work()).toEqual([])
    expect(await brief(shop.id)).toEqual(['api/requirements.txt flask@3.0.0', 'api/requirements.txt requests@>=2', 'package-lock.json deep@1.0.0', 'package-lock.json left-stream@2.4.1'])
    const [, , deep, left] = await rows(shop.id)
    expect([deep!.since_at.toISOString(), deep!.is_since_least, left!.since_at.getTime(), left!.is_since_least]).toEqual(['2026-06-01T10:00:00.000Z', true, p.f.w.clock.now, false])
    expect(shop.host.blobReads.length - reads).toBe(1)
  })
  test('a push to another branch, a push without a change and a redelivered one read nothing again', async () => {
    const one = await p.repository('acme/quiet', { 'go.sum': 'example.test/a v1.0.0 h1:x=\n', 'go.mod': 'module m\nrequire example.test/a v1.0.0\n' })
    expect(await p.work()).toEqual([])
    const reads = one.host.blobReads.length
    expect(await p.push(one.id, { 'go.mod': 'module m\n' }, 'try')).toEqual([])
    expect(await p.push(one.id, { 'README.md': 'x' })).toHaveLength(1)
    expect(await p.work()).toEqual([])
    expect(one.host.blobReads.length).toBe(reads)
  })
  test('word of a push is lost: the next day finds it', async () => {
    const one = await p.repository('acme/lost', { 'package-lock.json': npmLock('a@1.0.0!') })
    expect(await p.work()).toEqual([])
    one.host.push('main', { 'package-lock.json': npmLock('a@2.0.0!') })
    await p.later(DAY - 60_000)
    expect(await brief(one.id)).toEqual(['package-lock.json a@1.0.0'])
    await p.later(120_000)
    expect(await brief(one.id)).toEqual(['package-lock.json a@2.0.0'])
  })
  test('a file that moves keeps the day on which its packages came; one that goes takes them along', async () => {
    const one = await p.repository('acme/moves', { 'package-lock.json': npmLock('a@1.0.0!') })
    p.changedAt.set(`${one.id}:package-lock.json`, new Date('2026-05-05T00:00:00Z'))
    expect(await p.work()).toEqual([])
    p.f.after(DAY / 4)
    await p.push(one.id, { 'package-lock.json': null, 'web/package-lock.json': npmLock('a@1.0.0!', 'b@1.0.0!') })
    expect(await p.work()).toEqual([])
    expect((await rows(one.id)).map((row) => [row.path, row.name, row.since_at.toISOString().slice(0, 10), row.is_since_least])).toEqual([['web/package-lock.json', 'a', '2026-05-05', true], ['web/package-lock.json', 'b', new Date(p.f.w.clock.now).toISOString().slice(0, 10), false]])
    await p.push(one.id, { 'web/package-lock.json': null })
    expect(await p.work()).toEqual([])
    expect(await brief(one.id)).toEqual([])
  })
  test('40 lock files of one repository', async () => {
    const files = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`apps/app-${i}/package-lock.json`, npmLock(`own-${i}@1.${i}.0!`, 'shared@1.0.0')]))
    const one = await p.repository('acme/mono', files)
    expect(await p.work()).toEqual([])
    expect(await rows(one.id)).toHaveLength(80)
  })
  test('a file that cannot be read says so, and keeps nothing that may be old', async () => {
    const one = await p.repository('acme/broken', { 'package-lock.json': npmLock('a@1.0.0!'), 'web/yarn.lock': '<<<<<<< HEAD\na@^1:\n  version "1.0.0"\n=======\na@^1:\n  version "1.0.1"\n>>>>>>> theirs\n', 'old/bun.lockb': new Uint8Array([1, 2, 3]), 'b/poetry.lock': 'not [[ toml' })
    expect(await p.work()).toEqual([])
    const shown = (await p.repositories('?q=acme/broken')).items[0]!.places[0]!
    expect([shown.packages, shown.files, shown.unread]).toEqual([1, 4, [{ path: 'b/poetry.lock', problem: 'not_readable' }, { path: 'old/bun.lockb', problem: 'binary' }, { path: 'web/yarn.lock', problem: 'conflict' }]])
    await p.push(one.id, { 'package-lock.json': '{ "broken": ' })
    expect(await p.work()).toEqual([])
    expect(await brief(one.id)).toEqual([])
    expect((await p.repositories('?q=acme/broken')).items[0]!.places[0]!.unread).toHaveLength(4)
    // repaired: it is there again
    await p.push(one.id, { 'package-lock.json': npmLock('a@1.0.1!'), 'web/yarn.lock': null, 'old/bun.lockb': null, 'b/poetry.lock': null })
    expect(await p.work()).toEqual([])
    expect([await brief(one.id), (await p.repositories('?q=acme/broken')).items[0]!.places[0]!.unread]).toEqual([['package-lock.json a@1.0.1'], []])
  })
  test('who looks after a file, and a new word on it without a new lock file', async () => {
    const one = await p.repository('acme/owned', { 'package-lock.json': npmLock('owned-pkg@1.0.0!'), 'web/package-lock.json': npmLock('owned-pkg@1.0.0!'), '.github/CODEOWNERS': '* @acme/platform\n/web/ @acme/web @kim\n' })
    expect(await p.work()).toEqual([])
    const ownersOf = async () => (await p.question('owned-pkg')).items[0]!.owners
    expect(await ownersOf()).toEqual(['@acme/platform', '@acme/web', '@kim'])
    // the file that was read first is not the one that is named first
    await p.push(one.id, { 'package-lock.json': npmLock('owned-pkg@1.0.1!') })
    expect(await p.work()).toEqual([])
    expect(await ownersOf()).toEqual(['@acme/platform', '@acme/web', '@kim'])
    await p.push(one.id, { '.github/CODEOWNERS': '/web/ @acme/web\n' })
    expect(await p.work()).toEqual([])
    expect(await ownersOf()).toEqual(['@acme/web'])
  })
  test('keys in an address are not kept', async () => {
    const key = `ghp_${'a1B2'.repeat(9)}`
    const one = await p.repository('acme/secret', {
      'requirements.txt': `thing @ git+https://me:made-up-secret-value@git.example.test/thing.git@v1#egg=thing\nother @ git+https://git.example.test/${key}/other.git@v1\n`,
    })
    expect(await p.work()).toEqual([])
    const text = JSON.stringify(await rows(one.id))
    expect([text.includes('thing'), text.includes('other.git'), text.includes('made-up-secret-value'), text.includes(key)]).toEqual([true, true, false, false])
  })
})

describe('what is in the way', () => {
  const place = async (id: string) => (await p.f.w.t.admin`select problem, next_read_at, reading_until, commit_sha from security_package_places where repository_id = ${id}`)[0]
  test('the Git host gives no answer, asks to wait, or lets nobody in any more: what was known stays, and the page says so', async () => {
    const one = await p.repository('acme/away', { 'package-lock.json': npmLock('away-pkg@1.0.0!') })
    expect(await p.work()).toEqual([])
    const known = async () => [(await p.question('away-pkg')).affected, (await p.repositories('?q=acme/away')).items[0]!.places[0]!.problem]
    one.host.failNext('getBranchHead', new GitHubError('repos.branch', 503, 'away'))
    await p.push(one.id, { 'package-lock.json': npmLock('away-pkg@2.0.0!') })
    expect(await p.work()).toEqual([])
    expect([await known(), (await p.overview()).unread]).toEqual([[1, 'host_away'], { files: expect.any(Number), repositories: 1, named: expect.arrayContaining([{ repository: { id: one.id, fullName: 'acme/away' }, path: null, problem: 'host_away' }]) }])
    await p.later(16 * 60_000)
    expect([await brief(one.id), await known()]).toEqual([['package-lock.json away-pkg@2.0.0'], [1, null]])
    // it asks to wait: no trouble, and nothing is asked before
    const until = p.f.w.clock.now + 3_600_000
    one.host.failNext('getBranchHead', new GitHubRateLimitError('repos.branch', 403, 'wait', until))
    await p.push(one.id, { 'package-lock.json': npmLock('away-pkg@3.0.0!') })
    expect(await p.work()).toEqual([])
    const calls = one.host.count('getBranchHead')
    await p.later(50 * 60_000)
    expect([one.host.count('getBranchHead'), (await place(one.id)).problem, await brief(one.id)]).toEqual([calls, null, ['package-lock.json away-pkg@2.0.0']])
    await p.later(11 * 60_000)
    expect(await brief(one.id)).toEqual(['package-lock.json away-pkg@3.0.0'])
    one.host.failNext('getBranchHead', new GitHubNotFoundError('repos.branch', 404, 'gone'))
    await p.later(DAY)
    expect([await known(), await brief(one.id)]).toEqual([[1, 'not_found'], ['package-lock.json away-pkg@3.0.0']])
    await p.later(DAY)
    expect(await known()).toEqual([1, null])
  })
  test('the host goes away in the middle: what was read is kept, and the rest comes later', async () => {
    const files = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`a${i}/package-lock.json`, npmLock(`p${i}@1.0.0!`)]))
    const one = await p.repository('acme/middle', files)
    const read = one.host.readBlob.bind(one.host)
    let n = 0
    one.host.readBlob = (repo, sha) => (++n > 5 && n < 9 ? Promise.reject(new GitHubError('git.blob', 502, 'away')) : read(repo, sha))
    expect(await p.work()).toEqual([])
    expect([(await place(one.id)).commit_sha, (await place(one.id)).problem, (await rows(one.id)).length]).toEqual([null, 'host_away', 9])
    await p.later(16 * 60_000)
    // Those of the first time are not read again
    expect([(await place(one.id)).problem, (await rows(one.id)).length, n]).toEqual([null, 12, 12 + 3])
  })
  test('whoever opens the page while nothing was read yet does not wait for the next round', async () => {
    const one = await p.repository('acme/first-look', { 'package-lock.json': npmLock('first-look-pkg@1.0.0!') })
    expect((await p.overview()).waiting).toBe(1)
    // a second look asks for nothing twice
    expect((await p.overview()).waiting).toBe(1)
    const [{ jobs }] = await p.f.w.t.admin`select count(*)::int as jobs from jobs where kind = 'security.packages_read' and status = 'queued' and payload->>'placeId' = (select id::text from security_package_places where repository_id = ${one.id})`
    expect(jobs).toBe(1)
    expect(await p.work({ kinds: ['security.packages_read'] })).toEqual([])
    expect([await brief(one.id), (await p.overview()).waiting]).toEqual([['package-lock.json first-look-pkg@1.0.0'], 0])
  })
  test('two copies of the platform at the same moment read it once, and one that was killed leaves the next one free', async () => {
    const one = await p.repository('acme/twice', { 'package-lock.json': npmLock('twice-pkg@1.0.0!') })
    await p.work({ kinds: ['security.packages_places'] })
    const [{ id }] = await p.f.w.t.admin`select id from security_package_places where repository_id = ${one.id}`
    // the second one begins while the first one asks the Git host
    const head = one.host.getBranchHead.bind(one.host)
    let other: Awaited<ReturnType<typeof readPlace>> | undefined
    one.host.getBranchHead = async (...of) => {
      one.host.getBranchHead = head
      other = await readPlace(p.env, p.f.org, id)
      return head(...of)
    }
    expect(await readPlace(p.env, p.f.org, id)).toBe('read')
    expect(other).toHaveProperty('heldUntil')
    expect(await brief(one.id)).toEqual(['package-lock.json twice-pkg@1.0.0'])
    await p.f.w.t.admin`update security_package_places set reading_until = ${new Date(p.f.w.clock.now + 60_000)} where id = ${id}`
    await p.push(one.id, { 'package-lock.json': npmLock('twice-pkg@1.1.0!') })
    expect(await p.work()).toEqual([])
    expect(await brief(one.id)).toEqual(['package-lock.json twice-pkg@1.0.0'])
    await p.later(2 * 60_000)
    expect(await brief(one.id)).toEqual(['package-lock.json twice-pkg@1.1.0'])
  })
  test('a repository that is taken away, a switch that is off, and a repository without code', async () => {
    const [gone, empty] = [await p.repository('acme/gone', { 'package-lock.json': npmLock('only-gone@1.0.0!') }), await p.repository('acme/empty', {})]
    empty.host.branches.clear()
    expect(await p.work()).toEqual([])
    expect((await p.question('only-gone')).affected).toBe(1)
    expect((await p.repositories('?q=acme/empty')).items[0]!.places[0]).toMatchObject({ problem: 'empty', packages: 0 })
    await p.f.w.t.admin`update repositories set removed_at = now() where id = ${gone.id}`
    expect((await p.question('only-gone')).affected).toBe(0)
    expect(await p.work()).toEqual([])
    expect(await p.f.w.t.admin`select 1 from security_package_places where repository_id = ${gone.id}`).toHaveLength(0)
    await p.flag('cloud.findings', false)
    try {
      const off = await p.repository('acme/off', { 'package-lock.json': npmLock('a@1.0.0!') })
      expect(await p.push(off.id, { x: 'y' })).toEqual([])
      expect(await p.work()).toEqual([])
      expect([off.host.count('getBranchHead'), (await p.ask(p.f.ctx.members.A.editor, 'GET', '')).status]).toEqual([0, 403])
    } finally {
      await p.flag('cloud.findings', true)
    }
  })
})
