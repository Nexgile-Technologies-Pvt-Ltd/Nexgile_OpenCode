/** PRQ-4: the page of one pull request: what it shows, which files are read, a new commit in the middle, a host that is away, and who may see it. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { PullRequestReadFilesBody } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../test/helpers/api-tokens.ts'
import { firstTimes, whileDbAway } from '../../../test/helpers/db-away.ts'
import { GitHubError, GitHubNotFoundError } from '../../modules/git/github/client.ts'
import { HostAccessError, HostScopeError } from '../../specs/repo-sync/host-error-types.ts'
import type { FileToRead } from '../../specs/repo-sync/request-to-read.ts'
import { added, asked, person, pullRequestsWorld, shaOf, type MemoryRequests, type PullRequestsWorld } from './pull-requests-world.ts'

let x: PullRequestsWorld
beforeAll(async () => {
  x = await pullRequestsWorld()
}, 120_000)
afterAll(() => x?.close(), 60_000)

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1])
const FILES: FileToRead[] = [
  { path: 'src/orders.ts', previousPath: null, status: 'modified', additions: 1, deletions: 1, without: null, patch: '@@ -3,3 +3,3 @@ export function order() {\n one\n-  return Total\n+  return total\n two' },
  added('src/orders.test.ts', "import { order } from './orders'", 'order()'),
  { path: 'bun.lock', previousPath: null, status: 'modified', additions: 900, deletions: 800, without: 'too_large', patch: null },
  { path: 'docs/new.md', previousPath: 'docs/old.md', status: 'renamed', additions: 0, deletions: 0, without: null, patch: null },
  { path: 'public/logo.png', previousPath: 'public/old-logo.png', status: 'renamed', additions: 0, deletions: 0, without: 'binary', patch: null, blob: 'abc' },
  { path: 'data.bin', previousPath: null, status: 'added', additions: 0, deletions: 0, without: 'binary', patch: null, blob: 'def' },
]
const later = (ms: number) => (x.w.clock.now += ms)
const mark = (who: typeof x.P.viewer, id: string, number: number, body: PullRequestReadFilesBody) => x.api.call(who, 'PUT', x.at(id, number, '/read-files'), body)

describe('what the page shows', () => {
  test('its text, people, checks, commits, files in groups and their differences, without anything running', async () => {
    const { id, host, name } = await x.repository()
    const pr = host.open({
      title: 'Orders <b>have</b> a state', body: '<script>alert(1)</script> **Why** ![x](https://evil.test/a.png)', isByProgram: false, summary: { checks: 'failing', review: 'review_required' }, approvalsMissing: 1, commits: 1,
      checks: [{ name: 'build', state: 'failed', url: 'https://ci.test/1' }, { name: 'lint', state: 'passed', url: null }], reviewers: [asked(person('grace'), 'approved'), { ...asked(person('ops')), isTeam: true }],
    }, FILES)
    const page = await x.page(id, 1)
    expect(page).toMatchObject({
      repository: { id, name, provider: 'github', url: `https://github.com/${name}` }, number: 1, title: 'Orders <b>have</b> a state', body: pr.body, isBodyCut: false, state: 'open', head: pr.headSha, headRef: pr.headRef, baseRef: 'main',
      checks: pr.checks, checksAre: 'failing', review: 'review_required', approvalsMissing: 1, known: { at: new Date(x.w.clock.now).toISOString(), problem: null },
      reviewers: [{ name: 'Grace', state: 'approved', isTeam: false, isMe: false }, { name: 'Ops', state: 'asked', isTeam: true, isMe: false }],
    })
    const files = await x.files(id, 1, page.head)
    expect(files.files.map((f) => [f.path, f.quiet, f.without, f.isPicture, f.isRead])).toEqual([
      ['src/orders.ts', null, null, false, false], ['src/orders.test.ts', null, null, false, false], ['bun.lock', 'lock', 'too_large', false, false], ['docs/new.md', 'renamed', null, false, false],
      ['public/logo.png', null, 'binary', true, false], ['data.bin', 'binary', 'binary', false, false],
    ])
    expect(files.groups).toEqual([{ kind: 'code', folder: 'src', files: [0] }, { kind: 'pictures', folder: null, files: [4] }, { kind: 'tests', folder: null, files: [1] }, { kind: 'quiet', folder: null, files: [2, 5, 3] }])
    const some = await x.api.call(x.P.viewer, 'GET', x.at(id, 1, `/differences?head=${page.head}&files=0,2,99,0`))
    expect(some.body.files).toEqual([{ file: 0, path: 'src/orders.ts', difference: FILES[0]!.patch, isCut: false }, { file: 2, path: 'bun.lock', difference: null, isCut: false }])
    const commits = await x.api.call(x.P.viewer, 'GET', x.at(id, 1, `/commits?head=${page.head}`))
    expect(commits.body).toMatchObject({ commits: [{ sha: page.head, title: 'The change', author: 'Ada' }], isMore: false })
    // one question for each thing, and one more whether the files were those of this commit
    expect(host.asked).toEqual(['one 1', 'files 1', 'one 1', 'commits 1'])
    expect(some.headers.get('cache-control')).toBe('no-store')
  })

  test('the search: names, lines that came, went and stayed, in any letters, and no more than fit', async () => {
    const { id, host } = await x.repository()
    const { headSha } = host.open({}, [...FILES, added('many.txt', ...Array.from({ length: 250 }, (_, i) => `needle ${i}`)), added('long.js', `${'x'.repeat(5_000)}ÜBER${'y'.repeat(5_000)}`)])
    const search = async (q: string) => (await x.api.call(x.P.viewer, 'GET', x.at(id, 1, `/search?head=${headSha}&q=${encodeURIComponent(q)}`))).body
    expect((await search('TOTAL')).hits).toEqual([{ file: 0, side: 'old', line: 4, text: '  return Total' }, { file: 0, side: 'new', line: 4, text: '  return total' }])
    expect((await search('logo')).hits).toEqual([{ file: 4, side: 'new', line: null, text: 'public/logo.png' }])
    const many = await search('needle')
    expect([many.hits.length, many.isMore]).toEqual([200, true])
    const [long] = (await search('über')).hits
    expect([long.line, long.text.length <= 300, long.text.includes('ÜBER')]).toEqual([1, true, true])
    expect(await search('.*')).toMatchObject({ hits: [], isMore: false })
  })

  test('300 files and 400 commits, a file of a million letters, and more than a page has', async () => {
    const { id, host } = await x.repository()
    const big = added('src/big.txt', ...Array.from({ length: 20_000 }, (_, i) => `line ${i} ${'z'.repeat(40)}`))
    const { headSha } = host.open({ files: 1_200, commits: 700 }, [big, ...Array.from({ length: 1_199 }, (_, i) => added(`src/part-${i % 40}/file-${i}.ts`, `export const a${i} = ${i}`))])
    host.commits.set(1, [...Array.from({ length: 699 }, (_, i) => ({ sha: shaOf(i + 9_000), title: `Step ${i}`, author: null, at: null })), { sha: headSha!, title: 'Last', author: null, at: null }])
    const files = await x.files(id, 1, headSha!)
    expect([files.files.length, files.isMore]).toEqual([1_000, true])
    expect(files.groups.flatMap((g) => g.files).sort((a, b) => a - b)).toEqual(Array.from({ length: 1_000 }, (_, i) => i))
    const [first] = (await x.api.call(x.P.viewer, 'GET', x.at(id, 1, `/differences?head=${headSha}&files=0`))).body.files
    expect([first.isCut, first.difference.length <= 400_000, first.difference.endsWith('z')]).toEqual([true, true, true])
    const commits = (await x.api.call(x.P.viewer, 'GET', x.at(id, 1, `/commits?head=${headSha}`))).body
    expect([commits.commits.length, commits.isMore]).toEqual([500, true])
  })

  test('a picture as it is now and as it was; what only has the name of one, is too large or is none is not given', async () => {
    const { id, host } = await x.repository()
    const { headSha } = host.open({}, [FILES[4]!, { ...FILES[4]!, path: 'pointer.png', previousPath: null, status: 'added' }, { ...FILES[4]!, path: 'huge.png', previousPath: null, status: 'modified' }, FILES[0]!])
    host.pictures.set(`${headSha}:public/logo.png`, PNG)
    host.pictures.set(`${shaOf(1)}:public/old-logo.png`, Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]))
    host.pictures.set(`${headSha}:pointer.png`, new TextEncoder().encode('<script>alert(1)</script>'))
    host.pictures.set(`${headSha}:huge.png`, new Uint8Array(5_000_001))
    const get = (file: number, side = 'new') => x.api.fetch(`http://localhost:8080${x.at(id, 1, `/picture?head=${headSha}&file=${file}&side=${side}`)}`, { headers: { cookie: x.P.viewer.cookie } })
    const now = await get(0)
    expect([now.status, now.headers.get('content-type'), now.headers.get('x-content-type-options'), now.headers.get('cache-control')]).toEqual([200, 'image/png', 'nosniff', 'no-store'])
    expect(new Uint8Array(await now.arrayBuffer())).toEqual(PNG)
    expect((await get(0, 'old')).headers.get('content-type')).toBe('image/jpeg')
    for (const [file, side, status, reason] of [[1, 'new', 409, 'not_a_picture'], [1, 'old', 404, undefined], [2, 'new', 409, 'too_large'], [2, 'old', 404, undefined], [3, 'new', 404, undefined], [99, 'new', 404, undefined]] as const) {
      const res = await get(file, side)
      expect([file, side, res.status, ((await res.json()) as { error: { details?: { reason?: string } } }).error.details?.reason]).toEqual([file, side, status, reason])
    }
  })

  test('the address of a pull request at its host opens it here', async () => {
    const { id, name } = await x.repository()
    const find = async (url: string, who = x.P.viewer) => x.api.call(who, 'GET', x.listAt().replace('pull-requests', `pull-requests/find?url=${encodeURIComponent(url)}`))
    for (const url of [`https://github.com/${name}/pull/7`, `https://GitHub.com/${name.toUpperCase()}/pull/7/files#diff-1`]) expect((await find(url)).body).toEqual({ repositoryId: id, number: 7 })
    for (const url of [`https://evil.test/${name}/pull/7`, 'https://github.com/northwind/nothing/pull/7']) expect((await find(url)).status).toBe(404)
    for (const url of [`https://github.com/${name}`, `https://github.com/${name}/pull/0`, 'javascript:alert(1)//pull/7', 'not an address']) expect((await find(url)).status).toBe(400)
  })
})

describe('files that somebody has read', () => {
  test('after a new commit only what changed is unread; each person has their own; pressed twice it is there once', async () => {
    const { id, host } = await x.repository()
    const [one, two, three] = [added('a.ts', 'one'), added('b.ts', 'two'), added('c.ts', 'three')]
    const { headSha } = host.open({}, [one, two, three])
    const { files } = await x.files(id, 1, headSha!)
    const all = files.map(({ path, digest }) => ({ path, digest }))
    const both = await Promise.all([0, 1].map(() => mark(x.P.viewer, id, 1, { head: headSha!, files: all, isRead: true })))
    expect(both.map((r) => [r.status, r.body])).toEqual([[200, { read: 3 }], [200, { read: 3 }]])
    expect((await mark(x.P.viewer, id, 1, { head: headSha!, files: [all[2]!], isRead: false })).body).toEqual({ read: 2 })
    expect((await x.files(id, 1, headSha!)).files.map((f) => f.isRead)).toEqual([true, true, false])
    expect((await x.files(id, 1, headSha!, x.P.owner)).files.map((f) => f.isRead)).toEqual([false, false, false])
    const next = host.push(1, [one, added('b.ts', 'two', 'and more'), three, added('d.ts', 'four')])
    later(60_000)
    const old = await x.api.call(x.P.viewer, 'GET', x.at(id, 1, `/files?head=${headSha}`))
    expect([old.status, old.body.error.details]).toEqual([409, { reason: 'head_moved', head: next }])
    expect((await x.page(id, 1)).head).toBe(next)
    expect((await x.files(id, 1, next)).files.map((f) => [f.path, f.isRead])).toEqual([['a.ts', true], ['b.ts', false], ['c.ts', false], ['d.ts', false]])
    const late = await mark(x.P.viewer, id, 1, { head: headSha!, files: [all[1]!], isRead: true })
    expect([late.status, late.body.error.details.reason]).toEqual([409, 'head_moved'])
  })

  test('a file that is not in it, an old change, an empty list and a wrong body are refused with the name of the field', async () => {
    const { id, host } = await x.repository()
    const head = host.open().headSha!
    const [file] = (await x.files(id, 1, head)).files
    const good = { head, files: [{ path: file!.path, digest: file!.digest }], isRead: true }
    for (const [body, field] of [
      [{ ...good, files: [...good.files, { path: 'other.ts', digest: 'x' }] }, 'files.1'], [{ ...good, files: [{ path: file!.path, digest: 'old' }] }, 'files.0'], [{ ...good, files: [] }, 'files'], [{ ...good, head: 'abc' }, 'head'], [{ ...good, isRead: 'yes' }, 'isRead'],
      [{ ...good, more: 1 }, 'more'], [{}, 'head'], [undefined, ''],
    ] as Array<[unknown, string]>) {
      const res = await x.api.call(x.P.viewer, 'PUT', x.at(id, 1, '/read-files'), body)
      expect([field, res.status]).toEqual([field, 400])
      expect(JSON.stringify(res.body.error)).toContain(field)
    }
    for (const [path, field] of [['/files', 'head'], ['/files?head=main', 'head'], [`/differences?head=${head}`, 'files'], [`/differences?head=${head}&files=1,,2`, 'files'], [`/differences?head=${head}&files=${Array.from({ length: 21 }, (_, i) => i).join(',')}`, 'files'], [`/search?head=${head}&q=a`, 'q'], [`/picture?head=${head}&file=-1`, 'file'], ['/commits', 'head']] as const) {
      const res = await x.api.call(x.P.viewer, 'GET', x.at(id, 1, path))
      expect([path, res.status]).toEqual([path, 400])
      expect(JSON.stringify(res.body.error)).toContain(field)
    }
    for (const number of ['0', '-1', 'x', '99999999999']) expect((await x.api.call(x.P.viewer, 'GET', x.at(id, number as never))).status).toBe(400)
    expect((await x.w.t.admin`select 1 from pull_request_read_files f join pull_requests p on p.id = f.pull_request_id where p.repository_id = ${id}`).length).toBe(0)
  })
})

describe('what is asked of the host', () => {
  test('two who open it at once ask once, the next one in a moment not at all, and after an event it is asked again', async () => {
    const { id, host } = await x.repository()
    const { headSha } = host.open({}, FILES)
    host.before = () => Bun.sleep(20)
    await Promise.all([x.page(id, 1), x.page(id, 1, x.P.owner), x.page(id, 1, x.P.editor)])
    expect(host.asked).toEqual(['one 1'])
    await Promise.all([x.files(id, 1, headSha!), x.files(id, 1, headSha!, x.P.owner)])
    expect(host.asked).toEqual(['one 1', 'files 1', 'one 1'])
    // another copy of the service has nothing in its memory: the files are in the database, their differences are not
    const other = x.makeApp()
    expect((await other.call(x.P.viewer, 'GET', x.at(id, 1, `/files?head=${headSha}`))).status).toBe(200)
    expect(host.asked.length).toBe(3)
    expect((await other.call(x.P.viewer, 'GET', x.at(id, 1, `/differences?head=${headSha}&files=0`))).body.files[0].difference).toBe(FILES[0]!.patch)
    expect(host.asked.length).toBe(5)
    await x.tell({ event: 'pull_request', action: 'edited', repositoryId: id, payload: { pull_request: { number: 1 } } })
    host.change(1, { title: 'Another title' })
    expect((await x.page(id, 1)).title).toBe('Another title')
    expect(host.asked.length).toBe(6)
  })

  test('a new commit comes while its files are read: they are not shown as those of the commit before', async () => {
    const { id, host } = await x.repository()
    const { headSha } = host.open({}, FILES)
    await x.page(id, 1)
    host.before = (question) => {
      if (question !== 'files 1') return
      host.before = null
      host.push(1, [added('new.ts', 'x')])
    }
    const res = await x.api.call(x.P.viewer, 'GET', x.at(id, 1, `/files?head=${headSha}`))
    expect([res.status, res.body.error.details.reason]).toEqual([409, 'head_moved'])
    const page = await x.page(id, 1)
    expect((await x.files(id, 1, page.head)).files.map((f) => f.path)).toEqual(['new.ts'])
  })

  test('no line of the code is in the database or in a log', async () => {
    const { id, host } = await x.repository()
    const { headSha } = host.open({}, [added('secret.ts', 'const canary = "zx-canary-in-the-code"')])
    await x.files(id, 1, headSha!)
    await x.api.call(x.P.viewer, 'GET', x.at(id, 1, `/differences?head=${headSha}&files=0`))
    await x.api.call(x.P.viewer, 'GET', x.at(id, 1, `/search?head=${headSha}&q=zx-canary`))
    const rows = await x.w.t.admin`select row_to_json(p) as p, row_to_json(g) as g from pull_requests p left join pull_request_pages g on g.pull_request_id = p.id where p.repository_id = ${id}`
    expect(JSON.stringify(rows)).toContain('secret.ts')
    expect(JSON.stringify(rows)).not.toContain('zx-canary')
    expect(x.logs().filter((line) => line.includes('zx-canary'))).toEqual([])
  })
})

describe('a host in trouble', () => {
  const trouble = async (host: MemoryRequests, error: () => unknown, run: () => Promise<void>) => {
    host.trouble = error
    try {
      await run()
    } finally {
      host.trouble = null
      later(11_000)
    }
  }

  test('what was known is shown with its time and the reason, also the files; what is not known is said with a sentence', async () => {
    const { id, host } = await x.repository()
    const { headSha } = host.open({}, FILES)
    host.open()
    const at = new Date(x.w.clock.now).toISOString()
    await x.files(id, 1, headSha!)
    later(60_000)
    await trouble(host, () => new GitHubError('x', 502, 'away'), async () => {
      expect((await x.page(id, 1)).known).toEqual({ at, problem: 'away' })
      const files = await x.files(id, 1, headSha!)
      expect([files.files.length, files.known.problem]).toEqual([6, 'away'])
      const other = x.makeApp()
      const difference = await other.call(x.P.viewer, 'GET', x.at(id, 1, `/differences?head=${headSha}&files=0`))
      expect([difference.status, difference.body.error.code]).toEqual([503, 'unavailable'])
      expect((await x.api.call(x.P.viewer, 'GET', x.at(id, 2))).status).toBe(503)
      // the page that is open tries again and again: the host is not asked each time
      const before = host.asked.length
      for (let n = 0; n < 5; n++) await x.page(id, 1)
      expect(host.asked.length).toBe(before)
    })
    expect((await x.page(id, 1)).known.problem).toBeNull()
  })

  test('the access of the connection ended or lacks a right: the same, with that reason; a repository that is gone is not there', async () => {
    const { id, host } = await x.repository({ provider: 'gitlab' })
    host.open()
    await x.page(id, 1)
    later(60_000)
    await trouble(host, () => new HostAccessError('gitlab', 'token_refused', 'no'), async () => expect((await x.page(id, 1)).known.problem).toBe('refused'))
    await trouble(host, () => new HostScopeError('gitlab', 'x', 'read_api', false, 'no'), async () => expect((await x.page(id, 1)).known.problem).toBe('scope'))
    await trouble(host, () => new GitHubNotFoundError('x', 404, 'gone'), async () => expect((await x.api.call(x.P.viewer, 'GET', x.at(id, 1))).status).toBe(404))
    host.requests.delete(1)
    later(60_000)
    expect((await x.api.call(x.P.viewer, 'GET', x.at(id, 1))).status).toBe(404)
    expect((await x.w.t.admin`select 1 from pull_requests where repository_id = ${id}`).length).toBe(0)
    expect((await x.api.call(x.P.viewer, 'GET', x.at(id, 77))).status).toBe(404)
  })

  test('the database is away for a moment: 503 and nothing half done, and the next try works', async () => {
    const { id, host } = await x.repository()
    const { headSha } = host.open()
    const [file] = (await x.files(id, 1, headSha!)).files
    const body = { head: headSha!, files: [{ path: file!.path, digest: file!.digest }], isRead: true }
    await whileDbAway(x.w.t.db, firstTimes(1, 'pull_requests.mark_files'), async () => {
      expect((await mark(x.P.viewer, id, 1, body)).status).toBe(503)
      expect((await x.files(id, 1, headSha!)).files[0]!.isRead).toBe(false)
      expect((await mark(x.P.viewer, id, 1, body)).body).toEqual({ read: 1 })
    })
  })
})

describe('who may see it', () => {
  const everything = (id: string, head: string) => [['GET', ''], ['GET', `/files?head=${head}`], ['GET', `/commits?head=${head}`], ['GET', `/differences?head=${head}&files=0`], ['GET', `/search?head=${head}&q=on`], ['GET', `/picture?head=${head}&file=0`]].map(([method, rest]) => [method!, x.at(id, 1, rest)] as const)

  test('every member reads; another organisation finds nothing, with its own address neither', async () => {
    const { id, host, name } = await x.repository()
    const head = host.open().headSha!
    for (const who of Object.values(x.P)) expect((await x.api.call(who, 'GET', x.at(id, 1))).status).toBe(200)
    for (const [method, path] of everything(id, head)) {
      expect((await x.api.call(x.outsider, method, path)).status).toBe(404)
      expect((await x.api.call(x.outsider, method, path.replace(x.A, x.c.orgB.id))).status).toBe(404)
      expect((await x.api.call(null, method, path)).status).toBe(401)
    }
    expect((await x.api.call(x.outsider, 'PUT', x.at(id, 1, '/read-files', x.c.orgB.id), { head, files: [{ path: 'a', digest: 'b' }], isRead: true })).status).toBe(404)
    expect((await x.api.call(x.outsider, 'GET', x.listAt('', x.c.orgB.id))).text).not.toContain(name)
    expect((await x.api.call(x.outsider, 'GET', `/api/v1/orgs/${x.c.orgB.id}/pull-requests/find?url=${encodeURIComponent(`https://github.com/${name}/pull/1`)}`)).status).toBe(404)
  })

  test('a token of a person and one of a program read with the right for it; without it they are told its name, and they mark nothing as read', async () => {
    const { id, host } = await x.repository()
    const head = host.open().headSha!
    const [own, service, other] = [await mintToken(x.w, x.A, x.P.viewer, ['pull_requests:read']), await mintToken(x.w, x.A, x.P.owner, ['pull_requests:read'], { service: 'viewer' }), await mintToken(x.w, x.A, x.P.owner, ['repos:read', 'wiki:read'])]
    for (const [method, path] of [...everything(id, head).slice(0, 5), ['GET', x.listAt()] as const]) {
      expect([path, (await callWith(x.api, own, method, path)).status]).toEqual([path, 200])
      expect([path, (await callWith(x.api, service, method, path)).status]).toEqual([path, 200])
      const refused = await callWith(x.api, other, method, path)
      expect([path, refused.status, refused.text.includes('pull_requests:read')]).toEqual([path, 403, true])
    }
    const [file] = (await x.files(id, 1, head)).files
    for (const token of [own, service]) expect((await callWith(x.api, token, 'PUT', x.at(id, 1, '/read-files'), { head, files: [{ path: file!.path, digest: file!.digest }], isRead: true })).status).toBe(401)
    expect((await callWith(x.api, own, 'POST', x.listAt().replace('pull-requests', 'pull-requests/look'))).status).toBe(401)
  })

  test('only repositories that a person can open at the Git host: a private one is not in the list, is not named, and its page is not there', async () => {
    const [open, closed, bad] = [await x.repository({ isPrivate: false }), await x.repository({ isPrivate: true }), await x.repository({ isPrivate: true })]
    open.host.open({ title: 'Open to all' })
    const head = closed.host.open({ title: 'Only for some' }).headSha!
    bad.host.trouble = () => new GitHubError('x', 502, 'away')
    await x.list()
    await x.work()
    await x.page(closed.id, 1)
    const service = await mintToken(x.w, x.A, x.P.owner, ['pull_requests:read'], { service: 'admin' })
    const setting = (isOn: boolean) => x.api.call(x.P.owner, 'PUT', `/api/v1/orgs/${x.A}/git/settings`, { agentReadsPersonAccess: isOn })
    expect((await setting(true)).status).toBe(200)
    try {
      for (const who of [x.P.owner, x.P.viewer]) {
        expect((await x.api.call(who, 'GET', x.at(open.id, 1))).status).toBe(200)
        for (const [method, path] of everything(closed.id, head)) expect((await x.api.call(who, method, path)).status).toBe(404)
        expect((await mark(who, closed.id, 1, { head, files: [{ path: 'a', digest: 'b' }], isRead: true })).status).toBe(404)
        const list = await x.list(`query=${encodeURIComponent('northwind')}&sort=age`, who)
        const text = JSON.stringify(list)
        expect(text).toContain(open.name)
        for (const { name } of [closed, bad]) expect(text).not.toContain(name)
        expect(list.hidden).toBe('not_linked')
        expect(list.counts.open).toBe(list.items.length)
        expect((await x.api.call(who, 'GET', `/api/v1/orgs/${x.A}/pull-requests/find?url=${encodeURIComponent(`https://github.com/${closed.name}/pull/1`)}`)).status).toBe(404)
      }
      const program = await callWith(x.api, service, 'GET', x.listAt())
      expect([program.body.items, program.body.repositories, program.body.look.problems]).toEqual([[], [], []])
      expect((await callWith(x.api, service, 'GET', x.at(open.id, 1))).status).toBe(404)
    } finally {
      expect((await setting(false)).status).toBe(200)
    }
    expect((await x.list(`repositoryId=${closed.id}`)).items.map((i) => i.title)).toEqual(['Only for some'])
  })

  test('who leaves, or is signed out in the middle, sees nothing from the next request on', async () => {
    const { id, host } = await x.repository()
    host.open()
    const [left, signedOut] = [await x.member('editor', 'left'), await x.member('admin', 'out')]
    for (const who of [left, signedOut]) expect((await x.api.call(who, 'GET', x.at(id, 1))).status).toBe(200)
    const [file] = (await x.files(id, 1, (await x.page(id, 1)).head, left)).files
    await mark(left, id, 1, { head: (await x.page(id, 1)).head, files: [{ path: file!.path, digest: file!.digest }], isRead: true })
    await x.w.t.admin`delete from memberships where org_id = ${x.A} and user_id = ${left.userId}`
    await x.w.t.admin`update user_sessions set revoked_at = now() where user_id = ${signedOut.userId}`
    expect((await x.api.call(left, 'GET', x.at(id, 1))).status).toBe(404)
    expect((await x.api.call(signedOut, 'GET', x.at(id, 1))).status).toBe(401)
    expect((await x.w.t.admin`select 1 from pull_request_read_files where user_id = ${left.userId}`).length).toBe(0)
  })

  test('while the switch is off there is none of it, no host is asked and nothing is noted', async () => {
    const { id, host } = await x.repository()
    const head = host.open().headSha!
    await x.flag(false)
    try {
      for (const [method, path] of [...everything(id, head), ['GET', x.listAt()], ['POST', x.listAt().replace('pull-requests', 'pull-requests/look')], ['GET', x.listAt().replace('pull-requests', 'pull-requests/find?url=https://github.com/a/b/pull/1')]] as const) {
        const res = await x.api.call(x.P.owner, method, path)
        expect([path, res.status, res.body.error.code]).toEqual([path, 403, 'feature_disabled'])
      }
    } finally {
      await x.flag(true)
    }
    expect(host.asked).toEqual([])
    expect(await x.jobs()).toBe(0)
  })
})
