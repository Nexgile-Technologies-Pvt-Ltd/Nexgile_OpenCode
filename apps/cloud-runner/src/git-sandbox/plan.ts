/**
 * RUN-21: what one `git` call of the runner needs from its sandbox. The shim (`shim.ts`) sends the call's argv,
 * working directory and environment; the runner answers with how to run it (`server.ts`). This file holds the
 * decision only, with no I/O but `existsSync`, `realpathSync` and the reads of `.git` files and worktree lists.
 *
 * Every call runs in bubblewrap (RUN-16's launcher, `purpose: 'other'`) but the ones that read nothing of a
 * repository (`git --version`, `--exec-path`, `--html-path`, `--man-path`, `--info-path`). Inside, the working
 * directory stays read-only and only these are writable:
 *
 * - the folder the call works in (after `-C`) when it is in a repository, `--git-dir`, `--work-tree`, `GIT_DIR`,
 *   `GIT_WORK_TREE`, `GIT_COMMON_DIR`, `GIT_OBJECT_DIRECTORY` and the folder of `GIT_INDEX_FILE`: the runner named
 *   them; never `/` nor a folder that holds a hidden one (the data or home folder);
 * - the git folders a commit there writes (`gitWriteFolders`: a linked worktree's own folder and the repository's),
 *   when they neither are, hold nor sit in a hidden folder: a command could have written the `.git` file that names
 *   them;
 * - what the subcommand creates or removes: `clone`'s and `init`'s target, `worktree add`'s, `move`'s and
 *   `remove`'s folder (the nearest folder that exists, for a target that does not yet).
 *
 * The repository's linked worktrees are shown read-only (with the same check), so `git worktree prune` and
 * `git worktree list` see the thread worktrees in the hidden config folder instead of pruning them. Files a call
 * names by absolute path (`git apply /tmp/x.patch`) are shown read-only.
 *
 * A call for a person of the workspace (PRQ-6: the Changes panel) names the credential socket of that person's own folder in place
 * of the runner's; the folder is shown read-only.
 *
 * Network: the subcommands that talk to a remote, and those that read file contents (which a partial clone may
 * fetch on demand, `--filter=blob:none`), get the sandbox's `limited` network (the workspace's egress limit, through
 * the session proxy); the rest get none at all.
 */
import { existsSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { commonGitDir, gitWriteFolders, linkedWorktreeFolders, overlapsAny } from '@nexgile/shared/sandbox'

export interface GitCall {
  argv: string[]
  cwd: string
  env: Record<string, string>
}

export interface GitPlanContext {
  /** Every path the runner hides from commands (`runnerHiddenPaths` and `sensitivePaths`), whether it exists or not. */
  hidden: readonly string[]
  /**
   * Folders inside a hidden one where a repository's own records may point (the thread worktrees,
   * `<config>/worktrees`): a linked worktree there is shown read-only.
   */
  worktreeRoots: readonly string[]
  /** The folder of the sessions' and the people's own Git access (`RunnerSandboxPaths.sessionGitDir`). */
  sessionGitDir?: string
}

export type GitCallPlan =
  | { mode: 'direct'; subcommand: string; reason: 'no_repository' }
  | {
    mode: 'sandbox'
    subcommand: string
    network: 'limited' | 'blocked'
    /** Where the call works, after every `-C`. */
    workDir: string
    writable: string[]
    readable: string[]
  }

/** Global options that print something and exit before Git reads any repository or configuration. */
const NO_REPOSITORY_OPTIONS = new Set(['--version', '-v', '--exec-path', '--html-path', '--man-path', '--info-path'])
/** Global options followed by a value in the next argument. */
const GLOBAL_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source', '--list-cmds'])

/**
 * Subcommands that never read a file's contents nor talk to a remote: they run with no network. Everything else
 * (unknown subcommands and aliases too) gets the limited network: a partial clone fetches a missing blob on demand.
 */
export const OFFLINE_SUBCOMMANDS: ReadonlySet<string> = new Set([
  'status', 'rev-parse', 'symbolic-ref', 'show-ref', 'for-each-ref', 'branch', 'config', 'var', 'check-ignore',
  'check-ref-format', 'ls-files', 'ls-tree', 'merge-base', 'rev-list', 'commit', 'add', 'rm', 'mv', 'update-index',
  'update-ref', 'write-tree', 'commit-tree', 'hash-object', 'mktree', 'count-objects', 'tag', 'init', 'stripspace',
  'interpret-trailers', 'name-rev', 'describe', 'cherry', 'reflog', 'check-attr', 'mailinfo', 'column',
])

/** `worktree` subcommands that check files out (and so may fetch); the rest work offline. */
const WORKTREE_ONLINE = new Set(['add'])

function real(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** The nearest folder of `path` (itself included) that exists, resolved. */
export function nearestExisting(path: string): string {
  let dir = resolve(path)
  for (let i = 0; i < 256; i++) {
    if (isDirectory(dir)) return real(dir)
    const parent = dirname(dir)
    if (parent === dir) return dir
    dir = parent
  }
  return dir
}

/** `--name=value` or `--name value`: the value and how many arguments it took, or null when `arg` is not `name`. */
function optionValue(args: readonly string[], i: number, name: string): { value: string; used: number } | null {
  const arg = args[i]!
  if (arg === name) return args[i + 1] === undefined ? null : { value: args[i + 1]!, used: 2 }
  if (arg.startsWith(`${name}=`)) return { value: arg.slice(name.length + 1), used: 1 }
  return null
}

interface Parsed {
  /** The global options that end the call before any repository is read. */
  noRepository: boolean
  chdirs: string[]
  gitDir?: string
  workTree?: string
  subcommand: string
  rest: string[]
}

/** The options before the subcommand (`git [<options>] <command> [<args>]`), as `git.c`'s `handle_options` reads them. */
export function parseGitArgv(argv: readonly string[]): Parsed {
  const out: Parsed = { noRepository: false, chdirs: [], subcommand: '', rest: [] }
  let i = 0
  while (i < argv.length) {
    const arg = argv[i]!
    if (!arg.startsWith('-') || arg === '-') break
    if (arg === '--') {
      i++
      break
    }
    if (NO_REPOSITORY_OPTIONS.has(arg)) {
      out.noRepository = true
      i++
      continue
    }
    const named = ['--git-dir', '--work-tree'] as const
    let matched = false
    for (const name of named) {
      const v = optionValue(argv, i, name)
      if (v) {
        if (name === '--git-dir') out.gitDir = v.value
        else out.workTree = v.value
        i += v.used
        matched = true
        break
      }
    }
    if (matched) continue
    if (arg === '-C') {
      if (argv[i + 1] !== undefined && argv[i + 1] !== '') out.chdirs.push(argv[i + 1]!)
      i += 2
      continue
    }
    if (GLOBAL_WITH_VALUE.has(arg)) {
      i += 2
      continue
    }
    // `-c name=value` glued (`-cname=value` is not Git's), `--namespace=x`, `--exec-path=<dir>`, flags
    i++
  }
  out.subcommand = argv[i] ?? ''
  out.rest = argv.slice(i + 1)
  return out
}

/** The arguments of `rest` that are not options, for subcommands whose options this lists with their values. */
function positionals(rest: readonly string[], withValue: ReadonlySet<string>): string[] {
  const out: string[] = []
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!
    if (arg === '--') {
      out.push(...rest.slice(i + 1))
      break
    }
    if (arg.startsWith('--')) {
      if (!arg.includes('=') && withValue.has(arg)) i++
      continue
    }
    if (arg.startsWith('-') && arg.length > 1) {
      if (withValue.has(arg)) i++
      continue
    }
    out.push(arg)
  }
  return out
}

const CLONE_WITH_VALUE = new Set([
  '-o', '--origin', '-b', '--branch', '-u', '--upload-pack', '--reference', '--reference-if-able', '--separate-git-dir',
  '--depth', '--shallow-since', '--shallow-exclude', '-j', '--jobs', '--filter', '--template', '-c', '--config',
  '--server-option', '--bundle-uri', '--revision', '--ref-format',
])
const INIT_WITH_VALUE = new Set(['--template', '--separate-git-dir', '--object-format', '--ref-format', '-b', '--initial-branch', '--shared'])
const WORKTREE_WITH_VALUE = new Set(['-b', '-B', '--reason', '--expire'])

/** Git's own name for a clone without a target: the last part of the URL or path, without `.git`. */
export function humanishName(source: string): string {
  const trimmed = source.replace(/[/\\]+$/, '').replace(/\.git$/, '').replace(/[/\\]+$/, '')
  const last = trimmed.split(/[/\\:]/).pop() ?? ''
  return last.replace(/\.bundle$/, '') || 'repository'
}

/** The plan for one call. */
export function planGitCall(call: GitCall, ctx: GitPlanContext): GitCallPlan {
  const parsed = parseGitArgv(call.argv)
  const subcommand = parsed.subcommand
  if (parsed.noRepository) return { mode: 'direct', subcommand, reason: 'no_repository' }

  let workDir = resolve(call.cwd)
  for (const dir of parsed.chdirs) workDir = resolve(workDir, dir)
  const at = (value: string) => (isAbsolute(value) ? resolve(value) : resolve(workDir, value))

  // Folders the runner named: writable as they are. The folder the call works in only when it is in a repository
  // (or is `init`'s target): `git clone` and `git ls-remote` started in the runner's own folder never write it.
  const named: string[] = []
  const gitDir = parsed.gitDir ?? call.env.GIT_DIR
  if (subcommand !== 'clone' && commonGitDir(workDir) !== null) named.push(workDir)
  const workTree = parsed.workTree ?? call.env.GIT_WORK_TREE
  for (const value of [gitDir, workTree, call.env.GIT_COMMON_DIR, call.env.GIT_OBJECT_DIRECTORY]) if (value) named.push(at(value))
  if (call.env.GIT_INDEX_FILE) named.push(dirname(at(call.env.GIT_INDEX_FILE)))

  // What the subcommand creates or removes
  const rest = parsed.rest
  if (subcommand === 'clone') {
    const [source, target] = positionals(rest, CLONE_WITH_VALUE)
    if (source) named.push(nearestExisting(target ? at(target) : resolve(workDir, humanishName(source))))
    for (let i = 0; i < rest.length; i++) {
      const v = optionValue(rest, i, '--separate-git-dir')
      if (v) named.push(nearestExisting(at(v.value)))
    }
  } else if (subcommand === 'init') {
    const [target] = positionals(rest, INIT_WITH_VALUE)
    named.push(nearestExisting(target ? at(target) : workDir))
    for (let i = 0; i < rest.length; i++) {
      const v = optionValue(rest, i, '--separate-git-dir')
      if (v) named.push(nearestExisting(at(v.value)))
    }
  } else if (subcommand === 'worktree') {
    const [action, ...paths] = positionals(rest, WORKTREE_WITH_VALUE)
    if (action === 'add' && paths[0]) named.push(nearestExisting(at(paths[0])))
    if ((action === 'remove' || action === 'move') && paths[0]) named.push(nearestExisting(dirname(at(paths[0]))))
    if (action === 'move' && paths[1]) named.push(nearestExisting(dirname(at(paths[1]))))
  }

  // Never `/` nor a folder that holds a hidden one (the data folder, the home folder): writable, it would let the
  // command write the runner's code or files beside what is hidden
  const holdsHidden = (path: string) => path === '/' || ctx.hidden.some(hidden => resolve(hidden).startsWith(`${path}/`))
  const writable = new Set<string>()
  for (const path of named) {
    if (!existsSync(path)) continue
    const resolved = real(path)
    if (!holdsHidden(resolved)) writable.add(resolved)
  }

  // Named by the repository's own files: only when clear of every hidden folder (a thread worktree's own git
  // folder is in its checkout, in the workspace root)
  const repoDir = workTree ? at(workTree) : workDir
  const clear = (path: string) => !overlapsAny(path, ctx.hidden)
  const covered = (path: string, by: Iterable<string> = writable) => [...by].some(dir => path === dir || path.startsWith(`${dir}/`))
  const written = gitWriteFolders(repoDir).filter(path => clear(path) && !covered(path))
  for (const path of written) if (!covered(path, written.filter(other => other !== path))) writable.add(path)

  // Shown read-only when clear of every hidden folder, or inside a worktree root (a thread worktree)
  const roots = ctx.worktreeRoots.map(root => real(root))
  const bindable = (path: string) => clear(path) || roots.some(root => path.startsWith(`${root}/`))
  const readable = new Set<string>()
  const common = gitDir ? (isDirectory(at(gitDir)) ? real(at(gitDir)) : null) : commonGitDir(repoDir)
  if (common && clear(common)) {
    for (const folder of linkedWorktreeFolders(common)) if (!covered(folder) && bindable(folder)) readable.add(folder)
  }
  // Files and folders named by absolute path (a patch, a local clone's source, a worktree to lock): read-only
  for (const arg of rest) {
    const value = arg.startsWith('--') && arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : arg
    if (!isAbsolute(value) || !existsSync(value)) continue
    const path = real(value)
    if (!covered(path) && bindable(path)) readable.add(path)
  }

  // The folder of a session's Git access, or the one of the runner's own commits, which only a setting names (PRQ-7)
  for (const [name, value = ''] of Object.entries(call.env)) {
    if (name !== 'NEXGILE_GIT_CREDENTIAL_SOCKET' && !name.startsWith('GIT_CONFIG_VALUE_')) continue
    const own = dirname(value)
    if (ctx.sessionGitDir && dirname(own) === ctx.sessionGitDir && existsSync(own)) readable.add(own)
  }

  const action = subcommand === 'worktree' ? positionals(rest, WORKTREE_WITH_VALUE)[0] : undefined
  const offline = OFFLINE_SUBCOMMANDS.has(subcommand) || (subcommand === 'worktree' && !WORKTREE_ONLINE.has(action ?? ''))
  return {
    mode: 'sandbox',
    subcommand: subcommand || '(none)',
    network: offline ? 'blocked' : 'limited',
    workDir,
    // A named folder inside another stays: the sandbox shows the checkouts of an organisation's skills read-only between
    // the two
    writable: [...writable],
    readable: [...readable].filter(path => !writable.has(path)),
  }
}

/** For logs and metrics: the subcommand when it is one of Git's (a word), else `other`. */
export function subcommandLabel(subcommand: string): string {
  return /^[a-z][a-z0-9-]{0,30}$/.test(subcommand) ? subcommand : 'other'
}
