/**
 * RUN-19 step 4: which host serves a thread's requests. A folder by its `origin`, a request by its address: the
 * runner's GitHub through `gh`, a GitLab connection's project through GitLab's API, anything else "not available".
 */
import { describe, expect, test } from 'bun:test'
import type { CommandRunner, ThreadGitHost } from '@nexgile/server-core/github-host-hooks'
import type { HostToken } from '../host-tokens.ts'
import { NOT_AVAILABLE_MESSAGE, RunnerThreadGitHost, gitLabProjectOf, gitLabProjectOfCoords, hostAndPath } from '../router.ts'
import { GitLabRequestError, type ThreadGitLab } from '../thread-gitlab.ts'

const entry = (over: Partial<HostToken> = {}): HostToken => ({
  provider: 'gitlab', host: 'gitlab.example.com', protocol: 'https', pathPrefix: '', webBase: 'https://gitlab.example.com', apiBase: 'https://gitlab.example.com/api/v4',
  username: 'nexgile', token: 'not-read-here', expiresAt: null, repositories: ['acme/platform/api'], scopes: ['api'], ...over,
})

const SUB = entry({ host: 'git.example.com:8443', pathPrefix: 'gitlab', webBase: 'https://git.example.com:8443/gitlab', apiBase: 'https://git.example.com:8443/gitlab/api/v4', repositories: ['team/app'] })
const GENERIC = entry({ provider: 'generic', host: 'git.other.example', webBase: 'https://git.other.example', apiBase: null, repositories: ['x/y'] })
const ENTRIES = [entry(), SUB, GENERIC]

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

describe('RunnerThreadGitHost', () => {
  /** A host whose every method records its name and which host answered. */
  function recording(name: string, calls: string[]): ThreadGitHost & ThreadGitLab {
    const rec = (method: string) => async () => {
      calls.push(`${name}.${method}`)
      return method === 'mergeMethod' ? 'merge' : method === 'baseFailingChecks' ? { branch: 'main', sha: 'x', names: ['ci'] } : undefined
    }
    const methods = ['prForBranch', 'prCreate', 'branchOnRemote', 'prBody', 'prEditBody', 'prView', 'prInlineComments', 'viewerLogin', 'mergeMethod', 'prMerge', 'baseFailingChecks']
    return Object.fromEntries(methods.map(m => [m, rec(m)])) as unknown as ThreadGitHost & ThreadGitLab
  }

  function router(origins: Record<string, string | null>, githubHost = 'github.com') {
    const calls: string[] = []
    const run: CommandRunner = async (_command, args, opts) => {
      const origin = origins[opts?.cwd ?? '']
      expect(args).toEqual(['remote', 'get-url', 'origin'])
      return origin ? { code: 0, stdout: `${origin}\n`, stderr: '' } : { code: 2, stdout: '', stderr: 'error: No such remote' }
    }
    const r = new RunnerThreadGitHost({ github: recording('github', calls), gitlab: recording('gitlab', calls), githubHost: () => githubHost, entries: () => ENTRIES, run })
    return { r, calls }
  }

  const ORIGINS = {
    '/w/gh': 'https://github.com/acme/api.git',
    '/w/gl': 'https://gitlab.example.com/acme/platform/api.git',
    '/w/gl-ssh': 'git@gitlab.example.com:acme/platform/api.git',
    '/w/generic': 'https://git.other.example/x/y.git',
    '/w/none': null,
  }

  test('a folder\'s calls go to the host of its origin; requestsBy says who opens its requests', async () => {
    const { r, calls } = router(ORIGINS)
    await r.prForBranch('/w/gh', 'b')
    await r.prCreate('/w/gl', { head: 'b', title: 't', body: 'b' })
    await r.branchOnRemote('/w/gl-ssh', 'b')
    expect(calls).toEqual(['github.prForBranch', 'gitlab.prCreate', 'gitlab.branchOnRemote'])
    expect(await r.requestsBy('/w/gh')).toBe('agent')
    expect(await r.requestsBy('/w/gl')).toBe('host')
    expect(await r.requestsBy('/w/gl-ssh')).toBe('host')
    expect(await r.requestsBy('/w/generic')).toBe('agent')
    expect(await r.requestsBy('/w/none')).toBe('agent')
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
    expect(calls).toEqual(['github.prView', 'gitlab.prView', 'gitlab.prBody', 'gitlab.prEditBody', 'gitlab.prInlineComments', 'gitlab.viewerLogin', 'gitlab.mergeMethod', 'github.prMerge', 'github.baseFailingChecks'])
  })

  test('any other host: "Merge requests are not available for this Git host", and no host is called', async () => {
    const { r, calls } = router(ORIGINS)
    for (const cwd of ['/w/generic', '/w/none']) {
      const error = await r.prForBranch(cwd, 'b').catch(e => e)
      expect(error).toBeInstanceOf(GitLabRequestError)
      expect(error.message).toBe(NOT_AVAILABLE_MESSAGE)
    }
    await expect(r.prView('/w/gl', { number: 1, url: 'https://git.other.example/x/y/pull/1', repo: 'x/y' })).rejects.toThrow(NOT_AVAILABLE_MESSAGE)
    expect(calls).toEqual([])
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
    const r = new RunnerThreadGitHost({ github: recording('github', calls), gitlab: recording('gitlab', calls), githubHost: () => 'github.com', entries: () => entries, run })
    expect(await r.requestsBy('/w')).toBe('host')
    entries = []
    expect(await r.requestsBy('/w')).toBe('agent')
    await expect(r.prForBranch('/w', 'b')).rejects.toThrow(NOT_AVAILABLE_MESSAGE)
  })

  test('a base without baseFailingChecks answers none', async () => {
    const calls: string[] = []
    const gitlab = recording('gitlab', calls) as unknown as Record<string, unknown>
    delete gitlab.baseFailingChecks
    const r = new RunnerThreadGitHost({ github: recording('github', calls), gitlab: gitlab as unknown as ThreadGitLab, githubHost: () => 'github.com', entries: () => ENTRIES, run: async () => ({ code: 0, stdout: '', stderr: '' }) })
    expect(await r.baseFailingChecks('/w', { number: 1, url: 'https://gitlab.example.com/acme/platform/api/-/merge_requests/1', repo: 'acme/platform/api' }, 'main')).toEqual({ branch: 'main', sha: '', names: [] })
  })
})
