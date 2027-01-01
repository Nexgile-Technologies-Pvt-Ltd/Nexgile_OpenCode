/**
 * Reviewing a thread's changes, Apply to my folder and Move to a thread (THR-11, issue #152): the
 * git side. Names and wording are in `@nexgile/shared/threads/review`.
 *
 * Review only reads: a place's state "now" is written as a tree through an index of its own
 * (`GIT_INDEX_FILE`), so neither the worktree, its index nor its branch changes, and no program
 * of the repository runs (no hooks, no filters beyond git's own reading of the files).
 *
 * - **All changes** of a thread with a worktree: from where its branch left its base
 *   (`merge-base HEAD <base>`) to its state now, committed or not, new files included.
 * - **All changes** of a thread in the person's folder: from `HEAD` to the folder now.
 * - **Last turn**: from the commit kept under `refs/nexgile/turns/<thread8>` when the turn started.
 * - **Compared with** a branch: from where the thread's work and that branch last met.
 */

import { existsSync, mkdirSync, lstatSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from '@nexgile/shared/utils/guarded-fs'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { realpathSync } from '@nexgile/shared/utils/guarded-fs'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { threadIdKey } from '@nexgile/shared/threads/worktrees'
import type { ThreadRecord, ThreadTurnStart } from '@nexgile/shared/threads/types'
import {
  MAX_TURN_UNTRACKED_BYTES,
  REVIEW_MAX_FILE_BYTES,
  REVIEW_MAX_FILES,
  threadAppliedRef,
  threadMoveRef,
  threadTurnRef,
  type ApplyResult,
  type ThreadChangedFile,
  type ThreadChangedFileStatus,
  type ThreadChanges,
  type ThreadChangesShow,
} from '@nexgile/shared/threads/review'
import { REWIND_MAX_UNTRACKED_BYTES, RewindRefusal, threadPointRef, threadPointRefs, threadRewindRef } from '@nexgile/shared/threads/rewind'
import { gitReason } from '../services/coding-repos/worktree'
import { ChangesDoNotFit, treeOfSent, type SentChanges } from './sent-changes'
import { git, gitText, gitToFile } from './worktrees'

const BIG_TIMEOUT_MS = 5 * 60_000

/** A path as two of them compare: resolved through links where it exists, case-folded on Windows. */
function normPath(p: string): string {
  let out = resolve(p)
  try { out = realpathSync.native(out) } catch { /* gone */ }
  return process.platform === 'win32' ? out.toLowerCase() : out
}

/** Reads objects (`<rev>:<path>`) in one `git cat-file --batch`: their bytes, or null when missing. */
function isFolder(path: string): boolean {
  try { return lstatSync(path).isDirectory() } catch { return false }
}

/** Removes `folder` and the folders around it while they are empty, up to `top`; one that is or holds a folder of `keep` stays. */
function removeEmptyFolders(folder: string, top: string, keep: readonly string[]): void {
  for (let at = folder; at !== top && at.startsWith(top + sep); at = dirname(at)) {
    const here = normPath(at)
    if (keep.some(k => { const kept = normPath(k); return kept === here || kept.startsWith(here + sep) })) return
    try { rmdirSync(at) } catch { return } // not empty, or in use
  }
}

function catFileBatch(dir: string, specs: readonly string[]): Promise<Array<Buffer | null>> {
  if (specs.length === 0) return Promise.resolve([])
  return new Promise((done, fail) => {
    const child = execFile(programOnPath('git'), ['-C', dir, 'cat-file', '--batch'], { encoding: 'buffer', maxBuffer: 512 * 1024 * 1024, windowsHide: true, timeout: BIG_TIMEOUT_MS }, (error, stdout) => {
      if (error) return fail(error)
      const out: Array<Buffer | null> = []
      let at = 0
      const buf = stdout as unknown as Buffer
      for (let i = 0; i < specs.length; i++) {
        const nl = buf.indexOf(0x0a, at)
        if (nl < 0) { out.push(null); continue }
        const header = buf.subarray(at, nl).toString('utf8')
        at = nl + 1
        const match = /^[0-9a-f]+ (\w+) (\d+)$/.exec(header)
        if (!match) { out.push(null); continue }
        const size = Number(match[2])
        out.push(match[1] === 'blob' ? buf.subarray(at, at + size) : null)
        at += size + 1
      }
      done(out)
    })
    child.stdin?.end(specs.map(s => `${s}\n`).join(''))
  })
}

/** Whether bytes read as text (no NUL in the first 8 KB). */
function isText(bytes: Buffer): boolean {
  return !bytes.subarray(0, 8192).includes(0)
}

export interface ChangedPath {
  path: string
  status: ThreadChangedFileStatus
}

/** A file of a tree: its mode and its object. */
/** A worktree and the checkpoint it would go back to (`rewindWorktree`). */
interface RewindWorktreeInput {
  top: string
  threadId: string
  point: string
  branch?: string
  published?: boolean
  /** DOR-9: the branch of an open pull request that its commits go onto. */
  landsOn?: string
}

interface TreeEntry {
  mode: string
  id: string
}

export class ThreadReviewGit {
  private readonly scratch: string
  private readonly noHooksDir: string

  constructor(options: { scratch?: string; hooksBase?: string } = {}) {
    this.scratch = options.scratch ?? join(CONFIG_DIR, 'worktrees')
    this.noHooksDir = join(options.hooksBase ?? join(CONFIG_DIR, 'thread-hooks'), '.none')
  }

  private noHooks(): string[] {
    mkdirSync(this.noHooksDir, { recursive: true })
    return ['-c', `core.hooksPath=${this.noHooksDir}`]
  }

  /** The top of the repository `dir` is in, or null. */
  async topOf(dir: string): Promise<string | null> {
    if (!existsSync(dir)) return null
    const run = await git(dir, ['rev-parse', '--show-toplevel'])
    return run.ok && run.stdout.trim() ? resolve(run.stdout.trim()) : null
  }

  /**
   * The tree of the checkout at `top` as it stands now, tracked changes and new files (not what
   * git ignores), written through an index of its own so nothing of the checkout changes.
   */
  async stateTree(top: string, key: string): Promise<string> {
    mkdirSync(this.scratch, { recursive: true })
    // A name of its own for each read. With a shared one, the read that ends first removes the file, and git writes an empty tree
    // for the other: every file of the repository as deleted, in Review changes and in what Apply to my folder brings over
    const indexFile = join(this.scratch, `.review-${key}-${randomUUID()}.index`)
    const env = { GIT_INDEX_FILE: indexFile }
    try {
      await gitText(top, ['read-tree', 'HEAD'], { env })
      await gitText(top, [...this.noHooks(), 'add', '-A', '--', '.'], { env, timeoutMs: BIG_TIMEOUT_MS })
      return await gitText(top, ['write-tree'], { env })
    } finally {
      rmSync(indexFile, { force: true })
    }
  }

  /** The bytes of the checkout's untracked (not ignored) files. */
  async untrackedBytes(top: string): Promise<number> {
    const listed = await gitText(top, ['ls-files', '-z', '--others', '--exclude-standard'])
    let bytes = 0
    for (const rel of listed.split('\0').filter(Boolean)) {
      try {
        const stat = lstatSync(join(top, rel))
        if (stat.isFile()) bytes += stat.size
      } catch { /* gone meanwhile */ }
    }
    return bytes
  }

  /**
   * Where a thread's turn starts: the checkout at `top` as it stands, kept as a commit under
   * `refs/nexgile/turns/<thread8>` (replaced at each turn). None when its new files weigh more
   * than 100 MB.
   */
  async turnSnapshot(top: string, threadId: string): Promise<ThreadTurnStart> {
    const at = new Date().toISOString()
    if (await this.untrackedBytes(top) > MAX_TURN_UNTRACKED_BYTES) {
      await git(top, ['update-ref', '-d', threadTurnRef(threadId)])
      return { at, tooLarge: true }
    }
    const tree = await this.stateTree(top, `turn-${threadIdKey(threadId)}`)
    const commit = await gitText(top, [
      '-c', 'user.name=Nexgile', '-c', 'user.email=threads@nexgile.invalid',
      'commit-tree', tree, '-p', 'HEAD', '-m', `nexgile: where thread ${threadId}'s turn started`,
    ])
    await gitText(top, ['update-ref', '-m', "nexgile: a thread's turn started", threadTurnRef(threadId), commit])
    return { at, commit, dir: top }
  }

  /** Deletes a thread's turn snapshot (it was resolved). */
  async dropTurnSnapshot(top: string, threadId: string): Promise<void> {
    await git(top, ['update-ref', '-d', threadTurnRef(threadId)])
  }

  /** The files that differ between two trees (or commits), with their line counts. */
  async changedFiles(top: string, from: string, to: string): Promise<Array<ChangedPath & { added: number; removed: number; binary: boolean }>> {
    const status = await gitText(top, ['diff', '--no-renames', '--no-ext-diff', '--name-status', '-z', from, to, '--'])
    const parts = status.split('\0')
    const files: Array<ChangedPath & { added: number; removed: number; binary: boolean }> = []
    const byPath = new Map<string, (typeof files)[number]>()
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const code = parts[i]!.trim()
      const path = parts[i + 1]!
      if (!code || !path) continue
      const status: ThreadChangedFileStatus = code.startsWith('A') ? 'added' : code.startsWith('D') ? 'deleted' : 'modified'
      const entry = { path, status, added: 0, removed: 0, binary: false }
      files.push(entry)
      byPath.set(path, entry)
    }
    const numstat = await gitText(top, ['diff', '--no-renames', '--no-ext-diff', '--numstat', '-z', from, to, '--'])
    for (const record of numstat.split('\0')) {
      const [added, removed, ...rest] = record.split('\t')
      const path = rest.join('\t').replace(/^\n/, '')
      const entry = byPath.get(path)
      if (!entry) continue
      if (added === '-') entry.binary = true
      entry.added = Number(added) || 0
      entry.removed = Number(removed) || 0
    }
    return files
  }

  /**
   * The branches **Compared with** offers for a thread's worktree, after its base: the
   * repository's local and remote-tracking branches, less the base's own local branch, the
   * thread's own branch (and its copies on the remotes) and symbolic refs such as `origin/HEAD`.
   */
  async compareBranches(worktree: string, thread: Pick<ThreadRecord, 'base' | 'branch'>): Promise<string[]> {
    const listed = await gitText(worktree, ['for-each-ref', '--format=%(refname)%00%(symref)', 'refs/heads', 'refs/remotes'])
    const base = thread.base ?? ''
    const baseLocal = base.includes('/') ? base.slice(base.indexOf('/') + 1) : base
    const own = thread.branch ?? ''
    const out: string[] = []
    for (const line of listed.split('\n')) {
      const [ref, symref] = line.split('\0')
      if (!ref || symref) continue
      let name: string
      if (ref.startsWith('refs/heads/')) {
        name = ref.slice('refs/heads/'.length)
        if (name === own || name === baseLocal) continue
      } else {
        name = ref.slice('refs/remotes/'.length)
        if (name.endsWith('/HEAD')) continue
        const local = name.slice(name.indexOf('/') + 1)
        if (local === own) continue
      }
      if (name === base) continue
      out.push(name)
    }
    return [...new Set(out)].sort((a, b) => a.localeCompare(b))
  }

  /** What Review changes lists for a thread. `folder`: the project folder it works in (no worktree). */
  async changes(input: { thread: ThreadRecord; folder: string; show: ThreadChangesShow; compareWith?: string }): Promise<ThreadChanges> {
    const { thread, show } = input
    const readAt = new Date().toISOString()
    // MCH-2: the work of a thread on a machine of its own, as it was handed over to the project's repository
    const handed = thread.machine?.handedOver
    const ownWorktree = !!handed || (!!thread.worktree && !thread.worktreeRemovedAt && existsSync(thread.worktree))
    const kind: ThreadChanges['kind'] = ownWorktree ? 'worktree' : 'folder'
    const top = ownWorktree && !handed ? await this.topOf(thread.worktree!) : await this.topOf(input.folder)
    const head = handed?.commit ?? 'HEAD'
    const turn = thread.turnStart
    const lastTurn = turn?.commit
      ? { lastTurnAt: turn.at }
      : { lastTurnUnavailable: (turn?.tooLarge ? 'too_large' : 'no_turn') as 'too_large' | 'no_turn' }
    const empty: ThreadChanges = { kind, show, files: [], more: false, readAt, ...lastTurn, ...(ownWorktree ? { base: thread.base } : {}) }
    if (!top) return empty

    let from: string
    const result: ThreadChanges = { ...empty }
    if (show === 'last_turn') {
      if (!turn?.commit) return { ...empty, show: 'last_turn' }
      const has = await git(top, ['rev-parse', '--verify', '--quiet', `${turn.commit}^{commit}`])
      if (!has.ok) return { ...empty, lastTurnAt: undefined, lastTurnUnavailable: 'no_turn' }
      from = turn.commit
    } else if (ownWorktree && thread.base) {
      result.branches = await this.compareBranches(top, thread).catch(() => [])
      let target = thread.base
      const wanted = input.compareWith?.trim()
      if (wanted && wanted !== thread.base) {
        if (result.branches.includes(wanted)) {
          target = wanted
        } else {
          const exists = await git(top, ['rev-parse', '--verify', '--quiet', `${wanted}^{commit}`])
          if (exists.ok) throw new Error(`${wanted} is not a branch this thread can be compared with`)
          result.missingBranch = wanted
        }
      }
      result.comparedWith = target
      // DOR-9: a branch that its commits go onto holds them once they are pushed: what counts is where it stood before
      const left = target === thread.base ? handed ? handed.base : thread.landsOn?.from : undefined
      const met = left ? undefined : await git(top, ['merge-base', head, target])
      if (met && (!met.ok || !met.stdout.trim())) return { ...result, noCommonHistory: true }
      from = left ?? met!.stdout.trim()
    } else {
      from = head
    }

    const now = handed ? await gitText(top, ['rev-parse', `${handed.changes ?? handed.commit}^{tree}`]) : await this.stateTree(top, `review-${threadIdKey(thread.id)}`)
    const changed = await this.changedFiles(top, from, now)
    result.more = changed.length > REVIEW_MAX_FILES
    const listed = changed.slice(0, REVIEW_MAX_FILES)
    // Sizes first, so a large file is listed without its text.
    const specs: string[] = []
    for (const f of listed) {
      if (f.binary) continue
      if (f.status !== 'added') specs.push(`${from}:${f.path}`)
      if (f.status !== 'deleted') specs.push(`${now}:${f.path}`)
    }
    const sizes = await this.objectSizes(top, specs)
    const wantText = specs.filter((s, i) => (sizes[i] ?? Infinity) <= REVIEW_MAX_FILE_BYTES)
    const blobs = await catFileBatch(top, wantText)
    const text = new Map<string, Buffer | null>(wantText.map((s, i) => [s, blobs[i] ?? null]))
    const tooBig = new Set(specs.filter((s, i) => (sizes[i] ?? Infinity) > REVIEW_MAX_FILE_BYTES))
    result.files = listed.map((f): ThreadChangedFile => {
      const base: ThreadChangedFile = { path: f.path, status: f.status, added: f.added, removed: f.removed }
      if (f.binary) return { ...base, binary: true }
      const beforeSpec = `${from}:${f.path}`
      const afterSpec = `${now}:${f.path}`
      if ((f.status !== 'added' && tooBig.has(beforeSpec)) || (f.status !== 'deleted' && tooBig.has(afterSpec))) return { ...base, tooLarge: true }
      const before = f.status === 'added' ? null : text.get(beforeSpec) ?? null
      const after = f.status === 'deleted' ? null : text.get(afterSpec) ?? null
      if ((before && !isText(before)) || (after && !isText(after))) return { ...base, binary: true }
      return { ...base, before: before ? before.toString('utf8') : null, after: after ? after.toString('utf8') : null }
    })
    return result
  }

  /**
   * DOR-2: which files a thread changed since its branch left its base, without their text. Only its own work counts: null for a thread
   * that never had a worktree, and `gone` when its branch is no longer there.
   */
  async changedSinceBase(thread: ThreadRecord, folder: string): Promise<{ files: Awaited<ReturnType<ThreadReviewGit['changedFiles']>>; base: string } | 'gone' | null> {
    const span = await this.sinceBase(thread, folder)
    return span === null || span === 'gone' ? span : { files: await this.changedFiles(span.top, span.from, span.now), base: span.base }
  }

  /**
   * CLI-2: the same as patches that Git applies, one after the other: `sent` holds what the thread's person sent along with its start, and
   * `patch` what it changed since. Where they do not come apart any more (its branch took over the base, and that changed the same lines),
   * `patch` holds both. `too_large`: the two are more than `max` bytes.
   */
  async patchSinceBase(thread: ThreadRecord, folder: string, max: number): Promise<{ base: string; baseCommit: string; sent?: Buffer; patch: Buffer } | 'too_large' | 'gone' | null> {
    const span = await this.sinceBase(thread, folder)
    if (span === null || span === 'gone') return span
    const { top, from, now, base } = span
    const baseCommit = await gitText(top, ['rev-parse', `${from}^{commit}`])
    const began = thread.outside?.changes && await this.beganWith(top, baseCommit, thread.outside.changes)
    const sent = began && await this.patchOf(top, baseCommit, began, max)
    if (sent === null) return 'too_large'
    const patch = await this.patchOf(top, began ?? baseCommit, now, max - (sent?.length ?? 0))
    return patch === null ? 'too_large' : { base, baseCommit, ...(sent ? { sent } : {}), patch }
  }

  /** The tree of `commit` with the changes that came along with the start of the thread, or undefined when they do not go together by themselves. */
  private async beganWith(top: string, commit: string, changes: SentChanges): Promise<string | undefined> {
    const tree = await treeOfSent(top, changes, this.scratch).catch((error: unknown) => {
      if (error instanceof ChangesDoNotFit) return undefined
      throw error
    })
    if (tree === undefined || commit === changes.base) return tree
    const theirs = await gitText(top, ['-c', 'user.name=Nexgile', '-c', 'user.email=threads@nexgile.invalid', 'commit-tree', tree, '-p', changes.base, '-m', 'nexgile: what came along with a thread'])
    const merged = await git(top, ['merge-tree', '--write-tree', commit, theirs])
    return merged.ok ? merged.stdout.split('\n', 1)[0]!.trim() || undefined : undefined
  }

  /** What differs between two trees, as a patch of at most `max` bytes; null: it is longer. */
  private async patchOf(top: string, from: string, to: string, max: number): Promise<Buffer | null> {
    const file = join(this.scratch, `.patch-${randomUUID()}.patch`)
    try {
      const run = await this.writePatch(top, from, to, file)
      if (!run.ok) throw new Error(gitReason(run.stderr) || 'git diff-tree failed')
      return statSync(file).size > max ? null : readFileSync(file)
    } finally {
      rmSync(file, { force: true })
    }
  }

  /**
   * The patch goes to its file as git writes it: read as text here, it would lose the bytes that are not UTF-8 (a Latin-1 source file) and
   * end at the buffer's limit. `diff-tree` also ignores the person's diff settings (noprefix, textconv), which make a patch that does not apply.
   */
  private writePatch(top: string, from: string, to: string, file: string): ReturnType<typeof gitToFile> {
    mkdirSync(this.scratch, { recursive: true })
    return gitToFile(top, ['diff-tree', '-r', '-p', '--binary', '--no-renames', '--no-ext-diff', '--full-index', from, to, '--'], file, { timeoutMs: BIG_TIMEOUT_MS })
  }

  /** Where the thread's branch left its base, and what it has now: trees or commits of the repository at `top`. */
  private async sinceBase(thread: ThreadRecord, folder: string): Promise<{ top: string; from: string; now: string; base: string } | 'gone' | null> {
    const { base, branch } = thread
    if (!base) return null
    // MCH-2: of one on a machine of its own, what it handed over
    const handed = thread.machine?.handedOver
    if (thread.machine) {
      const repository = handed && await this.topOf(folder)
      return repository ? { top: repository, from: handed.base ?? handed.commit, now: handed.changes ?? handed.commit, base } : null
    }
    const inWorktree = !!thread.worktree && !thread.worktreeRemovedAt && existsSync(thread.worktree)
    const top = await this.topOf(inWorktree ? thread.worktree! : folder)
    if (!top || (!inWorktree && !branch)) return 'gone'
    const head = inWorktree ? 'HEAD' : `refs/heads/${branch}`
    const met = await git(top, ['merge-base', head, thread.landsOn?.from ?? base])
    if (!met.ok || !met.stdout.trim()) return 'gone'
    const now = inWorktree ? await this.stateTree(top, `outside-${threadIdKey(thread.id)}`) : head
    return { top, from: met.stdout.trim(), now, base }
  }

  private async objectSizes(top: string, specs: readonly string[]): Promise<number[]> {
    if (specs.length === 0) return []
    const out = await new Promise<string>((done) => {
      const child = execFile(programOnPath('git'), ['-C', top, 'cat-file', '--batch-check=%(objectsize)'], { maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (_e, stdout) => done(String(stdout)))
      child.stdin?.end(specs.map(s => `${s}\n`).join(''))
    })
    return out.split('\n').slice(0, specs.length).map(line => (/^\d+$/.test(line.trim()) ? Number(line.trim()) : Infinity))
  }

  // ─── Apply to my folder ────────────────────────────────────────────────────

  /** The paths with uncommitted changes (staged, unstaged or untracked) in the checkout at `top`. */
  async dirtyPaths(top: string): Promise<Set<string>> {
    // Raw output: each entry starts with its two status letters, the first often a space.
    const run = await git(top, ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'])
    if (!run.ok) throw new Error(gitReason(run.stderr) || 'git status failed')
    const out = new Set<string>()
    for (const entry of run.stdout.split('\0')) {
      if (entry.length > 3) out.add(entry.slice(3))
    }
    return out
  }

  /** Of `files` (relative to `top`), those an editor holds unsaved (`unsaved`: absolute paths). */
  unsavedAmong(top: string, files: readonly string[], unsaved: readonly string[] | undefined): string[] {
    if (!unsaved?.length) return []
    const open = new Set(unsaved.filter(p => typeof p === 'string' && isAbsolute(p)).map(normPath))
    return files.filter(f => open.has(normPath(join(top, f))))
  }

  /**
   * **Apply to my folder**: the thread's commits since it left its base, plus what it has not
   * committed, applied to the project's folder as uncommitted changes. The thread's worktree and
   * branch stay as they are. Refused, naming the files, while one of them has edits of the person in
   * the folder or unsaved changes in an editor, and while the thread works.
   *
   * What was applied is kept (`refs/nexgile/applied/<thread8>`), so that the work can be applied again
   * after the thread went on: a file that stands in the folder as the last time left it is brought up
   * to date, and one the thread no longer changes goes back.
   */
  async applyToFolder(input: { thread: ThreadRecord; folder: string; unsavedPaths?: readonly string[] }): Promise<ApplyResult> {
    const { thread } = input
    if (thread.running) return { outcome: 'refused', reason: 'working' }
    const handed = thread.machine?.handedOver
    if (!handed && (!thread.worktree || thread.worktreeRemovedAt || !existsSync(thread.worktree))) return { outcome: 'refused', reason: 'no_worktree' }
    const top = await this.topOf(input.folder)
    if (!top) return { outcome: 'refused', reason: 'failed', detail: `${input.folder} is not a git repository` }
    const worktree = handed ? top : (await this.topOf(thread.worktree!)) ?? thread.worktree!
    if (!handed && normPath(top) === normPath(worktree)) return { outcome: 'refused', reason: 'no_worktree' }
    let from = handed?.base ?? handed?.commit ?? await gitText(worktree, ['rev-parse', 'HEAD'])
    if (thread.base && !handed?.base) {
      const met = await git(worktree, ['merge-base', from, thread.landsOn?.from ?? thread.base])
      if (met.ok && met.stdout.trim()) from = met.stdout.trim()
    }
    const now = handed ? await gitText(top, ['rev-parse', `${handed.changes ?? handed.commit}^{tree}`]) : await this.stateTree(worktree, `apply-${threadIdKey(thread.id)}`)
    const work = (await this.changedFiles(worktree, from, now)).map(f => f.path)
    const dirty = await this.dirtyPaths(top)
    const last = await this.lastApplied(top, thread.id)
    const plan = last
      ? await this.planAgain({ top, threadId: thread.id, from, now, work, dirty, last })
      : { from, to: now, files: work, edited: work.filter(f => dirty.has(f)), there: false }
    if (plan.files.length === 0 && plan.edited.length === 0) return { outcome: 'refused', reason: plan.there ? 'already_there' : 'nothing' }
    if (plan.edited.length) return { outcome: 'refused', reason: 'local_edits', files: plan.edited }
    const unsaved = this.unsavedAmong(top, plan.files, input.unsavedPaths)
    if (unsaved.length) return { outcome: 'refused', reason: 'unsaved', files: unsaved }
    const applied = await this.applyDiff(worktree, plan.from, plan.to, top)
    if (!applied.ok) return { outcome: 'refused', reason: 'failed', detail: applied.detail }
    await this.keepApplied(worktree, thread.id, from, now)
    return { outcome: 'applied', files: plan.files }
  }

  /** What the thread's work was when it was last applied to the folder at `top`; undefined when it never was. */
  private async lastApplied(top: string, threadId: string): Promise<string | undefined> {
    const run = await git(top, ['rev-parse', '--verify', '--quiet', `${threadAppliedRef(threadId)}^{commit}`])
    return run.ok && run.stdout.trim() ? run.stdout.trim() : undefined
  }

  /** Keeps the applied work as a commit on what the thread started from: its own changes are the difference of the two. */
  private async keepApplied(top: string, threadId: string, from: string, now: string): Promise<void> {
    const commit = await gitText(top, [
      '-c', 'user.name=Nexgile', '-c', 'user.email=threads@nexgile.invalid',
      'commit-tree', now, '-p', from, '-m', `nexgile: thread ${threadId}'s work, applied to the folder`,
    ])
    await gitText(top, ['update-ref', '-m', "nexgile: a thread's work was applied", threadAppliedRef(threadId), commit])
  }

  /** Lets go of what was last applied to the folder (`refs/nexgile/applied/<thread8>`). */
  async dropAppliedRef(top: string, threadId: string): Promise<void> {
    await git(top, ['update-ref', '-d', threadAppliedRef(threadId)])
  }

  /**
   * How the thread's work goes on top of what was applied before: two trees whose difference is what the folder
   * still needs, the files in it, and those that the person edited since. `there` says that the folder has it all.
   */
  private async planAgain(input: { top: string; threadId: string; from: string; now: string; work: readonly string[]; dirty: ReadonlySet<string>; last: string }): Promise<{ from: string; to: string; files: string[]; edited: string[]; there: boolean }> {
    const { top, from, now, dirty, last } = input
    const key = threadIdKey(input.threadId)
    const folder = await this.stateTree(top, `folder-${key}`)
    const work = new Set(input.work)
    const before = await this.treeDiff(top, `${last}^`, last)
    const sinceLeft = await this.treeDiff(top, last, folder)
    const sinceApplied = await this.treeDiff(top, last, now)
    const missing = await this.treeDiff(top, folder, now)
    const firstTime = await this.treeDiff(top, from, now)
    const toHead = await this.treeDiff(top, last, 'HEAD')
    const files: string[] = []
    const edited: string[] = []
    // The two trees start as the thread's work of now, and differ only where the folder needs something
    const start = new Map<string, TreeEntry>()
    const end = new Map<string, TreeEntry>()
    for (const path of [...new Set([...work, ...before.keys()])].sort()) {
      const asLeft = before.has(path) && !sinceLeft.has(path)
      if (work.has(path) && !missing.has(path)) continue
      if (asLeft && work.has(path)) {
        start.set(path, sinceApplied.get(path)!.from)
      } else if (asLeft) {
        // The thread took this change back: the file is again what the folder's commit has, or what the
        // thread started from when the person committed the change
        const back = dirty.has(path) ? toHead.get(path) : sinceApplied.get(path)
        if (!back) continue
        start.set(path, back.from)
        end.set(path, back.to)
      } else if (work.has(path)) {
        if (dirty.has(path)) { edited.push(path); continue }
        start.set(path, firstTime.get(path)!.from)
      } else {
        // The person changed it since, and the thread no longer does: it stays theirs
        continue
      }
      files.push(path)
    }
    return {
      from: await this.treeWith(top, now, start, `start-${key}`),
      to: await this.treeWith(top, now, end, `end-${key}`),
      files,
      edited,
      there: work.size > 0,
    }
  }

  /** The files that differ between two trees, with their mode and object on both sides (mode 0: not there). */
  private async treeDiff(top: string, from: string, to: string): Promise<Map<string, { from: TreeEntry; to: TreeEntry }>> {
    const raw = await gitText(top, ['diff', '--raw', '-z', '--no-abbrev', '--no-renames', '--no-ext-diff', from, to, '--'], { timeoutMs: BIG_TIMEOUT_MS })
    const parts = raw.split('\0')
    const out = new Map<string, { from: TreeEntry; to: TreeEntry }>()
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const [fromMode, toMode, fromId, toId] = parts[i]!.trim().replace(/^:/, '').split(' ')
      const path = parts[i + 1]!
      if (!fromMode || !toMode || !fromId || !toId || !path) continue
      out.set(path, { from: { mode: fromMode, id: fromId }, to: { mode: toMode, id: toId } })
    }
    return out
  }

  /** `tree` with these files as given, written through an index of its own. */
  private async treeWith(top: string, tree: string, entries: ReadonlyMap<string, TreeEntry>, key: string): Promise<string> {
    if (entries.size === 0) return tree
    mkdirSync(this.scratch, { recursive: true })
    const indexFile = join(this.scratch, `.apply-${key}-${randomUUID()}.index`)
    const env = { GIT_INDEX_FILE: indexFile }
    try {
      await gitText(top, ['read-tree', tree], { env })
      await gitText(top, ['update-index', '-z', '--index-info'], { env, input: [...entries].map(([path, { mode, id }]) => `${Number(mode) === 0 ? '0' : mode} ${id}\t${path}\0`).join('') })
      return await gitText(top, ['write-tree'], { env })
    } finally {
      rmSync(indexFile, { force: true })
    }
  }

  /** Applies `from..to` (read in `source`) to the checkout at `target`, as uncommitted changes. */
  private async applyDiff(source: string, from: string, to: string, target: string): Promise<{ ok: true } | { ok: false; detail: string }> {
    const file = join(this.scratch, `.apply-${randomUUID()}.patch`)
    try {
      const patch = await this.writePatch(source, from, to, file)
      if (!patch.ok) return { ok: false, detail: gitReason(patch.stderr) }
      const run = await git(target, ['apply', '--whitespace=nowarn', file], { timeoutMs: BIG_TIMEOUT_MS })
      return run.ok ? { ok: true } : { ok: false, detail: gitReason(run.stderr) || 'git apply failed' }
    } finally {
      rmSync(file, { force: true })
    }
  }

  // ─── Move to a thread ─────────────────────────────────────────────────────

  /** A chat's folder: its repository, whether it has a commit, and the branch it is on. */
  async inspectFolder(folder: string): Promise<{ top: string | null; hasCommits: boolean; branch: string | null }> {
    const top = await this.topOf(folder)
    if (!top) return { top: null, hasCommits: false, branch: null }
    const hasCommits = (await git(top, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])).ok
    const branch = await git(top, ['symbolic-ref', '--short', '-q', 'HEAD'])
    return { top, hasCommits, branch: branch.ok && branch.stdout.trim() ? branch.stdout.trim() : null }
  }

  /**
   * Saves the folder's uncommitted changes (tracked and new files) as a commit on top of HEAD under
   * `refs/nexgile/moves/<thread8>`, before they go anywhere. Undefined when nothing differs.
   */
  async saveFolderChanges(top: string, threadId: string): Promise<{ commit: string; files: ChangedPath[] } | undefined> {
    const tree = await this.stateTree(top, `move-${threadIdKey(threadId)}`)
    const headTree = await gitText(top, ['rev-parse', 'HEAD^{tree}'])
    if (tree === headTree) return undefined
    const commit = await gitText(top, [
      '-c', 'user.name=Nexgile', '-c', 'user.email=threads@nexgile.invalid',
      'commit-tree', tree, '-p', 'HEAD', '-m', `nexgile: a chat's changes, moved to thread ${threadId}`,
    ])
    await gitText(top, ['update-ref', '-m', 'nexgile: a chat moved to a thread', threadMoveRef(threadId), commit])
    const files = (await this.changedFiles(top, 'HEAD', commit)).map(({ path, status }) => ({ path, status }))
    return { commit, files }
  }

  /** The changes saved in `commit` put into a worktree, uncommitted (its index stays at HEAD). */
  async restoreInto(worktree: string, commit: string): Promise<void> {
    const run = await git(worktree, [...this.noHooks(), 'restore', `--source=${commit}`, '--worktree', '--', '.'], { timeoutMs: BIG_TIMEOUT_MS })
    if (!run.ok) throw new Error(gitReason(run.stderr) || 'git restore failed')
  }

  /**
   * The moved changes (`saved`) leave the folder: each file back as HEAD has it (a new file goes, and with it
   * the folders it leaves empty, but for those that hold one of `keepFolders`). A file written again since it
   * was saved stays as it is now, and so does all of it once the folder's branch has another commit. Returns
   * the files that stay.
   */
  async clearFolderChanges(top: string, saved: { commit: string; files: readonly ChangedPath[] }, keepFolders: readonly string[] = []): Promise<string[]> {
    if (saved.files.length === 0) return []
    const all = saved.files.map(f => f.path)
    if (await gitText(top, ['rev-parse', 'HEAD']) !== await gitText(top, ['rev-parse', `${saved.commit}^`])) return all
    const now = await this.stateTree(top, `clear-${saved.commit.slice(0, 8)}`)
    const since = new Set((await gitText(top, ['diff', '--no-renames', '--no-ext-diff', '--name-only', '-z', saved.commit, now, '--'])).split('\0').filter(Boolean))
    // A repository of its own inside the folder is no file: git saved only which commit it is on
    const files = saved.files.filter(f => !since.has(f.path) && !(f.status === 'added' && isFolder(join(top, f.path))))
    if (files.length === 0) return all
    mkdirSync(this.scratch, { recursive: true })
    const list = join(this.scratch, `.move-${randomUUID()}.paths`)
    const inHead = files.filter(f => f.status !== 'added').map(f => f.path)
    try {
      writeFileSync(list, files.map(f => f.path).join('\0') + '\0')
      // Unstage first (a staged new file leaves the index), then put back what HEAD has.
      const reset = await git(top, [...this.noHooks(), 'reset', '-q', 'HEAD', `--pathspec-from-file=${list}`, '--pathspec-file-nul'])
      if (!reset.ok) throw new Error(gitReason(reset.stderr) || 'git reset failed')
      if (inHead.length) {
        writeFileSync(list, inHead.join('\0') + '\0')
        const checkout = await git(top, [...this.noHooks(), 'checkout', '-q', 'HEAD', `--pathspec-from-file=${list}`, '--pathspec-file-nul'])
        if (!checkout.ok) throw new Error(gitReason(checkout.stderr) || 'git checkout failed')
      }
    } finally {
      rmSync(list, { force: true })
    }
    for (const f of files) {
      if (f.status !== 'added') continue
      const abs = join(top, f.path)
      const rel = relative(top, abs)
      if (rel.startsWith('..') || isAbsolute(rel)) continue
      rmSync(abs, { force: true })
      removeEmptyFolders(dirname(abs), top, keepFolders)
    }
    const cleared = new Set(files.map(f => f.path))
    return all.filter(path => !cleared.has(path))
  }

  // ─── THR-12: Rewind to here ──────────────────────────────────────────────

  /**
   * Keeps a worktree checkpoint: the turn snapshot `commit` (HEAD plus uncommitted and new files)
   * under `refs/nexgile/points/<thread8>/<commit>`, so it outlives the next turn's snapshot.
   */
  async keepPoint(top: string, threadId: string, commit: string): Promise<void> {
    await gitText(top, ['update-ref', '-m', "nexgile: a thread's message arrived", threadPointRef(threadId, commit), commit])
  }

  /** Lets go of worktree checkpoints (all of them without `commits`). */
  async dropPoints(top: string, threadId: string, commits?: readonly string[]): Promise<void> {
    const refs = commits
      ? commits.map(commit => threadPointRef(threadId, commit))
      : (await gitText(top, ['for-each-ref', '--format=%(refname)', threadPointRefs(threadId)])).split('\n').filter(Boolean)
    for (const ref of refs) await git(top, ['update-ref', '-d', ref])
  }

  /**
   * **Files and conversation**, the git half: the worktree at `top` and its branch go back to the
   * checkpoint `point` (HEAD then, plus its uncommitted and new files). First the worktree as it
   * stands is kept as one commit under `refs/nexgile/rewind/<thread8>`. Never a force push: refused
   * when a commit the reset would drop is on a remote copy of `branch`, or, with no remote-tracking
   * branch to read, when the thread pushed or has a pull request (`published`). Files git ignores
   * are never touched. Returns what `restoreWorktree` needs to undo it.
   */
  async rewindWorktree(input: RewindWorktreeInput): Promise<{ ref: string; snapshot: string; from: string; dropped: string[] }> {
    const { top, threadId, point } = input
    const { head, from, dropped } = await this.rewindDrops(input)
    const tree = await this.stateTree(top, `rewind-${threadIdKey(threadId)}`)
    const snapshot = await gitText(top, [
      '-c', 'user.name=Nexgile', '-c', 'user.email=threads@nexgile.invalid',
      'commit-tree', tree, '-p', 'HEAD', '-m', `nexgile: thread ${threadId}'s worktree before a rewind`,
    ])
    const ref = threadRewindRef(threadId)
    await gitText(top, ['update-ref', '-m', 'nexgile: a thread was rewound', ref, snapshot])
    try {
      await this.putWorktree(top, head, point)
    } catch (error) {
      await this.putWorktree(top, from, snapshot).catch(() => {})
      throw error
    }
    return { ref, snapshot, from, dropped }
  }

  /** The files `rewindWorktree` would change, and whether each comes back or goes; refused as it is. Changes nothing. */
  async rewindChanges(input: RewindWorktreeInput): Promise<Array<{ path: string; action: 'write' | 'delete' }>> {
    const { top, threadId, point } = input
    await this.rewindDrops(input)
    const tree = await this.stateTree(top, `rewind-${threadIdKey(threadId)}`)
    return (await this.changedFiles(top, tree, point)).map(file => ({ path: file.path, action: file.status === 'deleted' ? 'delete' : 'write' }))
  }

  /** The commits a rewind to `point` drops from the branch, and where the branch goes; throws why it must not. */
  private async rewindDrops(input: RewindWorktreeInput): Promise<{ head: string; from: string; dropped: string[] }> {
    const { top, point, branch, published, landsOn } = input
    const head = await gitText(top, ['rev-parse', '--verify', `${point}^{commit}^`])
    const from = await gitText(top, ['rev-parse', '--verify', 'HEAD'])
    const dropped = (await gitText(top, ['rev-list', `${head}..${from}`])).split('\n').filter(Boolean)
    if (dropped.length > 0 && branch) {
      const refs = (await gitText(top, ['for-each-ref', '--format=%(refname)', 'refs/remotes'])).split('\n').filter(ref => !ref.endsWith('/HEAD'))
      const own = refs.filter(ref => ref.endsWith(`/${branch}`))
      const remotes = [...own, ...(landsOn ? refs.filter(ref => ref === `refs/remotes/origin/${landsOn}`) : [])]
      if (own.length === 0 && published) {
        throw new RewindRefusal('published', 'Its branch was pushed or has a pull request, and nothing here says what the remote holds; ask the thread to revert the change instead.')
      }
      const wanted = new Set(dropped)
      for (const remote of remotes) {
        const onRemote = (await gitText(top, ['rev-list', `${head}..${remote}`])).split('\n').filter(c => wanted.has(c))
        if (onRemote.length > 0) throw new RewindRefusal('pushed', 'Its branch was pushed after this message; ask the thread to revert the change instead.', onRemote.join(', '))
      }
    }
    if (await this.untrackedBytes(top) > REWIND_MAX_UNTRACKED_BYTES) {
      throw new RewindRefusal('too_large', 'Its new files weigh more than 100 MB, too much to keep for the rewind.')
    }
    return { head, from, dropped }
  }

  /** Lets go of what the last rewind kept (`refs/nexgile/rewind/<thread8>`). */
  async dropRewindRef(top: string, threadId: string): Promise<void> {
    await git(top, ['update-ref', '-d', threadRewindRef(threadId)])
  }

  /**
   * THR-12 **Undo rewind**, the git half: the worktree and branch back as the rewind found them,
   * from what it kept under `ref` (a commit of the worktree's state on the branch's old HEAD).
   */
  async undoRewindWorktree(top: string, ref: string): Promise<void> {
    const snapshot = await gitText(top, ['rev-parse', '--verify', `${ref}^{commit}`])
    const from = await gitText(top, ['rev-parse', '--verify', `${snapshot}^`])
    await this.putWorktree(top, from, snapshot)
  }

  /** The worktree back at a checkpoint (its files; the branch at the checkpoint's parent), as a rewind leaves it. */
  async putWorktreeAt(top: string, point: string): Promise<void> {
    const head = await gitText(top, ['rev-parse', '--verify', `${point}^{commit}^`])
    await this.putWorktree(top, head, point)
  }

  /** Puts the worktree back as `rewindWorktree` found it (a later step failed). */
  async restoreWorktree(top: string, rewound: { snapshot: string; from: string }): Promise<void> {
    await this.putWorktree(top, rewound.from, rewound.snapshot)
  }

  /**
   * The branch to `head` and the files to the tree of `state` (a commit on `head`): tracked files
   * as in it, uncommitted and new ones left uncommitted, new files since removed. Ignored files stay.
   */
  private async putWorktree(top: string, head: string, state: string): Promise<void> {
    const quiet = this.noHooks()
    await gitText(top, [...quiet, 'reset', '-q', '--hard', head], { timeoutMs: BIG_TIMEOUT_MS })
    await gitText(top, [...quiet, 'clean', '-q', '-f', '-d'], { timeoutMs: BIG_TIMEOUT_MS })
    await gitText(top, [...quiet, 'read-tree', '-u', '--reset', state], { timeoutMs: BIG_TIMEOUT_MS })
    await gitText(top, [...quiet, 'reset', '-q'], { timeoutMs: BIG_TIMEOUT_MS })
  }
}
