/**
 * The submodules of a checkout (RPO-11). A submodule is a commit of another repository at a folder of this one, and
 * `.gitmodules` says where that repository is: text that whoever can push to the repository wrote. So `git submodule`,
 * which acts on that text, is never run. What is read of it is which repository an address means
 * (`locateSubmodule`: no local path, no command, no other protocol), and only a repository that is connected to the
 * workspace is fetched, from its own clone address, with its own connection's token and the transports every clone of the
 * runner has.
 *
 * - **Where.** One clone without files (`git clone --bare --filter=blob:none`) for each connected repository that is a
 *   submodule somewhere, in the checkout's own Git folder (`<checkout>/.git/nexgile-modules/<id>.git`). The submodule's
 *   folder is a worktree of it, detached at the pinned commit. Every thread's worktree of the checkout shares that clone,
 *   so a thread's submodules need no second download, and a command in the sandbox may write what it may write anyway.
 *   Git shows such a folder as a submodule: a commit made in it is a change of the pinned commit.
 * - **When.** After each clone and fetch of the checkout, and when a worktree of it is made. Where people work, a folder
 *   that has files is left alone: moving a submodule is then the person's own step, as it is with Git. A merge that the
 *   runner makes in a thread's worktree (`before`) moves the ones nobody changed. Where nobody works
 *   (`follow`), it is moved to the commit that the checkout pins, and one that is no submodule any more goes.
 * - **How far.** Submodules of submodules are followed three levels down, at most 100 in all (`SUBMODULE_LIMITS`).
 * - **What is said.** Each submodule with its state (`Submodule`): the workspace's status, the agent's prompt and its
 *   tools name the ones that are not read, so that nobody takes an empty folder for an empty part of the system.
 *
 * A submodule that cannot be read never fails its checkout. Each one that is fetched or fails is one
 * `github.submodule` line (the repository's name, the action, the result, seconds); never an address or a path.
 */
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statfsSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import type { RunnerRepository } from '@nexgile/platform-client/internal'
import {
  GITMODULES_FILE,
  isSubmodulePath,
  locateSubmodule,
  parseGitmodules,
  SUBMODULE_LIMITS,
  type Submodule,
  type SubmoduleState,
} from '@nexgile/shared/codebase-index/git-pointers'
import { putPointersBack } from '@nexgile/server-core/services/coding-repos/large-files'
import { logEvent } from '../log.ts'

/** The switch that turns submodules and the fetching of large files off (platform-api's flag). */
export const SUBMODULES_FEATURE = 'specs.submodules'

/** The folder of the submodules' clones, in the Git folder of the checkout that has them. */
export const MODULES_FOLDER = 'nexgile-modules'

/** The folder of a repository's clone in `MODULES_FOLDER`. */
export const moduleName = (repo: Pick<RunnerRepository, 'cloneUrl'>): string => `${createHash('sha256').update(repo.cloneUrl.toLowerCase()).digest('hex').slice(0, 16)}.git`

/** With less free disk than this no submodule is cloned: the workspace's own work needs it. */
export const MIN_FREE_BYTES = 1024 ** 3

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

export interface SubmoduleGitRun {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

export interface SubmodulesOptions {
  /** Runs Git with the runner's credential and transport settings. `keep` picks the NUL-ended entries of a long list. */
  git: (args: string[], opts?: { keep?: (entry: string) => boolean; maxBytes?: number }) => Promise<SubmoduleGitRun>
  /** The repositories that the workspace may read: its own, and those its agent opens on demand. */
  repositories: () => readonly RunnerRepository[]
  /** Makes the credentials of `repo` available before anything is fetched of it; a reason when they are not. */
  access: (repo: RunnerRepository) => Promise<string | null>
  /** The commit identity of a repository's connection, for commits made in the submodule. */
  identity?: (repo: RunnerRepository, gitDir: string) => Promise<void>
  /** Whether a failed run says that the token was refused: the caller reads the tokens again and may ask for one more try. */
  retry?: (repo: RunnerRepository, stderr: string) => Promise<boolean>
  /** Free bytes where `dir` is; null when nobody can say. A submodule is not cloned with less than `MIN_FREE_BYTES`. */
  free?: (dir: string) => number | null
  now?: () => number
}

export interface SubmodulesAt {
  /** The checkout, or a worktree of it. */
  dir: string
  /** The clone address of the repository in `dir`. */
  cloneUrl: string
  /** The commit whose submodules are meant (default `HEAD`). */
  commit?: string
  /** The commit `dir` was at before: a submodule still at the commit pinned there, without changes, is moved with it. */
  before?: string
  /** Nobody works in `dir`: its submodules are moved to the pinned commits, and old ones removed. */
  follow?: boolean
}

interface Link {
  path: string
  commit: string
}

interface Walk {
  /** The Git folder that keeps the clones. */
  modules: string
  follow: boolean
  out: Submodule[]
  /** The folders that are submodules now. */
  folders: Set<string>
}

const freeBytes = (dir: string): number | null => {
  try {
    const { bavail, bsize } = statfsSync(dir)
    return bavail * bsize
  } catch {
    return null
  }
}

const real = (path: string): string => {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

export class Submodules {
  /** One clone or fetch of a repository's module at a time: a thread's worktree can ask while a sync runs. */
  private readonly running = new Map<string, Promise<SubmoduleState>>()
  private readonly now: () => number

  constructor(private readonly opts: SubmodulesOptions) {
    this.now = opts.now ?? Date.now
  }

  /**
   * Checks out the submodules of `dir` that are connected, and says what became of each, by path. Never throws: a checkout
   * whose submodules cannot be listed is one without them.
   */
  async checkout(at: SubmodulesAt): Promise<Submodule[]> {
    const common = await this.opts.git(['-C', at.dir, 'rev-parse', '--git-common-dir'])
    const folder = common.stdout.trim()
    if (common.code !== 0 || !folder) return []
    const gitDir = isAbsolute(folder) ? folder : resolve(at.dir, folder)
    const walk: Walk = { modules: join(gitDir, MODULES_FOLDER), follow: at.follow === true, out: [], folders: new Set() }
    await this.level(walk, { dir: at.dir, prefix: '', cloneUrl: at.cloneUrl, commit: at.commit ?? 'HEAD', before: at.before ?? null, depth: 1 })
    if (walk.follow) await this.removeOld(walk, at.dir)
    return walk.out.sort((a, b) => (a.path < b.path ? -1 : 1))
  }

  private async level(walk: Walk, at: { dir: string; prefix: string; cloneUrl: string; commit: string; before: string | null; depth: number }): Promise<void> {
    const links = await this.links(at.dir, at.commit)
    if (links.length === 0) return
    const addresses = await this.addresses(at.dir, at.commit)
    const pinnedBefore = new Map((at.before === null ? [] : await this.links(at.dir, at.before)).map(l => [l.path, l.commit]))
    for (const link of links) {
      if (walk.out.length >= SUBMODULE_LIMITS.perRepository) return
      const path = at.prefix + link.path
      const { connected, state: refused, ...name } = locateSubmodule(addresses.get(link.path) ?? null, { parent: at.cloneUrl, depth: at.depth }, this.opts.repositories())
      if (!connected) {
        walk.out.push({ path, ...name, state: refused })
        continue
      }
      const dir = join(at.dir, link.path)
      const before = pinnedBefore.get(link.path) ?? null
      const state = await this.place(walk, connected, at.dir, link, before)
      walk.out.push({ path, ...name, state })
      if (state !== 'read') continue
      walk.folders.add(real(dir))
      await this.level(walk, { dir, prefix: `${path}/`, cloneUrl: connected.cloneUrl, commit: 'HEAD', before, depth: at.depth + 1 })
    }
  }

  /** The submodules that `commit` pins, from Git's own list of its tree. */
  private async links(dir: string, commit: string): Promise<Link[]> {
    const run = await this.opts.git(['-C', dir, 'ls-tree', '-r', '-z', '--full-tree', commit, '--'], { keep: entry => entry.startsWith('160000 ') })
    if (run.code !== 0) return []
    const links: Link[] = []
    for (const entry of run.stdout.split('\0')) {
      const m = /^160000 commit ([0-9a-f]+)\t([\s\S]+)$/.exec(entry)
      if (m && COMMIT.test(m[1]!) && isSubmodulePath(m[2]!)) links.push({ commit: m[1]!, path: m[2]! })
    }
    return links
  }

  private async addresses(dir: string, commit: string): Promise<Map<string, string | null>> {
    // Read from the commit: the file in the folder may be a symbolic link, or what someone is changing now
    const run = await this.opts.git(['-C', dir, 'cat-file', 'blob', `${commit}:${GITMODULES_FILE}`], { maxBytes: SUBMODULE_LIMITS.configBytes + 1 })
    return run.code === 0 && Buffer.byteLength(run.stdout) <= SUBMODULE_LIMITS.configBytes ? parseGitmodules(run.stdout) : new Map()
  }

  /** Puts the files of a connected submodule in its folder. */
  private async place(walk: Walk, repo: RunnerRepository, parent: string, link: Link, before: string | null): Promise<SubmoduleState> {
    const dir = join(parent, link.path)
    const there = folderState(parent, link.path)
    if (there === 'blocked') return 'unavailable'
    const own = there === 'files' && this.isOurs(walk, dir)
    if (there === 'files') {
      if (own) await putPointersBack(dir)
      const at = own ? (await this.opts.git(['-C', dir, 'rev-parse', 'HEAD'])).stdout.trim() : ''
      if (own && at === link.commit) return 'read'
      // A folder with files, where people work or that someone else made: it is read as it is
      const moves = own && (walk.follow || (at !== '' && at === before && (await this.unchanged(dir))))
      if (!moves) return existsSync(join(dir, '.git')) ? 'read' : 'unavailable'
    }
    const module = join(walk.modules, moduleName(repo))
    const started = this.now()
    const state = await this.alone(module, () => this.commitThere(repo, module, link.commit))
    if (state === 'read') {
      const run = own
        ? await this.opts.git(['-C', dir, 'checkout', '--detach', '--force', '--quiet', link.commit])
        : await this.alone(module, async () => {
          mkdirSync(dirname(dir), { recursive: true })
          // the entry of a folder that was deleted, or of a thread that ended, would refuse the same folder again
          await this.opts.git(['-C', module, 'worktree', 'prune'])
          return this.opts.git(['-C', module, 'worktree', 'add', '--detach', '--force', '--', dir, link.commit])
        })
      if (run.code !== 0) {
        this.log(repo, 'checkout', 'error', started)
        return 'unavailable'
      }
    }
    this.log(repo, 'checkout', state === 'read' ? 'ok' : state, started)
    return state
  }

  /** Whether the clone at `module` has `commit`, after making or fetching it. */
  private async commitThere(repo: RunnerRepository, module: string, commit: string): Promise<SubmoduleState> {
    const has = async () => (await this.opts.git(['-C', module, 'cat-file', '-e', `${commit}^{commit}`])).code === 0
    const cloned = existsSync(join(module, 'HEAD'))
    if (cloned && (await has())) return 'read'
    const refused = await this.opts.access(repo)
    if (refused !== null) return 'unavailable'
    if (!cloned) {
      mkdirSync(dirname(module), { recursive: true, mode: 0o700 })
      if (((this.opts.free ?? freeBytes)(dirname(module)) ?? MIN_FREE_BYTES) < MIN_FREE_BYTES) return 'unavailable'
      const partial = `${module}.partial`
      const clone = async () => {
        rmSync(partial, { recursive: true, force: true })
        return this.opts.git(['clone', '--bare', '--filter=blob:none', '--quiet', '--', repo.cloneUrl, partial])
      }
      let run = await clone()
      if (run.code !== 0 && (await this.opts.retry?.(repo, run.stderr))) run = await clone()
      if (run.code !== 0) {
        rmSync(partial, { recursive: true, force: true })
        return 'unavailable'
      }
      // a bare clone has no place for the remote's branches: later fetches go there, never over a branch made here
      await this.opts.git(['-C', partial, 'config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*'])
      rmSync(module, { recursive: true, force: true })
      renameSync(partial, module)
      await this.opts.identity?.(repo, module)
      if (await has()) return 'read'
    }
    let fetched = await this.opts.git(['-C', module, 'fetch', '--quiet', '--prune', 'origin'])
    if (fetched.code !== 0 && (await this.opts.retry?.(repo, fetched.stderr))) fetched = await this.opts.git(['-C', module, 'fetch', '--quiet', '--prune', 'origin'])
    if (await has()) return 'read'
    if (fetched.code !== 0) return 'unavailable'
    // on no branch any more: a host that still has it gives it by its id
    await this.opts.git(['-C', module, 'fetch', '--quiet', 'origin', commit])
    return (await has()) ? 'read' : 'commit_missing'
  }

  /** Whether nobody changed a file in the folder; its own submodules do not count, they are moved after it. */
  private async unchanged(dir: string): Promise<boolean> {
    const run = await this.opts.git(['-C', dir, 'status', '--porcelain', '--ignore-submodules=all'])
    return run.code === 0 && run.stdout === ''
  }

  /** Whether the folder is a worktree of one of the clones here. */
  private isOurs(walk: Walk, dir: string): boolean {
    try {
      const said = /^gitdir: (.+)$/m.exec(readFileSync(join(dir, '.git'), 'utf8'))?.[1]?.trim()
      return !!said && real(isAbsolute(said) ? said : resolve(dir, said)).startsWith(real(walk.modules) + sep)
    } catch {
      return false
    }
  }

  /** Takes away the folders of submodules that the checkout does not have any more. */
  private async removeOld(walk: Walk, dir: string): Promise<void> {
    let modules: string[]
    try {
      modules = readdirSync(walk.modules).filter(name => name.endsWith('.git'))
    } catch {
      return
    }
    const root = real(dir) + sep
    for (const name of modules) {
      const module = join(walk.modules, name)
      const listed = await this.opts.git(['-C', module, 'worktree', 'list', '--porcelain', '-z'])
      for (const entry of listed.stdout.split('\0')) {
        if (!entry.startsWith('worktree ')) continue
        const at = real(entry.slice('worktree '.length))
        if (at.startsWith(root) && !at.startsWith(join(root, '.git') + sep) && !walk.folders.has(at)) await this.opts.git(['-C', module, 'worktree', 'remove', '--force', '--force', '--', at])
      }
    }
  }

  private async alone<T extends SubmoduleState | SubmoduleGitRun>(module: string, work: () => Promise<T>): Promise<T> {
    const before = this.running.get(module)
    const mine = (async () => {
      await before?.catch(() => undefined)
      return work()
    })()
    const kept = mine.then(() => 'read' as const, () => 'unavailable' as const)
    this.running.set(module, kept)
    try {
      return await mine
    } finally {
      if (this.running.get(module) === kept) this.running.delete(module)
    }
  }

  private log(repo: RunnerRepository, action: string, result: string, started: number): void {
    logEvent('github.submodule', { repository: repo.fullName, action, result, seconds: Math.round((this.now() - started) / 100) / 10 }, result === 'ok' ? 'info' : 'warn')
  }
}

/** What is at a submodule's folder; `blocked`: a file, a symbolic link on the way, or files without a `.git`. */
function folderState(root: string, path: string): 'empty' | 'files' | 'blocked' {
  let at = root
  for (const part of path.split('/')) {
    at = join(at, part)
    let stat
    try {
      stat = lstatSync(at)
    } catch {
      return 'empty'
    }
    if (!stat.isDirectory()) return 'blocked'
  }
  return readdirSync(at).length === 0 ? 'empty' : 'files'
}
