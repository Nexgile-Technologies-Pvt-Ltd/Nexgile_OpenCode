/**
 * The GitHub host hooks a cloud runner sets (RUN-03): each one changes the engine only while it is set,
 * and the desktop never calls them.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { NOT_CONNECTED_MESSAGE, listedRepoKey, setGitHubApiBase, setGitHubRepoLister, setGitHubViewerLogin, setPlatformGitHubToken, setThreadGitHost, type ThreadGitHost } from '../github-host-hooks'
import { listGitHubRepos } from './coding-repos/github'
import { createWorktree, sameRepository, WorktreeError } from './coding-repos/worktree'
import { graphqlEndpoint } from './pr-watch/remote-url'
import { tokenCandidates } from './pr-watch/token-chain'
import { ThreadGitHub } from '../threads/github'
import { defaultThreadGitHost, requestsByOf, routedThreadGitHost } from '../threads/git-host'

afterEach(() => {
  setPlatformGitHubToken(null)
  setThreadGitHost(null)
  setGitHubRepoLister(null)
  setGitHubApiBase(null)
  setGitHubViewerLogin(null)
})

describe('setPlatformGitHubToken', () => {
  const source = { slug: 'github', name: 'GitHub', getToken: async () => 'source-token' }

  it('puts the platform token first for its host only', async () => {
    const seen: string[] = []
    setPlatformGitHubToken({ id: 'platform', label: 'Nexgile Cloud', host: 'github.com', getToken: async host => { seen.push(host); return 'ghs_platform' } })
    const forDotCom = tokenCandidates('github.com', [source])
    expect(forDotCom.map(c => c.id)).toEqual(['platform', 'source:github', 'gh'])
    expect(forDotCom[0]!.label).toBe('Nexgile Cloud')
    expect(await forDotCom[0]!.getToken()).toBe('ghs_platform')
    expect(seen).toEqual(['github.com'])
    // Another host: the platform's token does not belong to it
    expect(tokenCandidates('ghe.example.com', [source]).map(c => c.id)).toEqual(['gh'])
  })

  it('matches the host case-insensitively, and a host without a port (as parseRemoteUrl gives it)', () => {
    setPlatformGitHubToken({ id: 'platform', label: 'Nexgile Cloud', host: '127.0.0.1', getToken: async () => 'ghs_x' })
    expect(tokenCandidates('127.0.0.1', []).map(c => c.id)).toEqual(['platform', 'gh'])
    setPlatformGitHubToken({ id: 'platform', label: 'Nexgile Cloud', host: 'github.com', getToken: async () => 'ghs_x' })
    expect(tokenCandidates('GitHub.com', []).map(c => c.id)[0]).toBe('platform')
  })

  it('leaves the desktop order when unset', () => {
    expect(tokenCandidates('github.com', [source]).map(c => c.id)).toEqual(['source:github', 'gh'])
  })
})

describe('setGitHubApiBase', () => {
  it('uses the configured API for its web host, and the usual endpoints otherwise', () => {
    expect(graphqlEndpoint('github.com')).toBe('https://api.github.com/graphql')
    setGitHubApiBase({ webHost: '127.0.0.1', apiUrl: 'http://127.0.0.1:4110/' })
    expect(graphqlEndpoint('127.0.0.1')).toBe('http://127.0.0.1:4110/graphql')
    expect(graphqlEndpoint('github.com')).toBe('https://api.github.com/graphql')
    expect(graphqlEndpoint('ghe.example.com')).toBe('https://ghe.example.com/api/graphql')
    setGitHubApiBase({ webHost: 'GHE.example.com', apiUrl: 'https://ghe.example.com/api/v3' })
    expect(graphqlEndpoint('ghe.example.com')).toBe('https://ghe.example.com/api/graphql')
    setGitHubApiBase({ webHost: 'github.com', apiUrl: 'https://api.github.com' })
    expect(graphqlEndpoint('github.com')).toBe('https://api.github.com/graphql')
    setGitHubApiBase(null)
    expect(graphqlEndpoint('127.0.0.1')).toBe('https://127.0.0.1/api/graphql')
  })
})

describe('setGitHubRepoLister', () => {
  it('lists the connected repositories instead of gh, and an error lists none', async () => {
    setGitHubRepoLister(async () => ({ repos: [{ kind: 'github', nameWithOwner: 'acme-dev/hello-world', isPrivate: true }] }))
    expect(await listGitHubRepos()).toEqual({ repos: [{ kind: 'github', nameWithOwner: 'acme-dev/hello-world', isPrivate: true }] })
    setGitHubRepoLister(async () => { throw new Error('platform down') })
    expect(await listGitHubRepos({ fresh: true })).toEqual({ repos: [], unavailable: 'not-signed-in' })
  })

  it('makes createWorktree refuse a repository the lister does not list, before any clone', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hooks-clone-'))
    try {
      setGitHubRepoLister(async () => ({ repos: [{ kind: 'github', nameWithOwner: 'Acme-Dev/Hello-World', isPrivate: true }] }))
      const error = await createWorktree({ cloneNameWithOwner: 'acme-dev/other', branch: 'feature/x' }, { cloneRoot: root }).catch(e => e)
      expect(error).toBeInstanceOf(WorktreeError)
      expect((error as WorktreeError).code).toBe('not-connected')
      expect((error as Error).message).toBe(NOT_CONNECTED_MESSAGE)
      expect(readdirSync(root)).toEqual([])
      // A listed one (case-insensitive) gets past the check: the folder exists and is no clone, so it fails later
      execFileSync('mkdir', ['-p', join(root, 'hello-world')])
      const later = await createWorktree({ cloneNameWithOwner: 'acme-dev/hello-world', branch: 'feature/x' }, { cloneRoot: root }).catch(e => e)
      expect((later as WorktreeError).code).toBe('clone-failed')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it("adds the worktree to the host's own checkout of a listed repository, without cloning, and lists no paths", async () => {
    // The real path: on macOS the temp folder is reached through a link (/var is /private/var), and git gives the worktree its real path
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'hooks-checkout-')))
    try {
      const checkout = join(root, 'acme-dev', 'hello-world')
      execFileSync('mkdir', ['-p', checkout])
      const git = (...args: string[]) => execFileSync('git', ['-C', checkout, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'pipe' })
      git('init', '-q', '-b', 'main')
      git('commit', '-q', '--allow-empty', '-m', 'first')
      setGitHubRepoLister(async () => ({
        repos: [{ kind: 'github', nameWithOwner: 'acme-dev/hello-world', isPrivate: true }],
        checkoutPaths: { 'acme-dev/hello-world': checkout },
      }))
      expect(await listGitHubRepos()).toEqual({ repos: [{ kind: 'github', nameWithOwner: 'acme-dev/hello-world', isPrivate: true }] })
      const clones = join(root, 'clones')
      const result = await createWorktree({ cloneNameWithOwner: 'Acme-Dev/Hello-World', branch: 'feature/y' }, { cloneRoot: clones })
      expect(result.cloned).toBe(false)
      expect(result.branch).toBe('feature/y')
      // Real paths on both sides: git names the worktree by its real path (on Windows with / and the long folder names)
      expect(realpathSync.native(result.path).startsWith(realpathSync.native(join(root, 'acme-dev')))).toBe(true)
      expect(readdirSync(root).includes('clones')).toBe(false)
      expect(execFileSync('git', ['-C', result.path, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim()).toBe('feature/y')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('setGitHubRepoLister: GitLab projects (RUN-19)', () => {
  const HOST = 'gitlab.example.com:8443'
  const PATH = 'acme/platform/api'
  const gitlab = { kind: 'github' as const, provider: 'gitlab' as const, host: HOST, nameWithOwner: PATH, isPrivate: true }
  const env = { ...process.env }
  afterEach(() => {
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key]
    Object.assign(process.env, env)
  })

  /** A repository with one commit on main, as a bare clone source; its path. */
  function bareRepo(root: string, name: string): string {
    const work = join(root, `${name}-work`)
    execFileSync('mkdir', ['-p', work])
    const git = (...args: string[]) => execFileSync('git', ['-C', work, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'pipe' })
    git('init', '-q', '-b', 'main')
    git('commit', '-q', '--allow-empty', '-m', 'first')
    const bare = join(root, `${name}.git`)
    execFileSync('git', ['clone', '-q', '--bare', work, bare], { stdio: 'pipe' })
    return bare
  }

  it('keys a GitLab project by its host and path, a GitHub repository by owner/name', () => {
    expect(listedRepoKey(gitlab)).toBe('gitlab.example.com:8443/acme/platform/api')
    expect(listedRepoKey({ nameWithOwner: 'Acme/App' })).toBe('acme/app')
  })

  it('adds the worktree to the host\'s checkout of a listed project; another host or GitHub\'s listing of the same path does not count', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'hooks-gitlab-')))
    try {
      const checkout = join(root, 'gitlab', PATH)
      execFileSync('git', ['clone', '-q', bareRepo(root, 'api'), checkout], { stdio: 'pipe' })
      setGitHubRepoLister(async () => ({
        repos: [gitlab, { kind: 'github', nameWithOwner: 'acme/app', isPrivate: true }],
        checkoutPaths: { [listedRepoKey(gitlab)]: checkout },
      }))
      const result = await createWorktree({ cloneNameWithOwner: 'Acme/Platform/API', cloneHost: 'GitLab.Example.com:8443', branch: 'feature/mr' }, { cloneRoot: join(root, 'clones') })
      expect(result.cloned).toBe(false)
      expect(realpathSync.native(result.path).startsWith(realpathSync.native(join(root, 'gitlab')))).toBe(true)
      expect(readdirSync(root).includes('clones')).toBe(false)
      for (const request of [
        { cloneNameWithOwner: PATH, cloneHost: 'gitlab.example.com', branch: 'x' },
        { cloneNameWithOwner: 'acme/app', cloneHost: HOST, branch: 'x' },
      ]) {
        const error = await createWorktree(request, { cloneRoot: join(root, 'clones') }).catch(e => e)
        expect((error as WorktreeError).code).toBe('not-connected')
      }
      // A GitHub request for a GitLab project's path: not listed as GitHub's
      const asGitHub = await createWorktree({ cloneNameWithOwner: 'acme/platform', branch: 'x' }, { cloneRoot: join(root, 'clones') }).catch(e => e)
      expect((asGitHub as WorktreeError).code).toBe('not-connected')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('clones a listed project without a checkout with git from its clone address (never gh), into the clone folder', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'hooks-gitlab-clone-')))
    try {
      const bare = bareRepo(root, 'api')
      const cloneUrl = `https://${HOST}/${PATH}.git`
      // Git reaches the bare repository in the clone address's place, as the runner's credential helper lets it reach GitLab
      Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${bare}.insteadOf`, GIT_CONFIG_VALUE_0: cloneUrl, PATH: `${join(root, 'no-gh')}:${process.env.PATH}` })
      execFileSync('mkdir', ['-p', join(root, 'no-gh')])
      writeFileSync(join(root, 'no-gh', 'gh'), '#!/bin/sh\necho "gh was run" >&2\nexit 9\n', { mode: 0o755 })
      setGitHubRepoLister(async () => ({ repos: [gitlab], cloneUrls: { [listedRepoKey(gitlab)]: cloneUrl } }))
      const clones = join(root, 'clones')
      const result = await createWorktree({ cloneNameWithOwner: PATH, cloneHost: HOST, branch: 'feature/clone' }, { cloneRoot: clones })
      expect(result.cloned).toBe(true)
      expect(result.base).toBe('origin/main')
      expect(execFileSync('git', ['-C', join(clones, 'api'), 'config', '--get', 'remote.origin.url'], { encoding: 'utf8' }).trim()).toBe(cloneUrl)
      // Again: the earlier clone of the same project is reused
      const again = await createWorktree({ cloneNameWithOwner: PATH, cloneHost: HOST, branch: 'feature/again' }, { cloneRoot: clones })
      expect(again.cloned).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('refuses a path or host that is not one, a GitLab request without a lister, a missing clone address and a folder of another project', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'hooks-gitlab-refuse-')))
    try {
      for (const [name, host] of [['acme/../etc', HOST], ['api', HOST], ['acme/platform/api', 'evil host'], ['acme/platform/api', 'h/x']]) {
        const error = await createWorktree({ cloneNameWithOwner: name, cloneHost: host, branch: 'x' }, { cloneRoot: root }).catch(e => e)
        expect((error as WorktreeError).code).toBe('invalid-repo')
      }
      expect(((await createWorktree({ cloneNameWithOwner: PATH, cloneHost: HOST, branch: 'x' }, { cloneRoot: root }).catch(e => e)) as WorktreeError).code).toBe('not-connected')
      setGitHubRepoLister(async () => ({ repos: [gitlab] }))
      const noUrl = await createWorktree({ cloneNameWithOwner: PATH, cloneHost: HOST, branch: 'x' }, { cloneRoot: root }).catch(e => e)
      expect((noUrl as WorktreeError).code).toBe('clone-failed')
      expect((noUrl as Error).message).toContain('has no clone address yet')
      // The clone folder holds another project's clone: never reused
      execFileSync('git', ['clone', '-q', bareRepo(root, 'other'), join(root, 'api')], { stdio: 'pipe' })
      execFileSync('git', ['-C', join(root, 'api'), 'remote', 'set-url', 'origin', `https://${HOST}/acme/other/api.git`])
      const other = await createWorktree({ cloneNameWithOwner: PATH, cloneHost: HOST, branch: 'x' }, { cloneRoot: root }).catch(e => e)
      expect((other as WorktreeError).code).toBe('clone-failed')
      expect((other as Error).message).toContain('is not a clone of acme/platform/api')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('RPO-4: a repository of Bitbucket by its two names, in Cloud and on a server, and nothing of another', () => {
    const listed = { kind: 'github' as const, provider: 'bitbucket' as const, host: 'bitbucket.org', nameWithOwner: 'contoso/Shop', isPrivate: true }
    expect(listedRepoKey(listed)).toBe('bitbucket.org/contoso/shop')
    for (const url of ['https://bitbucket.org/contoso/Shop.git', 'https://x-token-auth@bitbucket.org/Contoso/shop']) expect({ url, same: sameRepository(url, 'contoso/Shop', 'bitbucket.org') }).toEqual({ url, same: true })
    expect(sameRepository('https://code.example.com/bitbucket/scm/pay/shop.git', 'PAY/shop', 'code.example.com')).toBe(true)
    for (const url of ['https://bitbucket.org/contoso/api.git', 'https://bitbucket.org/fabrikam/Shop.git', 'https://example.com/contoso/Shop.git']) expect({ url, same: sameRepository(url, 'contoso/Shop', 'bitbucket.org') }).toEqual({ url, same: false })
  })

  it('RPO-3.3: a repository of Azure DevOps by its three names: its checkout, a clone of it found again, and nothing of another', async () => {
    const name = 'contoso/Rückgaben & Zahlung/Web Shop'
    const listed = { kind: 'github' as const, provider: 'azure_devops' as const, host: 'dev.azure.com', nameWithOwner: name, isPrivate: true }
    const cloneUrl = 'https://dev.azure.com/contoso/R%C3%BCckgaben%20%26%20Zahlung/_git/Web%20Shop'
    expect(listedRepoKey(listed)).toBe(`dev.azure.com/${name.toLowerCase()}`)
    expect(sameRepository(`${cloneUrl}/`, name, 'dev.azure.com')).toBe(true)
    expect(sameRepository('https://contoso@dev.azure.com/contoso/_git/Tools', 'contoso/Tools/Tools', 'dev.azure.com')).toBe(true)
    for (const url of [cloneUrl.replace('Web%20Shop', 'Web'), cloneUrl.replace('/contoso/', '/fabrikam/'), cloneUrl.replace('dev.azure.com', 'example.com'), 'https://dev.azure.com/contoso/%E0%A4%A/_git/x']) expect({ url, same: sameRepository(url, name, 'dev.azure.com') }).toEqual({ url, same: false })

    const root = realpathSync(mkdtempSync(join(tmpdir(), 'hooks-azure-')))
    try {
      Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${bareRepo(root, 'web')}.insteadOf`, GIT_CONFIG_VALUE_0: cloneUrl })
      setGitHubRepoLister(async () => ({ repos: [listed], cloneUrls: { [listedRepoKey(listed)]: cloneUrl } }))
      const request = { cloneNameWithOwner: name, cloneHost: 'dev.azure.com' }
      const clones = join(root, 'clones')
      expect((await createWorktree({ ...request, branch: 'feature/one' }, { cloneRoot: clones })).cloned).toBe(true)
      expect((await createWorktree({ ...request, branch: 'feature/two' }, { cloneRoot: clones })).cloned).toBe(false)
      const code = async (r: Parameters<typeof createWorktree>[0]) => ((await createWorktree(r, { cloneRoot: clones }).catch(e => e)) as WorktreeError).code
      expect(await code({ ...request, cloneNameWithOwner: 'contoso/Rückgaben & Zahlung/other', branch: 'x' })).toBe('not-connected')
      expect(await code({ ...request, cloneNameWithOwner: 'contoso/../Web Shop', branch: 'x' })).toBe('invalid-repo')
      // without its host it is asked for as GitHub's
      expect(await code({ cloneNameWithOwner: name, branch: 'x' })).toBe('invalid-repo')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('sameRepository: GitLab\'s host and whole path, GitHub\'s owner/name', () => {
    expect(sameRepository(`https://${HOST}/acme/platform/api.git`, PATH, HOST)).toBe(true)
    expect(sameRepository(`https://${HOST}/gitlab/acme/platform/api/`, PATH, HOST)).toBe(true)
    expect(sameRepository(`https://${HOST}/acme/platform/api-old.git`, PATH, HOST)).toBe(false)
    expect(sameRepository(`https://other.example/acme/platform/api.git`, PATH, HOST)).toBe(false)
    expect(sameRepository(`https://${HOST}/x/acme/platform/api.git`, 'platform/api', HOST)).toBe(true)
    expect(sameRepository('git@github.com:Acme/App.git', 'acme/app')).toBe(true)
    expect(sameRepository('not a url', PATH, HOST)).toBe(false)
  })
})

describe('setThreadGitHost (RUN-19)', () => {
  function host(name: string, calls: string[], requests?: 'agent' | 'gitlab' | 'throws'): ThreadGitHost {
    const call = (method: string) => async () => { calls.push(`${name}.${method}`); return undefined as never }
    return {
      prForBranch: call('prForBranch'), prCreate: call('prCreate'), branchOnRemote: call('branchOnRemote'), prBody: call('prBody'), prEditBody: call('prEditBody'),
      prView: call('prView'), prInlineComments: call('prInlineComments'), viewerLogin: call('viewerLogin'), mergeMethod: call('mergeMethod'), prMerge: call('prMerge'),
      ...(requests ? { requestsBy: async () => { if (requests === 'throws') throw new Error('no origin'); return requests } } : {}),
    }
  }

  it('threads use the installed host, read at each call, and the fallback once it is cleared', async () => {
    const calls: string[] = []
    const routed = routedThreadGitHost(host('gh', calls))
    await routed.prForBranch('/w', 'b')
    setThreadGitHost(host('runner', calls, 'gitlab'))
    await routed.prForBranch('/w', 'b')
    await routed.prMerge('/w', { number: 1, url: 'u', repo: 'r' }, { method: 'merge', head: 'h' })
    expect(await routed.requestsBy!('/w')).toBe('gitlab')
    setThreadGitHost(null)
    await routed.prView('/w', { number: 1, url: 'u', repo: 'r' })
    expect(await routed.requestsBy!('/w')).toBe('agent')
    expect(calls).toEqual(['gh.prForBranch', 'runner.prForBranch', 'runner.prMerge', 'gh.prView'])
  })

  it('requestsByOf: agent without an answer or when it fails; baseFailingChecks refused when the host has none', async () => {
    const calls: string[] = []
    expect(await requestsByOf(host('a', calls), '/w')).toBe('agent')
    expect(await requestsByOf(host('a', calls, 'throws'), '/w')).toBe('agent')
    expect(await requestsByOf(host('a', calls, 'gitlab'), '/w')).toBe('gitlab')
    setThreadGitHost(host('runner', calls))
    await expect(defaultThreadGitHost().baseFailingChecks!('/w', { number: 1, url: 'u', repo: 'r' }, 'main')).rejects.toThrow('cannot tell what fails on the base branch')
  })
})

describe('setGitHubViewerLogin', () => {
  it('answers the bot login without running gh, and refuses a value that is not a login', async () => {
    const calls: string[][] = []
    const github = new ThreadGitHub(async (_cmd: string, args: readonly string[]) => { calls.push([...args]); return { code: 0, stdout: 'person\n', stderr: '' } })
    setGitHubViewerLogin('nexgile-dev[bot]')
    expect(await github.viewerLogin('/tmp', { repo: 'acme-dev/hello-world', number: 1, url: 'https://github.com/acme-dev/hello-world/pull/1' } as never)).toBe('nexgile-dev[bot]')
    expect(calls).toEqual([])
    expect(() => setGitHubViewerLogin('not a login; rm -rf /')).toThrow('not a GitHub login')
    setGitHubViewerLogin(null)
    expect(await github.viewerLogin('/tmp', { repo: 'acme-dev/hello-world', number: 1, url: 'https://github.com/acme-dev/hello-world/pull/1' } as never)).toBe('person')
    expect(calls).toHaveLength(1)
  })
})

describe('the desktop calls none of the setters', () => {
  it('apps/electron names none of them', () => {
    const root = resolve(import.meta.dir, '../../../../apps/electron/src')
    const names = /setPlatformGitHubToken|setGitHubRepoLister|setGitHubApiBase|setGitHubViewerLogin|setThreadGitHost|setExtraRemoteHosts|setMergeRequestWatchClient|github-host-hooks/
    const hits: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const path = join(dir, entry)
        if (entry === 'node_modules') continue
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.(ts|tsx|js|mjs)$/.test(entry) && names.test(readFileSync(path, 'utf8'))) hits.push(path)
      }
    }
    walk(root)
    expect(hits).toEqual([])
  })
})
