/**
 * THR-11 (#152): Review changes, Apply to my folder and the pieces of Move to a thread, against
 * real git repositories.
 */

import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout, setSystemTime } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ThreadRecord } from '@nexgile/shared/threads'
import { threadMoveRef, threadTurnRef } from '@nexgile/shared/threads/review'
import { ThreadReviewGit } from './review'
import { ThreadWorktrees } from './worktrees'

const sh = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

// A test here runs git dozens of times; each run takes ~60ms on Windows, a few ms elsewhere
if (process.platform === 'win32') setDefaultTimeout(30_000)

let dir: string
let repo: string
let worktrees: ThreadWorktrees
let review: ThreadReviewGit

function initRepo(): void {
  const origin = join(dir, 'origin.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  repo = join(dir, 'shop')
  mkdirSync(repo)
  sh(repo, ['init', '-q', '-b', 'main'])
  sh(repo, ['config', 'user.email', 'dev@example.com'])
  sh(repo, ['config', 'user.name', 'Dev'])
  // Files come back byte for byte (Git for Windows checks out CRLF by default); worktrees share it
  sh(repo, ['config', 'core.autocrlf', 'false'])
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\n')
  writeFileSync(join(repo, 'app.ts'), 'export const a = 1\nexport const b = 2\n')
  writeFileSync(join(repo, 'old.ts'), 'gone soon\n')
  sh(repo, ['add', '.'])
  sh(repo, ['commit', '-qm', 'init'])
  sh(repo, ['remote', 'add', 'origin', origin])
  sh(repo, ['push', '-q', '-u', 'origin', 'main'])
  sh(repo, ['remote', 'set-head', 'origin', 'main'])
}

function thread(over: Partial<ThreadRecord> = {}): ThreadRecord {
  return { id: 'thr_aaaaaaaa0000', title: 'T', task: 't', createdAt: new Date().toISOString(), sessionId: 's1', ...over } as ThreadRecord
}

async function worktreeThread(id = 'thr_aaaaaaaa0000'): Promise<ThreadRecord> {
  const place = await worktrees.prepare({ projectId: 'proj_1a2b3c4d', threadId: id, title: 'Edit app', folder: repo })
  if (place.kind !== 'worktree') throw new Error('expected a worktree')
  return thread({ id, worktree: place.worktree, branch: place.branch, base: place.base, folder: repo })
}

beforeEach(() => {
  // The long form git gives too (a Windows temp path can be an 8.3 short name, ADMINI~1)
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'thr11-')))
  const base = join(dir, 'home', '.nexgile', 'worktrees')
  const hooksBase = join(dir, 'home', '.nexgile', 'thread-hooks')
  worktrees = new ThreadWorktrees({ base, hooksBase })
  review = new ThreadReviewGit({ scratch: base, hooksBase })
  initRepo()
})

afterEach(async () => {
  setSystemTime()
  // On Windows a git the code started can hold a file for a moment after the test (EBUSY)
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt >= 30) throw error
      await Bun.sleep(100)
    }
  }
})

describe('Review changes', () => {
  it('lists committed, uncommitted and new files since the thread left its base, with their text', async () => {
    const t = await worktreeThread()
    writeFileSync(join(t.worktree!, 'app.ts'), 'export const a = 10\nexport const b = 2\n')
    sh(t.worktree!, ['commit', '-qam', 'a ten'])
    writeFileSync(join(t.worktree!, 'app.ts'), 'export const a = 10\nexport const b = 20\n')
    writeFileSync(join(t.worktree!, 'new.ts'), 'hello\n')
    rmSync(join(t.worktree!, 'old.ts'))
    writeFileSync(join(t.worktree!, 'bin.dat'), Buffer.from([0, 1, 2, 3]))
    mkdirSync(join(t.worktree!, 'node_modules'))
    writeFileSync(join(t.worktree!, 'node_modules', 'x.js'), 'ignored\n')

    const changes = await review.changes({ thread: t, folder: repo, show: 'all' })
    expect(changes.kind).toBe('worktree')
    expect(changes.comparedWith).toBe('origin/main')
    expect(changes.lastTurnUnavailable).toBe('no_turn')
    const byPath = Object.fromEntries(changes.files.map(f => [f.path, f]))
    expect(Object.keys(byPath).sort()).toEqual(['app.ts', 'bin.dat', 'new.ts', 'old.ts'])
    expect(byPath['app.ts']).toMatchObject({ status: 'modified', added: 2, removed: 2, before: 'export const a = 1\nexport const b = 2\n', after: 'export const a = 10\nexport const b = 20\n' })
    expect(byPath['new.ts']).toMatchObject({ status: 'added', added: 1, before: null, after: 'hello\n' })
    expect(byPath['old.ts']).toMatchObject({ status: 'deleted', removed: 1, after: null })
    expect(byPath['bin.dat']).toMatchObject({ status: 'added', binary: true })
    // Reading changes nothing in the worktree: its index still has only the commit.
    expect(sh(t.worktree!, ['diff', '--cached', '--name-only'])).toBe('')
  })

  it('reads the same when many ask in the same moment, and never lists every file as deleted', async () => {
    const t = await worktreeThread()
    writeFileSync(join(t.worktree!, 'app.ts'), 'export const a = 10\nexport const b = 2\n')
    const alone = (await review.changes({ thread: t, folder: repo, show: 'all' })).files
    expect(alone.map(f => [f.path, f.status])).toEqual([['app.ts', 'modified']])

    // The clock stands still: two people, or two windows of one, open the review in one millisecond
    setSystemTime(new Date('2026-12-31T08:00:00Z'))
    const together = await Promise.all(Array.from({ length: 6 }, () => review.changes({ thread: t, folder: repo, show: 'all' })))
    for (const changes of together) expect(changes.files).toEqual(alone)
    // Nothing of it stays behind
    expect(readdirSync(join(dir, 'home', '.nexgile', 'worktrees')).filter(name => name.endsWith('.index') || name.endsWith('.lock'))).toEqual([])
  })

  it('lists only the last turn\'s changes after a turn snapshot', async () => {
    const t = await worktreeThread()
    writeFileSync(join(t.worktree!, 'app.ts'), 'export const a = 10\nexport const b = 2\n')
    const start = await review.turnSnapshot(t.worktree!, t.id)
    expect(start.commit).toMatch(/^[0-9a-f]{40}$/)
    expect(sh(t.worktree!, ['rev-parse', threadTurnRef(t.id)])).toBe(start.commit!)
    writeFileSync(join(t.worktree!, 'new.ts'), 'turn two\n')

    const last = await review.changes({ thread: { ...t, turnStart: start }, folder: repo, show: 'last_turn' })
    expect(last.lastTurnAt).toBe(start.at)
    expect(last.files.map(f => f.path)).toEqual(['new.ts'])
    const all = await review.changes({ thread: { ...t, turnStart: start }, folder: repo, show: 'all' })
    expect(all.files.map(f => f.path).sort()).toEqual(['app.ts', 'new.ts'])

    await review.dropTurnSnapshot(t.worktree!, t.id)
    expect(() => sh(t.worktree!, ['rev-parse', '--verify', '--quiet', threadTurnRef(t.id)])).toThrow()
    // A turn start whose commit the repository no longer has reads as no turn.
    const lost = await review.changes({ thread: { ...t, turnStart: { at: start.at, commit: '0'.repeat(40) } }, folder: repo, show: 'last_turn' })
    expect(lost).toMatchObject({ files: [], lastTurnUnavailable: 'no_turn' })
    const tooLarge = await review.changes({ thread: { ...t, turnStart: { at: start.at, tooLarge: true } }, folder: repo, show: 'last_turn' })
    expect(tooLarge).toMatchObject({ files: [], lastTurnUnavailable: 'too_large' })
  })

  it('lists a thread in the folder itself against HEAD', async () => {
    writeFileSync(join(repo, 'app.ts'), 'changed\n')
    const changes = await review.changes({ thread: thread({ folder: repo }), folder: repo, show: 'all' })
    expect(changes.kind).toBe('folder')
    expect(changes.files.map(f => f.path)).toEqual(['app.ts'])
  })

  it('compares with another branch, says when the branch is gone, refuses one it does not offer, and notes no common history', async () => {
    sh(repo, ['checkout', '-qb', 'release'])
    writeFileSync(join(repo, 'release.ts'), 'r\n')
    sh(repo, ['add', '.'])
    sh(repo, ['commit', '-qm', 'release'])
    sh(repo, ['push', '-q', 'origin', 'release'])
    sh(repo, ['checkout', '-q', 'main'])
    const t = await worktreeThread()
    writeFileSync(join(t.worktree!, 'app.ts'), 'mine\n')

    const all = await review.changes({ thread: t, folder: repo, show: 'all' })
    expect(all.branches).toContain('origin/release')
    expect(all.branches).toContain('release')
    expect(all.branches).not.toContain('main')
    expect(all.branches).not.toContain('origin/main')
    expect(all.branches).not.toContain('origin/HEAD')
    expect(all.branches).not.toContain(t.branch)

    // Against release, its merge-base is main's commit: the same file list.
    const vsRelease = await review.changes({ thread: t, folder: repo, show: 'all', compareWith: 'origin/release' })
    expect(vsRelease.comparedWith).toBe('origin/release')
    expect(vsRelease.files.map(f => f.path)).toEqual(['app.ts'])

    const missing = await review.changes({ thread: t, folder: repo, show: 'all', compareWith: 'origin/gone' })
    expect(missing).toMatchObject({ missingBranch: 'origin/gone', comparedWith: 'origin/main' })

    await expect(review.changes({ thread: t, folder: repo, show: 'all', compareWith: 'HEAD~0' })).rejects.toThrow('is not a branch this thread can be compared with')

    sh(repo, ['checkout', '-q', '--orphan', 'unrelated'])
    sh(repo, ['rm', '-rqf', '.'])
    writeFileSync(join(repo, 'x.ts'), 'x\n')
    sh(repo, ['add', '.'])
    sh(repo, ['commit', '-qm', 'unrelated'])
    sh(repo, ['checkout', '-q', 'main'])
    const none = await review.changes({ thread: t, folder: repo, show: 'all', compareWith: 'unrelated' })
    expect(none).toMatchObject({ noCommonHistory: true, files: [] })
  })
})

describe('Apply to my folder', () => {
  it('refuses while the thread works, without a worktree, or with nothing to apply', async () => {
    const t = await worktreeThread()
    expect(await review.applyToFolder({ thread: { ...t, running: true }, folder: repo })).toEqual({ outcome: 'refused', reason: 'working' })
    expect(await review.applyToFolder({ thread: thread({ folder: repo }), folder: repo })).toEqual({ outcome: 'refused', reason: 'no_worktree' })
    expect(await review.applyToFolder({ thread: t, folder: repo })).toEqual({ outcome: 'refused', reason: 'nothing' })
  })

  it('refuses naming the files edited in the folder, or unsaved in an editor, then applies the work uncommitted', async () => {
    const t = await worktreeThread()
    writeFileSync(join(t.worktree!, 'app.ts'), 'export const a = 10\nexport const b = 2\n')
    sh(t.worktree!, ['commit', '-qam', 'a ten'])
    writeFileSync(join(t.worktree!, 'new.ts'), 'new\n')

    writeFileSync(join(repo, 'app.ts'), 'my edit\n')
    expect(await review.applyToFolder({ thread: t, folder: repo })).toEqual({ outcome: 'refused', reason: 'local_edits', files: ['app.ts'] })
    sh(repo, ['checkout', '-q', '--', 'app.ts'])

    expect(await review.applyToFolder({ thread: t, folder: repo, unsavedPaths: [join(repo, 'new.ts'), 'relative.ts'] }))
      .toEqual({ outcome: 'refused', reason: 'unsaved', files: ['new.ts'] })

    const applied = await review.applyToFolder({ thread: t, folder: repo, unsavedPaths: [join(repo, 'other.ts')] })
    expect(applied).toEqual({ outcome: 'applied', files: ['app.ts', 'new.ts'] })
    expect(readFileSync(join(repo, 'app.ts'), 'utf8')).toBe('export const a = 10\nexport const b = 2\n')
    expect(readFileSync(join(repo, 'new.ts'), 'utf8')).toBe('new\n')
    // Uncommitted, on the folder's own branch; the thread keeps its worktree and branch.
    expect(sh(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('main')
    expect(sh(repo, ['log', '-1', '--format=%s'])).toBe('init')
    expect(existsSync(t.worktree!)).toBe(true)
    expect(sh(t.worktree!, ['log', '-1', '--format=%s'])).toBe('a ten')
  })

  it('brings every byte over: a Latin-1 file, a large file, and with the person\'s own diff settings', async () => {
    const latin = (text: string) => Buffer.from(text, 'latin1')
    writeFileSync(join(repo, 'names.erl'), latin('%% Tarif f\u00fcr K\u00f6ln\n-module(names).\n'))
    sh(repo, ['add', '.'])
    sh(repo, ['commit', '-qm', 'latin'])
    sh(repo, ['push', '-q'])
    sh(repo, ['config', 'diff.noprefix', 'true'])
    const t = await worktreeThread()
    writeFileSync(join(t.worktree!, 'names.erl'), latin('%% Tarif f\u00fcr K\u00f6ln und D\u00fcren\n-module(names).\n'))
    writeFileSync(join(t.worktree!, 'new.erl'), latin('%% \u00e9t\u00e9\n'))
    // More text than the buffer that a git command's answer is read into (16 MB)
    writeFileSync(join(t.worktree!, 'trace.txt'), 'a line of a trace\n'.repeat(1_000_000))

    expect(await review.applyToFolder({ thread: t, folder: repo })).toEqual({ outcome: 'applied', files: ['names.erl', 'new.erl', 'trace.txt'] })
    expect(readFileSync(join(repo, 'names.erl')).equals(latin('%% Tarif f\u00fcr K\u00f6ln und D\u00fcren\n-module(names).\n'))).toBe(true)
    expect(readFileSync(join(repo, 'new.erl')).equals(latin('%% \u00e9t\u00e9\n'))).toBe(true)
    expect(readFileSync(join(repo, 'trace.txt')).length).toBe(18_000_000)
  })
})

describe('Apply to my folder, again', () => {
  const inFolder = (name: string) => readFileSync(join(repo, name), 'utf8')

  it('brings the folder up to date after the thread went on, and takes back what it no longer changes', async () => {
    const t = await worktreeThread()
    const put = (name: string, text: string) => writeFileSync(join(t.worktree!, name), text)
    put('app.ts', 'export const a = 10\nexport const b = 2\n')
    put('new.ts', 'new\n')
    put('extra é.ts', 'extra\n')
    rmSync(join(t.worktree!, 'old.ts'))
    expect(await review.applyToFolder({ thread: t, folder: repo })).toEqual({ outcome: 'applied', files: ['app.ts', 'extra é.ts', 'new.ts', 'old.ts'] })
    // The same work again: nothing to do, and nobody is told that they edited these files
    expect(await review.applyToFolder({ thread: t, folder: repo })).toEqual({ outcome: 'refused', reason: 'already_there' })

    put('app.ts', 'export const a = 11\nexport const b = 2\n')
    sh(t.worktree!, ['add', '-A'])
    sh(t.worktree!, ['commit', '-qm', 'a eleven'])
    rmSync(join(t.worktree!, 'extra é.ts'))
    put('old.ts', 'gone soon\n')
    writeFileSync(join(repo, 'mine.ts'), 'my own file\n')
    expect(await review.applyToFolder({ thread: t, folder: repo })).toEqual({ outcome: 'applied', files: ['app.ts', 'extra é.ts', 'old.ts'] })
    expect(inFolder('app.ts')).toBe('export const a = 11\nexport const b = 2\n')
    expect(existsSync(join(repo, 'extra é.ts'))).toBe(false)
    expect(inFolder('old.ts')).toBe('gone soon\n')
    expect(inFolder('new.ts')).toBe('new\n')
    expect(inFolder('mine.ts')).toBe('my own file\n')
  })

  it('keeps what the person edited since, and names it', async () => {
    const t = await worktreeThread()
    writeFileSync(join(t.worktree!, 'app.ts'), 'export const a = 10\nexport const b = 2\n')
    writeFileSync(join(t.worktree!, 'new.ts'), 'new\n')
    await review.applyToFolder({ thread: t, folder: repo })
    writeFileSync(join(repo, 'new.ts'), 'new, and mine\n')
    writeFileSync(join(t.worktree!, 'app.ts'), 'export const a = 11\nexport const b = 2\n')
    writeFileSync(join(t.worktree!, 'new.ts'), 'newer\n')
    expect(await review.applyToFolder({ thread: t, folder: repo })).toEqual({ outcome: 'refused', reason: 'local_edits', files: ['new.ts'] })
    expect(inFolder('app.ts')).toBe('export const a = 10\nexport const b = 2\n')
    // An editor still counts, also for a file that an earlier Apply wrote
    rmSync(join(repo, 'new.ts'))
    expect(await review.applyToFolder({ thread: t, folder: repo, unsavedPaths: [join(repo, 'app.ts')] })).toEqual({ outcome: 'refused', reason: 'unsaved', files: ['app.ts'] })
    // Thrown away in the folder, it comes again as the first time
    expect(await review.applyToFolder({ thread: t, folder: repo })).toEqual({ outcome: 'applied', files: ['app.ts', 'new.ts'] })
    expect(inFolder('new.ts')).toBe('newer\n')
  })

  it('goes on from work that the person committed in the folder, and from a base that moved', async () => {
    const t = await worktreeThread()
    writeFileSync(join(t.worktree!, 'app.ts'), 'export const a = 10\nexport const b = 2\n')
    await review.applyToFolder({ thread: t, folder: repo })
    sh(repo, ['commit', '-qam', 'the thread was right'])
    // Somebody else's work comes in on both sides: it is no work of the thread
    writeFileSync(join(repo, 'other.ts'), 'other\n')
    sh(repo, ['add', '.'])
    sh(repo, ['commit', '-qm', 'other'])
    sh(repo, ['push', '-q'])
    sh(t.worktree!, ['commit', '-qam', 'a ten'])
    sh(t.worktree!, ['fetch', '-q', 'origin'])
    sh(t.worktree!, ['merge', '-q', '-m', 'main', 'origin/main'])
    expect(await review.applyToFolder({ thread: t, folder: repo })).toEqual({ outcome: 'refused', reason: 'nothing' })
    writeFileSync(join(t.worktree!, 'app.ts'), 'export const a = 11\nexport const b = 2\n')
    expect(await review.applyToFolder({ thread: t, folder: repo })).toEqual({ outcome: 'applied', files: ['app.ts'] })
    expect(inFolder('app.ts')).toBe('export const a = 11\nexport const b = 2\n')
    expect(inFolder('other.ts')).toBe('other\n')
  })
})

describe('Move to a thread', () => {
  it('saves the folder\'s changes first, puts them in a worktree from the folder\'s branch, then clears the folder', async () => {
    sh(repo, ['checkout', '-qb', 'feature'])
    writeFileSync(join(repo, 'feature.ts'), 'committed on feature\n')
    sh(repo, ['add', '.'])
    sh(repo, ['commit', '-qm', 'feature work'])
    writeFileSync(join(repo, 'app.ts'), 'edited\n')
    writeFileSync(join(repo, 'staged.ts'), 'staged new\n')
    sh(repo, ['add', 'staged.ts'])
    writeFileSync(join(repo, 'loose.ts'), 'untracked\n')
    rmSync(join(repo, 'old.ts'))

    const folder = await review.inspectFolder(repo)
    expect(folder).toEqual({ top: repo, hasCommits: true, branch: 'feature' })
    const id = 'thr_bbbbbbbb0000'
    const saved = await review.saveFolderChanges(repo, id)
    if (!saved) throw new Error('expected saved changes')
    expect(sh(repo, ['rev-parse', threadMoveRef(id)])).toBe(saved.commit)
    expect(saved.files.map(f => `${f.status}:${f.path}`).sort()).toEqual(['added:loose.ts', 'added:staged.ts', 'deleted:old.ts', 'modified:app.ts'])

    const place = await worktrees.prepare({ projectId: 'proj_1a2b3c4d', threadId: id, title: 'Moved', folder: repo, base: 'feature' })
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    expect(place.base).toBe('feature')
    expect(existsSync(join(place.worktree, 'feature.ts'))).toBe(true)
    await review.restoreInto(place.worktree, saved.commit)
    expect(readFileSync(join(place.worktree, 'app.ts'), 'utf8')).toBe('edited\n')
    expect(readFileSync(join(place.worktree, 'staged.ts'), 'utf8')).toBe('staged new\n')
    expect(readFileSync(join(place.worktree, 'loose.ts'), 'utf8')).toBe('untracked\n')
    expect(existsSync(join(place.worktree, 'old.ts'))).toBe(false)
    // Uncommitted in the worktree.
    expect(sh(place.worktree, ['log', '-1', '--format=%s'])).toBe('feature work')

    expect(await review.clearFolderChanges(repo, saved)).toEqual([])
    expect(sh(repo, ['status', '--porcelain'])).toBe('')
    expect(readFileSync(join(repo, 'app.ts'), 'utf8')).toBe('export const a = 1\nexport const b = 2\n')
    expect(existsSync(join(repo, 'old.ts'))).toBe(true)
    expect(existsSync(join(repo, 'loose.ts'))).toBe(false)
    // Still saved in the repository.
    expect(sh(repo, ['show', `${threadMoveRef(id)}:loose.ts`])).toBe('untracked')
  })

  it('takes the folders the moved files leave empty with them, but keeps the chat\'s own folder', async () => {
    mkdirSync(join(repo, 'pkg', 'deep', 'er'), { recursive: true })
    writeFileSync(join(repo, 'pkg', 'deep', 'er', 'one.ts'), '1\n')
    writeFileSync(join(repo, 'pkg', 'two.ts'), '2\n')
    mkdirSync(join(repo, 'service', 'src'), { recursive: true })
    writeFileSync(join(repo, 'service', 'src', 'main.ts'), 'main\n')
    const saved = (await review.saveFolderChanges(repo, 'thr_dddddddd0000'))!
    expect(await review.clearFolderChanges(repo, saved, [join(repo, 'service')])).toEqual([])
    expect(existsSync(join(repo, 'pkg'))).toBe(false)
    expect(existsSync(join(repo, 'service'))).toBe(true)
    expect(existsSync(join(repo, 'service', 'src'))).toBe(false)
  })

  it('leaves what was written in the folder after it was saved', async () => {
    writeFileSync(join(repo, 'app.ts'), 'edited\n')
    writeFileSync(join(repo, 'loose.ts'), 'untracked\n')
    writeFileSync(join(repo, 'other.ts'), 'other\n')
    rmSync(join(repo, 'old.ts'))
    const saved = (await review.saveFolderChanges(repo, 'thr_eeeeeeee0000'))!
    // The person goes on while the worktree is made: two files saved again, a deleted one put back, a new one
    writeFileSync(join(repo, 'app.ts'), 'edited, and again\n')
    writeFileSync(join(repo, 'loose.ts'), 'untracked, and more\n')
    writeFileSync(join(repo, 'old.ts'), 'written anew\n')
    writeFileSync(join(repo, 'later.ts'), 'later\n')
    expect((await review.clearFolderChanges(repo, saved)).sort()).toEqual(['app.ts', 'loose.ts', 'old.ts'])
    expect(readFileSync(join(repo, 'app.ts'), 'utf8')).toBe('edited, and again\n')
    expect(readFileSync(join(repo, 'loose.ts'), 'utf8')).toBe('untracked, and more\n')
    expect(readFileSync(join(repo, 'old.ts'), 'utf8')).toBe('written anew\n')
    expect(existsSync(join(repo, 'later.ts'))).toBe(true)
    expect(existsSync(join(repo, 'other.ts'))).toBe(false)
  })

  it('leaves everything when the branch got another commit meanwhile, and a repository inside the folder', async () => {
    const inner = join(repo, 'inner')
    mkdirSync(inner)
    sh(inner, ['init', '-q'])
    sh(inner, ['-c', 'user.name=T', '-c', 'user.email=t@example.test', 'commit', '-q', '--allow-empty', '-m', 'inner'])
    writeFileSync(join(repo, 'loose.ts'), 'untracked\n')
    const saved = (await review.saveFolderChanges(repo, 'thr_ffffffff0000'))!
    expect(await review.clearFolderChanges(repo, saved)).toEqual(['inner'])
    expect(existsSync(join(inner, '.git'))).toBe(true)
    expect(existsSync(join(repo, 'loose.ts'))).toBe(false)

    writeFileSync(join(repo, 'loose.ts'), 'untracked\n')
    const again = (await review.saveFolderChanges(repo, 'thr_abababab0000'))!
    sh(repo, ['add', 'loose.ts'])
    sh(repo, ['commit', '-qm', 'committed meanwhile'])
    expect(await review.clearFolderChanges(repo, again)).toContain('loose.ts')
    expect(existsSync(join(repo, 'loose.ts'))).toBe(true)
  })

  it('saves nothing for a clean folder, and finds no branch on a detached HEAD', async () => {
    expect(await review.saveFolderChanges(repo, 'thr_cccccccc0000')).toBeUndefined()
    sh(repo, ['checkout', '-q', '--detach'])
    expect((await review.inspectFolder(repo)).branch).toBeNull()
    const plain = join(dir, 'plain')
    mkdirSync(plain)
    expect(await review.inspectFolder(plain)).toEqual({ top: null, hasCommits: false, branch: null })
  })
})

describe('a thread on a machine of its own (MCH-2)', () => {
  /** What its machine handed over: a commit, and what it had not committed as a commit on top. */
  function handedOver(): ThreadRecord {
    sh(repo, ['checkout', '-q', '--detach'])
    const base = sh(repo, ['rev-parse', 'HEAD'])
    writeFileSync(join(repo, 'app.ts'), 'export const a = 10\nexport const b = 2\n')
    sh(repo, ['commit', '-qam', 'a ten'])
    const commit = sh(repo, ['rev-parse', 'HEAD'])
    writeFileSync(join(repo, 'new.ts'), 'hello\n')
    sh(repo, ['add', '-A'])
    sh(repo, ['commit', '-qm', 'not committed there'])
    const changes = sh(repo, ['rev-parse', 'HEAD'])
    sh(repo, ['checkout', '-q', 'main'])
    const at = new Date().toISOString()
    // Its folder is on that machine: here is none of that name
    return thread({ worktree: join(dir, 'on-its-machine'), branch: 'nexgile/edit-app', base: 'origin/main', folder: repo, machine: { at, id: 'm', since: at, handedOver: { at, base, commit, changes } } })
  }

  it('its changes are read from what it handed over, without a folder of it here', async () => {
    const t = handedOver()
    const changes = await review.changes({ thread: t, folder: repo, show: 'all' })
    expect([changes.kind, changes.comparedWith, changes.files.map(f => [f.path, f.status]).sort()]).toEqual(['worktree', 'origin/main', [['app.ts', 'modified'], ['new.ts', 'added']]])
    const outside = await review.changedSinceBase(t, repo)
    expect(outside).toMatchObject({ base: 'origin/main' })
    expect((outside as { files: Array<{ path: string }> }).files.map(f => f.path).sort()).toEqual(['app.ts', 'new.ts'])
  })

  it('Apply to my folder brings them over as changes that nobody committed', async () => {
    expect(await review.applyToFolder({ thread: handedOver(), folder: repo })).toMatchObject({ outcome: 'applied' })
    expect(readFileSync(join(repo, 'app.ts'), 'utf8')).toContain('a = 10')
    expect(sh(repo, ['status', '--porcelain']).split('\n').sort()).toEqual(['?? new.ts', 'M app.ts'].sort())
  })

  it('before it handed anything over there is nothing to read', async () => {
    const t = handedOver()
    delete t.machine!.handedOver
    expect(await review.changedSinceBase(t, repo)).toBeNull()
    expect(await review.applyToFolder({ thread: t, folder: repo })).toEqual({ outcome: 'refused', reason: 'no_worktree' })
  })
})
