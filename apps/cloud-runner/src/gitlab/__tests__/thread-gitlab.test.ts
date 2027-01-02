/**
 * RUN-19 step 4: a thread's merge request through `ThreadGitLab` and the runner's GitLab client, against the fake
 * GitLab under a sub-path with a real bare repository: read, open, describe, view with its discussion, inline
 * comments from the read just made, who the token is, how the project merges, and merging at the head that was read.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCommand, type CommandRunner } from '@nexgile/server-core/github-host-hooks'
import { startFakeGitLab, type FakeGitLab } from '../../../../platform-api/test/fakes/fake-gitlab.ts'
import type { FakeGitLabRole } from '../../../../platform-api/test/fakes/fake-gitlab-people.ts'
import { setLogWriters } from '../../log.ts'
import { GitLabClient, OPEN_ONE_KEPT_MS, type GitLabProjectRef } from '../client.ts'
import type { HostToken } from '../host-tokens.ts'
import { watchedPrOf } from '../map.ts'
import { gitLabProjectOf } from '../router.ts'
import { HostRequestError } from '../../host-rest.ts'
import { NOTES_FRESH_MS, PROJECT_FRESH_MS, ThreadGitLab } from '../thread-gitlab.ts'

const PROJECT = 'acme/platform/api'
const token = (tag: string) => ['gl', 'tgl', tag, randomUUID().replace(/-/g, '')].join('-')

let gl: FakeGitLab
let entries: HostToken[]
let restoreLog: () => void
const apiToken = token('api')
const readToken = token('read')
const work = mkdtempSync(join(tmpdir(), 'thread-gitlab-'))
const cwd = join(work, 'checkout')

beforeAll(() => {
  restoreLog = setLogWriters({ info: () => {}, warn: () => {}, error: () => {} })
  gl = startFakeGitLab({ pathPrefix: 'gitlab' })
  gl.addGroup({ id: 10, fullPath: 'acme' })
  gl.addGroup({ id: 11, fullPath: 'acme/platform', parentId: 10 })
  gl.addProject({ id: 1, path: 'api', groupId: 11, defaultBranch: 'main', visibility: 'private' })
  gl.addProject({ id: 2, path: 'squashed', groupId: 10, defaultBranch: 'trunk', visibility: 'internal', squashOption: 'always' })
  gl.seedRepository(1, { 'README.md': '# api\n' })
  gl.addToken(apiToken, { kind: 'group', targetId: 10, scopes: ['api', 'read_repository', 'write_repository'] })
  gl.addToken(readToken, { kind: 'group', targetId: 10, scopes: ['read_api', 'read_repository', 'write_repository'] })
  const url = new URL(gl.baseUrl)
  entries = [{
    provider: 'gitlab', host: url.host, protocol: 'http', pathPrefix: 'gitlab', webBase: gl.baseUrl, webUrl: gl.baseUrl, apiBase: `${gl.baseUrl}/api/v4`,
    username: 'nexgile', token: apiToken, authScheme: 'basic', expiresAt: null, repositories: [PROJECT, 'acme/squashed'], scopes: ['api'],
  }]
})

afterAll(() => {
  gl?.stop()
  restoreLog?.()
  rmSync(work, { recursive: true, force: true })
})

/** A thread host whose folder's `origin` is `origin`; `tokenOf` is what the client sends. */
function host(o: { origin?: string | null; tokenOf?: string; now?: () => Date } = {}) {
  const origin = o.origin === undefined ? `${gl.baseUrl}/${PROJECT}.git` : o.origin
  const run: CommandRunner = async (command, args) => {
    if (command === 'git' && args.join(' ') === 'remote get-url origin') {
      return origin === null ? { code: 2, stdout: '', stderr: 'error: No such remote' } : { code: 0, stdout: `${origin}\n`, stderr: '' }
    }
    throw new Error(`unexpected ${command} ${args.join(' ')}`)
  }
  const client = new GitLabClient(async () => o.tokenOf ?? apiToken, { sleep: async () => {} })
  return new ThreadGitLab({ client, projectOf: url => gitLabProjectOf(url, entries), run, branchOnRemote: async () => true, now: o.now })
}

/** `git` against the fake's bare repository of project 1. */
function git(...args: string[]): string {
  const r = spawnSync('git', ['--git-dir', gl.repositoryPath(1), ...args], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

/** A branch with one commit changing `file` (made with plumbing in the bare repository). */
function branchWith(branch: string, file: string, content: string): string {
  const blob = spawnSync('git', ['--git-dir', gl.repositoryPath(1), 'hash-object', '-w', '--stdin'], { input: content, encoding: 'utf8' }).stdout.trim()
  const base = git('rev-parse', 'main')
  const tree = spawnSync('git', ['--git-dir', gl.repositoryPath(1), 'mktree'], { input: `${git('ls-tree', base)}\n100644 blob ${blob}\t${file}\n`.replace(/^\n/, ''), encoding: 'utf8' }).stdout.trim()
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }
  const sha = spawnSync('git', ['--git-dir', gl.repositoryPath(1), 'commit-tree', tree, '-p', base, '-m', `change ${file}`], { encoding: 'utf8', env }).stdout.trim()
  git('update-ref', `refs/heads/${branch}`, sha)
  return sha
}

const prOf = (iid: number, project = PROJECT) => ({ number: iid, url: `${gl.baseUrl}/${project}/-/merge_requests/${iid}`, repo: project })

beforeEach(() => {
  gl.requests.length = 0
})

describe('ThreadGitLab: finding and opening', () => {
  test('prForBranch: none, then the open merge request of the branch with its project path as repo', async () => {
    const h = host()
    expect(await h.prForBranch(cwd, 'feature/none')).toBeUndefined()
    branchWith('feature/find', 'find.txt', 'find\n')
    const opened = gl.openMergeRequest(1, { source: 'feature/find', title: 'Find me' })
    gl.approve(1, opened.iid, 'lee')
    const pr = await h.prForBranch(cwd, 'feature/find')
    expect(pr).toMatchObject({ number: opened.iid, url: prOf(opened.iid).url, repo: PROJECT, title: 'Find me', state: 'open', checks: 'none', review: 'approved' })
    // GitLab names the pipeline of one merge request, and none in a list
    for (const [status, checks] of [['running', 'pending'], ['success', 'passing'], ['failed', 'failing']] as const) {
      gl.setPipeline(1, opened.iid, status)
      expect((await h.prForBranch(cwd, 'feature/find'))!.checks).toBe(checks)
    }
  })

  test('the chip of the chat: its checks, the list once in two minutes, and the next one when the open one is closed or gone', async () => {
    const client = new GitLabClient(async () => apiToken, { sleep: async () => {} })
    const p = gitLabProjectOf(`${gl.baseUrl}/${PROJECT}.git`, entries)!
    branchWith('feature/chip', 'chip.txt', 'chip\n')
    const first = gl.openMergeRequest(1, { source: 'feature/chip', title: 'Chip' })
    const read = async (at: number) => {
      gl.requests.length = 0
      const mr = await client.watchedMergeRequest(p, 'feature/chip', at)
      return { iid: mr?.iid, state: mr?.state, checks: mr && watchedPrOf(mr, { approved: false, approvals_left: 0, approved_by: [] } as never, []).checks, calls: gl.requests.length }
    }
    expect(await read(0)).toEqual({ iid: first.iid, state: 'opened', checks: 'none', calls: 2 })
    gl.setPipeline(1, first.iid, 'running')
    expect(await read(15_000)).toEqual({ iid: first.iid, state: 'opened', checks: 'pending', calls: 1 })
    gl.setPipeline(1, first.iid, 'failed')
    expect(await read(OPEN_ONE_KEPT_MS - 1)).toEqual({ iid: first.iid, state: 'opened', checks: 'failure', calls: 1 })
    expect(await read(OPEN_ONE_KEPT_MS)).toMatchObject({ iid: first.iid, calls: 2 })

    gl.mergeRequest(1, first.iid).state = 'closed'
    expect(await read(OPEN_ONE_KEPT_MS + 1)).toMatchObject({ iid: first.iid, state: 'closed', calls: 3 })
    const second = gl.openMergeRequest(1, { source: 'feature/chip', title: 'Chip again' })
    expect(await read(OPEN_ONE_KEPT_MS + 2)).toMatchObject({ iid: second.iid, state: 'opened', checks: 'none', calls: 2 })
    gl.failNext(1, 404, { path: new RegExp(`/merge_requests/${second.iid}$`) })
    expect(await read(OPEN_ONE_KEPT_MS + 3)).toMatchObject({ iid: second.iid, calls: 3 })
  })

  test('prCreate opens one on the default branch with the title and body; asking again answers the open one', async () => {
    branchWith('feature/open', 'open.txt', 'open\n')
    const h = host()
    const pr = await h.prCreate(cwd, { head: 'feature/open', title: 'RUN-19 Open it', body: 'What changed.' })
    const made = gl.mergeRequest(1, pr.number)
    expect(made).toMatchObject({ sourceBranch: 'feature/open', targetBranch: 'main', title: 'RUN-19 Open it', description: 'What changed.', state: 'opened' })
    expect(pr).toMatchObject({ number: made.iid, repo: PROJECT, state: 'open', url: prOf(made.iid).url })
    const again = await h.prCreate(cwd, { head: 'feature/open', title: 'Other', body: 'Other' })
    expect(again.number).toBe(pr.number)
    expect(gl.mergeRequests(1).filter(m => m.sourceBranch === 'feature/open')).toHaveLength(1)
    expect(await h.prBody(cwd, prOf(pr.number))).toBe('What changed.')
    await h.prEditBody(cwd, prOf(pr.number), 'Edited.')
    expect(gl.mergeRequest(1, pr.number).description).toBe('Edited.')
  })

  test('what an agent wrote gives GitLab no order, neither when the request is made nor when its description is written again', async () => {
    branchWith('feature/orders', 'orders.txt', 'orders\n')
    const h = host()
    const said = 'Done.\n/merge\n  /approve\n/close\n/label ~shop'
    const pr = await h.prCreate(cwd, { head: 'feature/orders', title: 'Orders', body: said })
    const body = await h.prBody(cwd, prOf(pr.number))
    expect(body.replaceAll('\u200b', '')).toBe(said)
    // the lines of a stack and the check for public code are added so: the whole text is sent again
    await h.prEditBody(cwd, prOf(pr.number), `${body}\n\nPart 1 of 2.`)
    await h.prEditBody(cwd, prOf(pr.number), said)
    expect(gl.mergeRequest(1, pr.number)).toMatchObject({ state: 'opened', approvedBy: [] })
    expect(gl.mergeRequest(1, pr.number).description).toContain('\n/label ~shop')
  })

  test('PRQ-10: an open one goes into another branch, and a closed one is opened again', async () => {
    const h = host()
    branchWith('feature/part-1', 'one.txt', '1\n')
    branchWith('feature/part-2', 'two.txt', '2\n')
    const pr = await h.prCreate(cwd, { head: 'feature/part-2', base: 'feature/part-1', title: 'Part 2', body: 'Stays.' })
    expect(pr.into).toBe('feature/part-1')
    await h.prSetBase(cwd, prOf(pr.number), 'main')
    expect(await h.prForBranch(cwd, 'feature/part-2')).toMatchObject({ into: 'main', state: 'open' })
    expect(await h.prBody(cwd, prOf(pr.number))).toBe('Stays.')
    gl.mergeRequest(1, pr.number).state = 'closed'
    await h.prReopen(cwd, prOf(pr.number))
    expect((await h.prForBranch(cwd, 'feature/part-2'))!.state).toBe('open')
    await expect(host({ tokenOf: readToken }).prSetBase(cwd, prOf(pr.number), 'main')).rejects.toThrow(`!${pr.number} could not be changed to go into main`)
  })

  test('prCreate refuses a branch name that is not one, and says what GitLab answered', async () => {
    const h = host()
    for (const head of ['', '-x', 'a b']) await expect(h.prCreate(cwd, { head, title: 't', body: 'b' })).rejects.toThrow('is not a branch name')
    await expect(h.prCreate(cwd, { head: 'no-such-branch', base: 'main', title: 't', body: 'b' })).rejects.toThrow(/^Could not open a merge request from no-such-branch: /)
  })

  test('a token without the api scope: opening fails and the card says which scope the token needs', async () => {
    branchWith('feature/scope', 'scope.txt', 'scope\n')
    const h = host({ tokenOf: readToken })
    const error = await h.prCreate(cwd, { head: 'feature/scope', title: 't', body: 'b' }).catch(e => e)
    expect(error).toBeInstanceOf(HostRequestError)
    expect(error.status).toBe(403)
    expect(error.message).toBe('Could not open a merge request from feature/scope: This GitLab token cannot open merge requests (needs the api scope).')
    expect(String(error.message)).not.toContain(readToken)
  })

  test('a folder whose origin no GitLab connection serves: "Merge requests are not available for this Git host."', async () => {
    for (const origin of ['https://bitbucket.example.com/acme/api.git', null, `${gl.baseUrl.replace('/gitlab', '/other')}/${PROJECT}.git`]) {
      await expect(host({ origin }).prForBranch(cwd, 'main')).rejects.toThrow('Merge requests are not available for this Git host.')
    }
  })

  test('an address that is not a merge request of a connected project is refused before any call', async () => {
    const h = host()
    await expect(h.prBody(cwd, { number: 1, url: 'https://github.com/acme/api/pull/1', repo: 'acme/api' })).rejects.toThrow('is not a merge request the runner can read')
    await expect(h.prBody(cwd, { ...prOf(1), number: 0 })).rejects.toThrow('is not a merge request the runner can read')
    expect(gl.requests).toEqual([])
  })
})

// PRQ-11 (#2325), in the order of https://docs.gitlab.com/user/project/description_templates/: the settings of the project, the
// `Default` of the repository, the templates of the groups
describe("ThreadGitLab: the team's template", () => {
  const change = { title: 'Fix the price', head: 'feature/x' }
  const checkout = () => {
    const folder = mkdtempSync(join(work, 'templates-'))
    spawnSync('git', ['clone', '-q', gl.repositoryPath(1), folder])
    const run: CommandRunner = (command, args, options) => args.join(' ') === 'remote get-url origin'
      ? Promise.resolve({ code: 0, stdout: `${gl.baseUrl}/${PROJECT}.git\n`, stderr: '' }) : runCommand(command, args, options)
    const client = new GitLabClient(async () => apiToken, { sleep: async () => {} })
    return { folder, h: new ThreadGitLab({ client, projectOf: url => gitLabProjectOf(url, entries), run, branchOnRemote: async () => true }) }
  }
  const project = () => gl.projects.get(1)!
  const main = () => gl.seedRepository(1, { 'README.md': '# api\n' })
  afterEach(() => {
    delete project().mergeRequestsTemplate
    delete project().groupTemplates
    gl.clearFailures()
  })
  beforeEach(main)

  test('none', async () => {
    const { folder, h } = checkout()
    expect(await h.prTemplate(folder, change)).toBeUndefined()
  })

  test('the settings before the repository, the repository before the groups', async () => {
    project().groupTemplates = { Default: '## Of the group\n', Other: 'x' }
    let { folder, h } = checkout()
    expect(await h.prTemplate(folder, change)).toEqual({ text: '## Of the group\n', from: 'Default of the group' })
    gl.commitFiles(1, 'main', { '.gitlab/merge_request_templates/Default.md': '## Ours\n' }, 'A template');
    ({ folder, h } = checkout())
    expect(await h.prTemplate(folder, change)).toEqual({ text: '## Ours\n', from: '.gitlab/merge_request_templates/Default.md' })
    project().mergeRequestsTemplate = '## Of the settings\n';
    ({ folder, h } = checkout())
    expect(await h.prTemplate(folder, change)).toEqual({ text: '## Of the settings\n', from: 'the settings of the project' })
    project().mergeRequestsTemplate = '  \n';
    ({ folder, h } = checkout())
    expect((await h.prTemplate(folder, change))?.text).toBe('## Ours\n')
  })

  test('of several of the groups the one for the change, whatever its name is', async () => {
    project().groupTemplates = { 'Bug fix': '## Bug\n', Feature: '## Feature\n', 'Ä/ö': 'x' }
    const { folder, h } = checkout()
    expect(await h.prTemplate(folder, change)).toEqual({ text: '## Bug\n', from: 'Bug fix of the group', isChosen: true })
  })

  test('what GitLab does not answer is taken as not there: the request is opened all the same', async () => {
    project().groupTemplates = { Default: '## Of the group\n' }
    gl.failNext(50, 403, { path: /templates|projects\/[^/]+$/ })
    const { folder, h } = checkout()
    expect(await h.prTemplate(folder, change)).toBeUndefined()
  })
})

describe('ThreadGitLab: reading', () => {
  test('prView: the merge request, its approvals, pipeline and discussion; inline comments from that read; one read is 4 calls (6 when its pipeline failed), then 3', async () => {
    branchWith('feature/view', 'view.txt', 'view\n')
    const mr = gl.openMergeRequest(1, { source: 'feature/view', title: 'View me' })
    gl.setPipeline(1, mr.iid, 'failed')
    gl.addNote(1, mr.iid, { body: 'Please explain', author: 'ana' })
    gl.addNote(1, mr.iid, { body: 'Off by one', author: 'lee', position: { path: 'view.txt', line: 1 } })
    gl.addNote(1, mr.iid, { body: 'added 1 commit', author: 'ana', system: true })
    gl.addNote(1, mr.iid, { body: 'Coverage 81 %', author: 'project_1_bot_5f0c', bot: true })
    let now = Date.parse('2026-12-04T10:00:00Z')
    const h = host({ now: () => new Date(now) })

    gl.requests.length = 0
    const view = await h.prView(cwd, prOf(mr.iid))
    expect(view).toMatchObject({ number: mr.iid, state: 'OPEN', headRefOid: gl.mergeRequest(1, mr.iid).sha, baseRefName: 'main' })
    expect(view.statusCheckRollup).toEqual([expect.objectContaining({ name: 'pipeline', conclusion: 'FAILURE', detailsUrl: expect.stringMatching(/\/-\/pipelines\/\d+$/) })])
    expect(view.comments).toEqual([
      expect.objectContaining({ author: { login: 'ana' }, body: 'Please explain', authorAssociation: 'MEMBER', url: expect.stringMatching(/#note_\d+$/) }),
      // GitLab says beside a note no word of whether its author is a program
      expect.objectContaining({ author: { login: 'project_1_bot_5f0c', is_bot: true }, body: 'Coverage 81 %' }),
    ])
    const inline = await h.prInlineComments(cwd, prOf(mr.iid))
    expect(inline).toEqual([expect.objectContaining({ body: 'Off by one', path: 'view.txt', line: 1 })])
    const first = gl.requests.filter(r => r.includes('/api/v4/'))
    expect(first).toHaveLength(6)

    // The next read: the project's settings and the failed pipeline's jobs are still fresh, so 3 calls; inline comments come from it
    now += 30_000
    gl.requests.length = 0
    await h.prView(cwd, prOf(mr.iid))
    await h.prInlineComments(cwd, prOf(mr.iid))
    await h.mergeMethod(cwd, prOf(mr.iid))
    expect(gl.requests.filter(r => r.includes('/api/v4/'))).toHaveLength(3)

    // Inline comments read on their own once the last read is older than 15 s
    now += NOTES_FRESH_MS + 1
    gl.requests.length = 0
    expect(await h.prInlineComments(cwd, prOf(mr.iid))).toHaveLength(1)
    expect(gl.requests.filter(r => r.includes('/api/v4/'))).toHaveLength(2)

    // The project's settings and the jobs are read again after 10 minutes
    now += PROJECT_FRESH_MS
    gl.requests.length = 0
    await h.prView(cwd, prOf(mr.iid))
    expect(gl.requests.filter(r => r.includes('/api/v4/'))).toHaveLength(6)
  })

  test('viewerLogin is the token\'s bot, read once in 10 minutes; mergeMethod follows squash_option', async () => {
    let now = Date.parse('2026-12-04T10:00:00Z')
    const h = host({ now: () => new Date(now) })
    gl.requests.length = 0
    expect(await h.viewerLogin(cwd, prOf(1))).toBe('group_10_bot_00000000')
    expect(await h.viewerLogin(cwd, prOf(1))).toBe('group_10_bot_00000000')
    expect(gl.requests.filter(r => r.endsWith('/api/v4/user'))).toHaveLength(1)
    now += PROJECT_FRESH_MS
    await h.viewerLogin(cwd, prOf(1))
    expect(gl.requests.filter(r => r.endsWith('/api/v4/user'))).toHaveLength(2)
    expect(await h.mergeMethod(cwd, prOf(1))).toBe('merge')
    expect(await h.mergeMethod(cwd, prOf(1, 'acme/squashed'))).toBe('squash')
  })

  test('baseFailingChecks reads nothing; requestsBy is the host', async () => {
    const h = host()
    gl.requests.length = 0
    expect(await h.baseFailingChecks(cwd, prOf(1), 'main')).toEqual({ branch: 'main', sha: '', names: [] })
    expect(await h.requestsBy()).toBe('gitlab')
    expect(gl.requests).toEqual([])
  })
})

describe('ThreadGitLab: the conversations of a merge request (#2305)', () => {
  const people = (roles: Record<string, FakeGitLabRole>) => {
    for (const [i, [login, role]] of Object.entries(roles).entries()) gl.people.add({ id: 700 + i, login, name: login, email: `${login}@contoso.test` }).roles.set(2, role)
  }
  const open = (project: number, title: string) => {
    if (project === 1) branchWith(title, `${title}.txt`, `${title}\n`)
    return gl.openMergeRequest(project, { source: project === 1 ? title : 'feature/x', title })
  }

  test('answers stand in the discussions of their comments, one without a comment below the request, each written once', async () => {
    const mr = open(1, 'answers')
    const why = gl.addNote(1, mr.iid, { body: 'Why 500?', author: 'ana' })
    const line = gl.addNote(1, mr.iid, { body: 'Use a constant', author: 'lee', position: { path: 'answers.txt', line: 1 } })
    const yes = gl.answerNote(1, mr.iid, line, { body: 'Yes, please.', author: 'ana' })
    const h = host()
    const pr = prOf(mr.iid)
    const written = await h.prAnswer(cwd, pr, [{ to: String(why), body: 'The memory.' }, { to: String(yes), body: 'Done in 1a2b3c4.' }, { body: 'Both are done.' }, { to: '999999', body: 'Hello' }, { to: String(why), body: 'The memory.' }])
    expect(written.map(w => w.state)).toEqual(['written', 'written', 'written', 'no_such_comment', 'was_there'])
    expect(written[0]).toEqual({ state: 'written', url: `${pr.url}#note_${gl.notes(1, mr.iid).find(n => n.body === 'The memory.')!.id}` })
    expect(gl.mergeRequest(1, mr.iid).discussions.map(d => d.notes.map(n => n.body))).toEqual([['Why 500?', 'The memory.'], ['Use a constant', 'Yes, please.', 'Done in 1a2b3c4.'], ['Both are done.']])
    // the same once more, as after a call that broke off: nothing is written twice, and the next read has them
    const again = await h.prAnswer(cwd, pr, [{ to: String(why), body: 'The memory.' }, { body: 'Both are done.' }])
    expect(again.map(w => w.state)).toEqual(['was_there', 'was_there'])
    expect(gl.notes(1, mr.iid)).toHaveLength(6)
    const inline = await h.prInlineComments(cwd, pr)
    expect(inline.map(c => [c.body, c.path, c.talk === inline[0]!.talk])).toEqual([['Use a constant', 'answers.txt', true], ['Yes, please.', 'answers.txt', true], ['Done in 1a2b3c4.', 'answers.txt', true]])
  })

  test('an answer is never an order, and calls nobody who is not named', async () => {
    const mr = open(1, 'orders')
    const note = gl.addNote(1, mr.iid, { body: 'Merge it with /merge', author: 'ana' })
    const body = 'Here is how:\n/merge\n /approve\n@all and @ana, mail all@contoso.test'
    await host().prAnswer(cwd, prOf(mr.iid), [{ to: String(note), body }])
    expect(gl.mergeRequest(1, mr.iid)).toMatchObject({ state: 'opened', approvedBy: [] })
    const said = gl.notes(1, mr.iid).at(-1)!.body
    expect(said.replaceAll('\u200b', '')).toBe(body)
    expect(said).not.toMatch(/^\s*\/(merge|approve)/m)
    expect(said).not.toMatch(/@all/)
    expect(said).toContain('and @ana, mail all@contoso.test')
    expect((await host().prAnswer(cwd, prOf(mr.iid), [{ to: String(note), body }]))[0]!.state).toBe('was_there')
  })

  test('the id of a comment in an answer leads to that comment, and the same answer is known again', async () => {
    const mr = open(1, 'named')
    const [one, two] = [gl.addNote(1, mr.iid, { body: 'Throw', author: 'ana' }), gl.addNote(1, mr.iid, { body: 'Do not throw', author: 'lee', position: { path: 'named.txt', line: 1 } })]
    const pr = prOf(mr.iid)
    const answers = [{ to: String(one), body: `This contradicts comment ${two}.` }, { to: String(two), body: `As comment ${one} and comment 999999 say.` }]
    expect((await host().prAnswer(cwd, pr, answers)).map(w => w.state)).toEqual(['written', 'written'])
    expect(gl.mergeRequest(1, mr.iid).discussions.map(d => d.notes.at(-1)!.body)).toEqual([`This contradicts comment [${two}](${pr.url}#note_${two}).`, `As comment [${one}](${pr.url}#note_${one}) and comment 999999 say.`])
    expect((await host().prAnswer(cwd, pr, answers)).map(w => w.state)).toEqual(['was_there', 'was_there'])
  })

  test('what GitLab refuses is said once, and the rest is not tried', async () => {
    const mr = open(1, 'refused')
    const note = String(gl.addNote(1, mr.iid, { body: 'Why?', author: 'ana' }))
    const [first, second] = await host({ tokenOf: readToken }).prAnswer(cwd, prOf(mr.iid), [{ to: note, body: 'One' }, { to: note, body: 'Two' }])
    expect(first).toEqual({ state: 'refused', why: expect.stringContaining('It was not written') })
    expect(second).toEqual({ state: 'not_tried', why: (first as { why: string }).why })
    expect(gl.notes(1, mr.iid)).toHaveLength(1)
  })

  test('on a project that is not private GitLab is asked who may push, once in ten minutes for each person; the others stay strangers', async () => {
    people({ dora: 'developer', max: 'maintainer', rita: 'reporter', blocked: 'developer' })
    gl.people.all.get('blocked')!.blocked = true
    const mr = open(2, 'public')
    for (const author of ['dora', 'max', 'rita', 'blocked', 'stranger']) gl.addNote(2, mr.iid, { body: `From ${author}`, author })
    gl.addNote(2, mr.iid, { body: 'Coverage', author: 'project_2_bot_1', bot: true })
    gl.addNote(2, mr.iid, { body: 'Here', author: 'dora', position: { path: 'a.txt', line: 1 } })
    let now = Date.parse('2027-01-02T10:00:00Z')
    const h = host({ now: () => new Date(now) })
    const asked = () => gl.requests.filter(r => r.includes('/members/all/')).length
    const view = await h.prView(cwd, prOf(mr.iid, 'acme/squashed'))
    expect(view.comments!.map(c => [c.author!.login, c.authorAssociation])).toEqual([['dora', 'MEMBER'], ['max', 'MEMBER'], ['rita', 'NONE'], ['blocked', 'NONE'], ['stranger', 'NONE'], ['project_2_bot_1', 'NONE']])
    expect((await h.prInlineComments(cwd, prOf(mr.iid, 'acme/squashed'))).map(c => c.author_association)).toEqual(['MEMBER'])
    expect(asked()).toBe(5)
    now += 60_000
    await h.prView(cwd, prOf(mr.iid, 'acme/squashed'))
    expect(asked()).toBe(5)
    now += PROJECT_FRESH_MS
    await h.prView(cwd, prOf(mr.iid, 'acme/squashed'))
    expect(asked()).toBe(10)
  })

  test('a GitLab that does not tell who may push leaves everybody a stranger, and the card is read all the same', async () => {
    const mr = open(2, 'silent')
    gl.addNote(2, mr.iid, { body: 'From dora', author: 'dora' })
    for (const status of [403, 500]) {
      gl.failNext(20, status, { path: /members\/all/ })
      const view = await host().prView(cwd, prOf(mr.iid, 'acme/squashed'))
      gl.clearFailures()
      expect(view.comments!.map(c => c.authorAssociation)).toEqual(['NONE'])
    }
  })
})

describe('ThreadGitLab: merging', () => {
  test('merges at the head that was read: a merge commit on the target, the source branch kept', async () => {
    const sha = branchWith('feature/merge', 'merge.txt', 'merge\n')
    const mr = gl.openMergeRequest(1, { source: 'feature/merge', title: 'Merge me' })
    const h = host()
    const view = await h.prView(cwd, prOf(mr.iid))
    expect(view.headRefOid).toBe(sha)
    await h.prMerge(cwd, prOf(mr.iid), { method: await h.mergeMethod(cwd, prOf(mr.iid)), head: view.headRefOid! })
    const merged = gl.mergeRequest(1, mr.iid)
    expect(merged.state).toBe('merged')
    expect(git('rev-parse', 'main')).toBe(merged.mergeCommitSha!)
    expect(git('rev-list', '--parents', '-n', '1', 'main').split(' ')).toHaveLength(3)
    expect(git('rev-parse', 'feature/merge')).toBe(sha)
  })

  test('a push after the read: GitLab refuses (409), the card says so, nothing is merged', async () => {
    branchWith('feature/stale', 'stale.txt', 'stale\n')
    const mr = gl.openMergeRequest(1, { source: 'feature/stale', title: 'Stale' })
    const h = host()
    const read = (await h.prView(cwd, prOf(mr.iid))).headRefOid!
    gl.commitOnBranch(1, 'feature/stale', 'someone else pushed')
    const mainBefore = git('rev-parse', 'main')
    const error = await h.prMerge(cwd, prOf(mr.iid), { method: 'merge', head: read }).catch(e => e)
    expect(error).toBeInstanceOf(HostRequestError)
    expect(error.status).toBe(409)
    expect(error.message).toStartWith(`Merge request !${mr.iid} was not merged: its branch changed after it was read`)
    expect(gl.mergeRequest(1, mr.iid).state).toBe('opened')
    expect(git('rev-parse', 'main')).toBe(mainBefore)
  })

  test('a draft (405) and a conflict (406) say why', async () => {
    const draftSha = branchWith('feature/draft', 'draft.txt', 'draft\n')
    const draft = gl.openMergeRequest(1, { source: 'feature/draft', title: 'Draft', draft: true })
    const h = host()
    await expect(h.prMerge(cwd, prOf(draft.iid), { method: 'merge', head: draftSha })).rejects.toThrow(`Merge request !${draft.iid} was not merged: GitLab cannot merge it now`)
    // Two branches changing README.md the same way differently: the second conflicts once the first is merged
    const a = branchWith('feature/conflict-a', 'README.md', 'A\n')
    const b = branchWith('feature/conflict-b', 'README.md', 'B\n')
    const first = gl.openMergeRequest(1, { source: 'feature/conflict-a', title: 'A' })
    const second = gl.openMergeRequest(1, { source: 'feature/conflict-b', title: 'B' })
    await h.prMerge(cwd, prOf(first.iid), { method: 'merge', head: a })
    await expect(h.prMerge(cwd, prOf(second.iid), { method: 'merge', head: b })).rejects.toThrow(`Merge request !${second.iid} was not merged: it conflicts with its target branch`)
    expect(gl.mergeRequest(1, second.iid).state).toBe('opened')
  })

  test('squash on a project that requires it; a method or head that is not one is refused before any call', async () => {
    const h = host()
    gl.requests.length = 0
    await expect(h.prMerge(cwd, prOf(1), { method: 'rebase', head: 'a'.repeat(40) })).rejects.toThrow('cannot be merged at')
    await expect(h.prMerge(cwd, prOf(1), { method: 'merge', head: 'main' })).rejects.toThrow('cannot be merged at')
    expect(gl.requests).toEqual([])
    const sha = branchWith('feature/squash', 'squash.txt', 'squash\n')
    const mr = gl.openMergeRequest(1, { source: 'feature/squash', title: 'Squash me' })
    await h.prMerge(cwd, prOf(mr.iid), { method: 'squash', head: sha })
    expect(gl.mergeRequest(1, mr.iid).squash).toBe(true)
    expect(git('rev-list', '--parents', '-n', '1', 'main').split(' ')).toHaveLength(2)
  })
})

describe('ThreadGitLab: a project with merge trains (#2305)', () => {
  beforeAll(() => void (gl.projects.get(1)!.trains = true))
  afterAll(() => void delete gl.projects.get(1)!.trains)
  const open = (name: string) => {
    const sha = branchWith(`feature/${name}`, `${name}.txt`, `${name}\n`)
    return { sha, mr: gl.openMergeRequest(1, { source: `feature/${name}`, title: name }) }
  }

  test('is put into the train at the head that was read, and not merged past it', async () => {
    const { sha, mr } = open('train')
    const h = host()
    expect((await h.prView(cwd, prOf(mr.iid))).queue).toEqual({ isIn: false })
    const before = git('rev-parse', 'main')
    await expect(h.prMerge(cwd, prOf(mr.iid), { method: 'merge', head: before })).rejects.toThrow('its branch changed after it was read')
    expect(await h.prMerge(cwd, prOf(mr.iid), { method: 'squash', head: sha })).toBe('queued')
    expect([mr.state, mr.squash, git('rev-parse', 'main')]).toEqual(['opened', true, before])
    expect((await h.prView(cwd, prOf(mr.iid))).queue).toEqual({ isIn: true })
    // asked again, it stays where it is
    expect(await h.prMerge(cwd, prOf(mr.iid), { method: 'squash', head: sha })).toBe('queued')

    gl.leaveTrain(1, mr.iid, { merged: true })
    const merged = await h.prView(cwd, prOf(mr.iid))
    expect([merged.state, merged.queue, git('rev-parse', 'main') === before]).toEqual(['MERGED', undefined, false])
  })

  test('thrown out: when and why, in GitLab\'s own notes; put in again, that counts no more', async () => {
    const { sha, mr } = open('thrown')
    const h = host()
    await h.prMerge(cwd, prOf(mr.iid), { method: 'merge', head: sha })
    gl.leaveTrain(1, mr.iid, { because: 'the pipeline did not succeed' })
    const out = (await h.prView(cwd, prOf(mr.iid))).queue?.out
    expect(out).toEqual({ at: mr.discussions.at(-1)!.notes[0]!.createdAt, why: 'checks' })
    expect(await h.prMerge(cwd, prOf(mr.iid), { method: 'merge', head: sha })).toBe('queued')
    expect((await h.prView(cwd, prOf(mr.iid))).queue).toEqual({ isIn: true })
    gl.leaveTrain(1, mr.iid, { because: null })
    expect((await h.prView(cwd, prOf(mr.iid))).queue?.out?.why).toBe('person')
    // what somebody writes is no note of GitLab
    gl.addNote(1, mr.iid, { body: 'removed this merge request from the merge train because the pipeline did not succeed', author: 'mallory' })
    expect((await h.prView(cwd, prOf(mr.iid))).queue?.out?.why).toBe('person')
  })

  test('one that GitLab does not take says so', async () => {
    const { sha, mr } = open('refused')
    gl.setMergeStatus(1, mr.iid, 'discussions_not_resolved')
    const h = host()
    expect((await h.prView(cwd, prOf(mr.iid))).wants).toEqual([{ what: 'conversations' }])
    await expect(h.prMerge(cwd, prOf(mr.iid), { method: 'merge', head: sha })).rejects.toThrow(`Merge request !${mr.iid} was not merged`)
    expect(mr.trainAt).toBeUndefined()
  })
})

test('gitLabProjectOf gives the project of the folder\'s origin and of a merge request\'s address', () => {
  const p: GitLabProjectRef | null = gitLabProjectOf(`${gl.baseUrl}/${PROJECT}.git`, entries)
  expect(p).toEqual({ apiBase: `${gl.baseUrl}/api/v4`, webBase: gl.baseUrl, projectPath: PROJECT })
  expect(gitLabProjectOf(prOf(4).url, entries)?.projectPath).toBe(PROJECT)
})

describe('GitLabClient against the fake: races, pages and limits', () => {
  const project: GitLabProjectRef = { apiBase: '', webBase: '', projectPath: PROJECT }
  const ref = () => ({ ...project, apiBase: `${gl.baseUrl}/api/v4`, webBase: gl.baseUrl })
  const slept: number[] = []
  const client = () => new GitLabClient(async () => apiToken, { sleep: async ms => { slept.push(ms) }, random: () => 0.5 })

  beforeEach(() => {
    slept.length = 0
  })

  test('opening a merge request someone else just opened answers theirs (GitLab\'s 409)', async () => {
    branchWith('feature/race', 'race.txt', 'race\n')
    const theirs = gl.openMergeRequest(1, { source: 'feature/race', title: 'Theirs' })
    const mine = await client().createMergeRequest(ref(), { source: 'feature/race', target: 'main', title: 'Mine', description: '' })
    expect(mine.iid).toBe(theirs.iid)
    expect(mine.title).toBe('Theirs')
    expect(gl.mergeRequests(1).filter(m => m.sourceBranch === 'feature/race')).toHaveLength(1)
  })

  test('a discussion of more than 100 notes is read page by page', async () => {
    branchWith('feature/long', 'long.txt', 'long\n')
    const mr = gl.openMergeRequest(1, { source: 'feature/long', title: 'Long' })
    for (let i = 0; i < 230; i++) gl.addNote(1, mr.iid, { body: `note ${i}`, author: 'ana' })
    gl.requests.length = 0
    const notes = await client().discussions(ref(), mr.iid)
    expect(notes).toHaveLength(230)
    expect(new Set(notes.map(n => n.id)).size).toBe(230)
    expect(gl.requests.filter(r => r.endsWith('/discussions'))).toHaveLength(3)
  })

  test('three 429s are waited out (Retry-After) and the read answers; a write after a 503 is not sent again', async () => {
    gl.failNext(3, 429, { retryAfter: '2', path: /\/merge_requests\/\d+$/ })
    gl.requests.length = 0
    expect((await client().getMergeRequest(ref(), 1)).iid).toBe(1)
    expect(slept).toEqual([2000, 2000, 2000])
    expect(gl.requests.filter(r => /merge_requests\/1$/.test(r))).toHaveLength(4)

    branchWith('feature/write-503', 'w.txt', 'w\n')
    gl.failNext(1, 503, { path: /\/merge_requests$/ })
    gl.requests.length = 0
    await expect(client().createMergeRequest(ref(), { source: 'feature/write-503', target: 'main', title: 'W', description: '' })).rejects.toMatchObject({ status: 503 })
    expect(gl.requests.filter(r => r.startsWith('POST'))).toHaveLength(1)
    expect(gl.mergeRequests(1).filter(m => m.sourceBranch === 'feature/write-503')).toHaveLength(0)
  })

  test('GitLab failing ten times: a read is tried 4 times in all, then fails; at most 4 calls in flight', async () => {
    gl.failNext(10, 502)
    gl.requests.length = 0
    await expect(client().getMergeRequest(ref(), 1)).rejects.toMatchObject({ status: 502 })
    expect(gl.requests).toHaveLength(4)
    // The six failures left are used up by one more failing read and two tries of the next
    const c = client()
    await expect(c.getMergeRequest(ref(), 1)).rejects.toMatchObject({ status: 502 })
    expect((await c.getMergeRequest(ref(), 1)).iid).toBe(1)
    // Twelve reads at once: at most 4 reach GitLab together
    gl.maxConcurrentApi(true)
    gl.set({ latencyMs: 30 })
    try {
      await Promise.all(Array.from({ length: 12 }, () => c.getMergeRequest(ref(), 1)))
    } finally {
      gl.set({ latencyMs: 0 })
    }
    expect(gl.maxConcurrentApi()).toBeLessThanOrEqual(4)
    expect(gl.maxConcurrentApi()).toBeGreaterThan(1)
  })
})
