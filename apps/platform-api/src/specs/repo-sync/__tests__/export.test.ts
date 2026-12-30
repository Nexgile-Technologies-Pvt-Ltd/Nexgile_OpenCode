/**
 * SPC-13 step 3 without a database: the checks an export makes (secrets, files changed in the repository, the
 * grammar's findings), the branch name, the pull request body, the refusals GitHub's and PLT-05's errors become, and
 * `GitHubHostClient` against a scripted GitHub (a 401 asks for a new token once, a non-fast-forward is not forced).
 * The export's steps on PostgreSQL are in export.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { createWorkflowState } from '@nexgile/spec-model'
import { ApiError } from '../../../http/errors.ts'
import { GitHubAuthError, GitHubRateLimitError, GitHubRequestError, type GitHubClient, type GitHubRequest } from '../../../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError } from '../../../modules/git/github/tokens.ts'
import { glossaryMarkdown } from '@nexgile/spec-model/terms'
import { AZURE_DESCRIPTION_MAX, shortened } from '../azure-host-client.ts'
import { assertNoSecrets, changedInRepository, exportBranchName, exportFiles, lintFindings, pullRequestBody, refusalOf } from '../export.ts'
import { gitBlobSha, GitHubHostClient, INLINE_TREE_BYTES, TREE_PORTION, treePortions, type RepoRef } from '../git-host.ts'
import type { LayoutFile, LayoutSpec } from '../layout.ts'
import { InMemoryGitHostClient } from './memory-host.ts'

const REF: RepoRef = { orgId: 'org', repositoryId: 'repo', owner: 'acme', name: 'specs' }
const ROOTS = { specsRoot: '.nexgile/specs', steeringRoot: '.nexgile/steering' }

const file = (path: string, content: string, documentId: string | null = 'doc'): LayoutFile => ({ path, content, documentId, specId: 'spec', revision: documentId ? 1 : null })

const REQUIREMENTS = `# Requirements Document

## Introduction

Sign in.

## Requirements

### Requirement 1: Sign in

**User Story:** As a member, I want to sign in, so that I can work.

#### Acceptance Criteria

1. WHEN a member signs in THEN the system SHALL open the projects page
`

const spec = (over: Partial<LayoutSpec> = {}): LayoutSpec => ({
  id: 'spec-1',
  slug: 'login',
  title: 'Login',
  type: 'feature',
  workflow: createWorkflowState('requirements-first', { now: '2026-12-01T10:00:00.000Z' }),
  documents: [{ id: 'd-req', kind: 'requirements', name: null, markdown: REQUIREMENTS, revision: 4 }],
  ...over,
})

describe('the checks', () => {
  test('a credential in a file: 422 secret_in_export naming the file and line, never the value', () => {
    const key = ['AKIA', 'IOSFODNN7', 'EXAMPLE'].join('')
    const files = [file('.nexgile/specs/login/requirements.md', '# R\n'), file('.nexgile/specs/login/design.md', `# Design\n\nline two\naws_access_key_id = ${key}\n`)]
    try {
      assertNoSecrets(files)
      throw new Error('not refused')
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError)
      const err = e as ApiError
      expect(err.code).toBe('secret_in_export')
      expect(err.details).toMatchObject({ path: '.nexgile/specs/login/design.md', line: 4 })
      expect(JSON.stringify({ m: err.message, d: err.details })).not.toContain(key)
    }
  })

  test('files without credentials pass', () => {
    // a password next to its name is one in the sheet of an outside system, and may be an example elsewhere
    const line = ['sign_in: coral, password: ', 'Sup3r', 'Guess9x'].join('')
    const sheet = `# Partners\n\n\`\`\`integration\nname: Cardway\n${line}\n\`\`\`\n`
    expect(() => assertNoSecrets([file('.nexgile/steering/design-partners.md', sheet)])).toThrow('.nexgile/steering/design-partners.md holds what looks like a password or a key next to its name on line 5')
    expect(() => assertNoSecrets([file('.nexgile/steering/design-partners.md', sheet.replace('integration', 'text'))])).not.toThrow()
    expect(() => assertNoSecrets([file('.nexgile/specs/login/tasks.md', '- [ ] 1. Add the sign-in page\n')])).not.toThrow()
  })

  test("more than 5,000 files: 422 limit_reached", () => {
    const many = Array.from({ length: 2501 }, (_, i) => spec({ id: `s${i}`, slug: `s${i}` }))
    try {
      exportFiles(ROOTS, { specs: many, projectDocs: [] })
      throw new Error('not refused')
    } catch (e) {
      expect((e as ApiError).code).toBe('limit_reached')
      expect((e as ApiError).details).toMatchObject({ limit: 'files_per_export', max: 5000 })
    }
  })

  test('two documents on one path: 409 conflict path_taken', () => {
    const docs = [
      { id: 'a', kind: 'steering' as const, name: 'design-x', markdown: '# a\n', revision: 1 },
      { id: 'b', kind: 'system_design' as const, name: 'x', markdown: '# b\n', revision: 1 },
    ]
    try {
      exportFiles(ROOTS, { specs: [], projectDocs: docs })
      throw new Error('not refused')
    } catch (e) {
      expect((e as ApiError).code).toBe('conflict')
      expect((e as ApiError).details).toEqual({ reason: 'path_taken', path: '.nexgile/steering/design-x.md' })
    }
  })

  test("the grammar's findings carry the file's path and line; they do not stop the export", () => {
    const text = '# Requirements Document\n\n## Requirements\n\n### Requirement 1: Sign in\n\n#### Acceptance Criteria\n\n1. The system opens.\n'
    const s = spec({ documents: [{ id: 'd-req', kind: 'requirements', name: null, markdown: text, revision: 1 }] })
    const findings = lintFindings(exportFiles(ROOTS, { specs: [s], projectDocs: [] }), [s])
    expect(findings.map((f) => [f.path, f.line, f.code, f.severity])).toEqual([['.nexgile/specs/login/requirements.md', 9, 'EARS001', 'warning']])
    expect(lintFindings(exportFiles(ROOTS, { specs: [spec()], projectDocs: [] }), [spec()]).filter((f) => f.severity === 'error')).toEqual([])
  })
})

describe('files changed in the repository since the last sync', () => {
  const path = '.nexgile/specs/login/requirements.md'

  test('a new file, our own text, the last sync, an earlier export, or workflow.json: not changed', async () => {
    const host = new InMemoryGitHostClient('main', { [path]: 'at the last sync\n', '.nexgile/specs/login/design.md': 'exported before\n', '.nexgile/specs/login/workflow.json': '{"edited":"by hand"}\n' })
    const head = (await host.getBranchHead(REF, 'main'))!
    const files = [
      file(path, 'ours now\n', 'd-req'),
      file('.nexgile/specs/login/design.md', 'ours now\n', 'd-des'),
      file('.nexgile/specs/login/tasks.md', 'new\n', 'd-tasks'),
      file('.nexgile/specs/login/workflow.json', '{}\n', null),
    ]
    const states = new Map([['d-req', { baseBlobSha: gitBlobSha('at the last sync\n') }]])
    const ours = new Set([`.nexgile/specs/login/design.md\n${gitBlobSha('exported before\n')}`])
    expect(await changedInRepository(host, REF, head.treeSha, files, states, ours)).toEqual([])
    // the repository already holds what the export writes
    host.push('main', { [path]: 'ours now\n' })
    expect(await changedInRepository(host, REF, (await host.getBranchHead(REF, 'main'))!.treeSha, files, new Map())).toEqual(['.nexgile/specs/login/design.md'])
  })

  test('someone edited the file, or put a symlink or folder at its path: changed', async () => {
    const host = new InMemoryGitHostClient('main', { [path]: 'at the last sync\n' })
    host.push('main', { [path]: 'edited on GitHub\n', '.nexgile/specs/login/tasks.md': { mode: '120000', type: 'blob', content: '../../../etc/passwd' } })
    const head = (await host.getBranchHead(REF, 'main'))!
    const files = [file(path, 'ours\n', 'd-req'), file('.nexgile/specs/login/tasks.md', 'ours\n', 'd-tasks')]
    const states = new Map([['d-req', { baseBlobSha: gitBlobSha('at the last sync\n') }]])
    expect(await changedInRepository(host, REF, head.treeSha, files, states)).toEqual([path, '.nexgile/specs/login/tasks.md'])
  })

  test("DSI-4: a glossary.md with the export's own line is written over, whoever edited it; the team's own is changed", async () => {
    const glossary = '.nexgile/steering/glossary.md'
    const text = glossaryMarkdown([{ id: 't', term: 'customer', meaning: 'Who buys from us.', allowed: [], avoid: ['client'], exceptions: [], codeName: null, language: 'en' }])!
    const files: LayoutFile[] = [{ path: glossary, content: text, documentId: null, specId: null, revision: null, glossary: true }]
    const changed = async (there: string) => {
      const host = new InMemoryGitHostClient('main', { [glossary]: there })
      return changedInRepository(host, REF, (await host.getBranchHead(REF, 'main'))!.treeSha, files, new Map())
    }
    expect(await changed(text)).toEqual([])
    expect(await changed(`${text.replace('Who buys from us.', 'Edited in the repository.')}`.replace(/\n/g, '\r\n'))).toEqual([])
    expect(await changed('# Glossary\n\nWritten by the team.\n')).toEqual([glossary])
  })

  test('with no sync state yet, any different file counts', async () => {
    const host = new InMemoryGitHostClient('main', { [path]: 'written on the desktop\n' })
    const head = (await host.getBranchHead(REF, 'main'))!
    expect(await changedInRepository(host, REF, head.treeSha, [file(path, 'ours\n', 'd-req')], new Map())).toEqual([path])
  })
})

describe('the branch and the pull request', () => {
  test('nexgile/specs/<key lower-case>-<yyyymmdd-hhmm> in UTC, then -2, -3', () => {
    const at = new Date('2026-12-03T07:05:59Z')
    expect(exportBranchName('AUTH', at)).toBe('nexgile/specs/auth-20261203-0705')
    expect(exportBranchName('AUTH', at, 2)).toBe('nexgile/specs/auth-20261203-0705-2')
  })

  test('the body: each file and revision, approvals by display name, work item keys, findings and the link back; no email', () => {
    const files = [
      { path: '.nexgile/specs/login/requirements.md', blobSha: 'a'.repeat(40), documentId: 'd', specId: 'spec-1', revision: 4 },
      { path: '.nexgile/specs/login/workflow.json', blobSha: 'b'.repeat(40), documentId: null, specId: 'spec-1', revision: null },
    ]
    const body = pullRequestBody({
      project: { id: 'p', key: 'AUTH', name: 'Auth *service*', orgSlug: 'acme' },
      publicUrl: 'https://app.nexgile.test/',
      exportId: 'e-1',
      repository: 'acme/specs',
      files,
      specs: [spec()],
      summaries: new Map([['spec-1', { specId: 'spec-1', approvals: [{ phase: 'requirements', by: ['Ana Lee', 'Ben'] }], workItems: { count: 2, keys: ['AUTH-1', 'AUTH-2'] } }]]),
      findings: [{ path: files[0]!.path, line: 7, code: 'ears.missing_shall', message: 'A criterion has no SHALL.', severity: 'warning' }],
    })
    expect(body).toContain('[Auth \\*service\\* (AUTH)](https://app.nexgile.test/o/acme/specs/AUTH)')
    expect(body).toContain('`.nexgile/specs/login/requirements.md` (revision 4)')
    expect(body).toEndWith('- `.nexgile/specs/login/workflow.json`')
    expect(body).toContain('Approved: Requirements by Ana Lee, Ben')
    expect(body).toContain('Work items: 2 (AUTH-1, AUTH-2)')
    expect(body).toContain('Warning `ears.missing_shall` in `.nexgile/specs/login/requirements.md` line 7')
    expect(body).not.toContain('@')
  })

  test('the body is at most 60,000 characters', () => {
    const files = Array.from({ length: 2000 }, (_, i) => ({ path: `.nexgile/specs/s${i}/requirements.md`, blobSha: 'a'.repeat(40), documentId: 'd', specId: 's', revision: i }))
    const body = pullRequestBody({ project: { id: 'p', key: 'K', name: 'K', orgSlug: 'o' }, publicUrl: 'https://x.test', exportId: 'e', repository: 'a/b', files, specs: [], summaries: new Map(), findings: [] })
    expect(body.length).toBeLessThanOrEqual(60_000)
    const listed = body.split('\n').filter((l) => l.startsWith('- `')).length
    expect(body).toEndWith(`\n- … and ${2000 - listed} more`)
  })

  test('who approved what stands before the files: Azure DevOps cuts the text, and the skills alone fill most of it', () => {
    const files = Array.from({ length: 80 }, (_, i) => ({ path: `.nexgile/skills/one-of-the-skills-of-the-project-${i}/SKILL.md`, blobSha: 'a'.repeat(40), documentId: `d${i}`, specId: null, revision: 1 }))
    const body = pullRequestBody({
      project: { id: 'p', key: 'AUTH', name: 'Auth', orgSlug: 'acme' },
      publicUrl: 'https://app.nexgile.test',
      exportId: 'e-1',
      repository: 'acme/specs',
      files,
      specs: [spec()],
      summaries: new Map([['spec-1', { specId: 'spec-1', approvals: [{ phase: 'requirements', by: ['Ana Lee'] }], workItems: { count: 1, keys: ['AUTH-1'] } }]]),
      findings: [{ path: files[0]!.path, line: 7, code: 'ears.missing_shall', message: 'A criterion has no SHALL.', severity: 'warning' }],
    })
    expect(body.length).toBeGreaterThan(AZURE_DESCRIPTION_MAX)
    const cut = shortened(body, AZURE_DESCRIPTION_MAX, '_cut_')
    expect(cut).toContain('Approved: Requirements by Ana Lee')
    expect(cut).toContain('Warning `ears.missing_shall`')
    expect(cut).toEndWith('_cut_')
  })
})

describe("GitHub's and PLT-05's errors as the API's refusals", () => {
  test.each([
    [new GitHubInstallationUnavailableError('suspended'), 'conflict', { reason: 'installation_suspended' }],
    [new GitHubInstallationUnavailableError('removed'), 'conflict', { reason: 'installation_removed' }],
    [new GitHubRateLimitError('git.tree', 403, 'secondary rate limit', Date.now() + 600_000), 'unavailable', { reason: 'github_rate_limited', githubStatus: 403 }],
    [new GitHubRequestError('git.commit.create', 502, 'bad gateway', true), 'unavailable', { reason: 'github_unavailable', githubStatus: 502, endpoint: 'git.commit.create' }],
    [new GitHubRequestError('pulls.create', 422, 'Validation Failed', false), 'conflict', { reason: 'github_refused', githubStatus: 422, endpoint: 'pulls.create' }],
  ])('%p', (err, code, details) => {
    const r = refusalOf(err)
    expect(r.code as string).toBe(code)
    expect(r.details).toEqual(details)
  })

  test('an ApiError stays itself; anything else is internal', () => {
    const own = new ApiError('repository_changed')
    expect(refusalOf(own)).toBe(own)
    expect(refusalOf(new Error('boom')).code).toBe('internal')
  })
})

/** A GitHub that answers each call with `answer` and records it. */
function scripted(answer: (req: GitHubRequest, n: number) => unknown) {
  const calls: GitHubRequest[] = []
  const client = {
    async request(req: GitHubRequest) {
      calls.push(req)
      const out = answer(req, calls.length)
      if (out instanceof Error) throw out
      return { data: out, status: 200, headers: new Headers() }
    },
  } as unknown as GitHubClient
  return { client, calls }
}

describe('GitHubHostClient', () => {
  test('a 401 asks PLT-05 for a new token once and sends the call again', async () => {
    const tokens: boolean[] = []
    const gh = scripted((req, n) => (n === 1 ? new GitHubAuthError('repos.branch', 401, 'Bad credentials') : { commit: { sha: 'c'.repeat(40), commit: { tree: { sha: 't'.repeat(40).replace(/t/g, 'a') } } } }))
    const host = new GitHubHostClient(gh.client, async ({ fresh }) => (tokens.push(fresh), fresh ? 'ghs_new' : 'ghs_old'), 'inst-1')
    expect(await host.getBranchHead(REF, 'main')).toEqual({ commitSha: 'c'.repeat(40), treeSha: 'a'.repeat(40) })
    expect(tokens).toEqual([false, true])
    expect(gh.calls.map((c) => [c.path, (c.auth as { token: string }).token, c.rateLimitKey])).toEqual([
      ['/repos/acme/specs/branches/main', 'ghs_old', 'inst-1'],
      ['/repos/acme/specs/branches/main', 'ghs_new', 'inst-1'],
    ])
  })

  test('a second 401 is not retried again', async () => {
    const gh = scripted(() => new GitHubAuthError('repos.branch', 401, 'Bad credentials'))
    const host = new GitHubHostClient(gh.client, async () => 'ghs_x', 'inst-1')
    await expect(host.getBranchHead(REF, 'main')).rejects.toBeInstanceOf(GitHubAuthError)
    expect(gh.calls).toHaveLength(2)
  })

  test('the ref moves with force: false; a 422 is not_fast_forward, never forced', async () => {
    const gh = scripted((req) => (req.method === 'PATCH' ? new GitHubRequestError('git.ref.update', 422, 'Update is not a fast forward', false) : {}))
    const host = new GitHubHostClient(gh.client, async () => 'ghs_x', 'inst-1')
    expect(await host.updateBranch(REF, 'nexgile/specs/auth-20261203-0705', 'd'.repeat(40))).toBe('not_fast_forward')
    expect(gh.calls).toHaveLength(1)
    expect(gh.calls[0]).toMatchObject({ method: 'PATCH', path: '/repos/acme/specs/git/refs/heads/nexgile/specs/auth-20261203-0705', json: { sha: 'd'.repeat(40), force: false } })
  })

  test('one commit: small text inline in the tree, a large file as a blob first, the parent and base tree given', async () => {
    const gh = scripted((req) => ({ sha: req.endpoint === 'git.blob.create' ? 'b'.repeat(40) : req.endpoint === 'git.tree.create' ? 'e'.repeat(40) : 'f'.repeat(40) }))
    const host = new GitHubHostClient(gh.client, async () => 'ghs_x', 'inst-1')
    const big = 'x'.repeat(INLINE_TREE_BYTES + 1)
    const out = await host.createCommit(REF, { parentSha: 'p'.repeat(40).replace(/p/g, '1'), baseTreeSha: '2'.repeat(40), message: 'Specs: update login', files: [{ path: 'a.md', content: '# A\n' }, { path: 'big.md', content: big }] })
    expect(out).toEqual({ commitSha: 'f'.repeat(40) })
    expect(gh.calls.map((c) => c.endpoint)).toEqual(['git.blob.create', 'git.tree.create', 'git.commit.create'])
    expect(gh.calls[1]!.json).toEqual({
      base_tree: '2'.repeat(40),
      tree: [
        { path: 'a.md', mode: '100644', type: 'blob', content: '# A\n' },
        { path: 'big.md', mode: '100644', type: 'blob', sha: 'b'.repeat(40) },
      ],
    })
    expect(gh.calls[2]!.json).toEqual({ message: 'Specs: update login', tree: 'e'.repeat(40), parents: ['1'.repeat(40)] })
  })

  test('BIG-1: a large product goes in portions, each tree on the one before, in one commit', async () => {
    const gh = scripted((req, n) => ({ sha: req.endpoint === 'git.commit.create' ? 'f'.repeat(40) : String(n % 10).repeat(40) }))
    const host = new GitHubHostClient(gh.client, async () => 'ghs_x', 'inst-1')
    const files = Array.from({ length: TREE_PORTION.entries * 2 + 1 }, (_, i) => ({ path: `f/${i}.md`, content: `# ${i}\n` }))
    await host.createCommit(REF, { parentSha: 'a'.repeat(40), baseTreeSha: 'b'.repeat(40), message: 'Specs: all', files, deleted: ['gone.md'] })
    expect(gh.calls.map((c) => c.endpoint)).toEqual(['git.tree.create', 'git.tree.create', 'git.tree.create', 'git.commit.create'])
    const trees = gh.calls.slice(0, 3).map((c) => c.json as { base_tree: string; tree: Array<{ path: string }> })
    expect(trees.map((t) => t.base_tree)).toEqual(['b'.repeat(40), '1'.repeat(40), '2'.repeat(40)])
    expect(trees.flatMap((t) => t.tree.map((e) => e.path))).toEqual([...files.map((f) => f.path), 'gone.md'])
    expect(gh.calls[3]!.json).toMatchObject({ tree: '3'.repeat(40), parents: ['a'.repeat(40)] })
  })

  test('BIG-1: a portion holds so many entries and so much text; an entry that is larger goes alone, and nothing is still one tree', () => {
    const half = 'x'.repeat(TREE_PORTION.bytes / 2)
    const sizes = (contents: string[]) => treePortions(contents.map((content, i) => ({ path: `${i}`, content }))).map((p) => p.length)
    expect(sizes([half, half, 'a'])).toEqual([2, 1])
    expect(sizes([`${half}${half}y`, 'a'])).toEqual([1, 1])
    expect(sizes(['ä'.repeat(TREE_PORTION.bytes / 2), 'a'])).toEqual([1, 1])
    expect(treePortions([])).toEqual([[]])
  })

  test('a truncated tree is an error, not a partial read; a blob is decoded from base64', async () => {
    const gh = scripted((req) => (req.endpoint === 'git.tree' ? { tree: [], truncated: true } : { content: Buffer.from('héllo\n').toString('base64').replace(/(.{4})/g, '$1\n'), encoding: 'base64' }))
    const host = new GitHubHostClient(gh.client, async () => 'ghs_x', 'inst-1')
    await expect(host.readTree(REF, 'a'.repeat(40))).rejects.toBeInstanceOf(GitHubRequestError)
    expect(new TextDecoder().decode(await host.readBlob(REF, 'b'.repeat(40)))).toBe('héllo\n')
  })

  test('the open pull request of a branch is found by head and base', async () => {
    const gh = scripted(() => [{ number: 7, html_url: 'https://github.test/acme/specs/pull/7', head: { ref: 'nexgile/specs/a' }, base: { ref: 'main' } }])
    const host = new GitHubHostClient(gh.client, async () => 'ghs_x', 'inst-1')
    expect(await host.findOpenPullRequest(REF, 'nexgile/specs/a', 'main')).toEqual({ number: 7, url: 'https://github.test/acme/specs/pull/7' })
    expect(gh.calls[0]!.query).toEqual({ head: 'acme:nexgile/specs/a', base: 'main', state: 'open', per_page: 10 })
    expect(await host.findOpenPullRequest(REF, 'nexgile/specs/b', 'main')).toBeNull()
  })
})
