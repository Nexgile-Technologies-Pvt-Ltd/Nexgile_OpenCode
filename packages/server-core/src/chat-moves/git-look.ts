/**
 * What stands in a folder of Git, read without writing anything there (CLI-5): the commit, the branch, what is staged,
 * what is changed, what is ignored. `git-pack.ts` puts it into the file that travels, `git-apply.ts` makes it again.
 */
import { lstat, mkdtemp, readFile, readlink, rm, mkdir, writeFile, copyFile } from 'node:fs/promises'
import { devNull, tmpdir } from 'node:os'
import { basename, isAbsolute, join, resolve } from 'node:path'
import type { PackedIndexEntry } from '@nexgile/shared/chat-moves/types'
import { gitProgramOf, gitRestsText } from '@nexgile/shared/git/own-programs'
import { git, gitLine, gitSays, MoveGitError, nameOf, zeroEnded } from './git-call'
import { readProjectFile, readProjectPieces } from '@nexgile/shared/agent/project-files'

/** A folder that Git does not know: no commit and no index, and `git status` of an empty repository names its files. */
export interface GitPlace {
  /** The top of the working folder. */
  root: string
  /** The Git folder of this worktree, and the one that all worktrees share. */
  gitDir: string
  commonDir: string
}

export interface ChangedPath {
  path: string
  /** `?` new, `M` changed, `D` deleted, `T` another kind, `A` only announced (`git add -N`), `U` a conflict. */
  change: '?' | 'M' | 'D' | 'T' | 'A' | 'U'
  /** Its mode in the working folder; `000000` when it is gone. */
  mode: string
}

export interface GitState extends GitPlace {
  head: string | null
  branch: string | null
  objectFormat: 'sha1' | 'sha256'
  index: PackedIndexEntry[]
  intentToAdd: string[]
  /** Files whose content in the folder is not the one of the index. Submodules are not among them. */
  changed: ChangedPath[]
  /** Submodules that stand elsewhere than their repository pins, or that hold changes. */
  submodules: string[]
  /** The lines of `git status --porcelain=v2`. */
  status: string[]
  nested: string[]
  /** Files whose name is no text: they can not be named to the other side. */
  unnameable: number
  underWay: Record<string, string>
  busy: boolean
}

const NO_FILE = '000000'
const LINK = '120000'
const SUBMODULE = '160000'
const isNothing = (sha: string) => /^0+$/.test(sha)

/** What Git keeps while a merge, a cherry-pick or a revert waits for a person, and that a commit then uses. */
const UNDER_WAY = ['MERGE_HEAD', 'MERGE_MSG', 'MERGE_MODE', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'SQUASH_MSG']
/** A row of steps: what is left of it stands in files that name this computer, so it is finished here first. */
const BUSY = ['rebase-merge', 'rebase-apply', 'sequencer', 'BISECT_LOG']

/**
 * Where Git keeps what belongs to a folder; null when it is in no repository. Throws where Git could start a program of a
 * folder that nobody trusts. `isOwnCommand`: a person typed a command about Git in that folder, so it does what Git would do.
 */
export async function gitPlaceOf(folder: string, { isOwnCommand = false } = {}): Promise<GitPlace | null> {
  const program = isOwnCommand ? null : gitProgramOf(folder)
  if (program) throw new MoveGitError(gitRestsText(program), ['rev-parse'])
  // One question instead of three: in a workspace each call of Git starts a sandbox. A name with a line break in it is asked one by one
  const ASKED = ['--show-toplevel', '--absolute-git-dir', '--git-common-dir']
  const said = await gitLine(folder, ['rev-parse', ...ASKED])
  if (!said) return null
  const lines = said.split('\n')
  const [root, gitDir, commonDir] = lines.length === ASKED.length ? lines : await Promise.all(ASKED.map(what => gitLine(folder, ['rev-parse', what])))
  if (!root) return null
  if (!gitDir || !commonDir) return null
  return { root: resolve(root), gitDir: resolve(gitDir), commonDir: isAbsolute(commonDir) ? resolve(commonDir) : resolve(folder, commonDir) }
}

export const inFolder = (root: string, path: string): string => join(root, ...path.split('/'))

const exists = async (path: string) => (await lstat(path).catch(() => null)) !== null

/** Reads the whole state. `env`: where Git finds its own folder, for a folder that is no repository. */
export async function readGitState(place: GitPlace, env: Record<string, string> = {}): Promise<GitState> {
  const { root, gitDir } = place
  const call = { env }
  const [statusOutput, busy, underWay] = await Promise.all([
    git(root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--ignored=no', '--no-renames', '--ignore-submodules=none', '--no-ahead-behind'], call),
    Promise.all(BUSY.map(name => exists(join(gitDir, name)))).then(all => all.some(Boolean)),
    Promise.all(UNDER_WAY.map(async name => [name, await readFile(join(gitDir, name), 'utf8').catch(() => null)] as const)),
  ])
  // Its first lines: `# branch.oid <commit or (initial)>` and `# branch.head <branch or (detached)>`, and what is known of its upstream
  const all = zeroEnded(statusOutput)
  const isHeader = (bytes: Buffer) => bytes[0] === 0x23 && bytes[1] === 0x20
  const headers = new Map(all.filter(isHeader).map(bytes => bytes.toString('utf8').split(' ')).map(([, name, ...value]) => [name!, value.join(' ')]))
  const oid = headers.get('branch.oid') ?? ''
  const head = /^[0-9a-f]+$/.test(oid) ? oid : null
  const named = headers.get('branch.head') ?? '(detached)'
  // A branch may have that very name
  const branch = named === '(detached)' ? await gitLine(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'], call) : named
  const isLong = head ? head.length === 64 : (await gitLine(root, ['rev-parse', '--show-object-format'], call)) === 'sha256'
  const state: GitState = {
    ...place, head, branch, objectFormat: isLong ? 'sha256' : 'sha1',
    index: [], intentToAdd: [], changed: [], submodules: [], status: [], nested: [], unnameable: 0, busy,
    underWay: Object.fromEntries(underWay.filter((entry): entry is [string, string] => entry[1] !== null)),
  }
  // A message without a merge, a cherry-pick or a revert is one that `git commit` left behind
  if (!Object.keys(state.underWay).some(name => name.endsWith('_HEAD') || name === 'SQUASH_MSG')) state.underWay = {}

  let isStaged = false
  let isOpen = false
  for (const bytes of all) {
    if (isHeader(bytes)) continue
    const line = nameOf(bytes)
    if (line === null) {
      state.unnameable++
      isStaged = isOpen = true
      continue
    }
    const kind = line[0]
    if (kind === '?') {
      const path = line.slice(2)
      // A folder that is a repository of its own: Git does not look into it, and neither does this
      if (path.endsWith('/')) state.nested.push(path)
      else {
        const stat = await lstat(inFolder(root, path)).catch(() => null)
        if (!stat) continue
        state.changed.push({ path, change: '?', mode: stat.isSymbolicLink() ? LINK : (stat.mode & 0o111) !== 0 && process.platform !== 'win32' ? '100755' : '100644' })
        state.status.push(line)
      }
      continue
    }
    if (kind !== '1' && kind !== 'u') continue
    // `1 XY sub mH mI mW hH hI path` and `u XY sub m1 m2 m3 mW h1 h2 h3 path`: a path may hold spaces, so only the first ones count
    const words = kind === '1' ? 8 : 10
    let at = 0
    for (let n = 0; n < words; n++) at = line.indexOf(' ', at) + 1
    const path = line.slice(at)
    const parts = line.slice(0, at - 1).split(' ')
    const [, xy = '..', sub = 'N...'] = parts
    const mode = (kind === '1' ? parts[5] : parts[6]) ?? NO_FILE
    state.status.push(line)
    if (kind === 'u') isOpen = true
    if (xy[0] !== '.' || xy[1] === 'A') isStaged = true
    if (sub.startsWith('S')) {
      if (xy[1] !== '.') state.submodules.push(path)
      continue
    }
    if (kind === 'u') {
      state.changed.push({ path, change: 'U', mode })
      continue
    }
    const change = xy[1]
    if (change === '.' || change === undefined) continue
    if (change === 'A') state.intentToAdd.push(path)
    state.changed.push({ path, change: mode === NO_FILE ? 'D' : change === 'A' || change === 'T' ? change : 'M', mode })
  }
  if (isStaged || isOpen) state.index = await indexOf(root, head, call.env, isOpen)
  const announced = new Set(state.intentToAdd)
  // Announced files are not in the index yet: Git shows them with the empty file, and they are announced again instead
  if (announced.size) state.index = state.index.filter(entry => !announced.has(entry.path))
  return state
}

/** What the index holds that `commit` does not hold, and the other way round. `isOpen`: there may be files in conflict. */
export async function indexOf(root: string, commit: string | null, env: Record<string, string> = {}, isOpen = true): Promise<PackedIndexEntry[]> {
  const entries: PackedIndexEntry[] = []
  const conflicts: PackedIndexEntry[] = []
  // Without a commit everything in the index is new
  const listed = commit === null ? ['ls-files', '-s', '-z'] : ['diff-index', '--cached', '--raw', '-z', '--no-renames', '--no-abbrev', '--ignore-submodules=none', commit, '--']
  const [open, differs] = await Promise.all([isOpen ? git(root, ['ls-files', '-u', '-z'], { env }) : Buffer.alloc(0), git(root, listed, { env })])
  for (const bytes of zeroEnded(open)) {
    const line = nameOf(bytes)
    const match = line === null ? null : /^(\d{6}) ([0-9a-f]+) ([123])\t([\s\S]+)$/.exec(line)
    if (match) conflicts.push({ path: match[4]!, mode: match[1]!, sha: match[2]!, stage: Number(match[3]) as 1 | 2 | 3 })
  }
  const inConflict = new Set(conflicts.map(entry => entry.path))
  if (commit === null) {
    for (const bytes of zeroEnded(differs)) {
      const line = nameOf(bytes)
      const match = line === null ? null : /^(\d{6}) ([0-9a-f]+) 0\t([\s\S]+)$/.exec(line)
      if (match) entries.push({ path: match[3]!, mode: match[1]!, sha: match[2]!, stage: 0 })
    }
    return [...entries, ...conflicts]
  }
  const parts = zeroEnded(differs)
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const path = nameOf(parts[i + 1]!)
    const match = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])/.exec(parts[i]!.toString('latin1'))
    if (path === null || !match || match[5] === 'U' || inConflict.has(path)) continue
    entries.push({ path, mode: match[2]!, sha: match[5] === 'D' || isNothing(match[4]!) ? null : match[4]!, stage: 0 })
  }
  return [...entries, ...conflicts]
}

/** Ignored files and folders, a folder that is ignored as a whole as one line that ends in `/`. */
export async function ignoredIn(root: string, env: Record<string, string> = {}): Promise<string[]> {
  const output = await git(root, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '--no-empty-directory', '-z'], { env })
  const names = zeroEnded(output).map(nameOf).filter((name): name is string => name !== null)
  // First what a program reads (`.env`), then the rest; a person looks at the first lines
  const weight = (name: string) => (name.endsWith('/') ? 2 : /(^|\/)\.env[^/]*$/.test(name) ? 0 : 1) * 10 + Math.min(9, name.split('/').length)
  return names.sort((a, b) => weight(a) - weight(b) || (a < b ? -1 : 1))
}

/** Files that Git was told to pass over (`--assume-unchanged`, `--skip-worktree`) and that differ all the same: often somebody's own settings. */
export async function hiddenChanges(root: string): Promise<string[]> {
  const found: string[] = []
  let looked = 0
  for (const bytes of zeroEnded(await git(root, ['ls-files', '-v', '-z']))) {
    const line = nameOf(bytes)
    if (line === null || !/^[a-zS] /.test(line)) continue
    const path = line.slice(2)
    const stat = await lstat(inFolder(root, path)).catch(() => null)
    if (!stat?.isFile() || ++looked > 500) continue
    const [now, known] = await Promise.all([
      gitLine(root, ['hash-object', `--path=${path}`, '--', inFolder(root, path)]),
      gitLine(root, ['rev-parse', '--verify', '--quiet', `:${path}`]),
    ])
    if (now !== null && known !== null && now !== known) found.push(path)
  }
  return found
}

/** Commits of HEAD that no remote of this repository has, the newest first. */
export async function ownCommits(state: Pick<GitState, 'root' | 'head'>, limit = 5_000): Promise<string[]> {
  if (!state.head) return []
  return (await git(state.root, ['rev-list', `--max-count=${limit}`, state.head, '--not', '--remotes', '--'])).toString('latin1').split('\n').filter(Boolean)
}

/** The same, each with its parents and its first line. */
export async function ownWithTitles(state: Pick<GitState, 'root' | 'head'>, limit = 5_000): Promise<Array<{ sha: string; parents: string[]; title: string }>> {
  if (!state.head) return []
  const lines = (await git(state.root, ['rev-list', '--format=%P%x00%s', `--max-count=${limit}`, state.head, '--not', '--remotes', '--'])).toString('utf8').split('\n')
  const own: Array<{ sha: string; parents: string[]; title: string }> = []
  // `commit <sha>`, then the line that was asked for
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const [parents = '', title = ''] = lines[i + 1]!.split('\0')
    own.push({ sha: lines[i]!.slice('commit '.length), parents: parents.split(' ').filter(Boolean), title })
  }
  return own
}

export interface ObjectOfCommits { sha: string; path: string; size: number }

/** The files that commits bring along: what `wants` reach and `not` do not, each content once, with one of its names. */
export async function filesOfCommits(root: string, wants: readonly string[], not: readonly string[], env: Record<string, string> = {}): Promise<ObjectOfCommits[]> {
  return (await broughtBy(root, wants, not, env)).files
}

/** The same with every name: the same content may lie in two files, and Git names an object only once. `wants` are commits. */
export async function namesOfCommits(root: string, wants: readonly string[], not: readonly string[]): Promise<ObjectOfCommits[]> {
  const { files, commits } = await broughtBy(root, wants, not)
  if (files.length === 0) return []
  const known = new Map(files.map(file => [file.sha, { size: file.size, paths: new Set([file.path]) }]))
  const changes = zeroEnded(await git(root, ['diff-tree', '--stdin', '--root', '-m', '-r', '-z', '--raw', '--no-commit-id', '--no-abbrev', '--no-renames'], { input: `${commits.join('\n')}\n` }))
  // `:<mode> <mode> <sha> <sha> <what>`, then its name
  for (let i = 0; i + 1 < changes.length; i += 2) {
    const name = nameOf(changes[i + 1]!)
    if (name !== null) known.get(changes[i]!.toString('latin1').split(' ')[3]!)?.paths.add(name)
  }
  return [...known].flatMap(([sha, { size, paths }]) => [...paths].map(path => ({ sha, path, size })))
}

async function broughtBy(root: string, wants: readonly string[], not: readonly string[], env: Record<string, string> = {}): Promise<{ files: ObjectOfCommits[]; commits: string[] }> {
  if (wants.length === 0) return { files: [], commits: [] }
  const input = [...wants, ...(not.length ? ['--not', ...not] : [])].join('\n') + '\n'
  const paths = new Map<string, string>()
  const commits: string[] = []
  for (const bytes of (await git(root, ['rev-list', '--objects', '--stdin'], { input, env })).toString('latin1').split('\n')) {
    const space = bytes.indexOf(' ')
    if (space === -1 && bytes) commits.push(bytes)
    if (space <= 0 || space === bytes.length - 1) continue
    const sha = bytes.slice(0, space)
    const name = nameOf(Buffer.from(bytes.slice(space + 1), 'latin1'))
    if (name !== null && !paths.has(sha)) paths.set(sha, name)
  }
  if (paths.size === 0) return { files: [], commits }
  const files: ObjectOfCommits[] = []
  for (const line of (await git(root, ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], { input: [...paths.keys()].join('\n') + '\n', env })).toString('latin1').split('\n')) {
    const [sha, type, size] = line.split(' ')
    if (type === 'blob' && sha) files.push({ sha, path: paths.get(sha)!, size: Number(size) })
  }
  return { files, commits }
}

/** The content of many files of Git at once, in the order asked for. */
export async function* contentsOf(root: string, shas: readonly string[], env: Record<string, string> = {}): AsyncGenerator<{ sha: string; content: Buffer }> {
  // In portions, so that never more than some megabytes are in memory
  const PORTION = 200
  for (let at = 0; at < shas.length; at += PORTION) {
    const output = await git(root, ['cat-file', '--batch=%(objectname) %(objectsize)'], { input: shas.slice(at, at + PORTION).join('\n') + '\n', env })
    for (let from = 0; from < output.length;) {
      const end = output.indexOf(10, from)
      const [sha = '', size = ''] = output.toString('latin1', from, end).split(' ')
      from = end + 1
      if (!/^\d+$/.test(size)) continue
      const length = Number(size)
      yield { sha, content: output.subarray(from, from + length) }
      from += length + 1
    }
  }
}

/**
 * What a changed file holds for somebody who has neither the settings of this computer nor its programs, or null when that
 * is the file as it lies there. Windows writes line ends of its own (`core.autocrlf`) that no file of the repository speaks
 * of: elsewhere every line would be a change. And a file that a program of this computer decrypts (`filter`) goes as the
 * repository keeps it.
 */
export class ContentElsewhere {
  private folder: string | null = null
  private readonly ofAttributes = new Map<string, { text: boolean; filter: string | null }>()
  private autocrlf = false
  private readonly programs = new Map<string, Promise<boolean>>()

  constructor(private readonly state: GitPlace) {}

  /** Asks Git once for all paths. */
  async prepare(paths: readonly string[]): Promise<void> {
    if (paths.length === 0) return
    const { root } = this.state
    this.autocrlf = /^(true|input|yes|on|1)$/i.test((await gitLine(root, ['config', '--get', 'core.autocrlf'])) ?? '')
    // Without the person's own attributes: only what stands in the repository goes along
    const answer = zeroEnded(await git(root, ['-c', `core.attributesFile=${devNull}`, 'check-attr', '--stdin', '-z', 'text', 'eol', 'filter', 'working-tree-encoding'], { input: `${paths.join('\0')}\0` }))
    for (let i = 0; i + 2 < answer.length; i += 3) {
      const [path, attribute, value] = [answer[i]!, answer[i + 1]!, answer[i + 2]!].map(part => part.toString('utf8')) as [string, string, string]
      const known = this.ofAttributes.get(path) ?? { text: false, filter: null }
      if (attribute === 'filter') known.filter = value === 'unspecified' || value === 'unset' || value === 'lfs' ? null : value
      else if (value !== 'unspecified') known.text = true
      this.ofAttributes.set(path, known)
    }
  }

  async of(path: string): Promise<Buffer | null> {
    const attributes = this.ofAttributes.get(path)
    if (!attributes) return null
    const { root } = this.state
    if (attributes.filter !== null) {
      const name = attributes.filter
      if (!this.programs.has(name)) {
        this.programs.set(name, Promise.all(['clean', 'process'].map(kind => gitLine(root, ['config', '--get', `filter.${name}.${kind}`]))).then(found => found.some(Boolean)))
      }
      return (await this.programs.get(name)) ? this.asKept(path) : null
    }
    if (!this.autocrlf || attributes.text || !(await holdsWindowsLineEnds(inFolder(root, path)))) return null
    return this.asKept(path)
  }

  /** What `git add` would keep: asked with an index and a store of objects of its own, so that nothing is added here. */
  private async asKept(path: string): Promise<Buffer | null> {
    const env = await this.store()
    await git(this.state.root, ['update-index', '--add', '--replace', '-z', '--stdin'], { input: `${path}\0`, env })
    const line = (await git(this.state.root, ['--literal-pathspecs', 'ls-files', '-s', '-z', '--', inFolder(this.state.root, path)], { env })).toString('utf8')
    const sha = /^\d{6} ([0-9a-f]+) 0\t/.exec(line)?.[1]
    return sha ? git(this.state.root, ['cat-file', 'blob', sha], { env }) : null
  }

  private async store(): Promise<Record<string, string>> {
    if (this.folder === null) {
      this.folder = await mkdtemp(join(tmpdir(), 'nexgile-move-'))
      const info = join(this.folder, 'objects', 'info')
      await mkdir(info, { recursive: true })
      await writeFile(join(info, 'alternates'), `${join(this.state.commonDir, 'objects')}\n`)
      await copyFile(join(this.state.gitDir, 'index'), join(this.folder, 'index')).catch(() => {})
    }
    return { GIT_INDEX_FILE: join(this.folder, 'index'), GIT_OBJECT_DIRECTORY: join(this.folder, 'objects') }
  }

  async close(): Promise<void> {
    if (this.folder !== null) await rm(this.folder, { recursive: true, force: true })
    this.folder = null
  }
}

async function holdsWindowsLineEnds(path: string): Promise<boolean> {
  let last = 0
  try {
    for await (const bytes of readProjectPieces(path)) {
      if (last === 13 && bytes[0] === 10) return true
      if (bytes.includes('\r\n')) return true
      last = bytes.at(-1) ?? 0
    }
  } catch { /* gone meanwhile: the pack notices */ }
  return false
}

/** The content of one path of the working folder: of a link, where it leads. */
export async function linkTarget(root: string, path: string): Promise<string | null> {
  const at = inFolder(root, path)
  const stat = await lstat(at).catch(() => null)
  // Without the right to make links Windows writes where it leads into a plain file
  return stat?.isSymbolicLink() ? readlink(at) : stat ? (await readProjectFile(at)).toString('utf8') : null
}

/** Addresses of the Git hosts, without a name or a password in them. */
export async function remotesOf(root: string): Promise<Array<{ name: string; url: string }>> {
  // `<key>\n<value>\0`; of two addresses the last one counts, as Git has it
  const urls = new Map<string, string>()
  for (const entry of ((await gitLine(root, ['config', '-z', '--get-regexp', '^remote\\..*\\.url$'])) ?? '').split('\0').filter(Boolean)) {
    const end = entry.indexOf('\n')
    if (end > 0) urls.set(entry.slice('remote.'.length, end - '.url'.length), entry.slice(end + 1).trim())
  }
  // A folder of this computer leads nowhere from there
  return [...urls].filter(([, url]) => url && !isFolderAddress(url)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, url]) => ({ name, url: withoutCredentials(url) }))
}

export function isFolderAddress(url: string): boolean {
  if (/^file:/i.test(url)) return true
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) return false
  // `git@host:path` has a colon before its first slash; `C:\…` is a drive
  return /^[a-z]:[\\/]/i.test(url) || !/^[^/\\]+:/.test(url)
}

export function withoutCredentials(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/i, (whole, scheme: string) => /^ssh/i.test(scheme) ? whole.replace(/:[^/@\s]*@$/, '@') : scheme)
}

export async function isAncestor(root: string, older: string, newer: string): Promise<boolean> {
  return gitSays(root, ['merge-base', '--is-ancestor', older, newer])
}

export const folderName = (path: string): string => basename(path) || 'folder'
export { LINK as LINK_MODE, SUBMODULE as SUBMODULE_MODE, NO_FILE as NO_FILE_MODE }
