/** PRQ-10 (#2324): what a stack asks of Git, against real repositories: the landing commit, merges and rebases with no checkout, and a branch that goes there whole or not at all. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StackGit } from './stack-git'

const OURS = 'Nexgile-Thread: 12345678/abcdef01'
const MARK = 'Nexgile-Thread: 12345678/'

let dir: string
let origin: string
let repo: string
let stack: StackGit

const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim()
const write = (file: string, text: string, at = repo) => {
  mkdirSync(join(at, file, '..'), { recursive: true })
  writeFileSync(join(at, file), text)
}
/** Commits files on the branch that is checked out. */
function commit(message: string, files: Record<string, string | null>, at = repo): string {
  for (const [file, text] of Object.entries(files)) text === null ? rmSync(join(at, file)) : write(file, text, at)
  sh(at, 'add', '-A')
  sh(at, 'commit', '-qm', message)
  return sh(at, 'rev-parse', 'HEAD')
}
const ten = (n: number, by = '') => Array.from({ length: 10 }, (_, i) => `line ${i + 1}${i + 1 === n ? by : ''}`).join('\n') + '\n'
const names = (range: string) => sh(repo, 'diff', '--name-only', range).split('\n').filter(Boolean)

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'prq10-git-')))
  origin = join(dir, 'origin.git')
  repo = join(dir, 'shop')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  mkdirSync(repo)
  sh(repo, 'init', '-q', '-b', 'main')
  for (const [key, value] of [['user.name', 'Dev'], ['user.email', 'dev@example.test'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) sh(repo, 'config', key!, value!)
  commit('init', { 'a.txt': ten(0), 'b.txt': ten(0) })
  sh(repo, 'remote', 'add', 'origin', origin)
  sh(repo, 'push', '-q', '-u', 'origin', 'main')
  stack = new StackGit({ scratch: join(dir, 'scratch'), noHooks: () => ['-c', `core.hooksPath=${join(dir, 'none')}`] })
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

/** `one` changes a.txt, `two` stands on it and changes a.txt elsewhere and b.txt. */
function twoParts(): { one: string; two: string } {
  sh(repo, 'switch', '-qc', 'one')
  commit(`one\n\n${OURS}`, { 'a.txt': ten(2, ' by one') })
  const one = commit(`one again\n\n${OURS}`, { 'new.txt': 'new\n' })
  sh(repo, 'switch', '-qc', 'two')
  const two = commit(`two\n\n${OURS}`, { 'a.txt': ten(2, ' by one').replace('line 9', 'line 9 by two'), 'b.txt': ten(5, ' by two') })
  return { one, two }
}
function squash(branch: string, title = `${branch} (#1)`): string {
  sh(repo, 'switch', '-q', 'main')
  sh(repo, 'merge', '--squash', '-q', branch)
  sh(repo, 'commit', '-qm', title)
  return sh(repo, 'rev-parse', 'HEAD')
}

describe('the landing of the part below', () => {
  it('a squash: the part above shows only its own change, and the same work makes the same commits', async () => {
    const { one, two } = twoParts()
    squash('one')
    const main = commit('somebody else', { 'c.txt': 'c\n', 'b.txt': ten(1, ' by main') })
    // the plain way takes the change of `one` for a second one
    expect(names(`main...${two}`)).toEqual(['a.txt', 'b.txt', 'new.txt'])

    const landed = await stack.landed(repo, one, main, 'x', {})
    const done = await stack.merge(repo, two, landed, 'move', {})
    if ('conflict' in done) throw new Error('conflict')
    expect(names(`main...${done.commit}`)).toEqual(['a.txt', 'b.txt'])
    expect(sh(repo, 'diff', '--shortstat', `main...${done.commit}`)).toContain('2 insertions(+), 2 deletions(-)')
    expect(sh(repo, 'show', `${done.commit}:a.txt`)).toBe(ten(2, ' by one').replace('line 9', 'line 9 by two').trim())
    expect(sh(repo, 'show', `${done.commit}:b.txt`)).toBe(ten(1, ' by main').replace('line 5', 'line 5 by two').trim())
    expect(await stack.isIn(repo, two, done.commit)).toBe(true)
    expect(await stack.isIn(repo, main, done.commit)).toBe(true)
    expect(await stack.ownChange(repo, main, done.commit)).toEqual({ size: { added: 2, removed: 2 }, isEmpty: false })

    expect(await stack.landed(repo, one, main, 'x', {})).toBe(landed)
    expect(await stack.merge(repo, two, landed, 'move', {})).toEqual(done)
    // the branch moves on, main too: an ordinary merge goes on working
    sh(repo, 'update-ref', 'refs/heads/two', done.commit)
    const later = commit('later', { 'a.txt': ten(2, ' by one').replace('line 5', 'line 5 later') })
    const again = await stack.merge(repo, done.commit, later, 'again', {})
    if ('conflict' in again) throw new Error('conflict')
    expect(names(`main...${again.commit}`)).toEqual(['a.txt', 'b.txt'])
  })

  it('a squash that took more with it, and a part above that changed the same line: what the part above says stays', async () => {
    sh(repo, 'switch', '-qc', 'one')
    const one = commit(`one\n\n${OURS}`, { 'a.txt': ten(2, ' by one') })
    sh(repo, 'switch', '-qc', 'two')
    const two = commit(`two\n\n${OURS}`, { 'a.txt': ten(2, ' by two after one') })
    const main = squash('one')
    // the plain way has a conflict with the change of its own part below
    expect(() => sh(repo, 'merge-tree', '--write-tree', two, main)).toThrow()
    const done = await stack.merge(repo, two, await stack.landed(repo, one, main, 'x', {}), 'move', {})
    if ('conflict' in done) throw new Error('conflict')
    expect(sh(repo, 'show', `${done.commit}:a.txt`)).toBe(ten(2, ' by two after one').trim())
    expect(sh(repo, 'diff', '--shortstat', `main...${done.commit}`)).toContain('1 insertion(+), 1 deletion(-)')
  })

  it('a merge needs no commit of its own', async () => {
    const { one } = twoParts()
    sh(repo, 'switch', '-q', 'main')
    commit('other', { 'c.txt': 'c\n' })
    sh(repo, 'merge', '-q', '--no-ff', '-m', 'Merge one', 'one')
    const main = sh(repo, 'rev-parse', 'HEAD')
    expect(await stack.landed(repo, one, main, 'x', {})).toBe(main)
    expect(await stack.howLanded(repo, one, sh(repo, 'merge-base', 'one', 'main~1'), main)).toBe('merge')
  })

  it('tells a squash from a rebase', async () => {
    const { one } = twoParts()
    const from = sh(repo, 'merge-base', 'one', 'main')
    sh(repo, 'switch', '-q', 'main')
    commit('other', { 'c.txt': 'c\n' })
    sh(repo, 'cherry-pick', `${from}..one`)
    expect(await stack.howLanded(repo, one, from, sh(repo, 'rev-parse', 'main'))).toBe('rebase')
    sh(repo, 'reset', '-q', '--hard', from)
    expect(await stack.howLanded(repo, one, from, squash('one'))).toBe('squash')
  })

  it('a closed part: the part above goes on without its change, also when it is not in the base', async () => {
    const { one, two } = twoParts()
    sh(repo, 'switch', '-q', 'main')
    const main = commit('main', { 'c.txt': 'c\n' })
    const done = await stack.merge(repo, two, await stack.landed(repo, one, main, 'x', {}), 'without', {})
    if ('conflict' in done) throw new Error('conflict')
    expect(names(`main...${done.commit}`)).toEqual(['a.txt', 'b.txt'])
    expect(sh(repo, 'show', `${done.commit}:a.txt`)).toBe(ten(9, ' by two').trim())
    expect(() => sh(repo, 'show', `${done.commit}:new.txt`)).toThrow()
  })
})

describe('bringing up to date', () => {
  it('a merge with no checkout: the same files as git merge, both parents, nobody\'s files touched', async () => {
    const { one, two } = twoParts()
    sh(repo, 'switch', '-q', 'one')
    const newer = commit(`more\n\n${OURS}`, { 'a.txt': ten(2, ' by one').replace('line 4', 'line 4 more') })
    write('mine.txt', 'not committed')
    const done = await stack.merge(repo, two, newer, `Take in\n\n${OURS}`, {})
    if ('conflict' in done) throw new Error('conflict')
    expect(sh(repo, 'log', '-1', '--format=%P', done.commit).split(' ')).toEqual([two, newer])
    expect(sh(repo, 'log', '-1', '--format=%an <%ae>', done.commit)).toBe('Dev <dev@example.test>')
    expect(sh(repo, 'rev-parse', 'HEAD', 'two').split('\n')).toEqual([newer, two])
    sh(repo, 'switch', '-q', '--detach', two)
    sh(repo, 'merge', '-q', '--no-edit', newer)
    expect(sh(repo, 'rev-parse', 'HEAD^{tree}')).toBe(sh(repo, 'rev-parse', `${done.commit}^{tree}`))
    expect(await stack.merge(repo, done.commit, newer, 'x', {})).toEqual(done)
    expect(await stack.merge(repo, one, newer, 'x', {})).toEqual({ commit: newer })
  })

  it('names the files of a conflict, and makes nothing', async () => {
    sh(repo, 'switch', '-qc', 'one')
    const one = commit('one', { 'a.txt': ten(2, ' x') })
    sh(repo, 'switch', '-qc', 'two')
    const two = commit('two', { 'a.txt': ten(2, ' y'), 'ä b.txt': 'two\n' })
    sh(repo, 'switch', '-q', 'one')
    const newer = commit('one again', { 'a.txt': ten(2, ' z'), 'ä b.txt': 'one\n' })
    expect(await stack.merge(repo, two, newer, 'x', {})).toEqual({ conflict: ['a.txt', 'ä b.txt'] })
    expect(await stack.isIn(repo, one, two)).toBe(true)
  })

  it('rebases its own commits one after another, with who wrote them, and refuses where the files would differ', async () => {
    const { two } = twoParts()
    sh(repo, '-c', 'user.name=Ann', '-c', 'user.email=ann@example.test', 'commit', '-q', '--allow-empty', '-m', 'nothing in it')
    const held = sh(repo, 'rev-parse', 'one')
    const tip = commit(`three\n\n${OURS}`, { 'b.txt': ten(5, ' by two').replace('line 7', 'line 7 by three') })
    sh(repo, 'commit', '-q', '--amend', '--author=Ann <ann@example.test>', '--date=2026-12-01T10:00:00+0200', '--no-edit')
    const amended = sh(repo, 'rev-parse', 'HEAD')
    expect(amended).not.toBe(tip)
    sh(repo, 'switch', '-q', 'one')
    const onto = commit(`more\n\n${OURS}`, { 'a.txt': ten(2, ' by one').replace('line 4', 'line 4 more') })
    const merged = await stack.merge(repo, amended, onto, 'x', {})
    if ('conflict' in merged) throw new Error('conflict')
    const tree = await stack.treeOf(repo, merged.commit)
    const done = await stack.rebase(repo, { held, tip: amended, onto, tree, env: {} })
    expect(sh(repo, 'log', '--format=%s|%an|%ad', '--date=iso', `${onto}..${done}`).split('\n').map(line => line.replace(/\|\d{4}-(?!12-01).*$/, ''))).toEqual(['three|Ann|2026-12-01 10:00:00 +0200', 'two|Dev'])
    expect(sh(repo, 'rev-list', '--merges', `${onto}..${done}`)).toBe('')
    expect(await stack.treeOf(repo, done!)).toBe(tree)
    expect(await stack.rebase(repo, { held, tip: amended, onto, tree, env: {} })).toBe(done)
    expect(await stack.rebase(repo, { held, tip: amended, onto, tree: await stack.treeOf(repo, two), env: {} })).toBeUndefined()
  })

  it('knows the commits that no thread made', async () => {
    const { one } = twoParts()
    const person = commit('by hand', { 'hand.txt': 'x\n' })
    commit(`ours\n\n${OURS}`, { 'z.txt': 'x\n' })
    const other = commit('of another workstream\n\nNexgile-Thread: 99999999/abcdef01', { 'y.txt': 'x\n' })
    expect((await stack.others(repo, one, 'two', MARK)).sort()).toEqual([person, other].sort())
    expect(await stack.others(repo, 'main', one, MARK)).toEqual([])
  })
})

describe('the Git server', () => {
  it('says what it has, that a branch is gone, and that it did not answer', async () => {
    const { one } = twoParts()
    expect(await stack.remoteTip(repo, 'one')).toEqual({ state: 'gone' })
    expect(await stack.push(repo, 'one', one)).toEqual({ ok: true })
    expect(await stack.remoteTip(repo, 'one')).toEqual({ state: 'there', commit: one })
    await stack.deleteRemote(repo, 'one')
    expect(await stack.remoteTip(repo, 'one')).toEqual({ state: 'gone' })
    expect(await stack.commitOf(repo, 'refs/remotes/origin/one')).toBeUndefined()
    sh(repo, 'remote', 'set-url', 'origin', join(dir, 'nowhere.git'))
    expect((await stack.remoteTip(repo, 'one')).state).toBe('away')
    sh(repo, 'remote', 'remove', 'origin')
    expect(await stack.remoteTip(repo, 'one')).toEqual({ state: 'none' })
  })

  it('never pushes over a commit that it does not know', async () => {
    const { two } = twoParts()
    await stack.push(repo, 'two', two)
    sh(dir, 'clone', '-q', '-b', 'two', origin, 'person')
    const person = join(dir, 'person')
    sh(person, 'config', 'user.name', 'Ann')
    sh(person, 'config', 'user.email', 'ann@example.test')
    const theirs = commit('by hand', { 'hand.txt': 'x\n' }, person)
    sh(person, 'push', '-q')
    sh(repo, 'switch', '-q', 'two')
    const mine = commit(`mine\n\n${OURS}`, { 'mine.txt': 'x\n' })
    expect(await stack.push(repo, 'two', mine)).toMatchObject({ ok: false, isMoved: true })
    sh(repo, 'reset', '-q', '--hard', 'one')
    const anew = commit(`anew\n\n${OURS}`, { 'mine.txt': 'y\n' })
    expect(await stack.push(repo, 'two', anew, two)).toMatchObject({ ok: false, isMoved: true })
    expect(sh(origin, 'rev-parse', 'two')).toBe(theirs)
    expect(await stack.push(repo, 'two', anew, theirs)).toEqual({ ok: true })
  })
})

describe('the branch goes there', () => {
  let tree: string
  let one: string
  let two: string
  beforeEach(() => {
    ({ one, two } = twoParts())
    sh(repo, 'switch', '-q', 'main')
    sh(repo, 'branch', 'work', one)
    tree = join(dir, 'work')
    sh(repo, 'worktree', 'add', '-q', tree, 'work')
  })
  const place = (over: Partial<Parameters<StackGit['place']>[0]> = {}) => stack.place({ dir: repo, worktree: tree, branch: 'work', from: one, to: two, ...over })

  it('with its files, and what is not tracked stays', async () => {
    write('notes.md', 'mine', tree)
    expect(await place()).toEqual({ ok: true })
    expect(sh(repo, 'rev-parse', 'work')).toBe(two)
    expect(sh(tree, 'status', '--porcelain')).toBe('?? notes.md')
    expect(sh(tree, 'symbolic-ref', 'HEAD')).toBe('refs/heads/work')
  })

  it('without a worktree too, and not when the branch is somewhere else by then', async () => {
    sh(repo, 'worktree', 'remove', tree)
    expect(await place({ from: two, to: one })).toMatchObject({ ok: false, why: 'failed' })
    expect(await place()).toEqual({ ok: true })
    expect(sh(repo, 'rev-parse', 'work')).toBe(two)
  })

  it('not over changes, a merge that is open, another branch or a file that is in the way', async () => {
    write('a.txt', 'changed', tree)
    expect(await place()).toEqual({ ok: false, why: 'dirty' })
    sh(tree, 'checkout', '-q', '--', 'a.txt')
    sh(tree, 'switch', '-q', '--detach')
    expect(await place()).toEqual({ ok: false, why: 'other_branch' })
    sh(tree, 'switch', '-q', 'work')
    writeFileSync(sh(tree, 'rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD'), `${two}\n`)
    expect(await place()).toEqual({ ok: false, why: 'merging' })
    rmSync(sh(tree, 'rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD'))
    write('later.txt', 'not tracked', tree)
    sh(repo, 'switch', '-q', 'two')
    const later = commit('later', { 'later.txt': 'tracked\n' })
    expect(await place({ to: later })).toMatchObject({ ok: false, why: 'failed' })
    expect(readFileSync(join(tree, 'later.txt'), 'utf8')).toBe('not tracked')
    expect(sh(repo, 'rev-parse', 'work')).toBe(one)
  })

  it('a run that was cut off in the middle is put right, and a person\'s file is not', async () => {
    // half of the files, one of them only begun, and the lock of Git that died
    write('b.txt', ten(5, ' by two'), tree)
    write('a.txt', ten(2, ' by one').slice(0, 30), tree)
    const lock = sh(tree, 'rev-parse', '--path-format=absolute', '--git-path', 'index.lock')
    writeFileSync(lock, '')
    await stack.repair({ worktree: tree, branch: 'work', from: one, to: two })
    expect(existsSync(lock)).toBe(false)
    expect(sh(tree, 'status', '--porcelain')).toBe('')
    expect(await place()).toEqual({ ok: true })

    write('a.txt', 'my own words\n', tree)
    await stack.repair({ worktree: tree, branch: 'work', from: one, to: two })
    expect(readFileSync(join(tree, 'a.txt'), 'utf8')).toBe('my own words\n')
  })
})
