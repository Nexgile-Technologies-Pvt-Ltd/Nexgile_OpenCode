/**
 * #2305: a company's rule for the names of branches, with real Git and a repository whose own hook refuses every other name, in the words of GitLab.
 * A project gives names of its own, and a thread whose push was refused gives its branch another one: both keep their pull request.
 */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getThreadBranches, lookAtThreadBranches } from '@nexgile/shared/agent'
import { appendProjectChatEntry, newThreadsId, readProjectChat, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { threadTrailer } from '@nexgile/shared/threads/worktrees'
import { bare, begin, dir, finish, get, heard, host, projectId, repo, rest, root, runner, sessions, setUp, sh, slug, tearDown, work } from './__fixtures__/git-host-world'
import { onOwnNameOfBranch } from './own-branch'
import { ThreadWorktrees } from './worktrees'

setDefaultTimeout(60_000)
beforeEach(setUp)
afterEach(tearDown)

/** The repository takes only branches such as `feature/…`, and `main`. */
function rule(): void {
  const hook = join(bare, 'hooks', 'update')
  writeFileSync(hook, `#!/bin/sh\ncase "$1" in refs/heads/main|refs/heads/feature/*) exit 0;; esac\necho "GitLab: Branch name '\${1#refs/heads/}' does not follow the pattern '^(main|feature/.+)$'" >&2\nexit 1\n`)
  chmodSync(hook, 0o755)
}
async function thread(title: string, more: Partial<ThreadRecord> = {}): Promise<string> {
  const th = { id: newThreadsId('thr'), title, task: `Do: ${title}`, createdAt: new Date().toISOString(), folder: repo, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], ...more } as never as ThreadRecord
  updateThreads(root, slug, threads => { threads.push(th) })
  appendProjectChatEntry(root, slug, { id: newThreadsId('msg'), at: th.createdAt, kind: 'thread_card', threadId: th.id, title })
  await runner.schedule('ws', projectId)
  await rest()
  return th.id
}
/** The thread runs Git as its agent does. */
function runs(id: string, ...args: string[]): string {
  let said = ''
  try { said = execFileSync('git', args, { cwd: get(id).worktree!, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) } catch (error) { said = String((error as { stderr?: string }).stderr) }
  sessions.ran(get(id).sessionId!, `git ${args.join(' ')}`, said)
  return said
}
const refusals = () => readProjectChat(root, slug).flatMap(e => e.kind === 'event' && e.event === 'branch_name_refused' ? [e] : [])

describe('a project gives its branches names of its own', () => {
  it('with the ticket of the thread, a number where the remote has the name already, and the pull request is found', async () => {
    begin('gitlab', { branchNames: 'feature/{ticket}-{title}' })
    rule()
    sh(repo, 'push', '-q', 'origin', 'main:refs/heads/feature/take-it-off')
    sh(repo, 'fetch', '-q')
    const id = await thread('ABC-7: Add the login')
    expect(get(id).branch).toBe('feature/ABC-7-add-the-login')
    work(id, 'login.ts')
    await finish(id)
    expect(get(id)).toMatchObject({ pr: { number: 1, state: 'open' }, pushed: true })
    expect(host.requests[0]!.head).toBe('feature/ABC-7-add-the-login')
    expect(refusals()).toEqual([])
    // somebody else's branch has that name: this one's commits do not go there
    expect(get(await thread('Take it off')).branch).toBe('feature/take-it-off-2')
    const choices = await new ThreadWorktrees({ base: join(dir, 'w'), hooksBase: join(dir, 'h') }).branchChoices(repo, new Set(['feature/ABC-7-add-the-login', 'feature/take-it-off-2']))
    expect(choices).toEqual({ default: 'main', names: ['feature/take-it-off', 'main'] })
  })
  it('a name that Git cannot give, because a branch is called like its folder: the thread says so', async () => {
    begin('agent', { branchNames: 'feature/{title}' })
    sh(repo, 'branch', 'feature')
    const id = await thread('Add the login')
    expect(get(id).branch).toBeUndefined()
    expect(JSON.stringify(get(id))).toContain("'refs/heads/feature' exists")
  })
})

describe('the host refuses the name of a thread without such names', () => {
  it('it hears how to go on, once, and the workstream hears where names are set; the new name is followed, and its request found', async () => {
    begin('agent')
    rule()
    // a workspace tells the platform of such a name before the thread pushes it
    const names: Array<string | undefined> = []
    const off = onOwnNameOfBranch(() => names.push(get(id).branch))
    const id = await thread('Add the login')
    const was = get(id).branch!
    expect(names).toEqual([])
    work(id, 'login.ts', { pushes: false })
    expect(runs(id, 'push', '-u', 'origin', was)).toContain('does not follow the pattern')
    await rest()
    expect(heard(id)).toContain(`because of the name of your branch \`${was}\`: Branch name '${was}' does not follow the pattern '^(main|feature/.+)$'`)
    expect(heard(id)).toContain('such as `feature/add-the-login`')
    runs(id, 'push', '-u', 'origin', was)
    await rest()
    expect(refusals()).toEqual([expect.objectContaining({ threadId: id, detail: expect.stringContaining('does not follow the pattern') })])
    runs(id, 'branch', '-m', 'feature/add-the-login')
    while (get(id).branch === was) await Bun.sleep(10)
    expect(names).toEqual(['feature/add-the-login'])
    off()
    runs(id, 'push', '-u', 'origin', 'feature/add-the-login')
    host.open('feature/add-the-login', 'Add the login')
    await finish(id)
    expect(get(id)).toMatchObject({ branch: 'feature/add-the-login', pr: { number: 1, state: 'open' }, pushed: true })
  })
  it('it pushes the new name at once, before anybody looked: the guard of its commands looks first', async () => {
    begin('agent')
    rule()
    const id = await thread('Add the login')
    work(id, 'login.ts', { pushes: false })
    const { sessionId, worktree } = get(id)
    sh(worktree!, 'branch', '-m', 'feature/add-the-login')
    expect(getThreadBranches(sessionId!)!.branches).not.toContain('feature/add-the-login')
    await Promise.all([lookAtThreadBranches(sessionId!), lookAtThreadBranches(sessionId!)])
    expect(getThreadBranches(sessionId!)).toMatchObject({ branches: ['feature/add-the-login'], worktrees: [worktree!] })
  })
  it('it goes on in a second branch: that is its new name, and the first one goes, so that it can still correct its commit', async () => {
    begin('agent')
    rule()
    const id = await thread('Add the login')
    const was = get(id).branch!
    work(id, 'login.ts', { pushes: false })
    // a branch for a try is none of it
    runs(id, 'checkout', '-b', 'try')
    await rest()
    runs(id, 'checkout', was)
    await rest()
    expect(get(id).branch).toBe(was)
    runs(id, 'push', '-u', 'origin', was)
    await rest()
    runs(id, 'checkout', '-b', 'feature/login')
    while (get(id).branch === was) await Bun.sleep(10)
    expect(get(id).branch).toBe('feature/login')
    expect(sh(get(id).worktree!, 'for-each-ref', '--points-at', 'HEAD', '--format=%(refname:short)', 'refs/heads')).toBe('feature/login\ntry')
  })
  it('a name that it gave unseen, in a program of its own, is followed when its turn ends', async () => {
    begin('gitlab')
    rule()
    const id = await thread('Add the login')
    work(id, 'login.ts', { pushes: false })
    // as the hooks of its commands end each of its commits
    sh(get(id).worktree!, 'commit', '-q', '--amend', '--no-edit', '--trailer', threadTrailer(projectId, id))
    sh(get(id).worktree!, 'checkout', '-q', '-b', 'feature/login')
    sh(get(id).worktree!, 'push', '-q', '-u', 'origin', 'feature/login')
    await finish(id)
    expect(get(id)).toMatchObject({ branch: 'feature/login', pr: { number: 1, state: 'open' } })
  })
  it("a colleague's branch that it only looks at is never taken for its own, and a push that fails for another reason says nothing", async () => {
    begin('agent')
    const id = await thread('Add the login')
    const was = get(id).branch!
    work(id, 'login.ts')
    sh(repo, 'push', '-q', 'origin', 'main:refs/heads/feature/of-mia')
    runs(id, 'fetch', '-q', 'origin')
    runs(id, 'checkout', '-b', 'feature/of-mia', 'origin/feature/of-mia')
    runs(id, 'push', 'origin', 'feature/not-there')
    await rest()
    await finish(id)
    expect(get(id).branch).toBe(was)
    expect(refusals()).toEqual([])
  })
})
