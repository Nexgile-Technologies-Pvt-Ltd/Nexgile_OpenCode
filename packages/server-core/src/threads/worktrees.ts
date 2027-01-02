/**
 * A worktree per thread (THR-05, issue #146), after the Coding Agent's `ThreadWorktrees.ts`.
 *
 * A thread that changes code in a git repository works in a worktree of its own, on a branch of
 * its own, so threads never change each other's files or the person's checkout:
 *
 *   ~/.nexgile-opencode/worktrees/thread-<repo>-<thread8>/     the thread's worktree
 *     on nexgile/thread-<project8>/<slug>             its branch, from the base branch
 *
 * - The base is the repository's default branch (`origin/HEAD`, fetched first when the network
 *   allows), else its current branch (`resolveBase`, as Coding sessions' worktrees use).
 * - Files the repository's `.gitignore` leaves out are copied in when its `.worktreeinclude`
 *   (written as `.gitignore` is) lists them, and all of them on a machine that the thread has for itself (`withIgnored`).
 * - `worktree add` runs with the repository's hooks off, and the worktree is locked with the
 *   thread's name, so no `git worktree prune` removes it. A folder or branch that already exists
 *   is never reused. While one is made, a note beside it says so, until the thread's record knows it
 *   (`isKnown`): what an end of the app in between left goes away when the thread starts again.
 * - Every commit the thread makes ends with `Nexgile-Thread: <project8>/<thread8>`: its commands
 *   run with `core.hooksPath` set (through `GIT_CONFIG_COUNT`, which no file holds) to a folder
 *   of the thread's whose hooks run the repository's own hook first, then add the trailer.
 *
 * When a thread is resolved, its worktree is removed unless it is working or pinned, a merge is
 * in progress there, its branch has commits no remote has, a submodule in it has changes or commits of
 * its own (RPO-11), or its untracked files weigh more than 100 MB. Its uncommitted changes, new files
 * included, are first saved as a commit under `refs/nexgile/snapshots/<thread8>`, which **Reopen**
 * puts back. Branches are never deleted.
 *
 * Nothing here touches the person's checkout: the commands aimed at the repository are read-only
 * queries, the fetch of the base, `worktree add|lock|unlock|remove` of the thread's own worktree
 * and `update-ref` of the thread's own snapshot ref.
 */

import { execFile, spawn } from 'node:child_process'
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from '@nexgile/shared/utils/guarded-fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { CO_AUTHOR_TRAILER, getCoAuthorPreference } from '@nexgile/shared/config'
import { getCommandLauncher, type LaunchPlan } from '@nexgile/shared/sandbox/command-launcher'
import { CO_AUTHOR_SETTING, NO_COMMIT_SETTING } from '@nexgile/shared/git/person-git'
import { commandSecrets } from '@nexgile/shared/agent/secret-output'
import { childStartFailure } from '@nexgile/shared/utils/child-command-wrapper'
import type { ThreadRecord, ThreadSetup, ThreadWorktreeKept } from '@nexgile/shared/threads/types'
import {
  MAX_BRANCH_ORDINAL,
  MAX_SNAPSHOT_UNTRACKED_BYTES,
  MAX_THREAD_WORKTREES_PER_REPO,
  THREAD_BRANCH_PREFIX,
  THREAD_SETUP_TIMEOUT_MS,
  outputTail,
  threadBranch,
  type ThreadBranchNames,
  threadIdKey,
  threadLockOwner,
  threadLockReason,
  threadSnapshotRef,
  threadTrailer,
  threadWorktreeName,
} from '@nexgile/shared/threads/worktrees'
import { tidyCodebaseIndexes } from '@nexgile/shared/codebase-index'
import { someoneWaits } from '@nexgile/shared/utils/give-way'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
import { defaultBranchOf, followDefaultBranch } from '../services/coding-repos/default-branch'
import { gitReason, resolveBase } from '../services/coding-repos/worktree'
import { putPointersBack } from '../services/coding-repos/large-files'
import { fillWorktreeSubmodules, submoduleWork } from '../services/coding-repos/worktree-submodules'
import { git, gitText } from './run-git'
import { gitWithHooks, hookProblem } from '../services/git-hooks'
import { stateTreeOf } from './state-tree'

export { git, gitFromFile, gitText, gitToFile, type GitRun } from './run-git'

export const FETCH_TIMEOUT_MS = 60_000
/** A worktree checked out or removed. */
export const ADD_TIMEOUT_MS = 5 * 60_000
/** After the timeout, how long a stopped setup command may take to end. */
const SETUP_KILL_GRACE_MS = 5_000

/**
 * Every hook git runs, except `push-to-checkout` and `proc-receive`, whose mere presence changes
 * what git does. Each runs the repository's own hook of its name.
 */
export const THREAD_HOOK_NAMES = [
  'applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit',
  'prepare-commit-msg', 'commit-msg', 'post-commit', 'pre-rebase', 'post-checkout', 'post-merge',
  'pre-push', 'pre-receive', 'update', 'post-receive', 'post-update', 'reference-transaction',
  'pre-auto-gc', 'post-rewrite', 'sendemail-validate', 'fsmonitor-watchman', 'p4-changelist',
  'p4-prepare-changelist', 'p4-post-changelist', 'p4-pre-submit', 'post-index-change',
] as const

/** The hooks that add the trailer: `prepare-commit-msg` (which `--no-verify` does not skip) and `commit-msg` (what an editor left). */
const TRAILER_HOOKS = new Set(['prepare-commit-msg', 'commit-msg'])

/**
 * The part of a thread's `prepare-commit-msg` that keeps secrets out of the repository: a thread works alone and opens
 * a pull request at the end, so a value it wrote into a settings file or a test would be read by everyone who can read
 * the repository, and stay in its history. Like the mask of what commands print (`agent/secret-output.ts`) it is against
 * accidents, and leaves out the same values, those that ordinary text could hold.
 *
 * `-S` finds the files where the value stands more or less often than before, `git grep` the ones that still hold it: a
 * commit that takes a value out goes through. So does a merge, whose other side is in the repository already.
 */
function secretCheckLines(names: readonly string[]): string[] {
  const known = [...new Set(names)].filter(name => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
  if (known.length === 0) return []
  return [
    `if [ "$2" != merge ]; then for name in ${known.join(' ')}; do`,
    '  eval "value=\\${$name-}"',
    '  case $value in *[!A-Za-z]*) least=8 ;; *) least=16 ;; esac',
    '  [ "${#value}" -ge "$least" ] || continue',
    '  held=$(git -c core.quotePath=false diff --cached --name-only --no-renames --no-ext-diff --diff-filter=d -S"$value" | while IFS= read -r file; do',
    '    if git grep -q --cached -F -e "$value" -- ":(top,literal)$file"; then printf \'%s \' "$file"; fi',
    '  done)',
    '  if [ -n "$held" ]; then',
    '    echo "Nothing was committed: the value of the secret $name stands in ${held% }. Everyone who can read the repository could read it there, for good. Take the value out and read the variable $name where it is needed, then commit again. If a person wants the value in the repository, they commit it themselves." >&2',
    '    exit 1',
    '  fi',
    'done; fi',
  ]
}

/**
 * #2305: a file that the repository keeps in Git LFS (`filter=lfs` in `.gitattributes`) and that is about to be committed whole. Git says nothing
 * where the program is missing or was never set up (`git lfs install`): the file is in the history then for good, and everybody who has Git LFS
 * sees it as changed. A file that is there whole already is left alone, and so is a merge.
 */
const largeFileLines = (): string[] => [
  'if [ "$2" != merge ]; then',
  '  is_pointer() { git cat-file blob "$1" 2>/dev/null | head -c 40 | grep -q "^version https://git-lfs"; }',
  '  whole=$(git -c core.quotePath=false diff --cached --name-only --no-renames --diff-filter=AM | git -c core.quotePath=false check-attr --cached --stdin filter | sed -n \'s/: filter: lfs$//p\' | while IFS= read -r file; do',
  '    git cat-file -e ":$file" 2>/dev/null || continue',
  '    is_pointer ":$file" && continue',
  '    if git cat-file -e "HEAD:$file" 2>/dev/null && ! is_pointer "HEAD:$file"; then continue; fi',
  '    printf \'%s \' "$file"',
  '  done)',
  '  if [ -n "$whole" ]; then',
  '    if command -v git-lfs >/dev/null 2>&1; then how="Run \\`git lfs install\\`"; else how="The program git-lfs is missing here. Install it, run \\`git lfs install\\`"; fi',
  '    echo "Nothing was committed: this repository keeps ${whole% } in Git LFS (.gitattributes), and Git was about to commit the whole file, which would stay in its history for good. $how and add it again with \\`git add --renormalize\\`. If a person wants it in the repository as an ordinary file, they commit it themselves." >&2',
  '    exit 1',
  '  fi',
  'fi',
]

/**
 * #2305: the content of files in Git LFS goes up before the commits that name them, which Git LFS does in a hook of the repository. It puts that
 * hook there with the first file that it takes, and where a thread does that, Git looks for hooks in the thread's own folder: the hook is never
 * made, and the pointers went up alone. `$hooks_dir/pre-push` has the repository's own by then.
 */
const SEND_LARGE_FILES = [
  'if [ -d "$(git rev-parse --git-common-dir 2>/dev/null)/lfs/objects" ] && command -v git-lfs >/dev/null 2>&1 && ! grep -qs "git.lfs" "$hooks_dir/pre-push"; then',
  '  refs=$(cat)',
  '  refs() { [ -z "$refs" ] || printf \'%s\\n\' "$refs"; }',
  '  if [ -n "$hooks_dir" ] && [ -x "$hooks_dir/pre-push" ]; then refs | "$hooks_dir/pre-push" "$@" || exit $?; fi',
  '  refs | git lfs pre-push "$@"',
  '  exit $?',
  'fi',
]

/** A path as two of them compare: resolved through links where it exists, case-folded on Windows. */
function samePath(a: string, b: string): boolean {
  const norm = (p: string) => {
    let out = resolve(p)
    try { out = realpathSync.native(out) } catch { /* gone */ }
    return process.platform === 'win32' ? out.toLowerCase() : out
  }
  return norm(a) === norm(b)
}

/** A commit that a thread's branch starts at, and the files that its folder has then. */
export interface StartAt {
  commit: string
  tree: string
}

/** Where a thread works. */
export type ThreadWorkplace =
  | { kind: 'folder'; folder: string }
  | { kind: 'worktree'; repoRoot: string; worktree: string; workDir: string; branch: string; base: string; startedFrom?: string[] }

export type ThreadWorktreeRemoval =
  | { outcome: 'removed'; snapshotRef?: string }
  | { outcome: 'kept'; kept: Omit<ThreadWorktreeKept, 'at'> }

const touchedAt = (th: Pick<ThreadRecord, 'lastActivityAt' | 'createdAt'>): number => Date.parse(th.lastActivityAt ?? th.createdAt) || 0
/** Whose worktree goes first when room is needed: a resolved thread's, then the one that nobody has touched for the longest. */
export const firstToGo = (a: Pick<ThreadRecord, 'resolvedAt' | 'lastActivityAt' | 'createdAt'>, b: Pick<ThreadRecord, 'resolvedAt' | 'lastActivityAt' | 'createdAt'>): number =>
  Number(!a.resolvedAt) - Number(!b.resolvedAt) || touchedAt(a) - touchedAt(b)

/** Which worktree goes, and for what. */
export interface WorktreeRemoval {
  projectId: string
  thread: Pick<ThreadRecord, 'id' | 'worktree' | 'base' | 'running'> & { pinned?: boolean }
  /**
   * `delete`: the project is deleted and the person ticked **Also delete worktrees with unpushed
   * work**: it goes whatever it holds, with no snapshot (the project's records go too).
   */
  why: 'resolved' | 'cap' | 'delete'
  /** The repository, for a worktree folder deleted by hand (git still lists it). */
  repoRoot?: string
}

export type UpdateFromBaseOutcome = 'merged' | 'up_to_date' | 'conflict' | 'refused' | 'failed'
export interface UpdateFromBaseResult {
  outcome: UpdateFromBaseOutcome
  /** For `refused`: `dirty` (tracked files changed) or `merging`; for `conflict`: the files; for `failed`: git's reason, or what a check of the repository said (`hookStopOf`). */
  detail?: string
}

/** A thread worktree git lists for a repository. */
interface WorktreeEntry {
  path: string
  branch?: string
  locked?: string
}

export interface ThreadWorktreesOptions {
  /** Where thread worktrees go: `~/.nexgile-opencode/worktrees` by default. */
  base?: string
  /** Where threads' hook folders go: `~/.nexgile-opencode/thread-hooks` by default. */
  hooksBase?: string
  /** Max Worktrees per repository (20). */
  maxPerRepo?: number
  /**
   * MCH-2: the end of each branch name that is made here, for a machine that only one thread has: it cannot see which names the threads
   * on other machines took.
   */
  branchEnd?: string
  /**
   * MCH-2: the repository's folder is this thread's too, as on a machine that it has for itself: what was installed there (`node_modules`, `.venv`, what a build made) is
   * in the worktree as well, whatever `.worktreeinclude` lists.
   */
  withIgnored?: boolean
  log?: (line: string) => void
}

/** THR-15: a remote address on a host (`https://`, `ssh://`, `git@host:path`), not a folder or `file://`. */
export function isHostedRemote(url: string): boolean {
  if (!url) return false
  if (/^(https?|ssh|git):\/\//i.test(url)) return true
  return /^[^/\\\s]+@[^/\s:]+:/.test(url) || (/^[^/\\\s:]{2,}:[^/]/.test(url) && !/^[a-z]+:\/\//i.test(url))
}

/**
 * A folder of git hooks: each runs the repository's own hook of its name first, found as git finds it with the first `settings`
 * of the environment's (`GIT_CONFIG_COUNT`) alone, and those that see the message then do what `after` says.
 */
function writeHooks(dir: string, whose: string, settings: number, after: (name: string) => string[]): void {
  mkdirSync(dir, { recursive: true })
  for (const name of THREAD_HOOK_NAMES) {
    const own = [`if [ -n "$hooks_dir" ] && [ -x "$hooks_dir/${name}" ]; then`]
    const file = join(dir, name)
    writeFileSync(file, [
      '#!/bin/sh',
      `# ${whose}: runs the repository's own ${name} hook${TRAILER_HOOKS.has(name) ? ', then adds the trailers' : ''}.`,
      `hooks_dir=$(GIT_CONFIG_COUNT=${settings} git rev-parse --git-path hooks 2>/dev/null)`,
      ...(name === 'pre-push' ? SEND_LARGE_FILES : []),
      ...(TRAILER_HOOKS.has(name) ? [...own, `  "$hooks_dir/${name}" "$@" || exit $?`, 'fi', ...after(name)] : [...own, `  exec "$hooks_dir/${name}" "$@"`, 'fi']),
      'exit 0',
      '',
    ].join('\n'))
    chmodSync(file, 0o755)
  }
}

let isPersonInHooks = false
/** From now on the hooks read the settings of `personGitHookLines`. The cloud runner says so before the first thread. */
export function setPersonInHooks(isOn: boolean): void {
  isPersonInHooks = isOn
}

/**
 * PRQ-6, in the cloud: no commit in our bot's name where only the person's counts and their account is missing (the runner is told
 * so, and asks them), and the line that names them beside our bot. The settings are the runner's (`person-git/config.ts` there).
 */
const personGitHookLines = (): string[] => !isPersonInHooks ? [] : [
  `why=$(git config --get ${NO_COMMIT_SETTING})`,
  'if [ -n "$why" ]; then printf \'%s\\n\' "$why" >&2; git-credential-nexgile commit >/dev/null 2>&1; exit 1; fi',
  `beside=$(git config --get ${CO_AUTHOR_SETTING})`,
  'if [ -n "$beside" ]; then git interpret-trailers --in-place --if-exists addIfDifferent --trailer "Co-authored-by: $beside" "$1" || exit $?; fi',
]

/** The hooks with which a chat that is no thread does the same. Returns their folder. */
export function chatHooks(hooksBase = join(CONFIG_DIR, 'thread-hooks')): string {
  const dir = join(hooksBase, 'chat')
  writeHooks(dir, 'Nexgile chat', 0, name => (name === 'prepare-commit-msg' ? [...largeFileLines(), ...personGitHookLines()] : []))
  return dir
}

type OwnGitEnv = (env: Readonly<Record<string, string | undefined>>) => Promise<Record<string, string>>
let ownGitEnv: OwnGitEnv = async () => ({})
/** What the merges that threads need get besides their environment: in the cloud they are signed (PRQ-7, `PersonGitHost.ownEnv`). */
export function setOwnGitEnv(own: OwnGitEnv): void {
  ownGitEnv = own
}

/** PRQ-10: the same for a commit that the app makes with no worktree. */
export const gitEnvOfApp = (): Promise<Record<string, string>> => ownGitEnv(process.env)

/** What stands beside a worktree that is being made: its new branch, and the commit that this began at. */
interface MakingNote {
  branch: string
  commit: string
}

/** `rel` is a folder below `root`, and no part of its path is a link. */
function isFolderAt(root: string, rel: string): boolean {
  try {
    return realpathSync.native(join(root, rel)) === join(realpathSync.native(root), rel)
  } catch {
    return false
  }
}

export class ThreadWorktrees {
  readonly base: string
  readonly hooksBase: string
  readonly maxPerRepo: number
  private readonly noHooksDir: string

  constructor(private readonly options: ThreadWorktreesOptions = {}) {
    this.base = options.base ?? join(CONFIG_DIR, 'worktrees')
    this.hooksBase = options.hooksBase ?? join(CONFIG_DIR, 'thread-hooks')
    this.maxPerRepo = options.maxPerRepo ?? MAX_THREAD_WORKTREES_PER_REPO
    this.noHooksDir = join(this.hooksBase, '.none')
  }

  private log(line: string): void {
    this.options.log?.(`[threads] ${line}`)
  }

  /** `git -c core.hooksPath=<empty folder>`: the repository's hooks do not run for our own commands. */
  noHooks(): string[] {
    mkdirSync(this.noHooksDir, { recursive: true })
    return ['-c', `core.hooksPath=${this.noHooksDir}`]
  }

  /** The top of the git repository `folder` is in, or null for a plain folder. */
  async repoRootOf(folder: string): Promise<string | null> {
    const run = await git(folder, ['rev-parse', '--show-toplevel'])
    return run.ok && run.stdout.trim() ? resolve(run.stdout.trim()) : null
  }

  /** Whether the repository has a commit to branch from (a fresh `git init` has none). */
  async hasCommits(repoRoot: string): Promise<boolean> {
    return (await git(repoRoot, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])).ok
  }

  /**
   * A repository without a commit has no branch to start from: the branch its thread makes there after the first commit,
   * and the one that first commit goes on (`baseBranch`, or the branch the repository is on, as its clone has it).
   */
  async firstBranch(repoRoot: string, request: ThreadBranchNames & { projectId: string; baseBranch?: string | null }): Promise<{ branch: string; base: string }> {
    const on = (await git(repoRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).stdout.trim() || 'main'
    return { branch: await this.freeBranch(repoRoot, request.projectId, request), base: request.baseBranch?.trim().replace(/^origin\//, '') || on }
  }

  /**
   * THR-15: whether the checkout at `dir` has an `origin` on a host (`https://`, `ssh://`,
   * `git@host:`), where a pull request can be looked up. A folder or `file://` remote has none.
   * The address is read as configured, before any `insteadOf`.
   */
  async hasHostedRemote(dir: string): Promise<boolean> {
    const url = (await gitText(dir, ['config', '--get', 'remote.origin.url']).catch(() => '')).trim()
    return isHostedRemote(url)
  }

  /** The thread worktrees git lists for the repository (those locked by a thread). */
  async threadWorktreesOf(repoRoot: string): Promise<WorktreeEntry[]> {
    const listed = await gitText(repoRoot, ['worktree', 'list', '--porcelain'])
    const entries: WorktreeEntry[] = []
    let current: WorktreeEntry | null = null
    for (const line of listed.split('\n')) {
      if (line.startsWith('worktree ')) {
        current = { path: line.slice('worktree '.length) }
        entries.push(current)
      } else if (current && line.startsWith('branch ')) {
        current.branch = line.slice('branch '.length).replace(/^refs\/heads\//, '')
      } else if (current && (line === 'locked' || line.startsWith('locked '))) {
        current.locked = line.slice('locked'.length).trim()
      }
    }
    return entries.filter(entry => !!threadLockOwner(entry.locked))
  }

  /** The thread's branch: `nexgile/thread-<project8>/<slug>`, or as its project names them (#2305); `-2`… when that name is taken, here or on the remote as of the last fetch, and its own one after `-99`. */
  private async freeBranch(repoRoot: string, projectId: string, names: ThreadBranchNames): Promise<string> {
    for (let n = 1; n <= MAX_BRANCH_ORDINAL + 1; n++) {
      const branch = threadBranch(projectId, names, n) + (this.options.branchEnd ? `-${this.options.branchEnd}` : '')
      const exists = await git(repoRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
      // A name that others may give too: a colleague's branch of it must not get this thread's commits
      if (!exists.ok && !(names.pattern && (await git(repoRoot, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`])).ok)) return branch
    }
    throw new Error(`Every branch name for "${names.title}" is taken`)
  }

  /**
   * Where a new thread works: a new worktree and branch of the repository `folder` is in, or the
   * folder itself when it is not in git. The project folder may be a subfolder of the
   * repository: the thread then works in the same subfolder of its worktree. `base`: the branch to
   * start from (default: the repository's default branch, `resolveBase`). `changesFollow`: the
   * folder's uncommitted files are put into the worktree afterwards. `startAt`: the branch starts at this commit
   * instead of at the tip of its base, and the worktree holds the files of `tree`, not committed (CLI-2).
   */
  async prepare(request: ThreadBranchNames & { projectId: string; folder: string; baseBranch?: string | null; baseOfRun?: boolean; after?: readonly string[]; base?: string; changesFollow?: boolean; startAt?: StartAt; on?: { commit: string } }): Promise<ThreadWorkplace> {
    const repoRoot = await this.repoRootOf(request.folder)
    if (!repoRoot) return { kind: 'folder', folder: request.folder }
    const worktree = join(this.base, threadWorktreeName(basename(repoRoot), request.threadId))
    await this.clearCutOff(repoRoot, worktree)
    if (existsSync(worktree)) throw new Error(`${worktree} already exists`)
    // THR-11: a chat moved to a thread starts from exactly the branch the person is on (`base`).
    const base = request.base ?? (request.baseBranch ? await this.namedBase(repoRoot, request.baseBranch, request.baseOfRun) : await resolveBase(repoRoot))
    // THR-10: the branches of the threads it waited for, each checked to be there.
    const after = [...new Set(request.after ?? [])]
    for (const name of after) {
      const found = await git(repoRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}^{commit}`])
      if (!found.ok) throw new Error(`The branch ${name} of a thread it waits for is not in ${repoRoot}`)
    }
    const branch = await this.freeBranch(repoRoot, request.projectId, request)
    mkdirSync(this.base, { recursive: true })
    // One thread it waited for: its branch is the start point. Several: the base, each merged in.
    const startPoint = request.startAt?.commit ?? request.on?.commit ?? (after.length === 1 ? `refs/heads/${after[0]}` : base)
    if (!request.changesFollow) {
      const commit = await git(repoRoot, ['rev-parse', '--verify', '--quiet', `${startPoint}^{commit}`])
      writeFileSync(this.noteOf(worktree), JSON.stringify({ branch, commit: commit.stdout.trim() } satisfies MakingNote))
    }
    const made = someoneWaits()
    try {
      return await this.make({ repoRoot, worktree, branch, base, after, startPoint }, request)
    } catch (error) {
      // What it began it took away again. A folder that stays keeps its note, for the next start of the thread.
      if (!existsSync(worktree)) this.isKnown(worktree)
      throw error
    } finally {
      made()
    }
  }

  private async make({ repoRoot, worktree, branch, base, after, startPoint }: { repoRoot: string; worktree: string; branch: string; base: string; after: string[]; startPoint: string }, request: { projectId: string; threadId: string; folder: string; changesFollow?: boolean; startAt?: StartAt }): Promise<ThreadWorkplace> {
    // --no-track: the thread's branch never pushes to its base by accident.
    const added = await git(repoRoot, [...this.noHooks(), 'worktree', 'add', '--no-track', '-b', branch, worktree, startPoint], { timeoutMs: ADD_TIMEOUT_MS })
    if (!added.ok) throw new Error(gitReason(added.stderr) || 'git worktree add failed')
    if (after.length > 1) {
      const env = await ownGitEnv(process.env)
      for (const name of after) {
        const merged = await git(worktree, [...this.noHooks(), 'merge', '--no-edit', '--no-ff', '-m', `Merge ${name}, which this thread waited for`, `refs/heads/${name}`], { env, timeoutMs: ADD_TIMEOUT_MS })
        if (merged.ok) continue
        const conflicted = (await git(worktree, ['diff', '--name-only', '--diff-filter=U'])).stdout.split('\n').map(f => f.trim()).filter(Boolean)
        await git(worktree, ['merge', '--abort'])
        await git(repoRoot, ['worktree', 'remove', '--force', worktree], { timeoutMs: ADD_TIMEOUT_MS })
        // The branch was made a moment ago and holds nothing of the thread's yet.
        await git(repoRoot, ['branch', '-D', branch])
        throw new Error(conflicted.length
          ? `The branches of the threads it waits for conflict when merged (${name}): ${conflicted.join(', ')}`
          : `Could not merge ${name}: ${gitReason(merged.stderr) || 'git merge failed'}`)
      }
    }
    const locked = await git(repoRoot, ['worktree', 'lock', '--reason', threadLockReason(request.projectId, request.threadId), worktree])
    if (!locked.ok) this.log(`could not lock ${worktree}: ${gitReason(locked.stderr)}`)
    if (request.startAt) {
      const put = await git(worktree, [...this.noHooks(), 'restore', `--source=${request.startAt.tree}`, '--worktree', '--', '.'], { timeoutMs: ADD_TIMEOUT_MS })
      if (!put.ok) {
        await git(repoRoot, ['worktree', 'remove', '--force', '--force', worktree], { timeoutMs: ADD_TIMEOUT_MS })
        await git(repoRoot, ['branch', '-D', branch])
        throw new Error(`The changes that came along could not be put into the folder of the thread: ${gitReason(put.stderr) || 'git restore failed'}`)
      }
    }
    await fillWorktreeSubmodules(worktree)
    await this.bringIgnored(repoRoot, worktree)
    const workDir = this.workDirIn(repoRoot, worktree, request.folder)
    if (!existsSync(workDir)) {
      if (!request.changesFollow && await this.holdsFiles(repoRoot, request.folder)) {
        await git(repoRoot, ['worktree', 'remove', '--force', '--force', worktree], { timeoutMs: ADD_TIMEOUT_MS })
        await git(repoRoot, ['branch', '-D', branch])
        const from = after.length === 1 ? after[0]! : base
        throw new Error(`The folder ${relative(worktree, workDir).split(sep).join('/')} is not in ${from}, which the thread starts from: commit it${from.startsWith('origin/') ? ' and push it' : ''}, then start the thread again`)
      }
      // Git keeps no empty folder: the thread still starts in it
      mkdirSync(workDir, { recursive: true })
    }
    return { kind: 'worktree', repoRoot, worktree, workDir, branch, base, ...(after.length ? { startedFrom: after } : {}) }
  }

  private noteOf(worktree: string): string {
    return join(this.base, `.making-${basename(worktree)}.json`)
  }

  /** The thread's record has this worktree now: from here on nothing takes it away but the thread's own end. */
  isKnown(worktree: string): void {
    rmSync(this.noteOf(worktree), { force: true })
  }

  /**
   * A start of this thread that ended with the app between `git worktree add` and the thread's record: nobody has worked in that
   * folder, half of its files may be missing, and no record says that it is there. It goes, with its branch when that still stands
   * where it was made. Without a note nothing goes.
   */
  private async clearCutOff(repoRoot: string, worktree: string): Promise<void> {
    let note: MakingNote
    try {
      note = JSON.parse(readFileSync(this.noteOf(worktree), 'utf-8')) as MakingNote
    } catch {
      return
    }
    if (existsSync(worktree)) this.log(`${worktree} was not finished when the app stopped: it is made again`)
    const remove = () => git(repoRoot, ['worktree', 'remove', '--force', '--force', worktree], { timeoutMs: ADD_TIMEOUT_MS })
    // Git refuses a folder that it had only begun; without the folder it takes its own entry away
    if (!(await remove()).ok) {
      await removeFolder(worktree)
      await remove()
    }
    const tip = await git(repoRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${note.branch}`])
    if (tip.ok && note.commit && tip.stdout.trim() === note.commit) await git(repoRoot, ['branch', '-D', note.branch])
    this.isKnown(worktree)
  }

  /** Whether `folder` of the repository holds a file git has or could take (ignored ones do not count). */
  private async holdsFiles(repoRoot: string, folder: string): Promise<boolean> {
    const listed = await git(repoRoot, ['ls-files', '--cached', '--others', '--exclude-standard', '--', resolve(folder)])
    return !!listed.stdout.trim()
  }

  /**
   * THR-05: the project's **Base branch**, by name: `origin/<name>` when the remote has it
   * (fetched first, best effort), else the local branch. Throws when the repository has neither.
   * `ofRun`: the branch was chosen for one cloud run (HND-02), not in the project's settings.
   */
  async namedBase(repoRoot: string, name: string, ofRun = false): Promise<string> {
    const change = ofRun ? 'start the run again with another base branch' : 'change it in Workstream settings > Environment > Folders'
    const branch = name.trim().replace(/^origin\//, '')
    const valid = await git(repoRoot, ['check-ref-format', '--branch', branch])
    if (!branch || branch.startsWith('-') || !valid.ok) throw new Error(`The base branch "${name}" is not a branch name: ${change}`)
    const fetched = await git(repoRoot, ['fetch', '--quiet', 'origin', branch], { timeoutMs: FETCH_TIMEOUT_MS })
    const renamed = fetched.ok ? null : await this.renamedDefault(repoRoot, branch)
    if (renamed) return `origin/${renamed}`
    for (const ref of [`origin/${branch}`, branch]) {
      const found = await git(repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
      if (found.ok && found.stdout.trim()) return ref
    }
    throw new Error(`The base branch "${branch}" is not in ${repoRoot}, locally or on origin: ${change}`)
  }

  /** #2305: `branch` could not be fetched. Was it the default branch, and has the server given that another name? */
  private async renamedDefault(dir: string, branch: string): Promise<string | null> {
    return (await defaultBranchOf(dir)) === branch ? followDefaultBranch(dir, branch) : null
  }

  /** THR-05: what the **Base branch** picker offers: the default branch threads start from, and every local and `origin` branch by name. `own`: the branches of threads, which are none. */
  async branchChoices(folder: string, own: ReadonlySet<string> = new Set()): Promise<{ default: string; names: string[] } | null> {
    const repoRoot = await this.repoRootOf(folder)
    if (!repoRoot) return null
    const listed = await git(repoRoot, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes/origin'])
    const names = new Set<string>()
    for (const ref of listed.ok ? listed.stdout.split('\n') : []) {
      const name = ref.trim().replace(/^refs\/heads\//, '').replace(/^refs\/remotes\/origin\//, '')
      if (name && name !== 'HEAD' && !name.startsWith(THREAD_BRANCH_PREFIX) && !own.has(name)) names.add(name)
    }
    const head = await git(repoRoot, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])
    const current = await git(repoRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
    const fallback = ['main', 'master'].find(n => names.has(n))
    const def = (head.ok && head.stdout.trim().replace(/^origin\//, '')) || fallback || (current.ok ? current.stdout.trim() : '') || 'HEAD'
    return { default: def, names: [...names].sort((a, b) => a.localeCompare(b)) }
  }

  /** The folder `folder` (inside `repoRoot`) is in `worktree`. */
  workDirIn(repoRoot: string, worktree: string, folder: string): string {
    let rel = ''
    try {
      rel = relative(realpathSync.native(repoRoot), realpathSync.native(resolve(folder)))
    } catch {
      rel = relative(repoRoot, resolve(folder))
    }
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return worktree
    return join(worktree, rel)
  }

  /** What git ignores in the repository's folder and the new worktree has too. */
  private async bringIgnored(repoRoot: string, worktree: string): Promise<void> {
    await (this.options.withIgnored ? this.linkIgnored(repoRoot, worktree) : this.copyIncluded(repoRoot, worktree))
  }

  /**
   * Everything that git ignores, as further names of the same files: at once and without room on the disk, however much was installed. Nobody else works in the
   * repository's folder. It stays there as well, since a virtual environment of Python knows its own place by its whole path.
   */
  private async linkIgnored(repoRoot: string, worktree: string): Promise<void> {
    const started = Date.now()
    const listed = await git(repoRoot, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'])
    if (!listed.ok) return this.log(`could not read what ${repoRoot} ignores: ${gitReason(listed.stderr)}`)
    const brought: string[] = []
    for (const entry of listed.stdout.split('\0')) {
      const rel = entry.replace(/\/$/, '')
      const [from, to] = [join(repoRoot, rel), join(worktree, rel)]
      // A folder that this branch does not have gets none, one that is a link there leads elsewhere, and a worktree or a repository inside is no package
      if (!rel || existsSync(to) || !isFolderAt(worktree, dirname(rel)) || existsSync(join(from, '.git'))) continue
      // Not by this process: there may be hundreds of thousands of files
      const copied = await new Promise<string | null>(done => execFile('cp', ['-a', '--link', '--', from, to], { timeout: ADD_TIMEOUT_MS }, (error, _stdout, stderr) => done(error ? stderr.trim().split('\n').at(-1) || error.message : null)))
      if (copied === null) brought.push(rel)
      else this.log(`could not bring ${from} along: ${copied}`)
    }
    if (brought.length) this.log(`brought ${brought.length} ignored entr${brought.length === 1 ? 'y' : 'ies'} along into ${worktree} in ${Date.now() - started} ms`)
  }

  /**
   * Copies the ignored files `.worktreeinclude` lists from the repository's folder into the new
   * worktree (`node_modules`, `.env`…). Only files git ignores: a tracked file is already there,
   * and an untracked one that is not ignored is the person's own work in progress.
   */
  async copyIncluded(repoRoot: string, worktree: string): Promise<string[]> {
    const includeFile = join(repoRoot, '.worktreeinclude')
    if (!existsSync(includeFile)) return []
    const listed = await git(repoRoot, ['ls-files', '-z', '--others', '--ignored', '--directory', `--exclude-from=${includeFile}`])
    if (!listed.ok) {
      this.log(`could not read ${includeFile}: ${gitReason(listed.stderr)}`)
      return []
    }
    const candidates = listed.stdout.split('\0').filter(Boolean)
    if (candidates.length === 0) return []
    const ignored = await new Promise<string[]>((done) => {
      const child = execFile(programOnPath('git'), ['-C', repoRoot, 'check-ignore', '-z', '--stdin'], { maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (_error, stdout) => {
        // Exit 1: none ignored.
        done(String(stdout).split('\0').filter(Boolean))
      })
      child.stdin?.end(candidates.join('\0') + '\0')
    })
    const copied: string[] = []
    for (const entry of ignored) {
      const rel = entry.replace(/\/$/, '')
      const from = join(repoRoot, rel)
      const to = join(worktree, rel)
      if (!from.startsWith(repoRoot + sep) || existsSync(to)) continue
      try {
        mkdirSync(dirname(to), { recursive: true })
        cpSync(from, to, { recursive: true, verbatimSymlinks: true, errorOnExist: false, force: false })
        copied.push(rel)
      } catch (error) {
        this.log(`could not copy ${from}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (copied.length) this.log(`copied ${copied.length} .worktreeinclude entr${copied.length === 1 ? 'y' : 'ies'} into ${worktree}`)
    return copied
  }

  /**
   * Runs the project's setup command once in a new worktree, through the shell, stopped after 5
   * minutes. Its output (the tail) is kept for the thread's card, with the names of the workspace's and the project's
   * secrets in place of their values.
   *
   * In the cloud runner a command launcher is set (RUN-16): the command then runs as it says (in
   * bubblewrap and `limit-run`, the worktree writable, with the environment it builds), and a launcher
   * that refuses fails the setup with its reason. The desktop sets none.
   *
   * `signal`: whoever stops the thread ends the command too, which then has failed.
   */
  async runSetup(command: string, cwd: string, setupEnv: Record<string, string>, timeoutMs = THREAD_SETUP_TIMEOUT_MS, signal?: AbortSignal): Promise<ThreadSetup> {
    const { env, mask } = commandSecrets(setupEnv)
    const setup = await this.launchSetup(command, cwd, env, timeoutMs, signal)
    return mask && setup.output ? { ...setup, output: mask(setup.output) } : setup
  }

  private launchSetup(command: string, cwd: string, env: Record<string, string>, timeoutMs: number, signal?: AbortSignal): Promise<ThreadSetup> {
    const launcher = getCommandLauncher()
    if (!launcher) return this.spawnSetup(command, cwd, env, timeoutMs, signal)
    const full: Record<string, string> = {}
    for (const [key, value] of Object.entries({ ...process.env, ...env })) if (typeof value === 'string') full[key] = value
    return launcher({ command, shell: true, cwd, env: full, purpose: 'setup', writable: [cwd] }).then(
      plan => this.spawnSetup(command, cwd, env, timeoutMs, signal, plan),
      (error: unknown) => ({ state: 'failed' as const, output: error instanceof Error ? error.message : String(error), at: new Date().toISOString() }),
    )
  }

  private spawnSetup(command: string, cwd: string, env: Record<string, string>, timeoutMs: number, signal?: AbortSignal, plan?: LaunchPlan): Promise<ThreadSetup> {
    if (signal?.aborted) return Promise.resolve({ state: 'failed', at: new Date().toISOString() })
    return new Promise((done) => {
      let output = ''
      let timedOut = false
      let finished = false
      const finish = (state: ThreadSetup['state']) => {
        if (finished) return
        finished = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', stop)
        done({ state, output: outputTail(output), at: new Date().toISOString() })
      }
      let child: ReturnType<typeof spawn>
      try {
        child = plan
          ? spawn(plan.file, plan.args, { cwd, env: plan.env, windowsHide: true, detached: process.platform !== 'win32' })
          : spawn(command, { cwd, env: { ...process.env, ...env }, shell: true, windowsHide: true, detached: process.platform !== 'win32' })
      } catch (error) {
        output = childStartFailure(error, cwd)
        done({ state: 'failed', output, at: new Date().toISOString() })
        return
      }
      const add = (text: string) => {
        output += text
        if (output.length > 4 * 16_000) output = output.slice(-2 * 16_000)
      }
      child.stdout?.setEncoding('utf8').on('data', add)
      child.stderr?.setEncoding('utf8').on('data', add)
      const kill = (how: 'SIGTERM' | 'SIGKILL' = 'SIGTERM') => {
        try {
          if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, how)
          // On Windows killing cmd.exe leaves what it started running: end the whole tree
          else if (process.platform === 'win32' && child.pid) {
            execFile(programOnPath('taskkill'), ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, (error) => { if (error) child.kill('SIGTERM') })
          } else child.kill('SIGTERM')
        } catch { /* already gone */ }
      }
      const end = (state: ThreadSetup['state']) => {
        kill()
        setTimeout(() => {
          if (finished) return
          kill('SIGKILL')
          finish(state)
        }, SETUP_KILL_GRACE_MS).unref?.()
      }
      const timer = setTimeout(() => {
        timedOut = true
        end('timed_out')
      }, timeoutMs)
      const stop = () => end('failed')
      signal?.addEventListener('abort', stop, { once: true })
      child.on('error', (error) => {
        add(`${childStartFailure(error, cwd)}\n`)
        finish('failed')
      })
      child.on('close', (code) => {
        if (timedOut) return finish('timed_out')
        finish(code === 0 ? 'done' : 'failed')
      })
    })
  }

  // ─── The commit trailer ───────────────────────────────────────────────────

  /** One thread's hook folder: `~/.nexgile-opencode/thread-hooks/<thread8>/`. */
  hooksDir(threadId: string): string {
    return join(this.hooksBase, threadIdKey(threadId))
  }

  /**
   * Writes the thread's hook folder (each hook runs the repository's own hook of its name first,
   * found as git finds it without the thread's setting, so the repository's hooks still run and
   * can still refuse the commit; `prepare-commit-msg` and `commit-msg` then add the trailer) and
   * returns the environment that points git at it, for every command the thread runs.
   *
   * `secretNames`: the variables of its commands that hold secrets. `prepare-commit-msg`, which `--no-verify`
   * does not skip, refuses a commit that puts the value of one into a file (`secretCheckLines`).
   */
  commandEnv(projectId: string, threadId: string, env: NodeJS.ProcessEnv = process.env, secretNames: readonly string[] = []): Record<string, string> {
    const dir = this.hooksDir(threadId)
    const existing = Number.parseInt(env.GIT_CONFIG_COUNT ?? '', 10)
    const index = Number.isFinite(existing) && existing > 0 ? existing : 0
    // The co-author line too: an agent that forgot it would amend its commit, which waits on the person
    const trailers = [...(getCoAuthorPreference() ? [CO_AUTHOR_TRAILER] : []), threadTrailer(projectId, threadId)]
    writeHooks(dir, `Nexgile thread ${threadId}`, index, name => [
      ...(name === 'prepare-commit-msg' ? [...secretCheckLines(secretNames), ...largeFileLines(), ...personGitHookLines()] : []),
      `git interpret-trailers --in-place --if-exists addIfDifferent ${trailers.map(trailer => `--trailer '${trailer}'`).join(' ')} "$1" || exit $?`,
    ])
    return {
      GIT_CONFIG_COUNT: String(index + 1),
      [`GIT_CONFIG_KEY_${index}`]: 'core.hooksPath',
      [`GIT_CONFIG_VALUE_${index}`]: dir,
    }
  }

  // ─── Removal and Reopen ───────────────────────────────────────────────────

  private async mergeInProgress(worktree: string): Promise<boolean> {
    return (await git(worktree, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'])).ok
  }

  /**
   * DOR-9: a thread whose commits go onto the branch it started from: that branch, and where it stood. Undefined when it is not there at
   * the host, or is the repository's default branch, which no thread pushes to: its work then goes into a pull request of its own.
   */
  async landing({ repoRoot, worktree, base }: { repoRoot: string; worktree: string; base: string }, branch: string): Promise<ThreadRecord['landsOn']> {
    const usual = await resolveBase(repoRoot).catch(() => base)
    if (base !== `origin/${branch}` || usual.replace(/^origin\//, '') === branch) return undefined
    return { branch, from: (await gitText(worktree, ['rev-parse', 'HEAD'])).trim() }
  }

  /**
   * DOR-9: the newest commit of a thread, by its trailer, that the branch it puts its commits onto has at the host; undefined when there
   * is none. The host is asked, so that a push which it refused does not count.
   */
  async landedCommit(folder: string, { branch, from }: NonNullable<ThreadRecord['landsOn']>, trailer: string): Promise<string | undefined> {
    const ref = `refs/remotes/origin/${branch}`
    const fetched = await git(folder, ['fetch', '--quiet', 'origin', `+refs/heads/${branch}:${ref}`], { timeoutMs: FETCH_TIMEOUT_MS })
    if (!fetched.ok) {
      // Somebody deleted the branch: nothing of the thread is on it
      if (/find remote ref/i.test(fetched.stderr)) return undefined
      throw new Error(gitReason(fetched.stderr) || `Could not read ${branch} from the host`)
    }
    const found = await git(folder, ['log', '-1', '--format=%H', '--fixed-strings', `--grep=${trailer}`, from ? `${from}..${ref}` : ref, '--'])
    return found.ok ? found.stdout.trim() || undefined : undefined
  }

  /**
   * The commits at the worktree's HEAD that no remote-tracking branch has, nor the local base
   * branch: "nothing unpushed". A branch pushed for its pull request counts as pushed.
   */
  async unpushedCommits(worktree: string, base?: string): Promise<number> {
    const localBase = base && !base.includes('/') ? await git(worktree, ['rev-parse', '--verify', '--quiet', `refs/heads/${base}^{commit}`]) : null
    const run = await git(worktree, ['rev-list', '--count', 'HEAD', '--not', '--remotes', ...(localBase?.ok ? [localBase.stdout.trim()] : []), '--'])
    if (!run.ok) throw new Error(gitReason(run.stderr))
    return Number(run.stdout.trim()) || 0
  }

  /** The bytes of the worktree's untracked (not ignored) files. */
  private untrackedBytes(worktree: string, listed: string): number {
    let bytes = 0
    for (const rel of listed.split('\0').filter(Boolean)) {
      try {
        const stat = lstatSync(join(worktree, rel))
        if (stat.isFile()) bytes += stat.size
      } catch { /* gone meanwhile */ }
    }
    return bytes
  }

  /**
   * Saves the worktree's uncommitted state (tracked changes and new files, not what git ignores)
   * as a commit on top of HEAD, through an index of its own so the worktree's index is untouched.
   * Undefined when nothing differs from HEAD.
   */
  async snapshot(worktree: string, threadId: string): Promise<string | undefined> {
    const tree = await stateTreeOf(worktree, { scratch: this.base, name: `snapshot-${threadIdKey(threadId)}`, noHooks: this.noHooks(), timeoutMs: ADD_TIMEOUT_MS })
    const headTree = await gitText(worktree, ['rev-parse', 'HEAD^{tree}'])
    if (tree === headTree) return undefined
    const commit = await gitText(worktree, [
      '-c', 'user.name=Nexgile', '-c', 'user.email=threads@nexgile.invalid',
      'commit-tree', tree, '-p', 'HEAD', '-m', `nexgile: thread ${threadId}'s worktree, saved before removal`,
    ])
    const ref = threadSnapshotRef(threadId)
    await gitText(worktree, ['update-ref', '-m', "nexgile: a thread's worktree was removed", ref, commit])
    return ref
  }

  /**
   * Removes a thread's worktree, keeping it when it must stay. `why`: `resolved` (the person or
   * the coordinator resolved it) applies every rule; `cap` (Max Worktrees or a full disk needs the
   * room) skips the unpushed-commits rule, since the branch keeps them.
   */
  async remove(request: WorktreeRemoval): Promise<ThreadWorktreeRemoval> {
    const removal = await this.takeAway(request)
    // The index of a folder that is gone takes memory, and its copy a tenth of the folder's room
    if (removal.outcome === 'removed' && request.thread.worktree) void tidyCodebaseIndexes().catch(() => undefined)
    return removal
  }

  private async takeAway({ projectId, thread, why, repoRoot: knownRoot }: WorktreeRemoval): Promise<ThreadWorktreeRemoval> {
    const worktree = thread.worktree
    if (!worktree) return { outcome: 'removed' }
    if (thread.running) return { outcome: 'kept', kept: { reason: 'working' } }
    if (thread.pinned) return { outcome: 'kept', kept: { reason: 'pinned' } }
    const failed = (detail: string): ThreadWorktreeRemoval => ({ outcome: 'kept', kept: { reason: 'failed', detail } })
    const lock = threadLockReason(projectId, thread.id)

    if (!existsSync(worktree)) {
      // Deleted by hand: git forgets this one worktree, and no other (never `git worktree prune`).
      const repoRoot = knownRoot ?? null
      if (repoRoot) {
        const entry = (await this.threadWorktreesOf(repoRoot).catch(() => [])).find(e => e.locked === lock)
        if (entry) {
          await git(repoRoot, ['worktree', 'unlock', entry.path])
          await git(repoRoot, ['worktree', 'remove', '--force', entry.path])
        }
      }
      return { outcome: 'removed' }
    }
    const repoRoot = await this.mainRepoOf(worktree)
    if (!repoRoot) return failed(`${worktree} is not a git worktree`)
    let entry: WorktreeEntry | undefined
    try {
      entry = (await this.threadWorktreesOf(repoRoot)).find(e => samePath(e.path, worktree))
    } catch (error) {
      return failed(error instanceof Error ? error.message : String(error))
    }
    if (!entry || entry.locked !== lock) return failed(`${worktree} is not this thread's worktree`)

    if (why === 'delete') {
      await git(repoRoot, ['worktree', 'unlock', worktree])
      const removed = await git(repoRoot, ['worktree', 'remove', '--force', '--force', worktree], { timeoutMs: ADD_TIMEOUT_MS })
      if (!removed.ok) {
        await git(repoRoot, ['worktree', 'lock', '--reason', lock, worktree])
        return failed(gitReason(removed.stderr))
      }
      this.log(`removed ${worktree} with its project`)
      return { outcome: 'removed' }
    }
    try {
      if (await this.mergeInProgress(worktree)) return { outcome: 'kept', kept: { reason: 'merging' } }
      if (why !== 'cap') {
        const unpushed = await this.unpushedCommits(worktree, thread.base)
        if (unpushed > 0) return { outcome: 'kept', kept: { reason: 'unpushed', unpushed } }
      }
      // The snapshot below holds this repository's files only: what was done inside a submodule would be lost
      const inside = await submoduleWork(worktree, thread.base)
      if (inside) return failed(inside.what === 'changes' ? `The submodule ${inside.path} has changes that are not committed` : `The submodule ${inside.path} has commits that are not pushed`)
      const untracked = await gitText(worktree, ['ls-files', '-z', '--others', '--exclude-standard'])
      if (this.untrackedBytes(worktree, untracked) > MAX_SNAPSHOT_UNTRACKED_BYTES) return { outcome: 'kept', kept: { reason: 'too_large' } }
    } catch (error) {
      return failed(error instanceof Error ? error.message : String(error))
    }

    let snapshotRef: string | undefined
    try {
      await putPointersBack(worktree)
      snapshotRef = await this.snapshot(worktree, thread.id)
    } catch (error) {
      return failed(error instanceof Error ? error.message : String(error))
    }
    await git(repoRoot, ['worktree', 'unlock', worktree])
    const removed = await git(repoRoot, ['worktree', 'remove', '--force', worktree], { timeoutMs: ADD_TIMEOUT_MS })
    if (!removed.ok) {
      await git(repoRoot, ['worktree', 'lock', '--reason', lock, worktree])
      return failed(gitReason(removed.stderr))
    }
    this.log(`removed ${worktree}${snapshotRef ? `, its changes saved in ${snapshotRef}` : ''}`)
    return { outcome: 'removed', ...(snapshotRef ? { snapshotRef } : {}) }
  }

  /** The main checkout of the repository a worktree belongs to. */
  private async mainRepoOf(worktree: string): Promise<string | null> {
    const common = await git(worktree, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    if (!common.ok) return null
    const dir = common.stdout.trim()
    return basename(dir) === '.git' ? dirname(dir) : dir
  }

  /**
   * **Reopen**: brings a removed worktree back on the thread's branch, with the changes its
   * snapshot saved (then drops the snapshot), and copies the `.worktreeinclude` files again.
   */
  async reopen(request: { projectId: string; thread: Pick<ThreadRecord, 'id' | 'worktree' | 'branch' | 'snapshotRef' | 'folder'> }): Promise<{ worktree: string }> {
    const { worktree, branch } = request.thread
    if (!worktree || !branch) throw new Error('This thread has no worktree to bring back')
    // Two people press Reopen at the same moment, or one writes to it: its folder stands there before its files do, so the second one waits for the first
    const under = this.comingBack.get(worktree)
    if (under) return under
    if (existsSync(worktree)) return { worktree }
    const back = this.bringBack(request, worktree, branch)
    this.comingBack.set(worktree, back)
    try {
      return await back
    } finally {
      this.comingBack.delete(worktree)
    }
  }

  /** Worktrees on their way back, by folder. */
  private readonly comingBack = new Map<string, Promise<{ worktree: string }>>()

  private async bringBack(request: { projectId: string; thread: Pick<ThreadRecord, 'id' | 'snapshotRef' | 'folder'> }, worktree: string, branch: string): Promise<{ worktree: string }> {
    const { projectId, thread } = request
    const repoRoot = await this.repoRootOf(thread.folder)
    if (!repoRoot) throw new Error(`${thread.folder} is not a git repository`)
    mkdirSync(this.base, { recursive: true })
    const added = await git(repoRoot, [...this.noHooks(), 'worktree', 'add', worktree, branch], { timeoutMs: ADD_TIMEOUT_MS })
    if (!added.ok) throw new Error(gitReason(added.stderr) || 'git worktree add failed')
    await git(repoRoot, ['worktree', 'lock', '--reason', threadLockReason(projectId, thread.id), worktree])
    if (thread.snapshotRef) {
      const has = await git(repoRoot, ['rev-parse', '--verify', '--quiet', `${thread.snapshotRef}^{commit}`])
      if (has.ok) {
        // No overlay: files the snapshot lacks go, its new files come back untracked; the index stays at HEAD.
        const restored = await git(worktree, [...this.noHooks(), 'restore', `--source=${thread.snapshotRef}`, '--worktree', '--', '.'], { timeoutMs: ADD_TIMEOUT_MS })
        if (!restored.ok) throw new Error(gitReason(restored.stderr))
        await git(repoRoot, ['update-ref', '-d', thread.snapshotRef])
      }
    }
    await fillWorktreeSubmodules(worktree)
    await this.bringIgnored(repoRoot, worktree)
    // An empty folder it works in is in no commit
    mkdirSync(this.workDirIn(repoRoot, worktree, thread.folder), { recursive: true })
    this.log(`brought back ${worktree}`)
    return { worktree }
  }

  /**
   * **Update from base**: fetches the thread's base and merges it into the thread's branch in its
   * worktree. A pushed branch is never rebased. Refused while tracked files have uncommitted
   * changes or a merge is in progress. A conflict stays in the worktree.
   */
  async updateFromBase(thread: Pick<ThreadRecord, 'worktree' | 'base'>, env: Record<string, string> = {}): Promise<UpdateFromBaseResult> {
    const worktree = thread.worktree
    if (!worktree || !existsSync(worktree) || !thread.base) return { outcome: 'failed', detail: 'This thread has no worktree' }
    if (await this.mergeInProgress(worktree)) return { outcome: 'refused', detail: 'merging' }
    await putPointersBack(worktree)
    const status = await git(worktree, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=no'])
    if (!status.ok) return { outcome: 'failed', detail: gitReason(status.stderr) }
    if (status.stdout.trim()) return { outcome: 'refused', detail: 'dirty' }
    let base = thread.base
    const slash = base.indexOf('/')
    if (slash > 0) {
      const remote = base.slice(0, slash)
      const branch = base.slice(slash + 1)
      const remotes = (await git(worktree, ['remote'])).stdout.split('\n').map(s => s.trim())
      const fetched = !remotes.includes(remote) || (await git(worktree, ['fetch', '--quiet', remote, branch], { timeoutMs: FETCH_TIMEOUT_MS })).ok
      const renamed = fetched || remote !== 'origin' ? null : await this.renamedDefault(worktree, branch)
      if (renamed) base = `origin/${renamed}`
    }
    const contained = await git(worktree, ['merge-base', '--is-ancestor', base, 'HEAD'])
    if (contained.ok) return { outcome: 'up_to_date' }
    const before = (await git(worktree, ['rev-parse', 'HEAD'])).stdout.trim()
    const merged = await gitWithHooks(worktree, ['merge', '--no-edit', '--no-ff', base], { env: { ...env, ...await ownGitEnv({ ...process.env, ...env }) }, timeoutMs: ADD_TIMEOUT_MS })
    if (merged.ok) {
      await fillWorktreeSubmodules(worktree, before)
      return { outcome: 'merged' }
    }
    const files = (await git(worktree, ['diff', '--name-only', '--diff-filter=U'])).stdout.trim().split('\n').filter(Boolean)
    if (files.length > 0) return { outcome: 'conflict', detail: files.join(', ') }
    // #2305: the files fit together, and then a check of the repository said no, or the commit could not be made. What Git laid out by then
    // goes back: it would look like work of the thread that is not committed, and keep the next Update from base away
    await git(worktree, [...this.noHooks(), 'reset', '--quiet', '--merge', before], { timeoutMs: ADD_TIMEOUT_MS })
    const check = hookProblem(merged)
    return check ? { outcome: 'failed', detail: check } : { outcome: 'failed', detail: gitReason(merged.stderr) || gitReason(merged.stdout) }
  }

  /**
   * Max Worktrees: when the repository already has as many thread worktrees as allowed, removes
   * those of `candidates` that may go (resolved threads first, then the longest idle; never a
   * working or pinned one) until one more fits. Returns the threads whose worktree went, and
   * whether there is room now. Nothing is removed when even all that may go would not make room.
   * `giveBack` removes one; the runner's own looks first whether somebody has begun to work in it.
   */
  async makeRoom<T extends Pick<ThreadRecord, 'id' | 'worktree' | 'base' | 'running' | 'resolvedAt' | 'lastActivityAt' | 'createdAt'> & { pinned?: boolean }>(
    repoRoot: string,
    projectId: string,
    candidates: readonly T[],
    giveBack: (thread: T) => Promise<ThreadWorktreeRemoval> = thread => this.remove({ projectId, thread, why: 'cap' }),
  ): Promise<{ room: boolean; removed: Array<{ thread: T; snapshotRef?: string }> }> {
    const entries = await this.threadWorktreesOf(repoRoot)
    const over = entries.length - this.maxPerRepo + 1
    if (over <= 0) return { room: true, removed: [] }
    const onDisk = candidates.filter(th => th.worktree && !th.running && !th.pinned && entries.some(e => samePath(e.path, th.worktree!)))
    const order = [...onDisk].sort(firstToGo)
    if (order.length < over) return { room: false, removed: [] }
    const removed: Array<{ thread: T; snapshotRef?: string }> = []
    for (const thread of order) {
      if (removed.length >= over) break
      const result = await giveBack(thread)
      if (result.outcome === 'removed') removed.push({ thread, ...(result.snapshotRef ? { snapshotRef: result.snapshotRef } : {}) })
    }
    return { room: removed.length >= over, removed }
  }
}
