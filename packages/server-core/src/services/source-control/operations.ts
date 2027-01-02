/**
 * Source Control view operations on the repository that contains a session's folder: status,
 * staging, discarding, commits, branches and sync. Errors carry git's own message for the view
 * to show. Commands that change the repository run one at a time per repository, so a quick
 * series of clicks never trips over git's index lock.
 */

import { lstat, readlink, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, posix, relative, sep } from 'node:path'
import type {
  SourceControlBranch,
  SourceControlCommitResult,
  SourceControlFileDiff,
  SourceControlStatus,
  SourceControlStatusResult,
  SourceControlSyncResult,
} from '@nexgile/shared/protocol'
import { gitProgramOf, gitRestsText } from '@nexgile/shared/git/own-programs'
import { openReal } from '@nexgile/shared/utils/open-real'
import { readTextBytes } from '@nexgile/shared/utils/text-file'
import { workTreesBelow } from '../coding-repos/discover'
import { git, gitOrThrow, hookedOrThrow, NETWORK_TIMEOUT_MS, stopIn } from './git-exec'
import { parsePorcelainV2, toStatus } from './status'

/** Largest file side the diff view shows */
export const MAX_DIFF_FILE_BYTES = 2 * 1024 * 1024
/** Paths per git invocation (Windows caps a command line at 32K characters) */
const PATH_CHUNK = 2_000
/** Windows takes 32,767 characters in a command, and Linux at least 128 KB. */
const PATH_CHUNK_CHARS = process.platform === 'win32' ? 24_000 : 100_000

// ---------------------------------------------------------------------------
// Repository resolution and input checks
// ---------------------------------------------------------------------------

async function isDirectory(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory()
  } catch {
    return false
  }
}

function assertFolder(dir: unknown): asserts dir is string {
  if (typeof dir !== 'string' || !dir || !isAbsolute(dir)) throw new Error('A folder path is required')
}

/** Top folder of the repository that contains `dir`; null outside a repository. */
export async function findRepoRoot(dir: string): Promise<string | null> {
  assertFolder(dir)
  const run = await git(dir, ['rev-parse', '--show-toplevel'])
  if (run.missing) throw new Error('git is not installed')
  return run.ok ? run.stdout.trim() || null : null
}

async function repoRootOrThrow(dir: string): Promise<string> {
  if (!(await isDirectory(dir))) throw new Error('The folder does not exist')
  const root = await findRepoRoot(dir)
  if (!root) throw new Error('The folder is not in a git repository')
  return root
}

/** Repository-relative paths only: no absolute paths, no `..` out of the repository. */
export function checkRepoPaths(paths: unknown): string[] {
  if (!Array.isArray(paths) || paths.length === 0) throw new Error('No files given')
  return paths.map((value) => {
    if (typeof value !== 'string' || !value || value.includes('\0')) throw new Error('Invalid file path')
    const normalized = posix.normalize(value.replace(/\\/g, '/'))
    if (isAbsolute(value) || normalized.startsWith('/') || normalized === '..' || normalized.startsWith('../') || /^[a-zA-Z]:/.test(normalized)) {
      throw new Error(`Path is outside the repository: ${value}`)
    }
    return normalized
  })
}

/** The paths in parts that each fit into one command: of a few thousand files, a command for each hundred took minutes in a large repository. */
function chunks(paths: readonly string[]): string[][] {
  const out: string[][] = []
  let chars = 0
  for (const path of paths) {
    const last = out.at(-1)
    chars += path.length + 1
    if (last && last.length < PATH_CHUNK && chars <= PATH_CHUNK_CHARS) {
      last.push(path)
      continue
    }
    out.push([path])
    chars = path.length + 1
  }
  return out
}

/** Paths are file names, never glob patterns */
const LITERAL = '--literal-pathspecs'

async function hasCommits(root: string): Promise<boolean> {
  return (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])).ok
}

async function listRemotes(root: string): Promise<string[]> {
  const run = await git(root, ['remote'])
  return run.ok ? run.stdout.split(/\r?\n/).map(r => r.trim()).filter(Boolean) : []
}

// One mutating command at a time per repository
const repoQueues = new Map<string, Promise<unknown>>()

function serialized<T>(root: string, task: () => Promise<T>): Promise<T> {
  const previous = repoQueues.get(root) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(task)
  repoQueues.set(root, next)
  void next.catch(() => {}).finally(() => {
    if (repoQueues.get(root) === next) repoQueues.delete(root)
  })
  return next
}

/** Resolves the repository, then runs `task` in its queue. */
async function inRepo<T>(dir: string, task: (root: string) => Promise<T>): Promise<T> {
  const root = await repoRootOrThrow(dir)
  return serialized(root, () => task(root))
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

// --no-optional-locks: a status refresh must not take the index lock from a running command
const STATUS = ['--no-optional-locks', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']

async function readStatus(root: string): Promise<SourceControlStatus> {
  const [output, remotes, merging] = await Promise.all([
    gitOrThrow(root, STATUS),
    listRemotes(root),
    isMerging(root),
  ])
  return { ...toStatus(parsePorcelainV2(output), root, remotes), ...(merging ? { merging } : {}) }
}

/** Whether a merge waits for its commit. */
async function isMerging(root: string): Promise<boolean> {
  return (await git(root, ['rev-parse', '--quiet', '--verify', 'MERGE_HEAD'])).ok
}

/** The pane asks for the status every three seconds: the folders are read again after this time only */
const INSIDE_TTL_MS = 20_000
const MAX_INSIDE = 50
const insideCache = new Map<string, { until: number; repositories: Promise<string[]> }>()

/** The work trees below a folder that is not in a repository itself, by path. */
function repositoriesInside(dir: string): Promise<string[]> {
  const now = Date.now()
  for (const [key, entry] of insideCache) if (entry.until <= now) insideCache.delete(key)
  const known = insideCache.get(dir)
  if (known) return known.repositories
  const repositories = workTreesBelow(dir).then(found => found.slice(0, MAX_INSIDE)).catch(() => [])
  insideCache.set(dir, { until: now + INSIDE_TTL_MS, repositories })
  return repositories
}

export async function getStatus(dir: string): Promise<SourceControlStatusResult> {
  assertFolder(dir)
  if (!(await isDirectory(dir))) return { kind: 'unavailable', reason: 'The folder does not exist' }
  let root: string | null
  try {
    root = await findRepoRoot(dir)
  } catch (error) {
    return { kind: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
  }
  if (!root) {
    const repositories = await repositoriesInside(dir)
    return { kind: 'not-a-repo', ...(repositories.length > 0 ? { repositories } : {}) }
  }
  const program = gitProgramOf(root)
  if (program) return { kind: 'unavailable', reason: gitRestsText(program), toTrust: { folder: root, program } }
  return { kind: 'repo', status: await readStatus(root) }
}

export async function initRepository(dir: string): Promise<SourceControlStatusResult> {
  assertFolder(dir)
  if (!(await isDirectory(dir))) throw new Error('The folder does not exist')
  // The first branch is the one the person set in git; where they set none, "main", as the Git hosts name it
  const chosen = (await git(dir, ['config', '--get', 'init.defaultBranch'])).stdout.trim()
  await gitOrThrow(dir, chosen ? ['init'] : ['init', '--initial-branch=main'])
  return getStatus(dir)
}

// ---------------------------------------------------------------------------
// Staging
// ---------------------------------------------------------------------------

/** Stages the given files, or every change when `paths` is 'all'. */
export function stage(dir: string, paths: string[] | 'all'): Promise<void> {
  return inRepo(dir, async (root) => {
    if (paths === 'all') {
      await gitOrThrow(root, ['add', '-A'])
      return
    }
    for (const chunk of chunks(checkRepoPaths(paths))) {
      await gitOrThrow(root, [LITERAL, 'add', '-A', '--', ...chunk])
    }
  })
}

/** Unstages the given files (a rename needs both its paths), or everything when 'all'. */
export function unstage(dir: string, paths: string[] | 'all'): Promise<void> {
  return inRepo(dir, async (root) => {
    const committed = await hasCommits(root)
    if (paths === 'all') {
      // Before the first commit there is no HEAD to reset to: drop the files from the index
      await gitOrThrow(root, committed ? ['reset', '-q'] : ['rm', '--cached', '-r', '-q', '--', '.'])
      return
    }
    for (const chunk of chunks(checkRepoPaths(paths))) {
      await gitOrThrow(root, committed
        ? [LITERAL, 'reset', '-q', '--', ...chunk]
        : [LITERAL, 'rm', '--cached', '-r', '-q', '--ignore-unmatch', '--', ...chunk])
    }
  })
}

/**
 * Throws away unstaged changes: tracked files go back to their staged (or committed) content,
 * untracked files are deleted. Which is which comes from git, not from the caller. `merge` gives up
 * the merge that is open: what was chosen in its files is lost, what was there before it comes back.
 */
export function discard(dir: string, paths: string[] | 'all' | 'merge'): Promise<void> {
  return inRepo(dir, async (root) => {
    if (paths === 'merge') {
      if (!(await isMerging(root))) throw new Error('No merge is open here any more.')
      await gitOrThrow(root, ['merge', '--abort'])
      return
    }
    // Every change, also those that the view has no room for
    const status = parsePorcelainV2(await gitOrThrow(root, STATUS), Infinity)
    const wanted = paths === 'all' ? null : new Set(checkRepoPaths(paths))
    const selected = status.unstaged.filter(change => !wanted || wanted.has(change.path))
    const untracked = selected.filter(change => change.status === 'untracked').map(change => change.path)
    const tracked = selected.filter(change => change.status !== 'untracked').map(change => change.path)
    for (const chunk of chunks(tracked)) {
      await gitOrThrow(root, [LITERAL, 'checkout', '-q', '--', ...chunk])
    }
    for (const chunk of chunks(untracked)) {
      await gitOrThrow(root, [LITERAL, 'clean', '-f', '-q', '--', ...chunk])
    }
  })
}

// ---------------------------------------------------------------------------
// Diff
// ---------------------------------------------------------------------------

interface Side {
  text: string
  binary?: boolean
  tooLarge?: boolean
}

function side(bytes: Buffer): Side {
  if (bytes.length > MAX_DIFF_FILE_BYTES) return { text: '', tooLarge: true }
  // In the file's own character set, as the editor shows it
  const read = readTextBytes(bytes)
  return read ? { text: read.text } : { text: '', binary: true }
}

/** A blob from the repository (`HEAD:path`, `:path` for the index); empty when it does not exist. */
async function blob(root: string, spec: string): Promise<Side> {
  // `--`: a spec that names no blob (a file not in HEAD or the index) fails, instead of git taking it as a path
  // and showing HEAD's commit as the file's text
  const run = await git(root, ['show', spec, '--'], { maxBuffer: MAX_DIFF_FILE_BYTES + 1024 * 1024 })
  if (!run.ok) {
    if (/maxBuffer/i.test(run.stderr)) return { text: '', tooLarge: true }
    return { text: '' }
  }
  return side(run.bytes)
}

/**
 * A file of the working tree as Git sees it. Of a link Git keeps where it leads, and nothing that lies behind one is a file of this repository: a link that
 * somebody committed shows nobody a file of the computer.
 */
async function workingFile(root: string, path: string): Promise<Side> {
  try {
    const at = join(root, path)
    if ((await lstat(at)).isSymbolicLink()) return side(Buffer.from((await readlink(at)).split(sep).join('/')))
    const [real, top] = await Promise.all([realpath(at), realpath(root)])
    const inside = relative(top, real)
    if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) return { text: '' }
    const file = await openReal(real)
    if (!file) return { text: '' }
    try {
      if ((await file.stat()).size > MAX_DIFF_FILE_BYTES) return { text: '', tooLarge: true }
      return side(await file.readFile())
    } finally {
      await file.close()
    }
  } catch {
    return { text: '' }
  }
}

/**
 * Both sides of one file for the diff view. Staged: HEAD → index. Unstaged: index → working
 * tree. `origPath` is the old name of a renamed file.
 */
export async function fileDiff(dir: string, path: string, staged: boolean, origPath?: string): Promise<SourceControlFileDiff> {
  const root = await repoRootOrThrow(dir)
  const [file, from = file] = checkRepoPaths(origPath ? [path, origPath] : [path])
  const [original, modified] = staged
    ? await Promise.all([blob(root, `HEAD:${from}`), blob(root, `:${file}`)])
    : await Promise.all([blob(root, `:${from}`), workingFile(root, file!)])
  const binary = original.binary || modified.binary
  const tooLarge = original.tooLarge || modified.tooLarge
  return {
    path: file!,
    original: original.text,
    modified: modified.text,
    ...(binary ? { binary: true } : {}),
    ...(tooLarge ? { tooLarge: true } : {}),
  }
}

// ---------------------------------------------------------------------------
// Commit
// ---------------------------------------------------------------------------

const headOf = async (root: string): Promise<string> => (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])).stdout.trim()

async function commitWith(root: string, args: string[], text: string): Promise<void> {
  const before = await headOf(root)
  let isMade = false
  await hookedOrThrow(root, ['commit', '-q', ...args], { input: `${text}\n`, isDone: async () => (isMade = await headOf(root) !== before) })
    // `post-commit` was ended, and has no word in it: the commit is there
    .catch((error: unknown) => { if (!isMade) throw error })
}

export function commit(dir: string, message: unknown): Promise<SourceControlCommitResult> {
  return inRepo(dir, async (root) => {
    const text = typeof message === 'string' ? message.trim() : ''
    if (await isMerging(root)) {
      // Also without staged changes: a merge that kept every line of this side still needs its commit
      const marks = (await git(root, ['diff', '--cached', '--check'])).stdout.split('\n')
        .map(line => /^(.+):\d+: leftover conflict marker$/.exec(line)?.[1]).find(Boolean)
      if (marks) throw new Error(`${marks} still has the marks of the conflict (<<<<<<<, =======, >>>>>>>). Keep the lines you want, remove the marks and stage it again.`)
      await commitWith(root, ['--cleanup=strip', ...(text ? ['-F', '-'] : ['--no-edit'])], text)
    } else {
      if (!text) throw new Error('Enter a commit message')
      // --quiet exits 1 when there are staged changes; 0 means nothing to commit
      if ((await git(root, ['diff', '--cached', '--quiet'])).ok) throw new Error('There are no staged changes to commit')
      await commitWith(root, ['--cleanup=strip', '-F', '-'], text)
    }
    const [hash, summary] = await Promise.all([
      gitOrThrow(root, ['rev-parse', '--short', 'HEAD']),
      gitOrThrow(root, ['log', '-1', '--format=%s']),
    ])
    return { commit: hash.trim(), summary: summary.trim() }
  })
}

// ---------------------------------------------------------------------------
// Branches
// ---------------------------------------------------------------------------

export async function listBranches(dir: string): Promise<SourceControlBranch[]> {
  const root = await repoRootOrThrow(dir)
  const output = await gitOrThrow(root, [
    'for-each-ref',
    '--sort=-committerdate',
    '--format=%(refname)%00%(upstream:short)%00%(HEAD)',
    'refs/heads',
    'refs/remotes',
  ])
  const branches: SourceControlBranch[] = []
  for (const line of output.split(/\r?\n/)) {
    if (!line) continue
    const [ref = '', upstream = '', head = ''] = line.split('\0')
    if (ref.startsWith('refs/heads/')) {
      branches.push({
        name: ref.slice('refs/heads/'.length),
        remote: false,
        current: head === '*',
        ...(upstream ? { upstream } : {}),
      })
    } else if (ref.startsWith('refs/remotes/') && !ref.endsWith('/HEAD')) {
      branches.push({ name: ref.slice('refs/remotes/'.length), remote: true, current: false })
    }
  }
  // An unborn branch (new repository) has no ref yet but is still the current branch
  const current = (await git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).stdout.trim()
  if (current && !branches.some(branch => !branch.remote && branch.name === current)) {
    branches.unshift({ name: current, remote: false, current: true })
  }
  return branches
}

async function checkBranchName(root: string, name: unknown): Promise<string> {
  if (typeof name !== 'string' || !name.trim()) throw new Error('Enter a branch name')
  const trimmed = name.trim()
  const run = await git(root, ['check-ref-format', '--branch', trimmed])
  if (!run.ok || trimmed.startsWith('-')) throw new Error(`"${trimmed}" is not a valid branch name`)
  // Git keeps a branch as a file and locks it as "<name>.lock"; file systems end at 255 bytes a name
  if (trimmed.split('/').some(part => Buffer.byteLength(part) > 250)) throw new Error('The branch name is too long. Choose a shorter one.')
  return trimmed
}

const branchNow = async (root: string): Promise<string> => (await git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).stdout.trim()

/** What a repository does after a change of branch (`post-checkout`, often an install) may fail: the branch is changed then, and git says it failed. */
async function changeBranch(root: string, args: string[], to: string): Promise<void> {
  const before = await branchNow(root)
  await hookedOrThrow(root, ['checkout', '-q', ...args], { isDone: async () => before !== to && await branchNow(root) === to })
}

/** Creates a branch (from `from`, default HEAD) and switches to it. */
export function createBranch(dir: string, name: unknown, from?: string): Promise<void> {
  return inRepo(dir, async (root) => {
    const branch = await checkBranchName(root, name)
    if (!(await hasCommits(root))) {
      // Nothing to branch from yet: rename the unborn branch the first commit will create
      if (from) throw new Error('The repository has no commits yet')
      await gitOrThrow(root, ['symbolic-ref', 'HEAD', `refs/heads/${branch}`])
      return
    }
    if (from !== undefined && (typeof from !== 'string' || !from || from.startsWith('-'))) throw new Error('Invalid start point')
    await changeBranch(root, ['-b', branch, ...(from ? [from] : [])], branch)
  })
}

/** Switches to a local branch, or to a remote one (creating a local branch that tracks it). */
export function switchBranch(dir: string, name: unknown, remote = false): Promise<void> {
  return inRepo(dir, async (root) => {
    if (typeof name !== 'string' || !name || name.startsWith('-')) throw new Error('Invalid branch name')
    if (remote) {
      const local = name.slice(name.indexOf('/') + 1)
      const exists = (await git(root, ['show-ref', '--verify', '--quiet', `refs/heads/${local}`])).ok
      await changeBranch(root, exists ? [local, '--'] : ['--track', name, '--'], local)
      return
    }
    await changeBranch(root, [name, '--'], name)
  })
}

// ---------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------

function requireRemote(status: SourceControlStatus): string {
  if (status.remotes.length === 0) throw new Error('This repository has no remote to sync with')
  return status.remotes.includes('origin') ? 'origin' : status.remotes[0]!
}

function requireBranch(status: SourceControlStatus): string {
  if (!status.branch) throw new Error('Switch to a branch first (HEAD is detached)')
  return status.branch
}

export function fetchRemotes(dir: string): Promise<void> {
  return inRepo(dir, async (root) => {
    requireRemote(await readStatus(root))
    await gitOrThrow(root, ['fetch', '--all', '--prune'], { timeoutMs: NETWORK_TIMEOUT_MS })
  })
}

/** Whether a rebase waits to go on. */
async function isRebasing(root: string): Promise<boolean> {
  for (const name of ['rebase-merge', 'rebase-apply']) {
    const at = (await git(root, ['rev-parse', '--git-path', name])).stdout.trim()
    if (at && await isDirectory(isAbsolute(at) ? at : join(root, at))) return true
  }
  return false
}

/** With the repository's checks a pull or a push may take long; a line over which nothing comes any more still ends it after three minutes. */
const STALLED = ['-c', 'http.lowSpeedLimit=1', '-c', `http.lowSpeedTime=${NETWORK_TIMEOUT_MS / 1000}`]

async function pullIn(root: string, status: SourceControlStatus): Promise<void> {
  requireBranch(status)
  if (!status.upstream) throw new Error('The branch is not published yet: push it first')
  // Recent git refuses to pull diverged branches until told how; without the user's own setting,
  // merge (git's long-standing default)
  const configured = (await git(root, ['config', '--get', 'pull.rebase'])).ok || (await git(root, ['config', '--get', 'pull.ff'])).ok
  const failure = await hookedOrThrow(root, [...STALLED, 'pull', '-q', ...(configured ? [] : ['--no-rebase'])]).then(() => null, (error: unknown) => error)
  if (!failure) return
  const after = await readStatus(root)
  const count = after.conflicts.length
  // A check that was ended in the middle of a merge: Git had laid its files out and not noted yet that a merge is going on. They would
  // look like changes of the person
  if (!count && !after.merging && !status.staged.length && after.staged.length > 0 && !(await isRebasing(root))) await git(root, ['reset', '-q', '--merge'])
  if (!count) throw failure
  throw new Error(`The remote changed the same lines as you in ${count === 1 ? '1 file' : `${count} files`}. Open what is under Merge Changes, keep the lines you want, stage and commit, then sync again.`)
}

/** Pushes the branch; a branch without upstream is published to the remote and tracks it. */
async function pushOut(root: string, status: SourceControlStatus): Promise<boolean> {
  const branch = requireBranch(status)
  if (status.upstream) {
    await hookedOrThrow(root, [...STALLED, 'push'])
    return false
  }
  const remote = requireRemote(status)
  await hookedOrThrow(root, [...STALLED, 'push', '-u', remote, `HEAD:refs/heads/${branch}`])
  return true
}

export function pull(dir: string): Promise<void> {
  return inRepo(dir, async root => pullIn(root, await readStatus(root)))
}

export function push(dir: string): Promise<{ published: boolean }> {
  return inRepo(dir, async root => ({ published: await pushOut(root, await readStatus(root)) }))
}

/** Pull, then push what the remote does not have; publishes a branch that has no upstream. */
export function sync(dir: string): Promise<SourceControlSyncResult> {
  return inRepo(dir, async (root) => {
    const before = await readStatus(root)
    requireBranch(before)
    if (!before.upstream) {
      requireRemote(before)
      if (!before.head) throw new Error('Commit something before publishing the branch')
      await pushOut(root, before)
      return { published: true, pulled: false, pushed: true }
    }
    await pullIn(root, before)
    const after = await readStatus(root)
    if (after.ahead === 0) return { published: false, pulled: true, pushed: false }
    await pushOut(root, after)
    return { published: false, pulled: true, pushed: true }
  })
}

/** Stops the commit, push, pull or change of branch that runs in the folder's repository, with the checks that it started. False: none runs. */
export async function stop(dir: string): Promise<{ stopped: boolean }> {
  return { stopped: stopIn(await repoRootOrThrow(dir)) }
}
