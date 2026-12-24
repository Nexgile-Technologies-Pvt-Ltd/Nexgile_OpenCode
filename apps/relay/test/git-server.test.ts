/** RPO-9 (#983): what the relay asks a Git server, with made-up ones: only what its file lists, with its own credential, and what the answer may say. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { GitServerConfig } from '../src/config.ts'
import { GitFailure } from '../src/git/failure.ts'
import { gitServer, type GitOrder, type GitServer } from '../src/git/server.ts'
import { hostEntryOf } from '../src/hosts.ts'
import { networkOf } from '../src/network.ts'

const TOKEN = 'glpat-made-up-0001'
interface Seen {
  method: string
  /** With the query. */
  path: string
  headers: Record<string, string>
  body: string
}
let seen: Seen[]
let answer: (path: string, req: Request) => Response | Promise<Response>
let server: Bun.Server<undefined>
beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      seen.push({ method: req.method, path: `${url.pathname}${url.search}`, headers: Object.fromEntries(req.headers), body: await req.clone().text() })
      return answer(`${url.pathname}${url.search}`, req)
    },
  })
})
afterAll(() => server.stop(true))
beforeEach(() => {
  seen = []
  answer = () => new Response('not found', { status: 404 })
})

const never = new AbortController().signal
const of = (over: Partial<GitServerConfig> & Pick<GitServerConfig, 'kind'>, hosts = [`127.0.0.1:${server.port}`], now?: () => number): GitServer =>
  gitServer({ ref: 'plant', name: 'Git of the plant', address: `http://127.0.0.1:${server.port}`, token: TOKEN, repositories: [{ path: 'plant/control', push: true }, { path: 'plant/read-me', push: false }], ...over }, networkOf(hosts.map((h) => hostEntryOf(h)!)), now)
const order = (method: GitOrder['method'], path: string, headers: Record<string, string> = {}): GitOrder => ({ do: 'git', id: crypto.randomUUID(), source: 'plant', method, path, headers, body: null })
async function asked(one: GitServer, method: GitOrder['method'], path: string, headers: Record<string, string> = {}, body: Uint8Array | null = null) {
  const res = await one.request(order(method, path, headers), body, never)
  return { status: res.status, headers: res.headers, text: await new Response(res.body).text() }
}
async function failed(once: Promise<unknown>): Promise<string> {
  const err = await once.then(() => null, (e: unknown) => e)
  if (!(err instanceof GitFailure)) throw new Error(`no failure: ${String(err)}`)
  return err.word
}
const json = (value: unknown, headers: Record<string, string> = {}) => Response.json(value, { headers })
/** What a server says to Git, and to anything else. */
const either = (path: string) => (/service=git-|\/git-/.test(path) ? new Response('0000', { headers: { 'content-type': `application/x-${/git-[a-z]+-pack/.exec(path)![0]}-advertisement` } }) : json([]))

describe('a request for a repository', () => {
  test('goes to the server with the credential of the file, and without what came along', async () => {
    answer = () => new Response('0000', { headers: { 'content-type': 'application/x-git-upload-pack-advertisement', 'set-cookie': 'session=1', server: 'nginx', location: 'https://elsewhere.test' } })
    const got = await asked(of({ kind: 'gitlab' }), 'GET', '/plant/control.git/info/refs?service=git-upload-pack', { 'git-protocol': 'version=2', authorization: 'Bearer intruder', cookie: 'a=b' })
    expect(got).toEqual({ status: 200, headers: { 'content-type': 'application/x-git-upload-pack-advertisement' }, text: '0000' })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ method: 'GET', path: '/plant/control.git/info/refs?service=git-upload-pack', headers: { authorization: `Basic ${Buffer.from(`oauth2:${TOKEN}`).toString('base64')}`, 'git-protocol': 'version=2' } })
    expect(seen[0]!.headers.cookie).toBeUndefined()
  })

  test.each<[GitServerConfig['kind'], string, Partial<GitServerConfig>, string, string]>([
    ['gitlab', '/api/v4/projects/plant%2Fcontrol/merge_requests', {}, 'private-token', TOKEN],
    ['bitbucket', '/rest/api/latest/projects/plant/repos/control/pull-requests', {}, 'authorization', `Bearer ${TOKEN}`],
    ['bitbucket', '/scm/plant/control.git/info/refs?service=git-upload-pack', {}, 'authorization', `Basic ${Buffer.from(`x-token-auth:${TOKEN}`).toString('base64')}`],
    ['bitbucket', '/scm/plant/control.git/info/refs?service=git-upload-pack', { account: 'relay' }, 'authorization', `Basic ${Buffer.from(`relay:${TOKEN}`).toString('base64')}`],
    ['generic', '/plant/control/info/refs?service=git-upload-pack', { account: 'gitea' }, 'authorization', `Basic ${Buffer.from(`gitea:${TOKEN}`).toString('base64')}`],
  ])('%s takes the credential for %s its own way', async (kind, path, over, field, value) => {
    answer = either
    await asked(of({ kind, ...over }), 'GET', path)
    expect(seen[0]!.headers[field]).toBe(value)
  })

  test('the name that is sent is the one that was asked for, whatever its letters', async () => {
    answer = either
    await asked(of({ kind: 'gitlab' }), 'GET', '/Plant/Control.git/info/refs?service=git-upload-pack')
    expect(seen[0]!.path).toBe('/Plant/Control.git/info/refs?service=git-upload-pack')
  })

  test.each<[string, GitOrder['method'], string, string]>([
    ['a repository that is not listed', 'GET', '/plant/secret.git/info/refs?service=git-upload-pack', 'repository_not_listed'],
    ['one that only begins like one', 'GET', '/plant/control-2.git/info/refs?service=git-upload-pack', 'repository_not_listed'],
    ['a push where only reading is allowed', 'GET', '/plant/read-me.git/info/refs?service=git-receive-pack', 'push_not_allowed'],
    ['the pack of such a push', 'POST', '/plant/read-me.git/git-receive-pack', 'push_not_allowed'],
    ['a merge request where only reading is allowed', 'POST', '/api/v4/projects/plant%2Fread-me/merge_requests', 'push_not_allowed'],
    ['the variables of a repository', 'GET', '/api/v4/projects/plant%2Fcontrol/variables', 'request_not_allowed'],
    ['a way out of the repository', 'GET', '/plant/control.git/../secret.git/info/refs?service=git-upload-pack', 'request_not_allowed'],
    ['everything there is', 'GET', '/api/v4/projects?membership=true', 'request_not_allowed'],
    ['a sign-in of somebody else', 'GET', '/api/v4/projects/plant%2Fcontrol?sudo=root', 'request_not_allowed'],
  ])('%s is refused before the server is called', async (_, method, path, word) => {
    expect(await failed(asked(of({ kind: 'gitlab' }), method, path))).toBe(word)
    expect(seen).toEqual([])
  })

  test('a merge request into another project is refused, and one in its own is made', async () => {
    answer = () => json({ iid: 7 })
    const body = (value: object) => new TextEncoder().encode(JSON.stringify(value))
    const type = { 'content-type': 'application/json' }
    expect(await failed(asked(of({ kind: 'gitlab' }), 'POST', '/api/v4/projects/plant%2Fcontrol/merge_requests', type, body({ source_branch: 'a', target_branch: 'main', target_project_id: 9 })))).toBe('request_not_allowed')
    expect(seen).toEqual([])
    expect(await asked(of({ kind: 'gitlab' }), 'POST', '/api/v4/projects/plant%2Fcontrol/merge_requests', type, body({ source_branch: 'a', target_branch: 'main' }))).toMatchObject({ status: 200, text: '{"iid":7}' })
    expect(seen).toMatchObject([{ method: 'POST', body: '{"source_branch":"a","target_branch":"main"}', headers: { 'content-type': 'application/json' } }])
  })

  test('GitLab: a project by its number is looked up, once a minute, and refused when its name is not listed', async () => {
    let clock = 0
    const names: Record<string, string> = { 7: 'plant/control', 8: 'plant/secret' }
    answer = (path) => {
      const id = /^\/api\/v4\/projects\/(\d+)$/.exec(path)?.[1]
      return id ? (names[id] ? json({ id: Number(id), path_with_namespace: names[id] }) : new Response('{}', { status: 404 })) : json([])
    }
    const one = of({ kind: 'gitlab' }, undefined, () => clock)
    await asked(one, 'GET', '/api/v4/projects/7/merge_requests?state=opened')
    await asked(one, 'GET', '/api/v4/projects/7/merge_requests?state=opened')
    expect(seen.map((s) => s.path)).toEqual(['/api/v4/projects/7', '/api/v4/projects/7/merge_requests?state=opened', '/api/v4/projects/7/merge_requests?state=opened'])
    expect(await failed(asked(one, 'GET', '/api/v4/projects/8/merge_requests'))).toBe('repository_not_listed')
    expect(await failed(asked(one, 'GET', '/api/v4/projects/9/merge_requests'))).toBe('repository_not_listed')
    // it was given another name, which the file does not have
    names[7] = 'elsewhere/control'
    clock += 61_000
    expect(await failed(asked(one, 'GET', '/api/v4/projects/7/merge_requests'))).toBe('repository_not_listed')
  })

  test('a redirect is not followed, and its answer says so by its status', async () => {
    answer = () => new Response(null, { status: 301, headers: { location: `http://127.0.0.1:${server.port}/plant/secret.git/info/refs?service=git-upload-pack` } })
    expect(await asked(of({ kind: 'gitlab' }), 'GET', '/plant/control.git/info/refs?service=git-upload-pack')).toEqual({ status: 301, headers: {}, text: '' })
    expect(seen).toHaveLength(1)
  })

  test.each<[string, GitOrder['method'], string]>([
    ['the first question', 'GET', '/plant/control.git/info/refs?service=git-upload-pack'],
    ['a fetch', 'POST', '/plant/control.git/git-upload-pack'],
    ['a push', 'POST', '/plant/control.git/git-receive-pack'],
  ])('a page for signing in is no answer to %s of Git, which would take it for an empty repository', async (_, method, path) => {
    answer = () => new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } })
    expect(await failed(asked(of({ kind: 'gitlab' }), method, path, {}, method === 'POST' ? new TextEncoder().encode('0000') : null))).toBe('wrong_answer')
    answer = () => new Response('gone', { status: 410, headers: { 'content-type': 'text/html' } })
    expect((await asked(of({ kind: 'gitlab' }), method, path)).status).toBe(410)
  })

  test('a host that the file does not list, one without an answer, and a refused credential', async () => {
    const path = '/plant/control.git/info/refs?service=git-upload-pack'
    expect(await failed(asked(of({ kind: 'gitlab' }, ['git.example.test']), 'GET', path))).toBe('host_not_listed')
    expect(seen).toEqual([])
    expect(await failed(asked(of({ kind: 'gitlab', address: 'http://127.0.0.1:9' }, ['127.0.0.1:9']), 'GET', path))).toBe('unreachable')
    expect(await failed(asked(of({ kind: 'gitlab', token: { env: 'THERE_IS_NO_SUCH_NAME' } }), 'GET', path))).toBe('credential_refused')
    answer = () => new Response('HTTP Basic: Access denied', { status: 401 })
    expect(await failed(asked(of({ kind: 'gitlab' }), 'GET', path))).toBe('credential_refused')
  })

  test("Bitbucket's 401 for what the account may not do is passed on", async () => {
    answer = () => Response.json({ errors: [{ exceptionName: 'com.atlassian.bitbucket.AuthorisationException', message: 'You are not permitted to access this resource' }] }, { status: 401 })
    expect(await asked(of({ kind: 'bitbucket' }), 'POST', '/rest/api/latest/projects/plant/repos/control/pull-requests/7/merge?version=1', { 'content-type': 'application/json' }, new TextEncoder().encode('{}'))).toMatchObject({ status: 401, text: expect.stringContaining('AuthorisationException') })
  })
})

describe('an answer that says too much', () => {
  const path = '/api/v4/projects/plant%2Fcontrol'
  test('the credential in its body or in a header ends it', async () => {
    answer = () => json({ error: `the header was PRIVATE-TOKEN: ${TOKEN}` })
    const got = await of({ kind: 'gitlab' }).request(order('GET', path), null, never)
    const { search, body } = got
    const all = await new Response(body).bytes()
    expect(() => search.pass(all)).toThrow(GitFailure)
    answer = () => new Response('{}', { headers: { etag: `"${TOKEN}"`, 'content-type': 'application/json' } })
    expect(await failed(asked(of({ kind: 'gitlab' }), 'GET', path))).toBe('wrong_answer')
  })

  test('of whoever the credential belongs to, only what signs a commit', async () => {
    answer = () => json({ id: 3, username: 'relay-bot', name: 'Relay', email: 'relay@example.test', public_email: null, bot: true, is_admin: true, two_factor_enabled: false, last_sign_in_ip: '10.0.0.7' })
    expect(JSON.parse((await asked(of({ kind: 'gitlab' }), 'GET', '/api/v4/user')).text)).toEqual({ id: 3, username: 'relay-bot', name: 'Relay', email: 'relay@example.test', public_email: null, bot: true })
  })

  test('Bitbucket: only the own account of all that are found', async () => {
    const people = [{ id: 1, name: 'relay', displayName: 'Relay', emailAddress: 'relay@example.test', type: 'SERVICE', directoryName: 'LDAP' }, { id: 2, name: 'relay-admin', displayName: 'Ada', emailAddress: 'ada@example.test', type: 'NORMAL' }]
    answer = () => json({ values: people, isLastPage: true })
    const mine = of({ kind: 'bitbucket', account: 'relay' })
    expect(JSON.parse((await asked(mine, 'GET', '/rest/api/latest/users?filter=ada')).text)).toMatchObject({ size: 1, values: [{ id: 1, name: 'relay', displayName: 'Relay', emailAddress: 'relay@example.test', type: 'SERVICE' }] })
    expect(seen[0]!.path).toBe('/rest/api/latest/users?filter=relay&limit=100')
    // a token of a repository belongs to nobody
    expect(JSON.parse((await asked(of({ kind: 'bitbucket' }), 'GET', '/rest/api/latest/users?filter=ada')).text)).toMatchObject({ size: 0, values: [] })
  })
})

describe('the repositories of the file', () => {
  const project = (id: number, path: string, more: object = {}) => ({ id, path_with_namespace: path, default_branch: 'main', visibility: 'private', last_activity_at: '2026-12-01T10:00:00.000Z', archived: false, ...more })

  test('GitLab: single ones and all of a group, page after page; the nearest line decides about pushing', async () => {
    answer = (path) => {
      if (path === '/api/v4/user') return json({ username: 'relay-bot' })
      if (path === '/api/v4/projects/plant%2Fcontrol') return json(project(7, 'plant/control'))
      if (path.startsWith('/api/v4/groups/shop/projects')) return path.endsWith('page=1') ? json([project(8, 'shop/web'), project(9, 'shop/old', { archived: true })], { 'x-next-page': '2' }) : json([project(10, 'shop/sub/api', { visibility: 'public', default_branch: null }), project(11, 'shop/no-code', { repository_access_level: 'disabled' })], { 'x-next-page': '' })
      return new Response('{}', { status: 404 })
    }
    const one = of({ kind: 'gitlab', repositories: [{ path: 'plant/control', push: false }, { path: 'shop/*', push: true }, { path: 'shop/web', push: false }, { path: 'gone/away', push: true }] })
    expect(await one.repositories(never)).toEqual({
      account: 'relay-bot',
      more: false,
      repositories: [
        { externalId: '7', fullName: 'plant/control', clonePath: '/plant/control.git', webPath: '/plant/control', defaultBranch: 'main', private: true, archived: false, pushedAt: '2026-12-01T10:00:00.000Z', push: false },
        { externalId: '9', fullName: 'shop/old', clonePath: '/shop/old.git', webPath: '/shop/old', defaultBranch: 'main', private: true, archived: true, pushedAt: '2026-12-01T10:00:00.000Z', push: false },
        { externalId: '10', fullName: 'shop/sub/api', clonePath: '/shop/sub/api.git', webPath: '/shop/sub/api', defaultBranch: null, private: false, archived: false, pushedAt: '2026-12-01T10:00:00.000Z', push: true },
        { externalId: '8', fullName: 'shop/web', clonePath: '/shop/web.git', webPath: '/shop/web', defaultBranch: 'main', private: true, archived: false, pushedAt: '2026-12-01T10:00:00.000Z', push: false },
      ],
    })
  })

  test('Bitbucket: with the default branch of each, asked once', async () => {
    const repository = (id: number, key: string, slug: string, more: object = {}) => ({ id, slug, project: { key }, scmId: 'git', state: 'AVAILABLE', public: false, archived: false, ...more })
    answer = (path) => {
      if (path.endsWith('/default-branch')) return path.includes('/empty/') ? new Response('{}', { status: 404 }) : json({ id: 'refs/heads/trunk', displayId: 'trunk' })
      if (path.startsWith('/rest/api/latest/projects/PLANT/repos?')) return path.endsWith('start=0') ? json({ values: [repository(1, 'PLANT', 'control')], isLastPage: false, nextPageStart: 25 }) : json({ values: [repository(2, 'PLANT', 'empty'), repository(3, 'PLANT', 'broken', { state: 'INITIALISING' })], isLastPage: true })
      return new Response('{}', { status: 404 })
    }
    const one = of({ kind: 'bitbucket', repositories: [{ path: 'PLANT/*', push: true }] })
    const first = await one.repositories(never)
    expect(first.repositories.map((r) => [r.fullName, r.clonePath, r.defaultBranch, r.push])).toEqual([['PLANT/control', '/scm/plant/control.git', 'trunk', true], ['PLANT/empty', '/scm/plant/empty.git', null, true]])
    seen = []
    await one.repositories(never)
    expect(seen.filter((s) => s.path.endsWith('/default-branch')).map((s) => s.path)).toEqual(['/rest/api/latest/projects/PLANT/repos/empty/default-branch'])
  })

  test('Bitbucket: a server that asks to wait gives its list without the branches', async () => {
    answer = (path) => (path.endsWith('/default-branch') ? new Response('{}', { status: 429 }) : json({ values: [{ id: 1, slug: 'control', project: { key: 'PLANT' } }], isLastPage: true }))
    expect((await of({ kind: 'bitbucket', repositories: [{ path: 'PLANT/*', push: false }] }).repositories(never)).repositories).toMatchObject([{ fullName: 'PLANT/control', defaultBranch: null, push: false }])
  })

  test('another server: Git says which there are, and their branch', async () => {
    const list = (line: string) => new Response(`001e# service=git-upload-pack\n0000${line}`, { headers: { 'content-type': 'application/x-git-upload-pack-advertisement' } })
    answer = (path) => (path.startsWith('/team/app.git/') ? list(`00a0${'1'.repeat(40)} HEAD\0multi_ack symref=HEAD:refs/heads/développement agent=git\n`) : path.startsWith('/team/empty/') ? list(`00a0${'0'.repeat(40)} capabilities^{}\0multi_ack\n`) : new Response('', { status: 404 }))
    const got = await of({ kind: 'generic', repositories: [{ path: 'team/app.git', push: true }, { path: 'team/empty', push: false }, { path: 'team/gone', push: false }] }).repositories(never)
    expect(got.repositories.map((r) => [r.fullName, r.clonePath, r.defaultBranch, r.push])).toEqual([['team/app', '/team/app.git', 'développement', true], ['team/empty', '/team/empty', null, false]])
    expect(new Set(got.repositories.map((r) => r.externalId)).size).toBe(2)
  })

  test('another server: a repository that this account may not see takes nothing from the others; a sign-in that opens none is refused', async () => {
    const there = () => new Response('0000', { headers: { 'content-type': 'application/x-git-upload-pack-advertisement' } })
    const one = of({ kind: 'generic', repositories: [{ path: 'team/secret.git', push: false }, { path: 'team/app.git', push: true }] })
    answer = (path) => (path.startsWith('/team/app.git/') ? there() : new Response('', { status: 401 }))
    expect((await one.repositories(never)).repositories.map((r) => r.fullName)).toEqual(['team/app'])
    expect(await one.check(never)).toBeNull()
    answer = (path) => new Response('', { status: path.startsWith('/team/app.git/') ? 404 : 401 })
    expect(await failed(one.repositories(never))).toBe('credential_refused')
    expect(await one.check(never)).toBe('credential_refused')
  })

  test('the lines that nothing was found for are named, whatever the letters; one of a group is found with any repository of it', async () => {
    const lines = (...paths: string[]) => paths.map((path) => ({ path, push: false }))
    answer = (path) => (path.startsWith('/api/v4/projects/Plant%2FControl') ? json({ id: 7, path_with_namespace: 'plant/control', visibility: 'private' }) : path.startsWith('/api/v4/user') ? json({ username: 'relay' }) : path.startsWith('/api/v4/groups/') ? json([]) : new Response('', { status: 404 }))
    const gitlab = of({ kind: 'gitlab', repositories: lines('Plant/Control', 'plant/gone', 'tools/*') })
    expect(gitlab.notFound((await gitlab.repositories(never)).repositories)).toEqual(['plant/gone', 'tools/*'])
    answer = (path) => (path.startsWith('/team/app.git/') ? new Response('0000', { headers: { 'content-type': 'application/x-git-upload-pack-advertisement' } }) : new Response('', { status: 404 }))
    const plain = of({ kind: 'generic', repositories: lines('team/app.git', 'team/gone') })
    expect(plain.notFound((await plain.repositories(never)).repositories)).toEqual(['team/gone'])
  })

  test('more than a list may have', async () => {
    answer = (path) => {
      if (path === '/api/v4/user') return json({ username: 'relay-bot' })
      const page = Number(new URL(`http://x${path}`).searchParams.get('page'))
      return json(Array.from({ length: 100 }, (_, i) => project(page * 1000 + i, `shop/r-${page}-${i}`)), { 'x-next-page': String(page + 1) })
    }
    const got = await of({ kind: 'gitlab', repositories: [{ path: 'shop/*', push: false }] }).repositories(never)
    expect(got.more).toBe(true)
    expect(got.repositories).toHaveLength(2_000)
    // it stopped reading there
    expect(seen.length).toBeLessThan(25)
  })
})

describe('how a server is', () => {
  test.each<[string, Partial<GitServerConfig> & Pick<GitServerConfig, 'kind'>, () => Response, string | null]>([
    ['GitLab', { kind: 'gitlab' }, () => json({ username: 'relay-bot' }), null],
    ['Bitbucket', { kind: 'bitbucket' }, () => json({ values: [] }), null],
    ['a page that says yes to everything', { kind: 'gitlab' }, () => new Response('<html>Welcome</html>'), 'wrong_answer'],
    ['the API of something else', { kind: 'bitbucket' }, () => json({ hello: 1 }), 'wrong_answer'],
    ['a refused token', { kind: 'gitlab' }, () => new Response('{}', { status: 401 }), 'credential_refused'],
    ['a server that is being restarted', { kind: 'gitlab' }, () => new Response('', { status: 502 }), 'unreachable'],
    ['another server, with none of the repositories', { kind: 'generic' }, () => new Response('', { status: 404 }), 'places_closed'],
    ['another server whose page says yes', { kind: 'generic' }, () => new Response('<html>'), 'wrong_answer'],
    ['another server, with the repository', { kind: 'generic' }, () => new Response('0000', { headers: { 'content-type': 'application/x-git-upload-pack-advertisement; charset=utf-8' } }), null],
  ])('%s', async (_, over, said, problem) => {
    answer = said
    expect(await of(over).check(never)).toBe(problem as never)
  })

  test('what is told of it has no credential, and another list has another mark', () => {
    const one = of({ kind: 'gitlab', webhook: { secret: 'made-up-hook-secret' } })
    expect(one.told).toEqual({ ref: 'plant', name: 'Git of the plant', kind: 'gitlab', address: `http://127.0.0.1:${server.port}`, webhooks: true, list: expect.stringMatching(/^[0-9a-f]{16}$/) })
    expect(of({ kind: 'gitlab' }).told).toMatchObject({ webhooks: false, list: one.told.list })
    expect(of({ kind: 'gitlab', repositories: [{ path: 'plant/control', push: false }] }).told.list).not.toBe(one.told.list)
    expect([one.lists('PLANT/control'), one.lists('plant/secret')]).toEqual([true, false])
  })
})
