/**
 * QAL-1: what somebody does to a repository in its settings on GitHub (`POST /_dev/repos/:owner/:repo/change`): another name or account,
 * another default branch, archived, deleted; and the list of what the App was sent (`GET /app/hook/deliveries`), with one of them sent once more.
 */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync } from 'node:fs'
import { signAppJwt } from '../keys.ts'
import { git } from '../repos.ts'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'

setDefaultTimeout(30_000)

let gh: FakeGitHub
let received: Array<{ id: string; event: string; body: Record<string, any> }>
let answer: number | 'down'

beforeEach(async () => {
  received = []
  answer = 202
  gh = await startFakeGitHub({
    port: 0,
    webhookSecret: 'changes-secret',
    webhookTarget: async (req) => {
      if (answer === 'down') throw new Error('nobody is there')
      received.push({ id: req.headers.get('x-github-delivery')!, event: req.headers.get('x-github-event')!, body: await req.json() })
      return new Response('', { status: answer })
    },
  })
})
afterEach(() => gh.stop())

const call = async (method: string, path: string, body?: unknown, auth?: string) => {
  const res = await fetch(`${gh.apiUrl}${path}`, { method, redirect: 'manual', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await res.text()
  return { status: res.status, location: res.headers.get('location'), link: res.headers.get('link'), body: (text ? JSON.parse(text) : null) as any }
}
const app = () => `Bearer ${signAppJwt(gh.privateKeyPem, { iss: gh.appId })}`
const token = async () => `Bearer ${(await call('POST', `/app/installations/${gh.state.fixtures.installations[0]!.id}/access_tokens`, {}, app())).body.token}`
const change = (name: string, body: unknown) => call('POST', `/_dev/repos/${name}/change`, body)
const listed = async (query = '') => (await call('GET', `/app/hook/deliveries${query}`, undefined, app())).body as Array<Record<string, any>>

describe('a repository is another one', () => {
  it('has another name: the App is told, the old address leads to the new one, and its commits and pull requests are there', async () => {
    const auth = await token()
    const head = git(['rev-parse', 'refs/heads/main'], { cwd: gh.state.gitDir('acme-dev/hello-world') }).stdout.trim()
    const { id } = gh.state.repo('acme-dev/hello-world')!
    expect((await change('acme-dev/hello-world', { full_name: 'acme-dev/hello-earth' })).body).toEqual({ repository: 'acme-dev/hello-earth', default_branch: 'main', archived: false, told: ['renamed'] })
    expect(received.map((r) => [r.event, r.body.action, r.body.repository.id, r.body.repository.full_name])).toEqual([['repository', 'renamed', id, 'acme-dev/hello-earth']])
    const old = await call('GET', `/repos/acme-dev/hello-world/git/commits/${head}`, undefined, auth)
    expect([old.status, old.location]).toEqual([301, `${gh.apiUrl}/repos/acme-dev/hello-earth/git/commits/${head}`])
    expect((await call('GET', `/repos/acme-dev/hello-earth/git/commits/${head}`, undefined, auth)).body).toMatchObject({ sha: head })
    expect(existsSync(gh.state.gitDir('acme-dev/hello-world'))).toBe(false)
    const asked = async (more = '') => (await call('POST', '/graphql', { query: `query { repository(owner: "acme-dev", name: "hello-world"${more}) { nameWithOwner } }` }, auth)).body
    expect((await asked()).data.repository).toEqual({ nameWithOwner: 'acme-dev/hello-earth' })
    expect((await asked(', followRenames: false')).errors[0].message).toContain("Could not resolve to a Repository with the name 'acme-dev/hello-world'")
    expect((await call('GET', '/installation/repositories', undefined, auth)).body.repositories.map((r: { full_name: string }) => r.full_name)).toContain('acme-dev/hello-earth')
    // and back again: the first name is its own once more
    expect((await change('acme-dev/hello-earth', { full_name: 'acme-dev/hello-world' })).status).toBe(200)
    expect((await call('GET', '/repos/acme-dev/hello-world', undefined, auth)).status).toBe(200)
  })

  it('is refused under a name that is taken, is no name or is of nobody, and tells nothing', async () => {
    const other = gh.state.fixtures.repositories.find((r) => r.fullName.startsWith('acme-dev/') && r.fullName !== 'acme-dev/hello-world')!
    for (const [name, status] of [[other.fullName, 422], ['acme-dev/a b', 422], ['nobody-at-all/hello', 404]] as const) expect((await change('acme-dev/hello-world', { full_name: name })).status).toBe(status)
    expect((await change('acme-dev/none', { archived: true })).status).toBe(404)
    expect((await change('acme-dev/hello-world', { default_branch: 'nowhere' })).status).toBe(422)
    expect((await change('acme-dev/hello-world', {})).body.told).toEqual([])
    expect(received).toEqual([])
    expect(gh.state.repo('acme-dev/hello-world')).toBeDefined()
  })

  it('has another default branch', async () => {
    const cwd = gh.state.gitDir('acme-dev/hello-world')
    git(['branch', 'next', 'main'], { cwd })
    expect((await change('acme-dev/hello-world', { default_branch: 'next' })).body.told).toEqual(['edited'])
    expect(received.map((r) => [r.body.action, r.body.repository.default_branch])).toEqual([['edited', 'next']])
    // which is the one that a clone of it begins with
    expect(git(['symbolic-ref', 'HEAD'], { cwd }).stdout.trim()).toBe('refs/heads/next')
  })

  it('has a default branch with another name: the earlier one is gone, and open pull requests go into the new one', async () => {
    const cwd = gh.state.gitDir('acme-dev/hello-world')
    const auth = await token()
    const sha = git(['rev-parse', 'refs/heads/main'], { cwd }).stdout.trim()
    const commit = git(['-c', 'user.name=a', '-c', 'user.email=a@b.test', 'commit-tree', `${sha}^{tree}`, '-p', sha, '-m', 'one'], { cwd }).stdout.trim()
    git(['update-ref', 'refs/heads/one', commit], { cwd })
    const { number } = (await call('POST', '/repos/acme-dev/hello-world/pulls', { title: 'One', head: 'one', base: 'main' }, auth)).body
    received.length = 0
    expect((await change('acme-dev/hello-world', { rename_default_branch: 'one' })).status).toBe(422)
    expect((await change('acme-dev/hello-world', { rename_default_branch: 'trunk' })).body).toMatchObject({ default_branch: 'trunk', told: ['edited'] })
    expect(received.map((r) => [r.body.action, r.body.repository.default_branch])).toEqual([['edited', 'trunk']])
    expect([git(['symbolic-ref', 'HEAD'], { cwd }).stdout.trim(), git(['rev-parse', 'refs/heads/trunk'], { cwd }).stdout.trim(), gh.state.sha('acme-dev/hello-world', 'main') ?? null]).toEqual(['refs/heads/trunk', sha, null])
    expect((await call('GET', `/repos/acme-dev/hello-world/pulls/${number}`, undefined, auth)).body.base.ref).toBe('trunk')
  })

  it('is deleted: the App is told, and nobody finds it any more', async () => {
    const auth = await token()
    const { id } = gh.state.repo('acme-dev/hello-world')!
    expect((await change('acme-dev/hello-world', { deleted: true })).body).toMatchObject({ repository: 'acme-dev/hello-world', told: ['deleted'] })
    expect(received.map((r) => [r.event, r.body.action, r.body.repository.id])).toEqual([['repository', 'deleted', id]])
    expect((await call('GET', '/repos/acme-dev/hello-world', undefined, auth)).status).toBe(404)
    expect((await call('GET', '/installation/repositories', undefined, auth)).body.repositories.map((r: { full_name: string }) => r.full_name)).not.toContain('acme-dev/hello-world')
    expect((await fetch(`${gh.apiUrl}/acme-dev/hello-world.git/info/refs?service=git-upload-pack`, { headers: { authorization: auth } })).status).toBe(404)
    expect((await change('acme-dev/hello-world', { archived: true })).status).toBe(404)
  })

  it('is archived: everybody reads it, nobody writes to it; and is taken out of the archive again', async () => {
    const auth = await token()
    expect((await change('acme-dev/hello-world', { archived: true })).body).toMatchObject({ archived: true, told: ['archived'] })
    expect((await call('GET', '/repos/acme-dev/hello-world', undefined, auth)).body.archived).toBe(true)
    const branch = { ref: 'refs/heads/one', sha: git(['rev-parse', 'refs/heads/main'], { cwd: gh.state.gitDir('acme-dev/hello-world') }).stdout.trim() }
    const refused = await call('POST', '/repos/acme-dev/hello-world/git/refs', branch, auth)
    expect([refused.status, refused.body.message]).toEqual([403, 'Repository was archived so is read-only.'])
    const { body: { data } } = await call('POST', '/graphql', { query: 'query { repository(owner: "acme-dev", name: "hello-world") { id } }' }, auth)
    const opened = await call('POST', '/graphql', { query: 'mutation ($input: CreatePullRequestInput!) { createPullRequest(input: $input) { clientMutationId } }', variables: { input: { repositoryId: data.repository.id, title: 'One', headRefName: 'one', baseRefName: 'main' } } }, auth)
    expect(opened.body.errors[0].message).toBe('Repository was archived so is read-only.')
    expect((await change('acme-dev/hello-world', { archived: false })).body.told).toEqual(['unarchived'])
    expect((await call('POST', '/repos/acme-dev/hello-world/git/refs', branch, auth)).status).toBe(201)
  })
})

describe('what the App was sent', () => {
  it('lists each attempt, newest first and in pages, and sends one once more only when it is asked', async () => {
    answer = 'down'
    await change('acme-dev/hello-world', { archived: true })
    answer = 503
    await change('acme-dev/hello-world', { archived: false })
    answer = 202
    await change('acme-dev/hello-world', { archived: true })
    const all = await listed()
    expect(all.map((d) => [d.action, d.status_code, d.redelivery])).toEqual([['archived', 202, false], ['unarchived', 503, false], ['archived', 502, false]])
    expect((await listed('?status=failure')).map((d) => d.status_code)).toEqual([503, 502])
    const first = await call('GET', '/app/hook/deliveries?per_page=2', undefined, app())
    expect(first.body).toHaveLength(2)
    const next = /<([^>]+)>; rel="next"/.exec(first.link!)![1]!
    expect((await call('GET', next.slice(gh.apiUrl.length), undefined, app())).body.map((d: { id: number }) => d.id)).toEqual([all[2]!.id])

    received = []
    expect((await call('POST', `/app/hook/deliveries/${all[2]!.id}/attempts`, undefined, app())).status).toBe(202)
    while ((await listed()).length < 4) await Bun.sleep(5)
    expect(received.map((r) => [r.id, r.body.action])).toEqual([[all[2]!.guid, 'archived']])
    expect((await listed())[0]).toMatchObject({ guid: all[2]!.guid, redelivery: true, status_code: 202 })
    expect((await call('POST', '/app/hook/deliveries/1/attempts', undefined, app())).status).toBe(404)
  })

  it('is for the App alone', async () => {
    expect((await call('GET', '/app/hook/deliveries')).status).toBe(401)
    expect((await call('GET', '/app/hook/deliveries', undefined, await token())).status).toBe(401)
  })
})

describe('how a repository is merged (PRQ-10)', () => {
  const repo = 'acme-dev/hello-world'
  const open = async (title: string, head: string, base: string, files: Record<string, string>) => (await call('POST', `/_dev/pulls/${repo}`, { title, head, base, files })).body.number as number
  const put = async (number: number, merge_method: string) => call('PUT', `/repos/${repo}/pulls/${number}/merge`, { merge_method }, await token())
  const baseOf = async (number: number) => { const { body } = await call('GET', `/repos/${repo}/pulls/${number}`, undefined, await token()); return [body.state, body.base.ref] }

  it('only the allowed ways, and the branch of a merged one goes: what stood on it goes into what that was merged into, or is closed with a branch that nobody merged', async () => {
    expect((await change(repo, { merge_methods: ['squash'], delete_branch_on_merge: true })).status).toBe(200)
    expect((await call('GET', `/repos/${repo}`, undefined, await token())).body).toMatchObject({ allow_merge_commit: false, allow_squash_merge: true, allow_rebase_merge: false, delete_branch_on_merge: true })
    const first = await open('First', 'first', 'main', { 'a.txt': 'a\n' })
    const second = await open('Second', 'second', 'first', { 'b.txt': 'b\n' })
    const third = await open('Third', 'third', 'second', { 'c.txt': 'c\n' })
    expect(await put(first, 'merge')).toMatchObject({ status: 405, body: { message: 'Merge commits are not allowed on this repository.' } })
    expect((await put(first, 'squash')).body).toMatchObject({ merged: true })
    expect(gh.state.sha(repo, 'first')).toBeFalsy()
    expect(await baseOf(second)).toEqual(['open', 'main'])
    git(['update-ref', '-d', 'refs/heads/second'], { cwd: gh.state.gitDir(repo) })
    expect(await baseOf(third)).toEqual(['closed', 'second'])
  })
})
