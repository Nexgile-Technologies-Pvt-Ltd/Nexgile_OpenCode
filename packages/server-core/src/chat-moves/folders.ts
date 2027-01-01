/**
 * One folder of a chat that moves (CLI-5): what a person sees of it before anything is sent (`lookAtFolder`), and what
 * goes into the file that travels (`packFolder`). Both read the same state, and nothing is written into the folder.
 */
import { createReadStream } from 'node:fs'
import { lstat, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isKeyFileName, keyLines, looksLikeText } from '@nexgile/shared/chat-moves/keys'
import {
  CHAT_MOVE_MAX_BYTES, CHAT_MOVE_MAX_FILES,
  type KeyDecision, type MoveChangedFile, type MoveFolderLook, type MoveKeyFinding, type PackedFile, type PackedFolder, type PackedLargeFile,
} from '@nexgile/shared/chat-moves/types'
import { LFS_POINTER_MAX_BYTES, lfsPointerOf } from '@nexgile/shared/codebase-index/git-pointers'
import { git, gitLine, gitStream } from './git-call'
import {
  ContentElsewhere, contentsOf, filesOfCommits, folderName, gitPlaceOf, hiddenChanges, ignoredIn, indexOf, inFolder, LINK_MODE, linkTarget, namesOfCommits,
  ownCommits, ownWithTitles, readGitState, remotesOf, SUBMODULE_MODE, type ChangedPath, type GitState, type ObjectOfCommits,
} from './git-look'
import type { PackWriter } from './pack-file'
import { readProjectFile } from '@nexgile/shared/agent/project-files'

/** A text larger than this is not searched for keys; the person is told its name. */
const SEARCH_BYTES = 8 * 1024 * 1024
/** All commits that nobody has yet are searched up to here: a whole history without a Git host can be any size. */
const SEARCH_COMMITS_BYTES = 128 * 1024 * 1024
const SHOWN_FILES = 200
const SHOWN_IGNORED = 50

/** Folders without Git have no list of what to pass over, so the usual ones count. */
const PASSED_OVER = ['node_modules/', '.venv/', 'venv/', '__pycache__/', '.cache/', '.next/', 'dist/', 'target/', '.DS_Store', 'Thumbs.db', 'desktop.ini', '.env', '.env.*', '!.env.example']

export class FolderChangedError extends Error {
  constructor(readonly folder: string) {
    super('The folder changed while it was read.')
    this.name = 'FolderChangedError'
  }
}

/** A folder that is open for looking and packing. `close` removes what was made beside it. */
export interface OpenFolder {
  folder: string
  name: string
  plain: boolean
  /** Its place inside of another one, for a submodule. */
  at?: string
  inside?: number
  state: GitState
  /** Size and time of every changed file when it was read. */
  stamps: string
  env: Record<string, string>
  close(): Promise<void>
}

async function stampsOf(state: GitState): Promise<string> {
  const stamps = await inPortions(state.changed, async change => {
    const stat = await lstat(inFolder(state.root, change.path), { bigint: true }).catch(() => null)
    return stat ? `${stat.size}.${stat.mtimeNs}.${stat.ino}` : '-'
  })
  return stamps.join(',')
}

async function opening(state: GitState, rest: Omit<OpenFolder, 'state' | 'stamps' | 'folder' | 'name'>): Promise<OpenFolder> {
  return { folder: state.root, name: folderName(state.root), state, stamps: await stampsOf(state), ...rest }
}

/** Opens a folder. One that is no repository is read by Git all the same, with a repository beside it that knows nothing. */
export async function openFolder(folder: string): Promise<OpenFolder> {
  const place = await gitPlaceOf(folder)
  if (place) return opening(await readGitState(place), { plain: false, env: {}, close: async () => {} })
  const beside = await mkdtemp(join(tmpdir(), 'nexgile-move-'))
  try {
    const gitDir = join(beside, 'git')
    const env = { GIT_DIR: gitDir, GIT_WORK_TREE: folder }
    await git(folder, ['init', '--quiet', gitDir], { env: { GIT_DIR: gitDir, GIT_WORK_TREE: folder } })
    await writeFile(join(gitDir, 'info', 'exclude'), `${PASSED_OVER.join('\n')}\n`)
    const state = await readGitState({ root: folder, gitDir, commonDir: gitDir }, env)
    return await opening({ ...state, branch: null }, { plain: true, env, close: () => rm(beside, { recursive: true, force: true }) })
  } catch (error) {
    await rm(beside, { recursive: true, force: true })
    throw error
  }
}

/** The folder itself, then each of its submodules that holds something of its own, each with the place of the one it is in. */
export async function openFolders(folder: string, first = 0): Promise<OpenFolder[]> {
  const opened = [await openFolder(folder)]
  for (let n = 0; n < opened.length && opened.length < 50; n++) {
    const outer = opened[n]!
    // In conflict or staged at another commit: the folder stands elsewhere than its repository says, whatever it holds
    const moved = outer.state.index.filter(entry => entry.mode === SUBMODULE_MODE && entry.sha !== null).map(entry => entry.path)
    for (const at of new Set([...outer.state.submodules, ...moved])) {
      const inner = await gitPlaceOf(inFolder(outer.folder, at))
      if (!inner || inner.root === outer.state.root) continue
      opened.push(await opening(await readGitState(inner), { plain: false, at, inside: first + n, env: {}, close: async () => {} }))
    }
  }
  return opened
}

export async function closeFolders(folders: readonly OpenFolder[]): Promise<void> {
  await Promise.all(folders.map(folder => folder.close().catch(() => {})))
}

const sizeOf = async (root: string, change: ChangedPath): Promise<number> =>
  change.change === 'D' ? 0 : (await lstat(inFolder(root, change.path)).catch(() => null))?.size ?? 0

function inPortions<T, R>(items: readonly T[], work: (item: T) => Promise<R>, size = 32): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const one = async () => {
    for (let i = next++; i < items.length; i = next++) results[i] = await work(items[i]!)
  }
  return Promise.all(Array.from({ length: Math.min(size, items.length) }, one)).then(() => results)
}

const WHAT: Record<ChangedPath['change'], MoveChangedFile['what']> = { '?': 'new', A: 'new', M: 'changed', T: 'changed', D: 'deleted', U: 'conflict' }

/** Every file that differs from the commit, staged or not, once. */
async function changedFiles(opened: OpenFolder): Promise<MoveChangedFile[]> {
  const { state } = opened
  const files = new Map<string, MoveChangedFile>()
  const known = new Set<string>()
  if (state.head && state.index.length) {
    const before = await git(state.root, ['ls-tree', '-r', '-z', '--name-only', 'HEAD'], { env: opened.env })
    const wanted = new Set(state.index.map(entry => entry.path))
    for (const name of before.toString('utf8').split('\0')) if (wanted.has(name)) known.add(name)
  }
  for (const entry of state.index) {
    if (entry.mode === SUBMODULE_MODE) continue
    files.set(entry.path, { path: entry.path, what: entry.stage ? 'conflict' : entry.sha === null ? 'deleted' : known.has(entry.path) ? 'changed' : 'new', bytes: 0 })
  }
  const sizes = await inPortions(state.changed, change => sizeOf(state.root, change))
  state.changed.forEach((change, i) => {
    const staged = files.get(change.path)
    files.set(change.path, { path: change.path, what: staged && change.change === 'M' ? staged.what : WHAT[change.change], bytes: sizes[i]! })
  })
  return [...files.values()].sort((a, b) => (a.path < b.path ? -1 : 1))
}

export interface FolderLook {
  look: MoveFolderLook
  keys: MoveKeyFinding[]
  notSearched: string[]
}

export const keyId = (folder: number, path: string): string => `${folder}:${path}`

/** What this side has that no remote of its has. It is asked once for a state: in a workspace each call of Git starts a sandbox. */
const ownOf = (() => {
  interface Own { count: number; titles: string[]; begin: string[]; tips: string[]; stashes: number }
  const asked = new WeakMap<GitState, Promise<Own>>()
  const ask = async (state: GitState): Promise<Own> => {
    const [own, refs] = await Promise.all([ownWithTitles(state), git(state.root, ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/remotes', 'refs/stash'])])
    const all = refs.toString('utf8').split('\n').filter(Boolean)
    const tips = all.filter(line => !line.endsWith(' refs/stash'))
    const stashes = tips.length === all.length ? null : await gitLine(state.root, ['rev-list', '--walk-reflogs', '--count', 'refs/stash', '--'])
    return {
      count: own.length, titles: own.slice(0, 10).map(commit => commit.title).filter(Boolean),
      // Where the own commits begin: the newest one that a Git host has
      begin: own.at(-1)?.parents ?? (state.head ? [state.head] : []),
      tips: [...new Set(tips.map(line => line.split(' ')[0]!))], stashes: Number(stashes ?? 0) || 0,
    }
  }
  return (state: GitState) => {
    const now = asked.get(state) ?? ask(state)
    asked.set(state, now)
    return now
  }
})()

/**
 * What a person sees of a folder. `number`: its place among the folders of this move, which the answers name. Nobody is
 * asked about keys on the way from the cloud to the person's own computer, so there they are not searched (`keys: false`).
 */
export async function lookAtFolder(opened: OpenFolder, number: number, { keys: isSearched = true }: { keys?: boolean } = {}): Promise<FolderLook> {
  const { state, plain, env } = opened
  // Beside each other: in a workspace each call of Git starts a sandbox, and somebody waits for this
  const [files, own, ignored, hidden] = await Promise.all([
    changedFiles(opened),
    plain ? null : ownOf(state),
    ignoredIn(state.root, env),
    plain ? [] : hiddenChanges(state.root),
  ])
  const fresh = own?.count && isSearched ? await namesOfCommits(state.root, ['HEAD'], own.tips) : []
  // Where nobody searches the files of the commits, Git says at once how much they need
  const packed = own?.count && !isSearched ? Number(await gitLine(state.root, ['rev-list', '--objects', '--disk-usage', 'HEAD', '--not', '--remotes', '--'])) || 0 : 0
  const bytes = files.reduce((sum, file) => sum + file.bytes, 0) + [...new Map(fresh.map(file => [file.sha, file.size])).values()].reduce((sum, size) => sum + Math.ceil(size / 3), 0) + packed
  const look: MoveFolderLook = {
    name: opened.name, folder: opened.folder, kind: plain ? 'folder' : 'repository', ...(opened.at ? { at: opened.at } : {}),
    branch: state.branch, commit: state.head?.slice(0, 7) ?? null,
    commits: own?.count ?? 0, commitTitles: own?.titles ?? [],
    files: files.slice(0, SHOWN_FILES), fileCount: files.length,
    ignored: ignored.slice(0, SHOWN_IGNORED), ignoredCount: ignored.length,
    hidden, nested: state.nested, stashes: own?.stashes ?? 0, bytes,
    ...(state.busy ? { blocked: 'git_busy' as const } : state.changed.length > CHAT_MOVE_MAX_FILES ? { blocked: 'too_many_files' as const } : bytes > CHAT_MOVE_MAX_BYTES ? { blocked: 'too_large' as const } : {}),
  }
  if (!isSearched || look.blocked === 'too_many_files') return { look, keys: [], notSearched: [] }
  const { keys, notSearched } = await keysOf(opened, number, fresh)
  return { look, keys, notSearched }
}

export async function remoteTips(root: string): Promise<string[]> {
  const tips = (await git(root, ['for-each-ref', '--format=%(objectname)', 'refs/remotes'])).toString('latin1').split('\n').filter(Boolean)
  return [...new Set(tips)]
}

async function keysOf(opened: OpenFolder, number: number, fresh: readonly ObjectOfCommits[]): Promise<{ keys: MoveKeyFinding[]; notSearched: string[] }> {
  const { state, env } = opened
  const found = new Map<string, MoveKeyFinding>()
  const notSearched = new Set<string>()
  const note = (path: string, place: MoveKeyFinding['place'], lines: number[]) => {
    const byName = isKeyFileName(path)
    if (lines.length === 0 && !byName) return
    const before = found.get(path)
    // In a commit it weighs more: leaving it out means that the commits stay here
    if (before) {
      if (place === 'commit') before.place = 'commit'
      return
    }
    found.set(path, { id: keyId(number, path), place, path, line: lines[0] ?? null, more: Math.max(0, lines.length - 1) })
  }
  const search = (bytes: Buffer): number[] => looksLikeText(bytes) ? keyLines(bytes.toString('utf8')) : []

  for (const change of state.changed) {
    if (change.change === 'D') continue
    if (change.mode === LINK_MODE) {
      note(change.path, 'file', keyLines((await linkTarget(state.root, change.path)) ?? ''))
      continue
    }
    const at = inFolder(state.root, change.path)
    const size = (await lstat(at).catch(() => null))?.size ?? 0
    if (size > SEARCH_BYTES) {
      if (looksLikeText(await firstBytes(at))) notSearched.add(change.path)
      note(change.path, 'file', [])
      continue
    }
    note(change.path, 'file', search(await readProjectFile(at).catch(() => Buffer.alloc(0))))
  }

  const staged = new Map<string, string[]>()
  for (const { sha, mode, path } of state.index) if (sha !== null && mode !== SUBMODULE_MODE) staged.set(sha, [...staged.get(sha) ?? [], path])
  const look = async (place: MoveKeyFinding['place'], objects: readonly ObjectOfCommits[], limit: number) => {
    let bytes = 0
    // The same content may lie in several files: each of them is a place of the key
    const wanted = new Map<string, string[]>()
    for (const object of objects) {
      const others = wanted.get(object.sha)
      if (others) others.push(object.path)
      else if (object.size > SEARCH_BYTES || (bytes += object.size) > limit) {
        notSearched.add(object.path)
        note(object.path, place, [])
      } else wanted.set(object.sha, [object.path])
    }
    for await (const { sha, content } of contentsOf(state.root, [...wanted.keys()], env)) {
      const lines = search(content)
      for (const path of wanted.get(sha)!) note(path, place, lines)
    }
  }
  await look('file', await sizesOf(state.root, staged, env), SEARCH_COMMITS_BYTES)
  await look('commit', fresh, SEARCH_COMMITS_BYTES)
  return { keys: [...found.values()].sort((a, b) => (a.path < b.path ? -1 : 1)), notSearched: [...notSearched] }
}

async function firstBytes(path: string): Promise<Buffer> {
  const file = await open(path, 'r')
  try {
    const bytes = Buffer.alloc(8_000)
    return bytes.subarray(0, (await file.read(bytes, 0, bytes.length, 0)).bytesRead)
  } finally {
    await file.close()
  }
}

async function sizesOf(root: string, paths: ReadonlyMap<string, readonly string[]>, env: Record<string, string>): Promise<ObjectOfCommits[]> {
  if (paths.size === 0) return []
  const objects: ObjectOfCommits[] = []
  for (const line of (await git(root, ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], { input: `${[...paths.keys()].join('\n')}\n`, env })).toString('latin1').split('\n')) {
    const [sha, type, size] = line.split(' ')
    if (type === 'blob' && sha) for (const path of paths.get(sha)!) objects.push({ sha, path, size: Number(size) })
  }
  return objects
}

/* --------------------------------------------------------------------------------------------- what both sides have --- */

/** Commits that the other side may have: what this side knows of the Git hosts, and some of the own past, further and further apart. */
export async function commitsToAskFor(state: GitState): Promise<string[]> {
  if (!state.head) return []
  const asked = new Set<string>()
  const [{ begin, tips }, history] = await Promise.all([ownOf(state), git(state.root, ['rev-list', '--first-parent', '--max-count=2000', 'HEAD'])])
  for (const sha of begin) asked.add(sha)
  const past = history.toString('latin1').split('\n').filter(Boolean)
  for (let i = 0, step = 1; i < past.length; i += step, step = Math.min(step * 2, 256)) asked.add(past[i]!)
  for (const sha of tips.slice(0, 200)) asked.add(sha)
  for (const name of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']) {
    const sha = state.underWay[name]?.trim().split('\n')[0]
    if (sha) asked.add(sha)
  }
  return [...asked].slice(0, 400)
}

export interface PackOptions {
  number: number
  /** Commits of `commitsToAskFor` that the other side has. */
  has: readonly string[]
  /** The person's answers, by the id of the finding. A key without an answer stays here. */
  answers: Readonly<Record<string, KeyDecision>>
  keys: readonly MoveKeyFinding[]
  /** More files that the person left out, from the root of the folder. */
  leave?: readonly string[]
  signal?: AbortSignal
}

/** Puts one folder into the file. Throws `FolderChangedError` when somebody writes there meanwhile. */
export async function packFolder(writer: PackWriter, opened: OpenFolder, options: PackOptions): Promise<PackedFolder> {
  const { state, plain, env } = opened
  const prefix = `folder/${options.number}`
  const left = new Set(options.leave ?? [])
  const leftInCommits = new Set<string>()
  for (const key of options.keys) {
    if (!key.id.startsWith(`${options.number}:`) || options.answers[key.id] === 'send') continue
    left.add(key.path)
    if (key.place === 'commit') leftInCommits.add(key.path)
  }

  let { head } = state
  let index = state.index
  let commitsStayed: number | undefined
  if (leftInCommits.size && head) {
    // A commit is one piece: it can not go without one of its files. So the folder goes back to the last commit before the
    // key, and what the later ones changed arrives as staged, without that file.
    const kept = await lastCommitWithout(state, leftInCommits)
    commitsStayed = (await ownCommits(state)).length - (kept ? (await ownCommits({ root: state.root, head: kept })).length : 0)
    head = kept
    index = await indexOf(state.root, head)
  }
  if (left.size) index = index.filter(entry => !left.has(entry.path))
  const changed = state.changed.filter(change => !left.has(change.path))

  const files = await packFiles(writer, opened, changed, prefix, options.signal)
  const folder: PackedFolder = {
    name: opened.name, from: opened.folder, ...(opened.at !== undefined ? { at: opened.at, inside: opened.inside } : {}),
    git: null, files, left: [...left], ignored: [], ignoredCount: 0,
  }
  const ignored = await ignoredIn(state.root, env)
  folder.ignored = ignored.slice(0, SHOWN_IGNORED)
  folder.ignoredCount = ignored.length

  if (!plain) {
    const has = head ? await reachable(state.root, options.has) : []
    const wants = [
      ...(head ? [head] : []),
      ...['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'].flatMap(name => state.underWay[name]?.trim().split('\n') ?? []),
      ...index.filter(entry => entry.sha !== null && entry.mode !== SUBMODULE_MODE).map(entry => entry.sha!),
    ]
    const objects = `${prefix}/objects`
    const anything = await packObjects(writer, objects, state.root, wants, has, options.signal)
    const upstream = state.branch ? await gitLine(state.root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', `${state.branch}@{upstream}`]) : null
    const remotes = await remotesOf(state.root)
    const names = upstream ? ((await gitLine(state.root, ['remote'])) ?? '').split('\n') : []
    const remote = names.filter(name => name && upstream!.startsWith(`${name}/`)).sort((a, b) => b.length - a.length)[0]
    const tip = remote ? await gitLine(state.root, ['rev-parse', '--verify', '--quiet', `refs/remotes/${upstream}^{commit}`]) : null
    folder.git = {
      objectFormat: state.objectFormat, remotes, head, branch: state.branch,
      upstream: remote ? { remote, branch: upstream!.slice(remote.length + 1), tip } : null,
      bases: has, shallow: await shallowOf(state), ...(anything ? { objects } : {}),
      underWay: state.underWay, index, intentToAdd: state.intentToAdd.filter(path => !left.has(path)),
      largeFiles: await packLargeFiles(writer, state, wants, has, prefix, options.signal),
      status: left.size ? null : state.status,
      ...(commitsStayed ? { commitsStayed } : {}),
    }
  }
  await stillTheSame(opened)
  return folder
}

/** The newest commit on the way back from HEAD that brings none of these paths along; null when even the first one does. */
async function lastCommitWithout(state: GitState, paths: ReadonlySet<string>): Promise<string | null> {
  const known = await remoteTips(state.root)
  const past = (await git(state.root, ['rev-list', '--first-parent', '--max-count=5000', 'HEAD', '--not', '--remotes', '--'])).toString('latin1').split('\n').filter(Boolean)
  for (const commit of past) {
    if (!(await namesOfCommits(state.root, [commit], known)).some(file => paths.has(file.path))) return commit
  }
  const first = past.at(-1)
  return first ? gitLine(state.root, ['rev-parse', '--verify', '--quiet', `${first}^1`]) : state.head
}

/** Those of `commits` that this repository has: the other side names only what it was asked, but it is asked over a network. */
async function reachable(root: string, commits: readonly string[]): Promise<string[]> {
  const valid = commits.filter(sha => /^[0-9a-f]{40,64}$/.test(sha))
  if (valid.length === 0) return []
  const answer = (await git(root, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], { input: `${valid.join('\n')}\n` })).toString('latin1')
  return answer.split('\n').filter(line => line.endsWith(' commit')).map(line => line.split(' ')[0]!)
}

async function packObjects(writer: PackWriter, name: string, root: string, wants: readonly string[], has: readonly string[], signal?: AbortSignal): Promise<boolean> {
  if (wants.length === 0) return false
  const input = `${wants.join('\n')}\n${has.length ? `--not\n${has.join('\n')}\n` : ''}`
  if ((await git(root, ['rev-list', '--objects', '--no-object-names', '--stdin'], { input })).length === 0) return false
  const { output, done } = gitStream(root, ['pack-objects', '--revs', '--thin', '--stdout', '--delta-base-offset', '-q'], { input, timeoutMs: 600_000, signal })
  await writer.add(name, output)
  await done
  return true
}

/** Commits of this side whose parents are missing (a clone with `--depth`). */
async function shallowOf(state: GitState): Promise<string[]> {
  const text = await readFile(join(state.commonDir, 'shallow'), 'utf8').catch(() => '')
  return text.split('\n').filter(line => /^[0-9a-f]{40,64}$/.test(line))
}

async function packFiles(writer: PackWriter, opened: OpenFolder, changed: readonly ChangedPath[], prefix: string, signal?: AbortSignal): Promise<PackedFile[]> {
  const { state, plain } = opened
  const elsewhere = new ContentElsewhere(state)
  const files: PackedFile[] = []
  try {
    if (!plain) await elsewhere.prepare(changed.filter(change => change.change !== 'D' && change.mode !== LINK_MODE).map(change => change.path))
    for (const { path, change, mode } of changed) {
      signal?.throwIfAborted()
      const entry = `${prefix}/file/${files.length}`
      if (change === 'D') {
        files.push({ path, kind: 'gone' })
      } else if (mode === LINK_MODE) {
        const target = await linkTarget(state.root, path)
        if (target === null) throw new FolderChangedError(state.root)
        await writer.add(entry, target)
        files.push({ path, kind: 'link', entry })
      } else if (mode === SUBMODULE_MODE) {
        continue
      } else {
        const content = plain ? null : await elsewhere.of(path)
        try {
          if (content) await writer.add(entry, content)
          else await writer.addFile(entry, inFolder(state.root, path))
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new FolderChangedError(state.root)
          throw error
        }
        files.push({ path, kind: 'file', ...(mode === '100755' ? { executable: true } : {}), entry })
      }
    }
  } finally {
    await elsewhere.close()
  }
  return files
}

/**
 * The content of files that Git LFS keeps outside of Git, when a commit names it that no Git host has: it lies only on
 * this computer then, and the pointer alone would lead nowhere.
 */
async function packLargeFiles(writer: PackWriter, state: GitState, wants: readonly string[], has: readonly string[], prefix: string, signal?: AbortSignal): Promise<PackedLargeFile[]> {
  const fresh = (await filesOfCommits(state.root, wants, [...has, ...(await remoteTips(state.root))])).filter(file => file.size < LFS_POINTER_MAX_BYTES && file.size > 100)
  if (fresh.length === 0) return []
  const here = new Map(fresh.map(file => [file.sha, [] as string[]]))
  for (const bytes of (await git(state.root, ['ls-files', '-s', '-z'])).toString('utf8').split('\0')) {
    const [, sha, path] = /^\d+ ([0-9a-f]+) 0\t([\s\S]+)$/.exec(bytes) ?? []
    if (sha && path) here.get(sha)?.push(path)
  }
  const storage = (await gitLine(state.root, ['config', '--type=path', '--get', 'lfs.storage'])) ?? join(state.commonDir, 'lfs')
  const files: PackedLargeFile[] = []
  for await (const { sha, content } of contentsOf(state.root, [...here.keys()])) {
    const pointer = lfsPointerOf(content.toString('utf8'))
    if (!pointer || files.some(file => file.oid === pointer.oid)) continue
    signal?.throwIfAborted()
    const at = join(storage, 'objects', pointer.oid.slice(0, 2), pointer.oid.slice(2, 4), pointer.oid)
    if ((await lstat(at).catch(() => null))?.size !== pointer.size) continue
    const [path, ...copies] = here.get(sha)!
    const { name: entry } = await writer.add(`${prefix}/large/${pointer.oid}`, createReadStream(at))
    files.push({ oid: pointer.oid, size: pointer.size, entry, ...(path ? { path } : {}), ...(copies.length ? { copies } : {}) })
  }
  return files
}

/** Looks once more: when a file is saved while the others are read, what arrives would be half old and half new. */
async function stillTheSame(opened: OpenFolder): Promise<void> {
  const { state, env } = opened
  const now = await readGitState(state, env)
  const print = (one: GitState) => JSON.stringify([one.head, opened.plain ? null : one.branch, one.status, one.index])
  if (print(now) !== print(state) || (await stampsOf(now)) !== opened.stamps) throw new FolderChangedError(state.root)
}
