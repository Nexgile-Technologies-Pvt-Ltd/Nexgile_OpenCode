/** CTL-5: what the Git hosts answer, and what we read in it. Only an answer that says so opens a repository; the whole way is in test/repository-rights.integration.ts. */
import { describe, expect, test } from 'bun:test'
import type { GitHubRequest } from '../../git/github/client.ts'
import type { GitServices } from '../../git/index.ts'
import type { FetchRules } from '../../git/gitlab.ts'
import { azureAsker, bitbucketAsker, gitHubAsker, gitLabAsker, type Asked, type Asker, type Question } from '../ask.ts'

interface Answer { status?: number; headers?: Record<string, string>; json?: unknown }
const asked = (...of: Array<[hostId: string, fullName: string]>): Asked[] => of.map(([hostId, fullName]) => ({ id: `our-${hostId}`, hostId, fullName, installation: '9' }))
const question = (baseUrl: string, repositories: Asked[]): Question => ({ baseUrl, token: 'made-up', repositories, signal: new AbortController().signal })
const said = async (way: Promise<Set<string>>) => [...(await way)].sort()

/** A host that gives `answer` to each address. */
function host(answer: (url: URL) => Answer): { rules: FetchRules; calls: string[] } {
  const calls: string[] = []
  const fetch = async (input: string): Promise<Response> => {
    const url = new URL(input)
    calls.push(url.pathname + url.search)
    const { status = 200, headers = {}, json = {} } = answer(url)
    return new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json', ...headers } })
  }
  return { rules: { resolve: async () => ['93.184.216.34'], fetch }, calls }
}
const gitHub = (answer: (path: string) => Answer): Asker =>
  gitHubAsker({ client: { request: async (r: GitHubRequest) => { const { status = 200, headers, json } = answer(r.path); return { status, headers: new Headers(headers), data: json } } } } as unknown as Pick<GitServices, 'client'>)

describe('GitHub', () => {
  const at = (repositories: Asked[]) => question('https://github.com', repositories)
  const list = (...repositories: unknown[]): Answer => ({ json: { total_count: repositories.length, repositories } })

  test('a repository in the list is readable when its permission says so, and only then', async () => {
    const asker = gitHub(() => list({ id: 1, permissions: { pull: true } }, { id: 2, permissions: { pull: false } }, { id: 3 }, { id: 4, permissions: { pull: 'true' } }, { id: 9, permissions: { pull: true } }))
    expect(await said(asker.all(at(asked(['1', 'o/a'], ['2', 'o/b'], ['3', 'o/c'], ['4', 'o/d'], ['5', 'o/e']))))).toEqual(['our-1'])
  })

  test('a list that leaves out an organisation with its own sign-in is no list: the person signs in there first', async () => {
    const asker = gitHub(() => ({ ...list({ id: 1, permissions: { pull: true } }), headers: { 'x-github-sso': 'partial-results; organizations=21955855' } }))
    await expect(asker.all(at(asked(['1', 'o/a'])))).rejects.toMatchObject({ name: 'AccessRefused', reason: 'sso' })
  })

  test('the old name of a repository that moved belongs to another one now: that one opens nothing, and ours is looked for in the list', async () => {
    const paths: string[] = []
    const asker = gitHub((path) => {
      paths.push(path)
      return path.startsWith('/repos/') ? { json: { id: 77, permissions: { pull: true } } } : list({ id: 2, permissions: { pull: true } })
    })
    expect(await said(asker.few(at(asked(['1', 'o/a']))))).toEqual([])
    expect(await said(asker.few(at(asked(['2', 'o/b']))))).toEqual(['our-2'])
    expect(paths).toEqual(['/repos/o/a', '/user/installations/9/repositories', '/repos/o/b', '/user/installations/9/repositories'])
  })

  test('an answer without a number of repositories is none', async () => {
    await expect(gitHub(() => ({ json: { repositories: [] } })).all(at(asked(['1', 'o/a'])))).rejects.toMatchObject({ name: 'HostAway' })
  })
})

describe('the others', () => {
  const GITLAB = 'https://gitlab.example.com'
  const AZURE = 'https://dev.azure.com/contoso'
  const CLOUD = 'https://bitbucket.org'
  const SERVER = 'https://bitbucket.example.com'

  test('GitLab: to see a project is not to read its code', async () => {
    const nodes = [['1', { downloadCode: true }], ['2', { downloadCode: false }], ['3', null], ['4', { downloadCode: 1 }]].map(([id, userPermissions]) => ({ id: `gid://gitlab/Project/${id as string}`, userPermissions }))
    const { rules } = host(() => ({ json: { data: { projects: { nodes } } } }))
    expect(await said(gitLabAsker(rules).all(question(GITLAB, asked(['1', 'g/a'], ['2', 'g/b'], ['3', 'g/c'], ['4', 'g/d'], ['5', 'g/e']))))).toEqual(['our-1'])
  })

  test('Azure DevOps leads to its sign-in page when it takes the access no more', async () => {
    const { rules } = host(() => ({ status: 302, headers: { location: 'https://login.microsoftonline.com/' } }))
    for (const way of ['few', 'all'] as const) await expect(azureAsker(rules)[way](question(AZURE, asked(['1', 'contoso/p/a']))), way).rejects.toMatchObject({ name: 'AccessRefused', reason: 'ended' })
  })

  test('Azure DevOps: another repository than the one that was asked for opens nothing', async () => {
    const { rules } = host(() => ({ json: { id: 'AB-2' } }))
    expect(await said(azureAsker(rules).few(question(AZURE, asked(['ab-1', 'contoso/p/a'], ['ab-2', 'contoso/p/b']))))).toEqual(['our-ab-2'])
  })

  test('Bitbucket Cloud: each of its three permissions reads, a word that we do not know does not', async () => {
    const values = ['read', 'write', 'admin', 'none', undefined].map((permission, i) => ({ permission, repository: { uuid: `{U-${i}}` } }))
    const { rules, calls } = host((url) => (url.searchParams.get('page') === '2' ? { json: { values: values.slice(2) } } : { json: { values: values.slice(0, 2), next: `${url.href}&page=2` } }))
    expect(await said(bitbucketAsker(rules).all(question(CLOUD, asked(['u-0', 'w/a'], ['u-1', 'w/b'], ['u-2', 'w/c'], ['u-3', 'w/d'], ['u-4', 'w/e']))))).toEqual(['our-u-0', 'our-u-1', 'our-u-2'])
    expect(calls).toHaveLength(2)
  })

  test('Bitbucket Cloud: a next page at another host is not asked for with the access of the person', async () => {
    const { rules, calls } = host(() => ({ json: { values: [], next: 'https://elsewhere.example.com/2.0/next' } }))
    await expect(bitbucketAsker(rules).all(question(CLOUD, asked(['u-0', 'w/a'])))).rejects.toMatchObject({ name: 'HostAway' })
    expect(calls).toHaveLength(1)
  })

  test('Bitbucket Data Center: another repository at the address, or none, and ours is looked for in the list', async () => {
    for (const first of [{ json: { id: 77 } }, { status: 404 }] satisfies Answer[]) {
      const { rules } = host((url) => (url.pathname.endsWith('/repos') ? { json: { values: [{ id: 2 }], isLastPage: true } } : first))
      const ask = (...of: Parameters<typeof asked>) => said(bitbucketAsker(rules).few(question(SERVER, asked(...of))))
      expect(await ask(['1', 'K/a'])).toEqual([])
      expect(await ask(['2', 'K/b'])).toEqual(['our-2'])
    }
  })

  test('an answer that is neither a yes nor a no leaves what was known before', async () => {
    const { rules } = host(() => ({ status: 500 }))
    const one = asked(['1', 'a/b'])
    const asks = [() => gitLabAsker(rules).all(question(GITLAB, one)), () => azureAsker(rules).few(question(AZURE, one)), () => bitbucketAsker(rules).all(question(CLOUD, one)), () => bitbucketAsker(rules).few(question(SERVER, one))]
    for (const ask of asks) await expect(ask()).rejects.toMatchObject({ name: 'HostAway' })
  })
})
