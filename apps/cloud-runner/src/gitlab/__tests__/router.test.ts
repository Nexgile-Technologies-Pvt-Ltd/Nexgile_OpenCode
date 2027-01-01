/**
 * RUN-19 step 4: which host serves a thread's requests. A folder by its `origin`, a request by its address: the
 * runner's GitHub through `gh`, a GitLab connection's project through GitLab's API, a repository of an Azure DevOps
 * connection (RPO-3.3) or of a Bitbucket connection (RPO-4) through that host's API, anything else "not available".
 */
import { describe, expect, test } from 'bun:test'
import type { CommandRunner, ThreadGitHost } from '@nexgile/server-core/github-host-hooks'
import { READ_ONLY_COPY_REASON } from '@nexgile/shared/threads/pull-requests'
import type { HostToken } from '../host-tokens.ts'
import { NOT_AVAILABLE_MESSAGE, RunnerThreadGitHost, azureRepositoryOf, azureRepositoryOfCoords, bitbucketRepositoryOf, bitbucketRepositoryOfCoords, gitLabProjectOf, gitLabProjectOfCoords, hostAndPath } from '../router.ts'
import { HostRequestError } from '../../host-rest.ts'
import type { ThreadGitLab } from '../thread-gitlab.ts'

const entry = (over: Partial<HostToken> = {}): HostToken => ({
  provider: 'gitlab', host: 'gitlab.example.com', protocol: 'https', pathPrefix: '', webBase: 'https://gitlab.example.com', webUrl: over.webBase ?? 'https://gitlab.example.com', apiBase: 'https://gitlab.example.com/api/v4',
  username: 'nexgile', token: 'not-read-here', authScheme: 'basic', expiresAt: null, repositories: ['acme/platform/api'], scopes: ['api'], ...over,
})

const SUB = entry({ host: 'git.example.com:8443', pathPrefix: 'gitlab', webBase: 'https://git.example.com:8443/gitlab', apiBase: 'https://git.example.com:8443/gitlab/api/v4', repositories: ['team/app'] })
const GENERIC = entry({ provider: 'generic', host: 'git.other.example', webBase: 'https://git.other.example', apiBase: null, repositories: ['x/y'] })
const AZURE_NAME = 'Contoso/Rückgaben & Zahlung/Web Shop'
const AZURE = entry({ provider: 'azure_devops', host: 'dev.azure.com', pathPrefix: 'Contoso', webBase: 'https://dev.azure.com/Contoso', apiBase: 'https://dev.azure.com/Contoso', authScheme: 'bearer', repositories: [AZURE_NAME, 'Contoso/Shop/Shop'] })
const AZURE_TWO = entry({ ...AZURE, pathPrefix: 'fabrikam', webBase: 'https://dev.azure.com/fabrikam', webUrl: 'https://dev.azure.com/fabrikam', apiBase: 'https://dev.azure.com/fabrikam', repositories: ['fabrikam/Shop/api'] })
const CLOUD_API = 'https://api.bitbucket.org/2.0'
const BITBUCKET = entry({ provider: 'bitbucket', host: 'bitbucket.org', pathPrefix: 'contoso', webBase: 'https://bitbucket.org/contoso', apiBase: CLOUD_API, authScheme: 'bearer', repositories: ['contoso/Shop', 'contoso/api'] })
const BITBUCKET_SERVER = entry({ provider: 'bitbucket', host: 'code.example.com:8443', pathPrefix: 'bitbucket', webBase: 'https://code.example.com:8443/bitbucket', apiBase: 'https://code.example.com:8443/bitbucket/rest', authScheme: 'bearer', repositories: ['PAY/shop', '~ada/notes'] })
const ENTRIES = [entry(), SUB, GENERIC, AZURE, AZURE_TWO, BITBUCKET, BITBUCKET_SERVER]
/** Uploaded code, as the platform serves it. */
const COPIES = ['https://app.nexgile.example/api/v1/git/upload/shop.git']

describe('hostAndPath', () => {
  test.each([
    ['https://gitlab.example.com/acme/api.git', { host: 'gitlab.example.com', hostname: 'gitlab.example.com', path: 'acme/api.git', ssh: false }],
    ['HTTPS://GitLab.Example.com:8443/a/b', { host: 'gitlab.example.com:8443', hostname: 'gitlab.example.com', path: 'a/b', ssh: false }],
    ['git@gitlab.example.com:acme/api.git', { host: 'gitlab.example.com', hostname: 'gitlab.example.com', path: 'acme/api.git', ssh: true }],
    ['gitlab.example.com:acme/api.git', { host: 'gitlab.example.com', hostname: 'gitlab.example.com', path: 'acme/api.git', ssh: true }],
    ['ssh://git@gitlab.example.com:2222/acme/api.git', { host: 'gitlab.example.com:2222', hostname: 'gitlab.example.com', path: 'acme/api.git', ssh: true }],
    ['https://gitlab.example.com/acme/my%20project', { host: 'gitlab.example.com', hostname: 'gitlab.example.com', path: 'acme/my project', ssh: false }],
  ])('%s', (url, expected) => {
    expect(hostAndPath(url)).toEqual(expected)
  })

  test.each(['', 'not a url', 'file:///srv/repo.git', 'ftp://h/a/b', 'https://h/a/%E0%A4%A'])('%j is unreadable', (url) => {
    expect(hostAndPath(url)).toBeNull()
  })
})

describe('gitLabProjectOf', () => {
  const project = (projectPath: string, e: HostToken = ENTRIES[0]!) => ({ apiBase: e.apiBase!, webBase: e.webBase, projectPath })

  test.each([
    ['https://gitlab.example.com/acme/platform/api.git', 'acme/platform/api'],
    ['https://gitlab.example.com/acme/platform/api', 'acme/platform/api'],
    ['https://gitlab.example.com/acme/platform/api/', 'acme/platform/api'],
    ['https://gitlab.example.com/acme/platform/api/-/merge_requests/12', 'acme/platform/api'],
    ['https://gitlab.example.com/acme/platform/api/-/merge_requests/12#note_4', 'acme/platform/api'],
    ['git@gitlab.example.com:acme/platform/api.git', 'acme/platform/api'],
    ['ssh://git@gitlab.example.com:22/acme/platform/api.git', 'acme/platform/api'],
  ])('%s is %s on gitlab.example.com', (url, path) => {
    expect(gitLabProjectOf(url, ENTRIES)).toEqual(project(path))
  })

  test('a sub-path install: the https address carries the sub-path; an SSH remote names the host without the HTTPS port or the sub-path', () => {
    expect(gitLabProjectOf('https://git.example.com:8443/gitlab/team/app.git', ENTRIES)).toEqual(project('team/app', SUB))
    expect(gitLabProjectOf('https://git.example.com:8443/GitLab/team/app/-/merge_requests/3', ENTRIES)).toEqual(project('team/app', SUB))
    expect(gitLabProjectOf('git@git.example.com:team/app.git', ENTRIES)).toEqual(project('team/app', SUB))
    // Without the sub-path, or on another port, it is not this connection's
    expect(gitLabProjectOf('https://git.example.com:8443/team/app.git', ENTRIES)).toBeNull()
    expect(gitLabProjectOf('https://git.example.com/gitlab/team/app.git', ENTRIES)).toBeNull()
  })

  test.each([
    'https://github.com/acme/api.git',
    'https://git.other.example/x/y.git',
    'https://gitlab.example.com/acme',
    'https://gitlab.example.com/acme/../etc',
    'https://evil.example/gitlab.example.com/acme/api',
    'http://gitlab.example.com.evil.example/acme/api',
  ])('%s is no GitLab connection\'s project', (url) => {
    expect(gitLabProjectOf(url, ENTRIES)).toBeNull()
  })
})

describe('gitLabProjectOfCoords', () => {
  test('the chip\'s coordinates: the host without its port, the project in the connection\'s list', () => {
    expect(gitLabProjectOfCoords({ host: 'gitlab.example.com', owner: 'acme/platform', repo: 'api' }, ENTRIES)).toEqual({ apiBase: ENTRIES[0]!.apiBase!, webBase: ENTRIES[0]!.webBase, projectPath: 'acme/platform/api' })
    expect(gitLabProjectOfCoords({ host: 'GIT.example.com', owner: 'Team', repo: 'App' }, ENTRIES)?.apiBase).toBe(SUB.apiBase!)
    expect(gitLabProjectOfCoords({ host: 'gitlab.example.com', owner: 'acme', repo: 'other' }, ENTRIES)).toBeNull()
    expect(gitLabProjectOfCoords({ host: 'git.other.example', owner: 'x', repo: 'y' }, ENTRIES)).toBeNull()
    expect(gitLabProjectOfCoords({ host: 'gitlab.example.com', owner: 'acme/..', repo: 'api' }, ENTRIES)).toBeNull()
  })
})

describe('azureRepositoryOf', () => {
  const web = { webBase: 'https://dev.azure.com/Contoso', project: 'Rückgaben & Zahlung', repository: 'Web Shop', fullName: AZURE_NAME }

  test.each([
    'https://dev.azure.com/Contoso/R%C3%BCckgaben%20%26%20Zahlung/_git/Web%20Shop',
    'https://dev.azure.com/contoso/r%C3%BCckgaben%20%26%20zahlung/_git/web%20shop',
    'https://contoso@dev.azure.com/Contoso/R%C3%BCckgaben%20%26%20Zahlung/_git/Web%20Shop',
    'https://dev.azure.com/Contoso/R%C3%BCckgaben%20%26%20Zahlung/_git/Web%20Shop/pullrequest/12',
    'https://dev.azure.com/Contoso/R%C3%BCckgaben%20%26%20Zahlung/_git/Web%20Shop/pullrequest/12?_a=files',
  ])('%s is the repository as the connection lists it', (url) => {
    expect(azureRepositoryOf(url, ENTRIES)).toEqual(web)
  })

  test('the short address of a repository with its project\'s name, and another organisation on the same host', () => {
    expect(azureRepositoryOf('https://dev.azure.com/Contoso/_git/Shop', ENTRIES)).toMatchObject({ project: 'Shop', repository: 'Shop' })
    expect(azureRepositoryOf('https://dev.azure.com/fabrikam/Shop/_git/api', ENTRIES)).toEqual({ webBase: 'https://dev.azure.com/fabrikam', project: 'Shop', repository: 'api', fullName: 'fabrikam/Shop/api' })
  })

  test.each([
    'https://dev.azure.com/Contoso/Shop/_git/not-listed',
    'https://dev.azure.com/other/Shop/_git/api',
    'https://dev.azure.com/Contoso/Shop',
    'https://dev.azure.com/Contoso/Shop/_workitems/edit/3',
    'https://evil.example/Contoso/Shop/_git/Shop',
    'https://dev.azure.com.evil.example/Contoso/Shop/_git/Shop',
    'git@ssh.dev.azure.com:v3/Contoso/Shop/Shop',
    'https://github.com/acme/api.git',
    'nonsense',
  ])('%s is none of them', (url) => {
    expect(azureRepositoryOf(url, ENTRIES)).toBeNull()
  })

  test('the chat chip\'s coordinates', () => {
    expect(azureRepositoryOfCoords({ host: 'dev.azure.com', owner: 'contoso/rückgaben & zahlung', repo: 'web shop' }, ENTRIES)).toEqual(web)
    expect(azureRepositoryOfCoords({ host: 'dev.azure.com', owner: 'contoso/shop', repo: 'other' }, ENTRIES)).toBeNull()
    expect(azureRepositoryOfCoords({ host: 'gitlab.example.com', owner: 'contoso/shop', repo: 'shop' }, ENTRIES)).toBeNull()
  })
})

describe('bitbucketRepositoryOf', () => {
  const cloud = { product: 'cloud', apiBase: CLOUD_API, webBase: 'https://bitbucket.org/contoso', fullName: 'contoso/Shop' } as const
  const server = { product: 'data_center', apiBase: 'https://code.example.com:8443/bitbucket/rest', webBase: 'https://code.example.com:8443/bitbucket', fullName: 'PAY/shop' } as const

  test.each([
    'https://bitbucket.org/contoso/Shop.git',
    'https://bitbucket.org/Contoso/shop',
    'https://x-token-auth@bitbucket.org/contoso/Shop.git',
    'https://bitbucket.org/contoso/Shop/pull-requests/12',
    'https://bitbucket.org/contoso/Shop/pull-requests/12/diff#comment-4',
  ])('%s', (url) => {
    expect(bitbucketRepositoryOf(url, ENTRIES)).toEqual(cloud)
  })

  test.each([
    'https://code.example.com:8443/bitbucket/scm/pay/shop.git',
    'https://code.example.com:8443/bitbucket/projects/PAY/repos/shop',
    'https://code.example.com:8443/bitbucket/projects/PAY/repos/shop/pull-requests/3/overview',
  ])('%s', (url) => {
    expect(bitbucketRepositoryOf(url, ENTRIES)).toEqual(server)
  })

  test("a person's own repository of a server", () => {
    expect(bitbucketRepositoryOf('https://code.example.com:8443/bitbucket/users/ada/repos/notes', ENTRIES)).toEqual({ ...server, fullName: '~ada/notes' })
    expect(bitbucketRepositoryOf('https://code.example.com:8443/bitbucket/scm/~ada/notes.git', ENTRIES)).toEqual({ ...server, fullName: '~ada/notes' })
  })

  test.each([
    'https://bitbucket.org/contoso/not-listed.git',
    'https://bitbucket.org/fabrikam/Shop.git',
    'https://bitbucket.org/contoso',
    'https://bitbucket.org/contoso/Shop/issues/3',
    'https://bitbucket.org.evil.example/contoso/Shop',
    'git@bitbucket.org:contoso/Shop.git',
    'https://code.example.com/bitbucket/scm/pay/shop.git',
    'https://code.example.com:8443/scm/pay/shop.git',
    'https://code.example.com:8443/other/scm/pay/shop.git',
    'https://github.com/contoso/Shop',
    '',
  ])('%j is none of the connections', (url) => {
    expect(bitbucketRepositoryOf(url, ENTRIES)).toBeNull()
  })

  test("the chat chip's coordinates, of a server without its port", () => {
    expect(bitbucketRepositoryOfCoords({ host: 'bitbucket.org', owner: 'Contoso', repo: 'shop' }, ENTRIES)).toEqual(cloud)
    expect(bitbucketRepositoryOfCoords({ host: 'code.example.com', owner: 'pay', repo: 'shop' }, ENTRIES)).toEqual(server)
    expect(bitbucketRepositoryOfCoords({ host: 'bitbucket.org', owner: 'contoso', repo: 'other' }, ENTRIES)).toBeNull()
  })
})

describe('RPO-9: servers behind relays', () => {
  const at = (id: string) => `https://app.nexgile.test/api/v1/git-relay/${id}`
  const relayed = (id: string, over: Partial<HostToken>) => entry({ host: 'app.nexgile.test', pathPrefix: `api/v1/git-relay/${id}`, webBase: at(id), apiBase: `${at(id)}/api/v4`, repositories: ['plant/control'], ...over })
  const PLANT = relayed('one', { webUrl: 'https://git.plant.internal:8443' })
  const OFFICE = relayed('two', { webUrl: 'https://git.office.internal/gitlab' })
  const SHOP = relayed('three', { webUrl: 'https://code.plant.internal', provider: 'bitbucket', apiBase: `${at('three')}/rest`, repositories: ['PLANT/control'] })
  const ALL = [entry(), PLANT, OFFICE, SHOP]

  test.each([
    ['the address that the runner clones', `${at('one')}/plant/control.git`, PLANT],
    ['the same project of the other server', `${at('two')}/plant/control.git`, OFFICE],
    ["a merge request's page, as people open it", 'https://git.plant.internal:8443/plant/control/-/merge_requests/7', PLANT],
    ['one of a server with a path', 'https://git.office.internal/gitlab/plant/control/-/merge_requests/7', OFFICE],
    ["an SSH remote with the server's own name", 'git@git.plant.internal:plant/control.git', PLANT],
  ])('GitLab: %s leads through its relay, and links lead to the server', (_, url, server) => {
    expect(gitLabProjectOf(url, ALL)).toEqual({ apiBase: server.apiBase!, webBase: server.webUrl, projectPath: 'plant/control' })
  })

  test('Bitbucket: its clone address and its pages', () => {
    const ref = { product: 'data_center' as const, apiBase: `${at('three')}/rest`, webBase: 'https://code.plant.internal', fullName: 'PLANT/control' }
    expect(bitbucketRepositoryOf(`${at('three')}/scm/plant/control.git`, ALL)).toEqual(ref)
    expect(bitbucketRepositoryOf('https://code.plant.internal/projects/PLANT/repos/control/pull-requests/5', ALL)).toEqual(ref)
  })

  test('an address that only begins like the one of a server is not of it', () => {
    for (const url of ['https://git.plant.internal/plant/control', 'https://git.plant.internal:84430/plant/control', 'https://git.office.internal/gitlab2/plant/control', `${at('four')}/plant/control.git`]) expect([url, gitLabProjectOf(url, ALL)]).toEqual([url, null])
  })
})

describe('RunnerThreadGitHost', () => {
  /** A host whose every method records its name and which host answered. */
  function recording(name: string, calls: string[]): ThreadGitHost & ThreadGitLab {
    const rec = (method: string) => async () => {
      calls.push(`${name}.${method}`)
      return method === 'mergeMethod' ? 'merge' : method === 'baseFailingChecks' ? { branch: 'main', sha: 'x', names: ['ci'] } : undefined
    }
    const methods = ['prForBranch', 'prCreate', 'branchOnRemote', 'prBody', 'prEditBody', 'prView', 'prInlineComments', 'viewerLogin', 'mergeMethod', 'prMerge', 'baseFailingChecks', 'checkAt', 'prSetBase', 'prReopen']
    return Object.fromEntries(methods.map(m => [m, rec(m)])) as unknown as ThreadGitHost & ThreadGitLab
  }

  function router(origins: Record<string, string | null>, githubHost = 'github.com') {
    const calls: string[] = []
    const run: CommandRunner = async (_command, args, opts) => {
      const origin = origins[opts?.cwd ?? '']
      expect(args).toEqual(['remote', 'get-url', 'origin'])
      return origin ? { code: 0, stdout: `${origin}\n`, stderr: '' } : { code: 2, stdout: '', stderr: 'error: No such remote' }
    }
    const r = new RunnerThreadGitHost({ github: recording('github', calls), gitlab: recording('gitlab', calls), azure_devops: recording('azure', calls), bitbucket: recording('bitbucket', calls), githubHost: () => githubHost, entries: () => ENTRIES, copies: () => COPIES, run })
    return { r, calls }
  }

  const ORIGINS = {
    '/w/gh': 'https://github.com/acme/api.git',
    '/w/gl': 'https://gitlab.example.com/acme/platform/api.git',
    '/w/az': 'https://dev.azure.com/Contoso/R%C3%BCckgaben%20%26%20Zahlung/_git/Web%20Shop',
    '/w/az-gone': 'https://dev.azure.com/Contoso/Shop/_git/not-listed',
    '/w/bb': 'https://bitbucket.org/contoso/Shop.git',
    '/w/bb-gone': 'https://bitbucket.org/contoso/gone.git',
    '/w/gl-ssh': 'git@gitlab.example.com:acme/platform/api.git',
    '/w/generic': 'https://git.other.example/x/y.git',
    '/w/upload': 'https://app.nexgile.example/api/v1/git/upload/shop.git',
    '/w/upload-other': 'https://app.nexgile.example/api/v1/git/upload/shop-2.git',
    '/w/none': null,
  }

  test('a folder\'s calls go to the host of its origin; requestsBy says who opens its requests', async () => {
    const { r, calls } = router(ORIGINS)
    await r.prForBranch('/w/gh', 'b')
    await r.prCreate('/w/gl', { head: 'b', title: 't', body: 'b' })
    await r.branchOnRemote('/w/gl-ssh', 'b')
    await r.prCreate('/w/az', { head: 'b', title: 't', body: 'b' })
    await r.prCreate('/w/bb', { head: 'b', title: 't', body: 'b' })
    expect(calls).toEqual(['github.prForBranch', 'gitlab.prCreate', 'gitlab.branchOnRemote', 'azure.prCreate', 'bitbucket.prCreate'])
    // Azure DevOps' are pull requests, which the runner opens and merges
    expect(await r.requestsBy('/w/az')).toBe('azure_devops')
    expect(await r.requestsBy('/w/az-gone')).toBe('agent')
    expect(await r.requestsBy('/w/bb')).toBe('bitbucket')
    expect(await r.requestsBy('/w/bb-gone')).toBe('agent')
    expect(await r.requestsBy('/w/gh')).toBe('agent')
    expect(await r.requestsBy('/w/gl')).toBe('gitlab')
    expect(await r.requestsBy('/w/gl-ssh')).toBe('gitlab')
    expect(await r.requestsBy('/w/generic')).toBe('agent')
    expect(await r.requestsBy('/w/none')).toBe('agent')
  })

  test('a git that gave no answer in time says nothing about the host: nobody takes that for "the agent opens its requests"', async () => {
    const run: CommandRunner = async () => ({ code: null, stdout: '', stderr: 'Timed out after 10 s.' })
    const nothing = recording('other', [])
    const r = new RunnerThreadGitHost({ github: nothing, gitlab: nothing, azure_devops: nothing, bitbucket: nothing, githubHost: () => 'github.com', entries: () => ENTRIES, copies: () => COPIES, run })
    for (const ask of [() => r.requestsBy('/w/bb'), () => r.prForBranch('/w/bb', 'b'), () => r.branchOnRemote('/w/bb', 'b')]) {
      await expect(ask()).rejects.toThrow('Git did not say where origin is. Timed out after 10 s.')
    }
  })

  describe('in the name of who asked (PRQ-6)', () => {
    const branch = { head: 'nexgile/fix', base: 'main', title: 'Fix', body: 'Why' }
    const by = { sessionId: 'chat' }
    function named(opened: { number: number; url: string } | null, shown: Array<Record<string, unknown> | null> = [null, null]) {
      const calls: unknown[] = []
      const github = { prForBranch: async () => shown.shift() ?? null, prCreate: async () => { calls.push('by our bot'); return { number: 1 } } } as unknown as ThreadGitHost
      const run: CommandRunner = async (_command, args) => ({ code: 0, stdout: args[0] === 'remote' ? 'https://github.com/acme/api.git\n' : 'origin/trunk\n', stderr: '' })
      const nothing = recording('other', [])
      const r = new RunnerThreadGitHost({ github, gitlab: nothing, azure_devops: nothing, bitbucket: nothing, githubHost: () => 'github.com', entries: () => ENTRIES, copies: () => COPIES, run, openAsPerson: async (...asked) => { calls.push(asked); return opened } })
      return { r, calls }
    }

    test('is opened by the platform; the base is the one of the clone where none is named', async () => {
      const { r, calls } = named({ number: 7, url: 'https://github.com/acme/api/pull/7' })
      expect(await r.prCreate('/w/gh', { ...branch, by })).toMatchObject({ number: 7, url: 'https://github.com/acme/api/pull/7', title: 'Fix', state: 'open' })
      await r.prCreate('/w/gh', { ...branch, base: undefined, by })
      expect(calls).toEqual([
        [by, 'https://github.com/acme/api.git', { ...branch, draft: false }],
        [by, 'https://github.com/acme/api.git', { ...branch, base: 'trunk', draft: false }],
      ])
    })

    test('stays with our bot where the person\'s name does not count, or nobody is named', async () => {
      const { r, calls } = named(null)
      await r.prCreate('/w/gh', { ...branch, by })
      await r.prCreate('/w/gh', branch)
      expect(calls).toEqual([[by, 'https://github.com/acme/api.git', { ...branch, draft: false }], 'by our bot', 'by our bot'])
    })

    test('a refusal is the answer, never our bot', async () => {
      const { r, calls } = named(null)
      r['o'].openAsPerson = async () => { throw new Error('Link your GitHub account again.') }
      await expect(r.prCreate('/w/gh', { ...branch, by })).rejects.toThrow('Link your GitHub account again.')
      expect(calls).toEqual([])
    })

    test('one that is open already is the answer, and one that was closed is not', async () => {
      const open = { number: 3, state: 'draft' }
      expect(await named(null, [open]).r.prCreate('/w/gh', { ...branch, by })).toMatchObject(open)
      const { r, calls } = named({ number: 8, url: 'u' }, [{ number: 3, state: 'closed' }, { number: 8, state: 'open', checks: 'pending' }])
      expect(await r.prCreate('/w/gh', { ...branch, by })).toMatchObject({ number: 8, checks: 'pending' })
      expect(calls).toHaveLength(1)
    })
  })

  test('before our bot merges, the people it merges for are asked about, with the clone address; a no is the answer, and no host is called (CTL-5)', async () => {
    const { r, calls } = router(ORIGINS)
    const asked: unknown[] = []
    let no: string | null = null
    r['o'].mayWrite = async (...about) => { asked.push(about); if (no) throw new Error(no) }
    const gl = { number: 2, url: 'https://gitlab.example.com/acme/platform/api/-/merge_requests/2', repo: 'acme/platform/api' }
    await r.prMerge('/w/gl', gl, { method: 'merge', head: 'a'.repeat(40), for: ['olivia'] })
    await r.prMerge('/w/gl', gl, { method: 'merge', head: 'a'.repeat(40) })
    expect(asked).toEqual([[['olivia'], ORIGINS['/w/gl']], [[], ORIGINS['/w/gl']]])
    expect(calls.splice(0)).toEqual(['gitlab.prMerge', 'gitlab.prMerge'])
    await r.mayWrite('/w/gl', ['olivia'])
    no = 'GitLab lets Olivia only read acme/platform/api.'
    await expect(r.mayWrite('/w/gl', ['olivia'])).rejects.toThrow(no)
    await expect(r.prMerge('/w/gl', gl, { method: 'merge', head: 'a'.repeat(40), for: ['olivia'] })).rejects.toThrow(no)
    expect(calls).toEqual([])
  })

  test('a request\'s calls go to the host of its address', async () => {
    const { r, calls } = router(ORIGINS)
    const gh = { number: 1, url: 'https://github.com/acme/api/pull/1', repo: 'acme/api' }
    const gl = { number: 2, url: 'https://gitlab.example.com/acme/platform/api/-/merge_requests/2', repo: 'acme/platform/api' }
    await r.prView('/w/gh', gh)
    await r.prView('/w/gl', gl)
    await r.prBody('/w/gl', gl)
    await r.prEditBody('/w/gl', gl, 'x')
    await r.prInlineComments('/w/gl', gl)
    await r.viewerLogin('/w/gl', gl)
    expect(await r.mergeMethod('/w/gl', gl)).toBe('merge')
    await r.prMerge('/w/gh', gh, { method: 'squash', head: 'a'.repeat(40) })
    expect(await r.baseFailingChecks('/w/gh', gh, 'main')).toEqual({ branch: 'main', sha: 'x', names: ['ci'] })
    const az = { number: 3, url: `${ORIGINS['/w/az']}/pullrequest/3`, repo: AZURE_NAME }
    await r.prView('/w/az', az)
    await r.prMerge('/w/az', az, { method: 'merge', head: 'a'.repeat(40) })
    expect(calls.splice(-2)).toEqual(['azure.prView', 'azure.prMerge'])
    const bb = { number: 4, url: 'https://bitbucket.org/contoso/Shop/pull-requests/4', repo: 'contoso/Shop' }
    await r.prInlineComments('/w/bb', bb)
    await r.prMerge('/w/bb', bb, { method: 'merge', head: 'a'.repeat(40) })
    expect(calls.splice(-2)).toEqual(['bitbucket.prInlineComments', 'bitbucket.prMerge'])
    // AUT-7: a check of a commit is asked for where the folder comes from
    for (const folder of ['/w/gh', '/w/gl', '/w/az', '/w/bb']) await r.checkAt(folder, 'a'.repeat(40), 'build', 'main')
    expect(calls.splice(-4)).toEqual(['github.checkAt', 'gitlab.checkAt', 'azure.checkAt', 'bitbucket.checkAt'])
    // PRQ-10: where a part of a stack goes
    for (const pr of [gh, gl, az, bb]) await r.prSetBase('/w/gh', pr, 'main')
    for (const pr of [gh, gl, az, bb]) await r.prReopen('/w/gh', pr)
    expect(calls.splice(-8)).toEqual(['prSetBase', 'prReopen'].flatMap(method => ['github', 'gitlab', 'azure', 'bitbucket'].map(host => `${host}.${method}`)))
    await expect(r.checkAt('/w/az-gone', 'a'.repeat(40), 'build')).rejects.toThrow(NOT_AVAILABLE_MESSAGE)
    expect(calls).toEqual(['github.prView', 'gitlab.prView', 'gitlab.prBody', 'gitlab.prEditBody', 'gitlab.prInlineComments', 'gitlab.viewerLogin', 'gitlab.mergeMethod', 'github.prMerge', 'github.baseFailingChecks'])
  })

  test('any other host: "Merge requests are not available for this Git host", and no host is called', async () => {
    const { r, calls } = router(ORIGINS)
    for (const cwd of ['/w/generic', '/w/none', '/w/az-gone', '/w/bb-gone']) {
      const error = await r.prForBranch(cwd, 'b').catch(e => e)
      expect(error).toBeInstanceOf(HostRequestError)
      expect(error.message).toBe(NOT_AVAILABLE_MESSAGE)
    }
    await expect(r.prView('/w/gl', { number: 1, url: 'https://git.other.example/x/y/pull/1', repo: 'x/y' })).rejects.toThrow(NOT_AVAILABLE_MESSAGE)
    expect(calls).toEqual([])
  })

  test('RPO-17: a read-only copy of uploaded code has no requests, no branch of it is pushed, and what is asked for is refused with the reason', async () => {
    const { r, calls } = router(ORIGINS)
    expect(await r.requestsBy('/w/upload')).toBe('none')
    expect(await r.prForBranch('/w/upload', 'b')).toBeUndefined()
    expect(await r.branchOnRemote('/w/upload', 'b')).toBe(false)
    const error = await r.prCreate('/w/upload', { head: 'b', title: 't', body: 'b' }).catch(e => e)
    expect(error).toBeInstanceOf(HostRequestError)
    expect(error.message).toBe(READ_ONLY_COPY_REASON)
    expect(calls).toEqual([])
    // written another way it is the same one; another repository there is none
    expect(['HTTPS://App.Nexgile.example/api/v1/git/upload/shop', 'https://app.nexgile.example/api/v1/git/upload/shop.git/'].map(url => r.kindOf(url))).toEqual(['copy', 'copy'])
    expect(await r.requestsBy('/w/upload-other')).toBe('agent')
  })

  test('the runner\'s GitHub may be GitHub Enterprise or the fake, with its port', async () => {
    const { r } = router({}, 'ghe.example.com:8443')
    expect(r.kindOf('https://ghe.example.com:8443/acme/api.git')).toBe('github')
    expect(r.kindOf('git@ghe.example.com:acme/api.git')).toBe('github')
    expect(r.kindOf('https://github.com/acme/api.git')).toBe('other')
    expect(r.kindOf('https://gitlab.example.com/acme/platform/api.git')).toBe('gitlab')
    expect(r.kindOf('nonsense')).toBe('other')
  })

  test('a GitLab connection that is gone: its folders are no longer GitLab\'s', async () => {
    let entries: HostToken[] = ENTRIES
    const calls: string[] = []
    const run: CommandRunner = async () => ({ code: 0, stdout: 'https://gitlab.example.com/acme/platform/api.git\n', stderr: '' })
    const r = new RunnerThreadGitHost({ github: recording('github', calls), gitlab: recording('gitlab', calls), azure_devops: recording('azure', calls), bitbucket: recording('bitbucket', calls), githubHost: () => 'github.com', entries: () => entries, copies: () => [], run })
    expect(await r.requestsBy('/w')).toBe('gitlab')
    entries = []
    expect(await r.requestsBy('/w')).toBe('agent')
    await expect(r.prForBranch('/w', 'b')).rejects.toThrow(NOT_AVAILABLE_MESSAGE)
  })

  test('a base without baseFailingChecks answers none', async () => {
    const calls: string[] = []
    const gitlab = recording('gitlab', calls) as unknown as Record<string, unknown>
    delete gitlab.baseFailingChecks
    const r = new RunnerThreadGitHost({ github: recording('github', calls), gitlab: gitlab as unknown as ThreadGitLab, azure_devops: recording('azure', calls), bitbucket: recording('bitbucket', calls), githubHost: () => 'github.com', entries: () => ENTRIES, copies: () => COPIES, run: async () => ({ code: 0, stdout: '', stderr: '' }) })
    expect(await r.baseFailingChecks('/w', { number: 1, url: 'https://gitlab.example.com/acme/platform/api/-/merge_requests/1', repo: 'acme/platform/api' }, 'main')).toEqual({ branch: 'main', sha: '', names: [] })
  })
})
