/**
 * PRQ-10: what a stack of pull requests needs of Git. A commit is made in the repository first, with no checkout (`git merge-tree`, Git 2.38 or newer), and only
 * then the branch goes there: so a conflict touches nobody's files, and a run that is cut off leaves commits that nobody sees.
 *
 * Every commit made here follows from what it is made of, its time included: the same work done once more is the same commit.
 */
import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'fs'
import { join } from 'path'
import type { StackLanding, StackSize } from '@nexgile/shared/threads/stacks'
import { programsOnPath } from '@nexgile/session-tools-core/program-on-path'
import { putPointersBack } from '../services/coding-repos/large-files'
import { gitReason } from '../services/coding-repos/worktree'
import { fillWorktreeSubmodules } from '../services/coding-repos/worktree-submodules'
import { ADD_TIMEOUT_MS, FETCH_TIMEOUT_MS, git, gitText, type GitRun } from './worktrees'

const PUSH_TIMEOUT_MS = 2 * 60_000
const MERGE_TIMEOUT_MS = 2 * 60_000
/** More commits than that are merged, not written anew one by one. */
const REBASE_MAX = 200
const FILES_TOLD = 50
/** What Git says is read below. */
const ENGLISH = { LC_ALL: 'C', LANGUAGE: 'C' }

export type Env = Record<string, string>

/** What the Git server has of a branch now. */
export type RemoteTip =
  | { state: 'there'; commit: string }
  | { state: 'gone' }
  /** The repository has no `origin`. */
  | { state: 'none' }
  | { state: 'away'; why: string }

export type Taken = { commit: string } | { conflict: string[] }

export type Placed = { ok: true } | { ok: false; why: 'dirty' | 'merging' | 'other_branch' | 'failed'; detail?: string }

export type Pushed = { ok: true } | { ok: false; isMoved: boolean; detail: string }

const sha = (run: GitRun): string | undefined => (run.ok && /^[0-9a-f]{40,64}$/.test(run.stdout.trim()) ? run.stdout.trim() : undefined)
const lines = (text: string): string[] => text.split('\n').map(line => line.trim()).filter(Boolean)

export class StackGit {
  /** `noHooks`: the repository's hooks do not run for what the app does by itself. */
  constructor(private readonly options: { scratch: string; noHooks: () => string[] }) {}

  // ─── Reading ──────────────────────────────────────────────────────────────

  async commitOf(dir: string, ref: string): Promise<string | undefined> {
    return sha(await git(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]))
  }

  branchTip(dir: string, branch: string): Promise<string | undefined> {
    return this.commitOf(dir, `refs/heads/${branch}`)
  }

  /** Asks the Git server about branches. What it has is then `refs/remotes/origin/<branch>` here too, and nothing of that name stays when it has no such branch. */
  async remoteTips(dir: string, branches: readonly string[]): Promise<Map<string, RemoteTip>> {
    const all = [...new Set(branches)]
    const tips = (one: (branch: string) => RemoteTip) => new Map(all.map(branch => [branch, one(branch)]))
    if (!(await git(dir, ['remote'])).stdout.split('\n').some(name => name.trim() === 'origin')) return tips(() => ({ state: 'none' }))
    if (all.length === 0) return new Map()
    const asked = await git(dir, ['ls-remote', 'origin', ...all.map(branch => `refs/heads/${branch}`)], { timeoutMs: FETCH_TIMEOUT_MS, env: ENGLISH })
    const away = (run: GitRun): RemoteTip => ({ state: 'away', why: gitReason(run.stderr) || 'The Git server did not answer.' })
    if (!asked.ok) return tips(() => away(asked))
    const there = new Map(asked.stdout.split('\n').map(line => line.split('\t')).flatMap(([commit = '', ref = '']) => (ref.startsWith('refs/heads/') ? [[ref.slice('refs/heads/'.length), commit.trim()] as const] : [])))
    const here = new Map<string, string | undefined>()
    for (const branch of all) here.set(branch, await this.commitOf(dir, `refs/remotes/origin/${branch}`))
    const newer = all.filter(branch => there.has(branch) && there.get(branch) !== here.get(branch))
    if (newer.length > 0) {
      const fetched = await git(dir, ['fetch', '--quiet', '--no-tags', 'origin', ...newer.map(branch => `+refs/heads/${branch}:refs/remotes/origin/${branch}`)], { timeoutMs: FETCH_TIMEOUT_MS, env: ENGLISH })
      if (!fetched.ok) return tips(() => away(fetched))
      for (const branch of newer) here.set(branch, await this.commitOf(dir, `refs/remotes/origin/${branch}`))
    }
    for (const branch of all) if (!there.has(branch) && here.get(branch)) await git(dir, ['update-ref', '-d', `refs/remotes/origin/${branch}`])
    return tips(branch => {
      const commit = there.has(branch) ? here.get(branch) : undefined
      return commit ? { state: 'there', commit } : { state: 'gone' }
    })
  }

  async remoteTip(dir: string, branch: string): Promise<RemoteTip> {
    return (await this.remoteTips(dir, [branch])).get(branch)!
  }

  async isIn(dir: string, commit: string, tip: string): Promise<boolean> {
    return commit === tip || (await git(dir, ['merge-base', '--is-ancestor', commit, tip])).ok
  }

  async mergeBase(dir: string, a: string, b: string): Promise<string | undefined> {
    return sha(await git(dir, ['merge-base', a, b]))
  }

  treeOf(dir: string, commit: string): Promise<string> {
    return gitText(dir, ['rev-parse', `${commit}^{tree}`])
  }

  /** A part's own change: what it adds to where it left `base`. */
  async ownChange(dir: string, base: string, tip: string): Promise<{ size: StackSize; isEmpty: boolean }> {
    const from = (await this.mergeBase(dir, base, tip)) ?? base
    const said = await gitText(dir, ['diff', '--shortstat', '--no-ext-diff', '--no-textconv', from, tip], { env: ENGLISH, timeoutMs: MERGE_TIMEOUT_MS })
    const number = (what: RegExp) => Number(what.exec(said)?.[1] ?? 0)
    return { size: { added: number(/(\d+) insertion/), removed: number(/(\d+) deletion/) }, isEmpty: (await this.treeOf(dir, from)) === (await this.treeOf(dir, tip)) }
  }

  /** The commits of `from..tip` that no thread of this project made: a person's, or another program's. `mark`: what the message of ours has (`Nexgile-Thread: <project8>/`). */
  async others(dir: string, from: string, tip: string, mark: string): Promise<string[]> {
    const said = await gitText(dir, ['log', '--format=%H%x00%B%x01', `${from}..${tip}`], { timeoutMs: MERGE_TIMEOUT_MS })
    return said.split('\x01').map(one => one.trim()).filter(Boolean).flatMap(one => {
      const [commit = '', message = ''] = one.split('\0')
      return message.split('\n').some(line => line.startsWith(mark)) ? [] : [commit]
    })
  }

  /** How the commits of a branch came into another one. */
  async howLanded(dir: string, held: string, from: string, target: string): Promise<StackLanding> {
    if (await this.isIn(dir, held, target)) return 'merge'
    const subjects = async (range: string) => lines(await gitText(dir, ['log', '--no-merges', '--max-count=1000', '--format=%s', range]))
    const [own, there] = [await subjects(`${from}..${held}`), new Set(await subjects(`${from}..${target}`))]
    return own.length > 0 && own.every(subject => there.has(subject)) ? 'rebase' : 'squash'
  }

  // ─── Making commits ───────────────────────────────────────────────────────

  private async isSigned(dir: string, env: Env): Promise<boolean> {
    return (await git(dir, ['config', '--type=bool', '--get', 'commit.gpgsign'], { env })).stdout.trim() === 'true'
  }

  /** `like`: whose time it gets, and with `author` also who wrote it. */
  async commit(dir: string, input: { tree: string; parents: readonly string[]; message: string; env: Env; like: readonly string[]; author?: string }): Promise<string> {
    const times = await Promise.all(input.like.map(async commit => Number(await gitText(dir, ['log', '-1', '--format=%ct', commit]))))
    const time = `@${Math.max(...times)} +0000`
    const env: Env = { ...input.env, GIT_AUTHOR_DATE: time, GIT_COMMITTER_DATE: time }
    if (input.author) {
      const [name = '', email = '', date = ''] = (await gitText(dir, ['log', '-1', '--format=%an%x00%ae%x00%ad', '--date=raw', input.author])).split('\0')
      Object.assign(env, { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: `@${date}` })
    }
    return gitText(dir, ['commit-tree', ...(await this.isSigned(dir, input.env) ? ['-S'] : []), ...input.parents.flatMap(parent => ['-p', parent]), '-F', '-', input.tree], { env, input: input.message })
  }

  /** The files of both commits together, or those in which they conflict. */
  private async together(dir: string, ours: string, theirs: string): Promise<{ tree: string } | { conflict: string[] }> {
    const run = await git(dir, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', ours, theirs], { timeoutMs: MERGE_TIMEOUT_MS, env: ENGLISH })
    const [tree = '', ...files] = run.stdout.split('\0').filter(Boolean)
    if (run.code === 1 && /^[0-9a-f]{40,64}$/.test(tree)) return { conflict: [...new Set(files)].slice(0, FILES_TOLD) }
    if (!run.ok) throw new Error(/unknown option|usage: git merge-tree/i.test(run.stderr) ? 'Stacks of pull requests need Git 2.38 or newer' : gitReason(run.stderr) || 'git merge-tree failed')
    return { tree: tree.trim() }
  }

  /** `tip` with `other` merged into it. */
  async merge(dir: string, tip: string, other: string, message: string, env: Env): Promise<Taken> {
    if (await this.isIn(dir, other, tip)) return { commit: tip }
    if (await this.isIn(dir, tip, other)) return { commit: other }
    const both = await this.together(dir, tip, other)
    if ('conflict' in both) return both
    return { commit: await this.commit(dir, { tree: both.tree, parents: [tip, other], message, env, like: [tip, other] }) }
  }

  /**
   * A commit that says: what `held` changed is in `target`, whatever its commits are called there (a squash, a rebase), or is given up (a part that was closed).
   * Merged into a branch that stands on `held`, it takes exactly the change of `held` out of the branch's difference to `target`, and a later merge of `target`
   * finds both in its history. Where Git knows that by itself, it is `target`.
   */
  async landed(dir: string, held: string, target: string, message: string, env: Env): Promise<string> {
    if (await this.isIn(dir, held, target)) return target
    return this.commit(dir, { tree: await this.treeOf(dir, target), parents: [held, target], message, env, like: [held, target] })
  }

  /**
   * The commits of `held..tip` one after another on `onto`, each with its author, its time and its words. Undefined where one of them conflicts, or where the files
   * would be others than after a merge (`tree`): then the branch is merged.
   */
  async rebase(dir: string, input: { held: string; tip: string; onto: string; tree: string; env: Env }): Promise<string | undefined> {
    const { held, tip, onto, env } = input
    const own = lines(await gitText(dir, ['rev-list', '--reverse', '--topo-order', '--no-merges', tip, `^${held}`, `^${onto}`]))
    if (own.length > REBASE_MAX) return undefined
    let at = onto
    for (const commit of own) {
      const before = await this.commitOf(dir, `${commit}^`)
      if (!before) return undefined
      // one parent before the commit, so that only its own change is taken
      const ours = await this.commit(dir, { tree: await this.treeOf(dir, at), parents: [before], message: 'base', env, like: [commit] })
      const both = await this.together(dir, ours, commit)
      if ('conflict' in both) return undefined
      if (both.tree === await this.treeOf(dir, at)) continue
      at = await this.commit(dir, { tree: both.tree, parents: [at], message: await gitText(dir, ['log', '-1', '--format=%B', commit]), env, like: [commit], author: commit })
    }
    return (await this.treeOf(dir, at)) === input.tree ? at : undefined
  }

  // ─── The branch goes there ────────────────────────────────────────────────

  private async isBusy(worktree: string): Promise<boolean> {
    for (const name of ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']) {
      const path = await git(worktree, ['rev-parse', '--path-format=absolute', '--git-path', name])
      if (path.ok && existsSync(path.stdout.trim())) return true
    }
    return false
  }

  /** The tracked files of a checkout that are not as its commit has them. */
  private async changed(worktree: string): Promise<string[]> {
    const said = await git(worktree, ['--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=no', '--no-renames'])
    if (!said.ok) throw new Error(gitReason(said.stderr) || 'git status failed')
    return said.stdout.split('\0').filter(Boolean).map(line => line.slice(3))
  }

  /** Why the branch cannot go anywhere now: somebody's work is in the way. */
  async blocked({ dir, worktree, branch, from }: { dir: string; worktree?: string; branch: string; from: string }): Promise<Exclude<Placed, { ok: true }> | undefined> {
    if (await this.branchTip(dir, branch) !== from) return { ok: false, why: 'failed', detail: 'the branch has other commits than a moment ago' }
    if (!worktree || !existsSync(worktree)) return undefined
    if ((await git(worktree, ['symbolic-ref', '--quiet', 'HEAD'])).stdout.trim() !== `refs/heads/${branch}`) return { ok: false, why: 'other_branch' }
    if (await this.isBusy(worktree)) return { ok: false, why: 'merging' }
    await putPointersBack(worktree)
    return (await this.changed(worktree)).length > 0 ? { ok: false, why: 'dirty' } : undefined
  }

  /** Brings the thread's branch, and its worktree when it has one, from `from` to `to`. Nothing of a person's or the thread's is ever overwritten: then it is refused. */
  async place(input: { dir: string; worktree?: string; branch: string; from: string; to: string }): Promise<Placed> {
    const { dir, branch, from, to, worktree } = input
    if (from === to) return { ok: true }
    const blocked = await this.blocked(input)
    if (blocked) return blocked
    if (!worktree || !existsSync(worktree)) {
      const moved = await git(dir, ['update-ref', `refs/heads/${branch}`, to, from])
      return moved.ok ? { ok: true } : { ok: false, why: 'failed', detail: gitReason(moved.stderr) }
    }
    const out = await git(worktree, [...this.options.noHooks(), 'checkout', '--quiet', '--no-track', '-B', branch, to, '--'], { timeoutMs: ADD_TIMEOUT_MS })
    if (!out.ok) return { ok: false, why: 'failed', detail: gitReason(out.stderr) }
    await fillWorktreeSubmodules(worktree, from)
    return { ok: true }
  }

  /**
   * After a run that ended in the middle of `place`: files that are as one of the two commits has them, or the beginning of it, are what was left half done, and the
   * checkout gets `from` again. Anything else is somebody's work, and nothing is touched.
   */
  async repair(input: { worktree?: string; branch: string; from: string; to: string }): Promise<void> {
    const { worktree, branch, from, to } = input
    if (!worktree || !existsSync(worktree)) return
    if ((await git(worktree, ['symbolic-ref', '--quiet', 'HEAD'])).stdout.trim() !== `refs/heads/${branch}` || await this.isBusy(worktree)) return
    const at = await this.commitOf(worktree, 'HEAD')
    if (at !== from && at !== to) return
    const lock = (await gitText(worktree, ['rev-parse', '--path-format=absolute', '--git-path', 'index.lock']))
    const files = await this.changed(worktree)
    for (const file of files) if (!(await this.isOfOneOf(worktree, file, [from, to]))) return
    rmSync(lock, { force: true })
    if (files.length > 0) await gitText(worktree, [...this.options.noHooks(), 'reset', '--hard', '--quiet', at], { timeoutMs: ADD_TIMEOUT_MS })
  }

  private async isOfOneOf(worktree: string, file: string, commits: readonly string[]): Promise<boolean> {
    const path = join(worktree, file)
    const here = existsSync(path) ? sha(await git(worktree, ['hash-object', '--', file])) : null
    for (const commit of commits) {
      const there = sha(await git(worktree, ['rev-parse', '--verify', '--quiet', `${commit}:${file}`])) ?? null
      if (here === there) return true
      if (!here || !there) continue
      const whole = (await git(worktree, ['cat-file', 'blob', there])).stdout
      const begun = readFileSync(path, 'utf-8')
      if (begun.length < whole.length && whole.startsWith(begun)) return true
    }
    return false
  }

  /** Pushes `commit` as the branch. `over`: what the server has, where the branch was written anew: when it has something else by then, nothing is pushed. */
  async push(dir: string, branch: string, commit: string, over?: string): Promise<Pushed> {
    const ref = `refs/heads/${branch}`
    const unsent = await this.sendLargeFiles(dir, commit, ref)
    if (unsent) return { ok: false, isMoved: false, detail: unsent }
    const run = await git(dir, [...this.options.noHooks(), 'push', '--quiet', ...(over ? [`--force-with-lease=${ref}:${over}`] : []), 'origin', `${commit}:${ref}`], { timeoutMs: PUSH_TIMEOUT_MS, env: ENGLISH })
    if (run.ok) {
      await git(dir, ['update-ref', `refs/remotes/origin/${branch}`, commit])
      return { ok: true }
    }
    return { ok: false, isMoved: /non-fast-forward|fetch first|stale info|\(needs force\)/i.test(run.stderr), detail: gitReason(run.stderr) || 'git push failed' }
  }

  /** #2305: the content of files in Git LFS goes up in a hook, and a push of the app runs none. Undefined: it is there, or there is none. */
  private async sendLargeFiles(dir: string, commit: string, ref: string): Promise<string | undefined> {
    const common = (await git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).stdout.trim()
    if (!common || !existsSync(join(common, 'lfs', 'objects')) || programsOnPath('git-lfs').length === 0) return undefined
    const { stdout: url } = await git(dir, ['remote', 'get-url', '--push', 'origin'])
    const sent = await git(dir, ['lfs', 'pre-push', 'origin', url.trim()], { timeoutMs: PUSH_TIMEOUT_MS, env: ENGLISH, input: `${ref} ${commit} ${ref} ${'0'.repeat(commit.length)}\n` })
    return sent.ok ? undefined : gitReason(sent.stderr) || 'The files of Git LFS could not be sent'
  }

  async deleteRemote(dir: string, branch: string): Promise<void> {
    await git(dir, [...this.options.noHooks(), 'push', '--quiet', 'origin', `:refs/heads/${branch}`], { timeoutMs: PUSH_TIMEOUT_MS, env: ENGLISH })
  }

  /** Keeps a commit that no branch has yet. */
  async keep(dir: string, name: string, commit: string): Promise<void> {
    await gitText(dir, ['update-ref', `refs/nexgile/stack/${name}`, commit])
  }

  /** An index of its own, for trees that are put together without a checkout. */
  async withIndex<T>(work: (env: Env) => Promise<T>): Promise<T> {
    mkdirSync(this.options.scratch, { recursive: true })
    const file = join(this.options.scratch, `.stack-${randomUUID()}.index`)
    try {
      return await work({ GIT_INDEX_FILE: file })
    } finally {
      rmSync(file, { force: true })
      rmSync(`${file}.lock`, { force: true })
    }
  }
}
