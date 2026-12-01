/**
 * The GitHub host hooks a cloud runner sets (RUN-03): each one changes the engine only while it is set,
 * and the desktop never calls them.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { NOT_CONNECTED_MESSAGE, setGitHubApiBase, setGitHubRepoLister, setGitHubViewerLogin, setPlatformGitHubToken } from '../github-host-hooks'
import { listGitHubRepos } from './coding-repos/github'
import { createWorktree, WorktreeError } from './coding-repos/worktree'
import { graphqlEndpoint } from './pr-watch/remote-url'
import { tokenCandidates } from './pr-watch/token-chain'
import { ThreadGitHub } from '../threads/github'

afterEach(() => {
  setPlatformGitHubToken(null)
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
    const names = /setPlatformGitHubToken|setGitHubRepoLister|setGitHubApiBase|setGitHubViewerLogin|github-host-hooks/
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
