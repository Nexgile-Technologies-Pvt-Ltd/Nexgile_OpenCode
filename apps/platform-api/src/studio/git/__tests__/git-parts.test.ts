/** STU-11: the parts of a project's connection to Git that need no database: the folder, the texts and what a host's answer means. */
import { describe, expect, test } from 'bun:test'
import { studioGitFolderProblem, StudioGitBranch, StudioGitConnect, StudioGitDecide, type StudioGitProblemCode } from '@nexgile/platform-client'
import { ApiError } from '../../../http/errors.ts'
import { GitHubAuthError, GitHubNotFoundError, GitHubRateLimitError, GitHubRequestError } from '../../../modules/git/github/client.ts'
import type { VersionRow } from '../../projects/store.ts'
import { changedBlobs, folderOf, inFolder, sentenceOf, textOf, withLineEndsOf } from '../folder.ts'
import { OutOfStep, problemOfHost, problemOfSave } from '../problems.ts'
import { branchName, commitText, requestText, versionOfCommit } from '../texts.ts'

const entry = (path: string, sha = path, mode = '100644', type: 'blob' | 'tree' | 'commit' = 'blob') => ({ path, sha, mode, type })

describe('the folder of a package', () => {
  test('its files, its links, and what else lies there', () => {
    const entries = [
      entry('agents', 't', '040000', 'tree'), entry('agents/refund', 't', '040000', 'tree'), entry('agents/refund/agent-package.yaml', 'a'), entry('agents/refund/agents/x.yaml', 'b', '100755'), entry('agents/refund/README.md'),
      entry('agents/refund/.gitattributes'), entry('agents/refund/.env'), entry('agents/refund/agents/link.yaml', 'l', '120000'), entry('agents/refund/skills/other', 'm', '160000', 'commit'), entry('agents/refund-2/agents/y.yaml'), entry('agents/z.yaml'),
    ]
    const folder = folderOf(entries, 'agents/refund')
    expect(folder).toEqual({ files: new Map([['agent-package.yaml', 'a'], ['agents/x.yaml', 'b']]), links: ['agents/link.yaml'], others: ['.env', 'README.md', 'skills/other'], hasAttributes: true })
    expect([...folderOf(entries, '').files.keys()]).toEqual(['agents/z.yaml'])
    expect(folderOf(entries, 'agents/ref').files.size).toBe(0)
    expect([inFolder('', 'a.yaml'), inFolder('x/y', 'a.yaml')]).toEqual(['a.yaml', 'x/y/a.yaml'])
  })

  test('what changed between two states', () => {
    expect(changedBlobs(new Map([['a', '1'], ['b', '1'], ['c', '1']]), new Map([['c', '2'], ['a', '1'], ['d', '1']]))).toEqual({ changed: ['c', 'd'], gone: ['b'] })
  })

  test('the ends of lines follow the other text only where all of its lines end the same way', () => {
    expect(withLineEndsOf('a\r\nb\r\n', 'x\ny\n')).toBe('a\nb\n')
    expect(withLineEndsOf('a\nb\r\n', 'x\r\ny\r\n')).toBe('a\r\nb\r\n')
    expect(withLineEndsOf('a\r\nb\n', 'x\r\ny\n')).toBe('a\r\nb\n')
    expect(withLineEndsOf('a\r\n', 'no line')).toBe('a\r\n')
  })

  test('bytes that are no text, and the mark at the beginning of a file that stays', () => {
    expect(textOf('agents/a.yaml', new Uint8Array([0xff, 0xfe]))).toBeNull()
    expect(textOf('agents/a.yaml', new TextEncoder().encode('\uFEFFid: a'))).toBe('\uFEFFid: a')
  })

  test('the sentence of a version is the first line of a commit, without signs that nobody sees', () => {
    expect(sentenceOf('\n\nFix it\r\n\r\nmore', 100)).toBe('Fix it')
    expect(sentenceOf('a\u202Eb\u0007c', 100)).toBe('a b c')
    expect(sentenceOf('', 100)).toBe('')
    expect(sentenceOf(`${'x'.repeat(8)}😀 end`, 10)).toBe('xxxxxxxx�…'.replace('�', '\uFFFD'))
  })
})

describe('what is accepted', () => {
  test('folders', () => {
    for (const folder of ['', 'agents/refund', 'a b/c-d_e.f', 'Agenten/Rückgabe']) expect([folder, studioGitFolderProblem(folder)]).toEqual([folder, null])
    for (const folder of ['/a', 'a/', 'a//b', '.', 'a/..', '.Git/x', 'a\\b', ' a', 'a ', 'a:b', 'a\u202Eb', 'a\tb']) expect([folder, studioGitFolderProblem(folder)]).toEqual([folder, 'form'])
    expect(studioGitFolderProblem('x'.repeat(201))).toBe('too_long')
  })
  test('branches', () => {
    for (const branch of ['main', 'feature/x', 'v1.2', 'Änderung']) expect([branch, StudioGitBranch.safeParse(branch).success]).toEqual([branch, true])
    for (const branch of ['', '-x', '/x', 'x/', 'a//b', 'a..b', 'x.lock', 'a b', 'a~1', '@{x', 'x.', 'a\\b', 'x\u0000']) expect([branch, StudioGitBranch.safeParse(branch).success]).toEqual([branch, false])
  })
  test('a connection without more words goes onto the branch, and a decision names each file once', () => {
    const repositoryId = crypto.randomUUID()
    expect(StudioGitConnect.parse({ repositoryId, folder: '' })).toMatchObject({ mode: 'branch', history: false })
    const decision = { commit: 'a'.repeat(40), version: 1, take: 'git' }
    expect(StudioGitDecide.parse(decision).files).toEqual([])
    expect(StudioGitDecide.safeParse({ ...decision, files: [{ path: 'a.yaml', take: 'git' }, { path: 'a.yaml', take: 'studio' }] }).success).toBe(false)
  })
})

describe('texts in Git', () => {
  const version = (n: number, more: Partial<VersionRow> = {}): VersionRow => ({ version: n, message: '', madeBy: 'person', createdByName: 'Mia', ...more }) as VersionRow
  test('a commit says its version, who made it, and which others it holds', () => {
    expect(commitText(version(3, { message: 'A step more' }), 'Refunds', [], null)).toBe('A step more\n\nVersion 3 of "Refunds", by Mia, in Nexgile Studio.\n\nNexgile-Studio-Version: 3')
    const joined = commitText(version(6, { madeBy: 'git', createdByName: null }), 'Refunds', [version(4, { message: 'Four' }), version(5, { createdByName: null })], 'a'.repeat(40))
    expect(joined).toBe(`Version 6\n\nVersion 6 of "Refunds", from Git, in Nexgile Studio.\n\nIt holds what was changed in Studio and, up to ${'a'.repeat(12)}, in Git.\n\nVersions 4 to 5 are in this commit too:\n- Version 4, by Mia: Four\n- Version 5, by a person who left\n\nNexgile-Studio-Version: 6`)
    expect([versionOfCommit(joined), versionOfCommit('Nexgile-Studio-Version: 7 or so'), versionOfCommit('x Nexgile-Studio-Version: 7'), versionOfCommit('')]).toEqual([6, null, null, null])
  })
  test('a request names what is new, and its branch has a name that every host takes', () => {
    expect(requestText('Refunds', [version(4), version(5, { message: 'Five' })], 'https://x.test/p')).toEqual({ title: 'Refunds: Five', body: 'Versions 4 to 5 of "Refunds" in Nexgile Studio.\n\n- Version 4, by Mia\n- Version 5, by Mia: Five\n\nEach version is one commit. The next versions come to this request until it is merged or closed.\n\nhttps://x.test/p' })
    expect(requestText('x'.repeat(300), [version(1)], '').title).toHaveLength(200)
    const id = '01a2abf8-11a2-745e-9e58-98d5b1a70923'
    expect(branchName('Rückgabe & Geld!', id, 4)).toBe('nexgile/studio/ruckgabe-geld-b1a70923-v4')
    expect(branchName('退款', id, 1)).toBe('nexgile/studio/project-b1a70923-v1')
    for (const title of ['..', '-x-', 'a'.repeat(200), 'a.lock', 'é'.repeat(50)]) expect(StudioGitBranch.safeParse(branchName(title, id, 1)).success).toBe(true)
  })
})

describe('what a refusal means', () => {
  const said = (code: StudioGitProblemCode) => (err: unknown, writing = true) => expect(problemOfHost(err, writing)?.code ?? null).toBe(code)
  test('of a host', () => {
    said('repository_gone')(new GitHubNotFoundError('repos.get', 404, 'Not Found'))
    said('no_access')(new GitHubAuthError('git.trees', 401, 'Bad credentials'))
    said('rate_limited')(new GitHubRateLimitError('git.trees', 403, 'API rate limit exceeded', 5))
    said('no_right')(new GitHubRequestError('git.trees', 403, 'Resource not accessible by integration', false))
    said('branch_protected')(new GitHubRequestError('git.refs', 422, 'Changes must be made through a pull request.', false))
    said('refused')(new GitHubRequestError('git.trees', 422, 'tree.path contains a malformed path component', false))
    said('not_answering')(new GitHubRequestError('git.trees', 502, 'Bad Gateway', true))
    said('no_access')(new ApiError('unavailable', 'No App', { details: { reason: 'github_app_not_configured' } }))
    // the same words for a call that only reads are no protected branch
    expect(problemOfHost(new GitHubRequestError('git.refs', 422, 'Changes must be made through a pull request.', false), false)!.code).toBe('refused')
    expect(problemOfHost(new TypeError('a mistake of ours'), true)).toBeNull()
    expect(problemOfHost(new OutOfStep({ code: 'folder_gone' }), true)).toEqual({ code: 'folder_gone' })
  })
  test('of a save', () => {
    expect(problemOfSave(new ApiError('validation_failed', 'x', { details: { reason: 'files', files: [{ file: 'a.yaml', problem: 'yaml', line: 3, message: 'No.' }], total: 7 } }))).toEqual({ code: 'not_readable', files: [{ path: 'a.yaml', line: 3, message: 'No.' }], total: 7 })
    expect(problemOfSave(new ApiError('limit_reached', 'Too many', { details: {} }))).toEqual({ code: 'limit', said: 'Too many' })
    expect(problemOfSave(new ApiError('conflict', 'x', { details: { reason: 'newer_version' } }))).toBeNull()
    expect(problemOfSave(new Error('x'))).toBeNull()
  })
})
