/**
 * Connections to GitHub Issues and GitLab Issues without a database: how an address, a repository and a project are read,
 * which hosts are called, and the sign-in and the check against the made-up ones (`test/fakes/fake-github-issues.ts`,
 * `test/fakes/fake-gitlab-issues.ts`), which answer from the official schemas.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createFakeGithubIssues } from '../../../test/fakes/fake-github-issues.ts'
import { createFakeGitlabIssues } from '../../../test/fakes/fake-gitlab-issues.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import { checkConnection } from './check.ts'
import { ConnectionProblem, githubApi, githubOwnerAddressOf, githubRepositoryOf, gitlabAddressOf, gitlabProjectOf, mayCall, placesOf } from './kinds.ts'
import { openSession } from './session.ts'

const github = createFakeGithubIssues()
const ownGithub = createFakeGithubIssues({ address: 'https://github.fabrikam.test' })
const gitlab = createFakeGitlabIssues()
let server: SourceServer

beforeAll(async () => {
  server = await serveSources([github, ownGithub, gitlab])
  github.organisation('Contoso')
  github.repository('Contoso/shop', { reader: 'READ', editor: 'WRITE' })
  github.repository('Contoso/returns', { reader: 'READ' })
  github.repository('Contoso/hidden', { editor: 'WRITE' })
  github.repository('Contoso/no-issues', { reader: 'READ' }, { issues: false })
  github.token('reads', { person: 'reader' })
  github.token('code-only', { person: 'reader', issues: 'none' })
  github.token('writes', { person: 'editor', issues: 'write' })
  github.token('older', { person: 'reader', scopes: ['repo', 'read:org'] })
  github.token('nobody', { person: 'stranger' })
  ownGithub.organisation('Contoso')
  ownGithub.repository('Contoso/shop', { reader: 'READ' })
  ownGithub.token('reads', { person: 'reader' })

  gitlab.group('contoso')
  gitlab.project('contoso/shop', { reader: 'reporter' })
  gitlab.project('contoso/returns', { reader: 'guest' })
  gitlab.project('contoso/hidden', { editor: 'developer' })
  gitlab.token('reads', { username: 'reader' })
  gitlab.token('wide', { username: 'reader', scopes: ['api', 'read_user', 'write_repository'] })
  gitlab.token('code-only', { username: 'reader', scopes: ['read_repository'] })
  gitlab.token('nobody', { username: 'stranger' })
})
afterAll(() => server.stop())
beforeEach(() => {
  server.clearFaults()
  server.forget()
})

type Kind = 'github_issues' | 'gitlab_issues'
const ADDRESS: Record<Kind, string> = { github_issues: 'https://github.com/contoso', gitlab_issues: 'https://gitlab.com' }
const check = (kind: Kind, token: string, places: string[], address = ADDRESS[kind]) =>
  checkConnection(openSession(kind, { address, credential: 'token', places: placesOf(kind, places) }, { token }, { version: '1.2.3', now: Date.now, rules: { resolve: async () => ['93.184.215.14'], fetch: (input, init) => server.ask(input, init), timeoutMs: 2000 } }))
async function problem(run: () => unknown): Promise<string> {
  try {
    await run()
  } catch (err) {
    if (err instanceof ConnectionProblem) return err.code
    throw err
  }
  return 'none'
}

describe('what a person gives', () => {
  test("GitHub's owner: a name, or an address of the owner or of something they have", async () => {
    for (const given of ['contoso', ' contoso ', 'github.com/contoso', 'https://github.com/contoso/shop/issues/12?q=x', 'https://github.com/orgs/contoso/repositories']) expect([given, githubOwnerAddressOf(given)]).toEqual([given, 'https://github.com/contoso'])
    expect(githubOwnerAddressOf('https://contoso.ghe.com/shop-team/shop')).toBe('https://contoso.ghe.com/shop-team')
    expect(githubOwnerAddressOf('https://github.fabrikam.test/orgs/Contoso')).toBe('https://github.fabrikam.test/Contoso')
    for (const given of ['', 'https://github.com', 'https://github.com/settings/tokens', 'http://github.com/contoso', 'https://me:secret@github.com/contoso', 'https://github.com/-contoso']) expect([given, await problem(() => githubOwnerAddressOf(given))]).toEqual([given, 'address_invalid'])
  })

  test('a repository: its name, with its owner, or an address in it', () => {
    for (const given of ['shop', 'contoso/shop', 'https://github.com/contoso/shop', 'https://github.com/contoso/shop.git', 'https://github.com/contoso/shop/issues/12']) expect([given, githubRepositoryOf(given)]).toEqual([given, 'shop'])
    for (const given of ['', '..', 'a b', 'https://github.com/contoso', 'shop#12', 'x'.repeat(101)]) expect([given, githubRepositoryOf(given)]).toEqual([given, null])
    expect(placesOf('github_issues', ['shop', 'Shop', 'contoso/returns']).map((p) => p.ref)).toEqual(['shop', 'returns'])
  })

  test("a GitLab, and one of a company's own below a path", async () => {
    for (const given of ['gitlab.com', 'https://gitlab.com/', 'https://gitlab.com/contoso/shop/-/issues/12']) expect([given, gitlabAddressOf(given)]).toEqual([given, 'https://gitlab.com'])
    expect(gitlabAddressOf('https://dev.fabrikam.test/gitlab/')).toBe('https://dev.fabrikam.test/gitlab')
    for (const given of ['', 'http://gitlab.fabrikam.test', 'https://me:secret@gitlab.com']) expect([given, await problem(() => gitlabAddressOf(given))]).toEqual([given, 'address_invalid'])
  })

  test('a project of GitLab: its path, or an address in it', () => {
    for (const given of ['contoso/web/shop', '/contoso/web/shop/', 'https://gitlab.com/contoso/web/shop/-/issues/12', 'https://gitlab.com/contoso/web/shop.git']) expect([given, gitlabProjectOf(given)]).toEqual([given, 'contoso/web/shop'])
    for (const given of ['', 'shop', 'a b/c', 'contoso/../shop', 'contoso/shop#12']) expect([given, gitlabProjectOf(given)]).toEqual([given, null])
  })

  test('the hosts that may be called: where the interface is, and no other', () => {
    expect([githubApi('https://github.com/contoso'), githubApi('https://contoso.ghe.com/web'), githubApi('https://github.fabrikam.test/contoso')]).toEqual([
      { rest: 'https://api.github.com', graphql: 'https://api.github.com/graphql' },
      { rest: 'https://api.contoso.ghe.com', graphql: 'https://api.contoso.ghe.com/graphql' },
      { rest: 'https://github.fabrikam.test/api/v3', graphql: 'https://github.fabrikam.test/api/graphql' },
    ])
    const may = (kind: Kind, address: string, hosts: string[]) => hosts.map((host) => mayCall(kind, { address, places: [] }, host))
    expect(may('github_issues', 'https://github.com/contoso', ['api.github.com', 'github.com', 'raw.githubusercontent.com', 'api.contoso.ghe.com'])).toEqual([true, false, false, false])
    expect(may('github_issues', 'https://github.fabrikam.test/contoso', ['github.fabrikam.test', 'api.github.com'])).toEqual([true, false])
    expect(may('gitlab_issues', 'https://gitlab.com', ['gitlab.com', 'registry.gitlab.com'])).toEqual([true, false])
  })
})

describe('the check of GitHub Issues', () => {
  test('each repository by its name, one that is hidden or not there, and no issue is made', async () => {
    const found = await check('github_issues', 'reads', ['SHOP', 'returns', 'hidden', 'none'])
    expect([found.problem, found.missingRights, found.excessRights]).toEqual([null, [], []])
    expect(found.places.map((p) => [p.ref, p.access, p.writable])).toEqual([['shop', 'read', false], ['returns', 'read', false], ['hidden', 'none', false], ['none', 'none', false]])
    expect(found.places[0]!.id).toBeTruthy()
    expect((await check('github_issues', 'reads', ['hidden'])).problem).toBe('places_closed')
    expect((await check('github_issues', 'reads', [])).problem).toBeNull()
    expect(github.writes).toEqual([])
    expect(new Set(server.seen.map((r) => r.host))).toEqual(new Set(['api.github.com']))
    expect(new Set(server.seen.map((r) => r.userAgent))).toEqual(new Set(['ISV|Nexgile|Specs/1.2.3']))
  })

  test("a company's own server is asked at its own address", async () => {
    expect(await check('github_issues', 'reads', ['shop'], 'https://github.fabrikam.test/contoso')).toMatchObject({ problem: null, places: [{ ref: 'shop', access: 'read' }] })
    expect(server.seen.every((r) => r.host === 'github.fabrikam.test' && r.path.startsWith('/api/'))).toBe(true)
  })

  test('a token without the right on issues, one that may write, and an older one, whose scopes are named', async () => {
    for (const places of [['shop'], []]) expect(await check('github_issues', 'code-only', places)).toMatchObject({ problem: 'rights_missing', missingRights: ['Issues: Read-only'] })
    for (const places of [['shop'], []]) expect(await check('github_issues', 'writes', places)).toMatchObject({ problem: null, missingRights: [], excessRights: ['Issues: Read and write'] })
    expect(await check('github_issues', 'older', ['shop'])).toMatchObject({ problem: null, excessRights: ['repo', 'read:org'] })
    expect(github.writes).toEqual([])
  })

  test('an owner that is not there, an account that sees nothing, a token that is refused, a wait, a server that is down', async () => {
    expect(await problem(() => check('github_issues', 'reads', [], 'https://github.com/nobody-here'))).toBe('address_unknown')
    expect(await problem(() => check('github_issues', 'nobody', []))).toBe('places_closed')
    expect(await problem(() => check('github_issues', 'wrong', ['shop']))).toBe('credential_refused')
    server.fail({ path: '/', times: 20 }, { kind: 'status', status: 502 })
    expect(await problem(() => check('github_issues', 'reads', ['shop']))).toBe('unreachable')
    server.clearFaults()
    server.fail({ path: '/', times: 30 }, { kind: 'status', status: 429, retryAfter: 90 })
    expect(await problem(() => check('github_issues', 'reads', ['shop']))).toBe('too_many_requests')
  })
})

describe('the check of GitLab Issues', () => {
  test('each project by its path, one that is hidden or not there', async () => {
    const found = await check('gitlab_issues', 'reads', ['Contoso/Shop', 'contoso/returns', 'contoso/hidden', 'contoso/none'])
    expect([found.problem, found.missingRights, found.excessRights]).toEqual([null, [], []])
    expect(found.places.map((p) => [p.ref, p.access, p.writable])).toEqual([['contoso/shop', 'read', false], ['contoso/returns', 'read', false], ['contoso/hidden', 'none', false], ['contoso/none', 'none', false]])
    expect((await check('gitlab_issues', 'reads', ['contoso/hidden'])).problem).toBe('places_closed')
    expect((await check('gitlab_issues', 'reads', [])).problem).toBeNull()
    expect(gitlab.writes).toEqual([])
    expect(new Set(server.seen.map((r) => r.host))).toEqual(new Set(['gitlab.com']))
  })

  test('the scopes of the token: one that is missing, and each that is more than is needed', async () => {
    expect(await check('gitlab_issues', 'code-only', ['contoso/shop'])).toMatchObject({ problem: 'rights_missing', missingRights: ['read_api'] })
    expect(await check('gitlab_issues', 'wide', ['contoso/shop'])).toMatchObject({ problem: null, missingRights: [], excessRights: ['api', 'write_repository'] })
  })

  test('an older GitLab does not say the scopes: what can be read tells the rest', async () => {
    server.fail({ path: '/personal_access_tokens/self' }, { kind: 'status', status: 404 })
    expect(await check('gitlab_issues', 'reads', ['contoso/shop'])).toMatchObject({ problem: null, missingRights: [], excessRights: [] })
  })

  test('an account of no project, a token that is refused, a wait, a server that is down', async () => {
    expect(await problem(() => check('gitlab_issues', 'nobody', []))).toBe('places_closed')
    expect(await problem(() => check('gitlab_issues', 'wrong', ['contoso/shop']))).toBe('credential_refused')
    server.fail({ path: '/api/', times: 20 }, { kind: 'status', status: 502 })
    expect(await problem(() => check('gitlab_issues', 'reads', ['contoso/shop']))).toBe('unreachable')
    server.clearFaults()
    server.fail({ path: '/api/', times: 30 }, { kind: 'status', status: 429, retryAfter: 90 })
    expect(await problem(() => check('gitlab_issues', 'reads', ['contoso/shop']))).toBe('too_many_requests')
  })
})
