/**
 * RUN-19 step 7 without a database: `GitLabHostClient` (SPC-13's `GitHostClient` over a GitLab connection) against
 * PLT-06's fake GitLab with a real repository, through `safeFetch` and the fake network (the URL and the resolved
 * address are checked as in production). Each method; one commit with every file onto a new branch or an unmoved
 * one; the merge request opened, found and updated; the `api` scope refused before anything is written; GitLab's
 * answers as the export's refusals; and the token only ever in the `PRIVATE-TOKEN` header.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { ApiError } from '../../../http/errors.ts'
import { git } from '../../../../../../infra/dev/fake-github/repos.ts'
import { createFakeGitLab, type FakeGitLab } from '../../../../test/fakes/fake-gitlab.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { changedInRepository, refusalOf } from '../export.ts'
import { gitBlobSha, GitHostBranchMovedError, type RepoRef } from '../git-host.ts'
import {
  GitLabAccessError,
  GitLabHostClient,
  GitLabHostRateLimitError,
  GitLabHostRequestError,
  GitLabScopeError,
  isGitLabUnavailable,
  mergedAs,
  nextPageToken,
  outermost,
  resetAtOf,
  rootsOf,
  type GitLabAccess,
} from '../gitlab-host-client.ts'

// The fake GitLab builds its repositories with git, which is slow on Windows: 250 files took over 5 s there
// (windows-latest, Tests run 48744192530), and the other reads take one or two seconds each
setDefaultTimeout(30_000)

const REF: RepoRef = { orgId: 'org', repositoryId: 'repo', owner: 'acme', name: 'specs' }
const ROOTS = ['.nexgile/specs', '.nexgile/steering']
const token = (): string => `glpat-${randomBytes(15).toString('base64url')}`
const tokens: string[] = []

let gitlab: FakeGitLab
let net: FakeNetwork
let n = 0
const fakes: FakeGitLab[] = []
const nets: FakeNetwork[] = []
afterAll(() => {
  for (const f of fakes) f.stop()
  // the token is only ever sent as a header: never in a URL any of the networks saw
  const urls = nets.flatMap((x) => x.calls).join('\n')
  expect(urls.length).toBeGreaterThan(0)
  for (const t of tokens) expect(urls).not.toContain(t)
})

interface Setup {
  client: GitLabHostClient
  projectId: number
  token: string
  /** How often the client asked for the connection (the token is decrypted once per client). */
  sourced: () => number
  head: () => string
  show: (ref: string, path: string) => string
}

function setup(o: { scopes?: string[]; recorded?: string[]; files?: Record<string, string>; maxTreeEntries?: number; address?: string } = {}): Setup {
  const projectId = 7000 + ++n
  gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  fakes.push(gitlab)
  net = createFakeNetwork()
  nets.push(net)
  net.route('gitlab.test', { addresses: [o.address ?? '93.184.215.14'], port: gitlab.port })
  gitlab.addGroup({ id: 77, fullPath: 'acme' })
  gitlab.addProject({ id: projectId, path: `specs-${projectId}`, groupId: 77 })
  gitlab.seedRepository(
    projectId,
    o.files ?? { 'README.md': '# Specs\n', '.nexgile/specs/login/requirements.md': '# Requirements\n\nOld text.\n', 'src/app.ts': 'export {}\n' },
  )
  const t = token()
  tokens.push(t)
  const scopes = o.scopes ?? ['api', 'read_repository', 'write_repository']
  gitlab.addToken(t, { kind: 'project', targetId: projectId, scopes })
  let sourced = 0
  const access: GitLabAccess = { baseUrl: 'https://gitlab.test', projectId, token: t, scopes: o.recorded ?? scopes }
  const client = new GitLabHostClient(
    async () => {
      sourced += 1
      return access
    },
    { resolve: net.resolve, fetch: net.fetch },
    { now: () => 1_000_000, ...(o.maxTreeEntries ? { maxTreeEntries: o.maxTreeEntries } : {}) },
  )
  const dir = () => gitlab.repositoryPath(projectId)
  return {
    client,
    projectId,
    token: t,
    sourced: () => sourced,
    head: () => git(['rev-parse', 'refs/heads/main'], { cwd: dir() }).stdout.trim(),
    show: (ref, path) => git(['show', `${ref}:${path}`], { cwd: dir() }).stdout,
  }
}

describe('reading', () => {
  test("a branch's head (its commit is its tree: GitLab reads trees by ref), a commit, and none for a missing one", async () => {
    const s = setup()
    const head = await s.client.getBranchHead(REF, 'main')
    expect(head).toEqual({ commitSha: s.head(), treeSha: s.head() })
    expect(await s.client.getBranchHead(REF, 'nexgile/specs/none')).toBeNull()
    expect(await s.client.getCommit(REF, s.head())).toEqual({ commitSha: s.head(), treeSha: s.head() })
    expect(await s.client.getCommit(REF, 'f'.repeat(40))).toBeNull()
    expect(s.sourced()).toBe(1)
  })

  test('the tree of the folders asked for only, with each blob id as git computes it; a missing folder has no entries', async () => {
    const s = setup()
    const entries = await s.client.readTree(REF, s.head(), ROOTS)
    expect(entries.map((e) => [e.path, e.type])).toEqual([
      ['.nexgile/specs/login', 'tree'],
      ['.nexgile/specs/login/requirements.md', 'blob'],
    ])
    expect(entries[1]!.sha).toBe(gitBlobSha('# Requirements\n\nOld text.\n'))
    expect(entries[1]!.mode).toBe('100644')
    // steering does not exist: a 404, read as no entries; src/ and README.md are never listed
    expect(gitlab.requests.filter((r) => r.includes('/repository/tree'))).toHaveLength(2)
    const whole = await s.client.readTree(REF, s.head())
    expect(whole.map((e) => e.path)).toContain('src/app.ts')
  })

  test('250 files are read in three keyset pages, or in numbered pages on a GitLab without keyset pages', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 249; i++) files[`.nexgile/specs/many/f-${String(i).padStart(3, '0')}.md`] = `file ${i}\n`
    const s = setup({ files })
    const keyset = await s.client.readTree(REF, s.head(), ['.nexgile/specs'])
    expect(keyset).toHaveLength(250) // the folder and 249 files
    expect(new Set(keyset.map((e) => e.path)).size).toBe(250)
    expect(gitlab.requests.filter((r) => r.includes('/repository/tree'))).toHaveLength(3)
    gitlab.set({ treeKeyset: false })
    const numbered = await s.client.readTree(REF, s.head(), ['.nexgile/specs'])
    expect(numbered.map((e) => e.path).sort()).toEqual(keyset.map((e) => e.path).sort())
    expect(gitlab.requests.filter((r) => r.includes('/repository/tree'))).toHaveLength(6)
  })

  test('more entries than one read holds: the listing says truncated, and readTree refuses rather than read part', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 30; i++) files[`.nexgile/specs/s/${i}.md`] = `${i}\n`
    const s = setup({ files, maxTreeEntries: 10 })
    const listing = await s.client.readTreeListing(REF, s.head(), ROOTS)
    expect(listing).toMatchObject({ truncated: true })
    expect(listing.entries).toHaveLength(10)
    const err = await s.client.readTree(REF, s.head(), ROOTS).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitLabHostRequestError)
    expect((err as GitLabHostRequestError).retryable).toBe(false)
  })
})

describe('one commit with every file', () => {
  test('a new branch from the base head: create and update actions, bytes kept exactly; the branch is then where the export wants it', async () => {
    const s = setup()
    const base = s.head()
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0x10])
    const files = [
      { path: '.nexgile/specs/login/requirements.md', content: '# Requirements\n\nNew text.\n' },
      { path: '.nexgile/specs/login/design.md', content: '# Design\n\nÜnïcode ✓\n' },
      { path: '.nexgile/specs/login/assets/0193-logo.png', content: png },
    ]
    const branch = 'nexgile/specs/rs1-20261204-1200'
    const { commitSha } = await s.client.createCommit(REF, { parentSha: base, baseTreeSha: base, files, message: 'Specs: update login from Nexgile Specs (export e1)', branch, roots: ROOTS })
    expect(gitlab.writes).toEqual([`commit ${branch}`])
    expect(await s.client.getBranchHead(REF, branch)).toEqual({ commitSha, treeSha: commitSha })
    expect(git(['rev-parse', `${commitSha}^`], { cwd: gitlab.repositoryPath(s.projectId) }).stdout.trim()).toBe(base)
    expect(s.show(commitSha, '.nexgile/specs/login/requirements.md')).toBe('# Requirements\n\nNew text.\n')
    expect(s.show(commitSha, '.nexgile/specs/login/design.md')).toBe('# Design\n\nÜnïcode ✓\n')
    expect(s.show(commitSha, 'README.md')).toBe('# Specs\n') // the rest of the tree is the parent's
    const tree = await s.client.readTree(REF, commitSha, ROOTS)
    const pngEntry = tree.find((e) => e.path.endsWith('logo.png'))!
    expect(pngEntry.sha).toBe(gitBlobSha(png))
    expect([...(await s.client.readBlob(REF, pngEntry.sha))]).toEqual([...png])
    // the export's step 4: nothing more is written
    await s.client.createBranch(REF, branch, commitSha)
    expect(await s.client.updateBranch(REF, branch, commitSha)).toBe('updated')
    expect(gitlab.writes).toHaveLength(1)
    expect(git(['log', '-1', '--format=%s', commitSha], { cwd: gitlab.repositoryPath(s.projectId) }).stdout.trim()).toBe('Specs: update login from Nexgile Specs (export e1)')
  })

  test('a second commit on the branch while its head is the first: added on top; after a push to it: GitHostBranchMovedError, nothing written', async () => {
    const s = setup()
    const base = s.head()
    const branch = 'nexgile/specs/rs2-20261204-1200'
    const first = await s.client.createCommit(REF, { parentSha: base, baseTreeSha: base, files: [{ path: '.nexgile/specs/login/tasks.md', content: '- [ ] 1. One\n' }], message: 'one', branch, roots: ROOTS })
    const second = await s.client.createCommit(REF, { parentSha: first.commitSha, baseTreeSha: first.commitSha, files: [{ path: '.nexgile/specs/login/tasks.md', content: '- [x] 1. One\n' }], message: 'two', branch, roots: ROOTS })
    expect(git(['rev-parse', `${second.commitSha}^`], { cwd: gitlab.repositoryPath(s.projectId) }).stdout.trim()).toBe(first.commitSha)
    expect(s.show(branch, '.nexgile/specs/login/tasks.md')).toBe('- [x] 1. One\n')
    gitlab.commitOnBranch(s.projectId, branch, 'Someone else')
    const err = await s.client.createCommit(REF, { parentSha: second.commitSha, baseTreeSha: second.commitSha, files: [{ path: '.nexgile/specs/login/tasks.md', content: 'three\n' }], message: 'three', branch, roots: ROOTS }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitHostBranchMovedError)
    expect(refusalOf(err)).toMatchObject({ code: 'repository_changed', details: { paths: [branch] } })
    expect(gitlab.writes).toEqual([`commit ${branch}`, `commit ${branch}`])
    // GitLab cannot move a branch: another commit is never forced onto it
    expect(await s.client.updateBranch(REF, branch, first.commitSha)).toBe('not_fast_forward')
  })

  test('a folder where the export writes a file: GitLab refuses the commit (400), the refusal names GitLab and is not retried', async () => {
    const s = setup({ files: { '.nexgile/specs/login/design.md/inner.txt': 'a folder\n' } })
    const base = s.head()
    const err = await s.client.createCommit(REF, { parentSha: base, baseTreeSha: base, files: [{ path: '.nexgile/specs/login/design.md', content: 'x' }], message: 'm', branch: 'nexgile/specs/x', roots: ROOTS }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitLabHostRequestError)
    expect((err as GitLabHostRequestError).status).toBe(400)
    expect(isGitLabUnavailable(err)).toBe(false)
    expect(refusalOf(err)).toMatchObject({ code: 'conflict', details: { reason: 'gitlab_refused', gitlabStatus: 400, endpoint: 'commits.create' } })
    expect(gitlab.writes).toEqual([])
  })

  test('without the branch a GitLab commit is refused before any call', async () => {
    const s = setup()
    const err = await s.client.createCommit(REF, { parentSha: s.head(), baseTreeSha: s.head(), files: [], message: 'm' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitLabHostRequestError)
    expect(gitlab.requests).toEqual([])
  })
})

describe('the merge request', () => {
  test("opened with SPC-13's body as its description, found by source and target, a second open answers the same, the body updated, its state read", async () => {
    const s = setup()
    const base = s.head()
    const branch = 'nexgile/specs/rs3-20261204-1200'
    await s.client.createCommit(REF, { parentSha: base, baseTreeSha: base, files: [{ path: '.nexgile/specs/login/tasks.md', content: '- [ ] 1.\n' }], message: 'm', branch, roots: ROOTS })
    expect(await s.client.findOpenPullRequest(REF, branch, 'main')).toBeNull()
    const body = 'Exported from Nexgile Specs: project [Login (RS3)](https://app.nexgile.test/o/acme/specs/RS3).\n\n### Files\n'
    const mr = await s.client.openPullRequest(REF, { head: branch, base: 'main', title: 'Specs: login', body })
    expect(mr).toEqual({ number: 1, url: `https://gitlab.test/${gitlab.fullPath(s.projectId)}/-/merge_requests/1` })
    expect(gitlab.mergeRequest(s.projectId, 1)).toMatchObject({ sourceBranch: branch, targetBranch: 'main', title: 'Specs: login', description: body })
    expect(await s.client.findOpenPullRequest(REF, branch, 'main')).toEqual(mr)
    expect(await s.client.findOpenPullRequest(REF, branch, 'develop')).toBeNull()
    expect(await s.client.openPullRequest(REF, { head: branch, base: 'main', title: 'again', body })).toEqual(mr)
    await s.client.updatePullRequestBody(REF, 1, `${body}\nUpdated.`)
    expect(gitlab.mergeRequest(s.projectId, 1).description).toBe(`${body}\nUpdated.`)
    expect(await s.client.readPullRequest(REF, 1)).toEqual({ state: 'open', branch, mergeCommitSha: null })
    expect(await s.client.readPullRequest(REF, 99)).toBeNull()
  })

  test('merged in GitLab: the state is merged with the merge commit the target branch holds; closed unmerged: closed', async () => {
    const s = setup()
    const base = s.head()
    const branch = 'nexgile/specs/rs4-20261204-1200'
    await s.client.createCommit(REF, { parentSha: base, baseTreeSha: base, files: [{ path: '.nexgile/specs/login/tasks.md', content: '- [ ] 1.\n' }], message: 'm', branch, roots: ROOTS })
    await s.client.openPullRequest(REF, { head: branch, base: 'main', title: 't', body: 'b' })
    const merged = await fetch(`http://127.0.0.1:${gitlab.port}/api/v4/projects/${s.projectId}/merge_requests/1/merge`, { method: 'PUT', headers: { 'private-token': s.token, 'content-type': 'application/json' }, body: '{}' })
    expect(merged.status).toBe(200)
    expect(await s.client.readPullRequest(REF, 1)).toEqual({ state: 'merged', branch, mergeCommitSha: s.head() })
    const other = 'nexgile/specs/rs4-20261204-1201'
    await s.client.createCommit(REF, { parentSha: s.head(), baseTreeSha: s.head(), files: [{ path: '.nexgile/specs/login/tasks.md', content: '- [x] 1.\n' }], message: 'm', branch: other, roots: ROOTS })
    await s.client.openPullRequest(REF, { head: other, base: 'main', title: 't', body: 'b' })
    await fetch(`http://127.0.0.1:${gitlab.port}/api/v4/projects/${s.projectId}/merge_requests/2`, { method: 'PUT', headers: { 'private-token': s.token, 'content-type': 'application/json' }, body: JSON.stringify({ state_event: 'close' }) })
    expect(await s.client.readPullRequest(REF, 2)).toEqual({ state: 'closed', branch: other, mergeCommitSha: null })
  })

  test("what a merge became: the merge commit, else the squash commit, else (fast-forward) the head or the webhook's last commit", () => {
    const a = 'a'.repeat(40)
    const b = 'b'.repeat(40)
    const c = 'c'.repeat(40)
    expect(mergedAs({ merge_commit_sha: a, squash_commit_sha: b, sha: c })).toBe(a)
    expect(mergedAs({ merge_commit_sha: null, squash_commit_sha: b, sha: c })).toBe(b)
    expect(mergedAs({ merge_commit_sha: null, squash_commit_sha: null, sha: c })).toBe(c)
    expect(mergedAs({ merge_commit_sha: null, last_commit: { id: c } })).toBe(c)
    expect(mergedAs({ merge_commit_sha: 'not a sha' })).toBeNull()
  })
})

describe('the api scope, access and GitLab answers', () => {
  test('a token without api: refused before anything is written, from the recorded scopes and GitLab\'s own list; no merge request', async () => {
    const s = setup({ scopes: ['read_api', 'read_repository', 'write_repository'] })
    const err = await s.client.assertCanWrite(REF).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitLabScopeError)
    expect(refusalOf(err)).toMatchObject({ code: 'conflict', message: 'This GitLab token cannot open merge requests (needs the api scope).', details: { reason: 'api_scope_missing' } })
    expect(gitlab.requests).toEqual(['GET /api/v4/personal_access_tokens/self'])
    expect(gitlab.writes).toEqual([])
  })

  test('a token recorded with api is not asked again; one whose GitLab has no self endpoint is refused by the commit itself, before it writes', async () => {
    const withApi = setup()
    await withApi.client.assertCanWrite(REF)
    expect(gitlab.requests).toEqual([])
    const s = setup({ scopes: ['read_api', 'read_repository', 'write_repository'] })
    gitlab.set({ selfEndpoint: 'not_found' })
    await s.client.assertCanWrite(REF)
    const err = await s.client.createCommit(REF, { parentSha: s.head(), baseTreeSha: s.head(), files: [{ path: '.nexgile/specs/a.md', content: 'a' }], message: 'm', branch: 'nexgile/specs/x', roots: ROOTS }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitLabScopeError)
    expect(gitlab.writes).toEqual([])
    expect(await s.client.getBranchHead(REF, 'nexgile/specs/x')).toBeNull()
  })

  test('a revoked token: GitLabAccessError, answered gitlab_access_unavailable; the connection is asked again on the next call', async () => {
    const s = setup()
    gitlab.revoke(s.token)
    const err = await s.client.getBranchHead(REF, 'main').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitLabAccessError)
    expect(refusalOf(err)).toMatchObject({ code: 'conflict', details: { reason: 'gitlab_access_unavailable', cause: 'token_refused' } })
    expect(s.sourced()).toBe(1)
  })

  test('429 with Retry-After is a rate limit with its reset; 5xx is retryable; neither names the token', async () => {
    const s = setup()
    gitlab.failNext(1, 429, { retryAfter: '7' })
    const limited = await s.client.getBranchHead(REF, 'main').catch((e: unknown) => e)
    expect(limited).toBeInstanceOf(GitLabHostRateLimitError)
    expect((limited as GitLabHostRateLimitError).resetAt).toBe(1_000_000 + 7000)
    expect(isGitLabUnavailable(limited)).toBe(true)
    expect(refusalOf(limited)).toMatchObject({ code: 'unavailable', details: { reason: 'gitlab_rate_limited', gitlabStatus: 429 } })
    gitlab.failNext(1, 502)
    const down = await s.client.readTree(REF, s.head(), ROOTS).catch((e: unknown) => e)
    expect(down).toBeInstanceOf(GitLabHostRequestError)
    expect(isGitLabUnavailable(down)).toBe(true)
    expect(refusalOf(down)).toMatchObject({ code: 'unavailable', details: { reason: 'gitlab_unavailable', gitlabStatus: 502, endpoint: 'tree.list' } })
    for (const e of [limited, down]) expect(JSON.stringify({ m: (e as Error).message, r: refusalOf(e).message, d: refusalOf(e).details })).not.toContain(s.token)
  })

  test('a GitLab host on a private address is refused before any call, and not retried', async () => {
    const s = setup({ address: '10.0.0.5' })
    const err = await s.client.getBranchHead(REF, 'main').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitLabHostRequestError)
    expect((err as GitLabHostRequestError).status).toBeNull()
    expect(isGitLabUnavailable(err)).toBe(false)
    expect(net.calls).toEqual([])
    expect(refusalOf(err)).toBeInstanceOf(ApiError)
  })
})

describe("SYNC-6: a drift check's merge request, its files, its commit status and its note", () => {
  test('the merge request as the check reads it (null for none), its changed files (removed ones by their old path), and a fork told apart', async () => {
    const s = setup()
    const branch = 'feature/lock'
    gitlab.commitFiles(s.projectId, branch, { 'src/app.ts': 'export const A = 1\n', 'src/new.ts': 'export {}\n', 'README.md': null }, 'Lock\n')
    const mr = gitlab.openMergeRequest(s.projectId, { source: branch, title: 'RS-1 Lock the account', description: 'Body ✓', labels: ['urgent-fix'] })
    const read = await s.client.driftMergeRequest(mr.iid)
    expect(read).toEqual({ iid: mr.iid, state: 'opened', draft: false, title: 'RS-1 Lock the account', description: 'Body ✓', sourceBranch: branch, targetBranch: 'main', sha: git(['rev-parse', `refs/heads/${branch}`], { cwd: gitlab.repositoryPath(s.projectId) }).stdout.trim(), fork: false, labels: ['urgent-fix'], author: { id: expect.any(String), login: 'a-person' }, mergedAt: null })
    expect(await s.client.driftMergeRequest(99)).toBeNull()
    expect(await s.client.listMergeRequestFiles(mr.iid)).toEqual({
      files: [
        { path: 'README.md', removed: true, patch: expect.stringMatching(/^@@ [\s\S]*\n-/) },
        { path: 'src/app.ts', removed: false, patch: expect.stringContaining('+export const A = 1') },
        { path: 'src/new.ts', removed: false, patch: expect.stringContaining('+export {}') },
      ],
      truncated: false,
    })
    expect(await s.client.listMergeRequestFiles(mr.iid, 2)).toMatchObject({ files: [{ path: 'README.md', removed: true }, { path: 'src/app.ts', removed: false }], truncated: true })
    const fork = gitlab.openMergeRequest(s.projectId, { source: branch, target: 'develop', title: 'From a fork', sourceProjectId: s.projectId + 1, draft: true })
    expect(await s.client.driftMergeRequest(fork.iid)).toMatchObject({ fork: true, draft: true, targetBranch: 'develop' })
  })

  test('a commit status: pending once (a second pending is "unchanged"), then success; the latest read back; description and link cut to 255', async () => {
    const s = setup()
    const sha = s.head()
    expect(await s.client.latestCommitStatus(sha, 'Nexgile drift check', 'main')).toBeNull()
    const base = { name: 'Nexgile drift check', ref: 'main', targetUrl: 'https://app.nexgile.test/o/acme/specs/RS/settings/drift-checks?check=1' }
    expect(await s.client.setCommitStatus(sha, { ...base, state: 'pending', description: 'The drift check is queued.' })).toBe('set')
    expect(await s.client.setCommitStatus(sha, { ...base, state: 'pending', description: 'The drift check is running.' })).toBe('unchanged')
    expect(await s.client.latestCommitStatus(sha, 'Nexgile drift check', 'main')).toEqual({ status: 'pending', description: 'The drift check is queued.' })
    const long = `${'é'.repeat(300)}`
    expect(await s.client.setCommitStatus(sha, { ...base, state: 'success', description: long, targetUrl: `https://app.nexgile.test/${'x'.repeat(300)}` })).toBe('set')
    const [status] = gitlab.statuses(s.projectId)
    expect(status).toMatchObject({ status: 'success', ref: 'main', name: 'Nexgile drift check', targetUrl: base.targetUrl })
    expect([...status!.description!].length).toBe(255)
    // skipped cannot follow running (GitLab's state machine): "unchanged", not an error
    expect(await s.client.setCommitStatus(sha, { ...base, state: 'running', description: 'r' })).toBe('set')
    expect(await s.client.setCommitStatus(sha, { ...base, state: 'skipped', description: 's' })).toBe('unchanged')
    // an unknown commit: GitLab's 404
    const err = await s.client.setCommitStatus('f'.repeat(40), { ...base, state: 'pending', description: 'x' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitLabHostRequestError)
    expect((err as GitLabHostRequestError).status).toBe(404)
  })

  test("GitLab's lock on a commit's statuses (409) is worth another attempt; a token without api cannot set one", async () => {
    const s = setup()
    gitlab.failNext(1, 409, { path: /\/statuses\// })
    const busy = await s.client.setCommitStatus(s.head(), { state: 'pending', name: 'n', ref: 'main', targetUrl: null, description: 'd' }).catch((e: unknown) => e)
    expect(busy).toBeInstanceOf(GitLabHostRequestError)
    expect((busy as GitLabHostRequestError).retryable).toBe(true)
    expect(isGitLabUnavailable(busy)).toBe(true)
    const ro = setup({ scopes: ['read_api', 'read_repository'] })
    expect(await ro.client.assertApiScope().catch((e: unknown) => e)).toBeInstanceOf(GitLabScopeError)
    expect(await ro.client.setCommitStatus(ro.head(), { state: 'pending', name: 'n', ref: 'main', targetUrl: null, description: 'd' }).catch((e: unknown) => e)).toBeInstanceOf(GitLabScopeError)
    expect(await s.client.assertApiScope()).toBeUndefined()
  })

  test("the note: made, found in the list by its author, updated; another person's note cannot be edited", async () => {
    const s = setup()
    const mr = gitlab.openMergeRequest(s.projectId, { source: 'main', target: 'develop', title: 'Notes' })
    const someone = gitlab.addNote(s.projectId, mr.iid, { body: '<!-- nexgile-drift-check -->\nnot ours', author: 'a-person' })
    const me = await s.client.currentUserId()
    const id = await s.client.createMergeRequestNote(mr.iid, '<!-- nexgile-drift-check -->\nOurs 😀')
    const notes = await s.client.listMergeRequestNotes(mr.iid, 1)
    expect(notes.map((x) => [x.id, x.authorId === me, x.body])).toEqual([
      [someone, false, '<!-- nexgile-drift-check -->\nnot ours'],
      [id, true, '<!-- nexgile-drift-check -->\nOurs 😀'],
    ])
    await s.client.updateMergeRequestNote(mr.iid, id, '<!-- nexgile-drift-check -->\nUpdated')
    expect(gitlab.notes(s.projectId, mr.iid).find((x) => x.id === id)!.body).toBe('<!-- nexgile-drift-check -->\nUpdated')
    const err = await s.client.updateMergeRequestNote(mr.iid, someone, 'x').catch((e: unknown) => e)
    expect((err as GitLabHostRequestError).status).toBe(403)
    expect(await s.client.listMergeRequestNotes(mr.iid, 2)).toEqual([])
  })
})

describe("SPC-13's check of files changed in the repository, through GitLab", () => {
  test('a file someone changed under the roots is found; files outside the roots are never read', async () => {
    const s = setup()
    const files = [
      { path: '.nexgile/specs/login/requirements.md', content: '# Requirements\n\nOur text.\n', documentId: 'd-req' },
      { path: '.nexgile/specs/login/design.md', content: '# Design\n', documentId: 'd-design' },
    ]
    expect(await changedInRepository(s.client, REF, s.head(), files, new Map(), new Set(), ROOTS)).toEqual(['.nexgile/specs/login/requirements.md'])
    // the last sync's text is the repository's: not changed
    expect(await changedInRepository(s.client, REF, s.head(), files, new Map([['d-req', { baseBlobSha: gitBlobSha('# Requirements\n\nOld text.\n') }]]), new Set(), ROOTS)).toEqual([])
    expect(gitlab.requests.filter((r) => r.includes('/repository/tree')).every((r) => !r.includes('src'))).toBe(true)
  })
})

describe('helpers', () => {
  test('folders: the outermost ones; a file list gives its first two folders', () => {
    expect(outermost(['.nexgile/specs', '.nexgile/specs/login', '/.nexgile/steering/', 'docs'])).toEqual(['.nexgile/specs', '.nexgile/steering', 'docs'])
    expect(outermost(['a', ''])).toEqual([''])
    expect(rootsOf(['.nexgile/specs/login/requirements.md', '.nexgile/specs/x/y/z.md', 'specs/a.md', 'README.md'])).toEqual([''])
    expect(rootsOf(['.nexgile/specs/login/requirements.md', '.nexgile/steering/tech.md'])).toEqual(['.nexgile/specs', '.nexgile/steering'])
  })

  test("Link's next page token; Retry-After in seconds or as a date, else RateLimit-Reset, at most an hour", () => {
    expect(nextPageToken('<https://gitlab.test/api/v4/projects/1/repository/tree?page_token=abc&per_page=100>; rel="next"')).toBe('abc')
    expect(nextPageToken('<https://gitlab.test/x?page=1>; rel="first"')).toBeNull()
    expect(nextPageToken(null)).toBeNull()
    const now = Date.UTC(2026, 11, 4, 12)
    expect(resetAtOf(new Headers({ 'retry-after': '30' }), now)).toBe(now + 30_000)
    expect(resetAtOf(new Headers({ 'retry-after': new Date(now + 5000).toUTCString() }), now)).toBe(now + 5000)
    expect(resetAtOf(new Headers({ 'ratelimit-reset': String(now / 1000 + 90) }), now)).toBe(now + 90_000)
    expect(resetAtOf(new Headers({ 'retry-after': '999999' }), now)).toBe(now + 3_600_000)
    expect(resetAtOf(new Headers(), now)).toBe(now + 60_000)
  })
})
