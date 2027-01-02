/**
 * Makes the folder of a chat that moved (CLI-5) here again: the same commit, the same index, the same files. It is a folder
 * of its own, and no branch, folder or file that was here before is touched; only when the person says so, and nothing of
 * theirs is open there, it is the folder that they have (`in-place.ts`). What it makes is chosen first (`choosePlace`), so
 * that whoever is killed in between knows what to take away (`removePlace`) before starting again.
 */
import { chmod, lstat, mkdir, readdir, rm, rmdir, symlink, writeFile, appendFile, rename } from 'node:fs/promises'
import { createWriteStream, existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { PackedFolder, PackedGit, PackedIndexEntry } from '@nexgile/shared/chat-moves/types'
import { commonGitDir } from '../services/coding-repos/discover'
import { noteFetchedLargeFile } from '../services/coding-repos/large-files'
import { fillWorktreeSubmodules } from '../services/coding-repos/worktree-submodules'
import { branchSlug, worktreePath, worktreePathIn } from '../services/coding-repos/worktree'
import { git, gitLine, gitSays, gitStream } from './git-call'
import { gitPlaceOf, inFolder, readGitState, SUBMODULE_MODE, type GitPlace } from './git-look'
import type { InPlace } from './in-place'
import type { PackReader } from './pack-file'

export class CannotTakeError extends Error {
  constructor(
    readonly code: 'damaged' | 'commits_missing' | 'unsafe_path' | 'folder_taken' | 'not_clean' | 'in_the_way',
    message: string,
  ) {
    super(message)
    this.name = 'CannotTakeError'
  }
}

/** Where a folder comes to lie. Written down before anything of it is made. */
export interface ChosenPlace {
  folder: string
  /** The checkout whose worktree it becomes; null for a repository of its own and for a folder without Git. */
  checkout: string | null
  /** The branch it gets; null for none (a commit without a branch, a folder without Git). */
  branch: string | null
  /** The branch is made by this move; one that is here already, at this very commit, is only used. */
  makesBranch: boolean
  /** CLI-6: the folder is the person's own (`in-place.ts`). */
  inPlace?: InPlace
}

/** Chooses names that are free here. `checkout`: the folder of the same repository here, or null. */
export async function choosePlace(packed: Pick<PackedFolder, 'name'> & { git: Pick<PackedGit, 'head' | 'branch'> | null }, { checkout, parent, worktrees, taken = [] }: { checkout: string | null; parent: string; worktrees?: string; taken?: readonly string[] }): Promise<ChosenPlace> {
  const isFree = (path: string) => !existsSync(path) && !taken.includes(path)
  const name = safeName(packed.name)
  const source = packed.git
  if (!checkout || !source?.head) {
    return { folder: worktreePathIn(parent, name, path => !isFree(path)), checkout: null, branch: source ? validBranch(source.branch) ?? (source.head ? null : 'main') : null, makesBranch: true }
  }
  // Git gives a branch to one folder: a worktree with the main one would take it away from the person
  const main = (await gitLine(checkout, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']))?.replace(/^origin\//, '')
  const { branch, makesBranch } = await chooseBranch(checkout, validBranch(source.branch), source.head, main)
  const gitDir = (await commonGitDir(checkout)) ?? join(checkout, '.git')
  const slug = branch ?? source.head.slice(0, 7)
  const folder = worktrees ? worktreePathIn(worktrees, `${safeName(basename(checkout))}-${branchSlug(slug)}`, path => !isFree(path)) : worktreePath(gitDir, slug, path => !isFree(path))
  return { folder, checkout, branch, makesBranch }
}

/** `not`: a name that the chat may not have. */
export async function chooseBranch(repository: string, wanted: string | null, head: string, not?: string): Promise<{ branch: string | null; makesBranch: boolean }> {
  if (wanted === null) return { branch: null, makesBranch: false }
  const inUse = new Set((await git(repository, ['worktree', 'list', '--porcelain'])).toString('utf8').split('\n').filter(line => line.startsWith('branch refs/heads/')).map(line => line.slice(18)))
  const isBranch = (name: string) => gitSays(repository, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`])
  // Git can not hold `fix` and `fix/voucher` at once, whatever number stands behind the second
  const parts = wanted.split('/')
  let base = wanted
  for (let n = 1; n < parts.length; n++) if (await isBranch(parts.slice(0, n).join('/'))) base = parts.join('-')
  for (let n = 1; ; n++) {
    const branch = n === 1 ? base : `${base}-${n}`
    if (branch === not) continue
    const at = await gitLine(repository, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`])
    if (at === head && !inUse.has(branch)) return { branch, makesBranch: false }
    if (at === null && !inUse.has(branch) && (await gitLine(repository, ['for-each-ref', '--count=1', '--format=%(refname)', `refs/heads/${branch}/`])) === null) return { branch, makesBranch: true }
  }
}

/** Git's own rule for names of branches, without asking it: the name came over a network. */
export function validBranch(name: string | null): string | null {
  if (!name || name.length > 200 || name.startsWith('-') || name === 'HEAD' || name === '@') return null
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x20\x7f~^:?*[\\]|\.\.|@\{|\/\/|^\/|\/$|\.$/.test(name)) return null
  return name.split('/').some(part => part.startsWith('.') || part.endsWith('.lock')) ? null : name
}

const safeName = (name: string): string => branchSlug(name).slice(0, 100)

export function isSafePath(path: string, system: NodeJS.Platform = process.platform): boolean {
  const bad = path === '' || path.includes('\0') || path.includes('\\') && system === 'win32' || path.split('/').some(part =>
    part === '' || part === '.' || part === '..' || /^\.git[ .]*$/i.test(part) || /^git~\d+$/i.test(part) || (system === 'win32' && part.includes(':')))
  return !bad
}

/** A path of the other side, inside of the folder and never Git's own: `../x`, `C:x` and `.git/hooks/x` are refused. */
export function assertSafePath(path: string): void {
  if (!isSafePath(path)) throw new CannotTakeError('unsafe_path', `The chat names a file that can not be here: ${path.slice(0, 200)}`)
}

/** Makes one folder at the place that was chosen for it. */
export async function makeFolder(reader: PackReader, packed: PackedFolder, place: ChosenPlace): Promise<void> {
  for (const file of packed.files) assertSafePath(file.path)
  for (const entry of packed.git?.index ?? []) assertSafePath(entry.path)
  if (await there(place.folder)) throw new CannotTakeError('folder_taken', `${place.folder} exists already.`)
  await mkdir(dirname(place.folder), { recursive: true })
  const source = packed.git
  if (!source) {
    await mkdir(place.folder)
    await writeFiles(reader, packed, place.folder)
    return
  }
  if (place.checkout) {
    const repository = (await gitPlaceOf(place.checkout))!
    await takeObjects(reader, source, repository)
    const branch = place.branch === null ? ['--detach', place.folder, source.head!] : place.makesBranch ? ['-b', place.branch, place.folder, source.head!] : [place.folder, place.branch]
    await git(place.checkout, ['worktree', 'add', '--no-track', ...branch], { timeoutMs: 600_000 }).catch(async error => {
      // `--no-track` goes with a new branch only, before Git 2.43
      if (place.makesBranch || await there(join(place.folder, '.git'))) throw error
      await git(place.checkout!, ['worktree', 'add', ...branch], { timeoutMs: 600_000 })
    })
  } else {
    await git(dirname(place.folder), ['init', '--quiet', `--object-format=${source.objectFormat}`, `--initial-branch=${place.branch ?? 'main'}`, place.folder])
    for (const { name, url } of source.remotes) if (/^[\w.-]+$/.test(name)) await gitSays(place.folder, ['remote', 'add', '--', name, url])
    const repository = (await gitPlaceOf(place.folder))!
    await takeObjects(reader, source, repository)
    await standAt(place.folder, source.head, place.branch)
  }
  await fillWorktreeSubmodules(place.folder)
  await changeFolder(reader, packed, place.folder, place.branch)
}

/** The same for a submodule, whose folder came with the one around it: with its repository when this side knows it, else empty. */
export async function makeSubmodule(reader: PackReader, packed: PackedFolder, outer: string, knownAt: string | null): Promise<string> {
  const source = packed.git
  if (!source || !packed.at) throw new CannotTakeError('damaged', 'A submodule without a repository.')
  assertSafePath(packed.at)
  for (const { path } of [...packed.files, ...source.index]) assertSafePath(path)
  const folder = inFolder(outer, packed.at)
  await assertNoLinkAbove(outer, packed.at)
  const isNew = !(await there(join(folder, '.git')))
  if (isNew) {
    await rm(folder, { recursive: true, force: true })
    await mkdir(folder, { recursive: true })
    await git(folder, ['init', '--quiet', `--object-format=${source.objectFormat}`, `--initial-branch=${validBranch(source.branch) ?? 'main'}`])
    for (const { name, url } of source.remotes) if (/^[\w.-]+$/.test(name)) await gitSays(folder, ['remote', 'add', '--', name, url])
  }
  const repository = (await gitPlaceOf(folder))!
  // The commits it builds on may lie only in the checkout beside this worktree
  if (knownAt && source.bases.length) await copyCommits(knownAt, folder, source.bases)
  await takeObjects(reader, source, repository)
  const wanted = source.head ? validBranch(source.branch) : null
  const branch = isNew ? wanted : source.head ? (await chooseBranch(folder, wanted, source.head)).branch : null
  await standAt(folder, source.head, branch)
  await changeFolder(reader, packed, folder, branch)
  return folder
}

async function standAt(folder: string, head: string | null, branch: string | null): Promise<void> {
  if (!head) return
  if (branch) {
    await git(folder, ['update-ref', `refs/heads/${branch}`, head])
    await git(folder, ['symbolic-ref', 'HEAD', `refs/heads/${branch}`])
  } else {
    await git(folder, ['update-ref', '--no-deref', 'HEAD', head])
  }
  await git(folder, ['read-tree', '--reset', '-u', 'HEAD'], { timeoutMs: 600_000 })
}

/** Objects of commits that another folder of this machine has, for one that lacks them. */
async function copyCommits(from: string, to: string, commits: readonly string[]): Promise<void> {
  const missing: string[] = []
  for (const sha of commits) if (!(await gitSays(to, ['cat-file', '-e', `${sha}^{commit}`]))) missing.push(sha)
  if (missing.length === 0) return
  const { output, done } = gitStream(from, ['pack-objects', '--revs', '--stdout', '-q'], { input: `${missing.join('\n')}\n`, timeoutMs: 600_000 })
  await git(to, ['index-pack', '--stdin', '--fix-thin'], { input: output, timeoutMs: 600_000 })
  await done
}

export async function takeObjects(reader: PackReader, source: PackedGit, repository: GitPlace): Promise<void> {
  const { root, commonDir } = repository
  for (const sha of source.bases) {
    if (!(await gitSays(root, ['cat-file', '-e', `${sha}^{commit}`]))) throw new CannotTakeError('commits_missing', 'The commits that this chat builds on are not here any more.')
  }
  if (source.objects) {
    try {
      await git(root, ['index-pack', '--stdin', '--fix-thin'], { input: reader.stream(source.objects), timeoutMs: 600_000 })
    } catch (error) {
      // Git stops at the first byte that is wrong, and says so in its own words: a damaged file is one all the same
      await reader.check(source.objects)
      throw error
    }
  }
  await takeShallow(source, repository)
  if (source.head && !(await gitSays(root, ['rev-list', '--quiet', '--objects', source.head, ...(source.bases.length ? ['--not', ...source.bases] : [])], { timeoutMs: 600_000 }))) {
    throw new CannotTakeError('damaged', 'Commits of this chat are missing in what arrived.')
  }
  for (const file of source.largeFiles) {
    const at = join(commonDir, 'lfs', 'objects', file.oid.slice(0, 2), file.oid.slice(2, 4), file.oid)
    if (!/^[0-9a-f]{64}$/.test(file.oid) || await there(at)) continue
    await mkdir(dirname(at), { recursive: true })
    await pipeline(reader.stream(file.entry), createWriteStream(`${at}.part`))
    await rename(`${at}.part`, at)
  }
}

/** Commits whose parents nobody has are noted, or Git takes the repository for damaged. Only those that came with this pack. */
async function takeShallow(source: PackedGit, { root, commonDir }: GitPlace): Promise<void> {
  const cut: string[] = []
  for (const sha of source.shallow) {
    if (!/^[0-9a-f]{40,64}$/.test(sha)) continue
    const parents = (await gitLine(root, ['cat-file', 'commit', sha]))?.split('\n').filter(line => line.startsWith('parent ')).map(line => line.slice(7)) ?? []
    for (const parent of parents) {
      if (await gitSays(root, ['cat-file', '-e', parent])) continue
      cut.push(sha)
      break
    }
  }
  if (cut.length) await appendFile(join(commonDir, 'shallow'), cut.map(sha => `${sha}\n`).join(''))
}

/** Puts the index and the files of the other side over a folder that stands at its commit. */
export async function changeFolder(reader: PackReader, packed: PackedFolder, folder: string, branch: string | null): Promise<void> {
  const source = packed.git!
  const place = (await gitPlaceOf(folder))!
  const changed = new Set(packed.files.map(file => file.path))
  const staged = source.index.filter(entry => entry.mode !== SUBMODULE_MODE)
  // First everything goes that changes: a file can become a folder, and a folder a file
  for (const path of new Set([...staged.map(entry => entry.path), ...changed])) await removePath(folder, path)
  await writeIndex(folder, source.index)
  const fromIndex = staged.filter(entry => entry.stage === 0 && entry.sha !== null && !changed.has(entry.path)).map(entry => entry.path)
  if (fromIndex.length) await git(folder, ['checkout-index', '--force', '-z', '--stdin'], { input: `${fromIndex.join('\0')}\0`, timeoutMs: 600_000 })
  await writeFiles(reader, packed, folder)
  if (source.intentToAdd.length) {
    source.intentToAdd.forEach(assertSafePath)
    await git(folder, ['--literal-pathspecs', 'add', '--force', '--intent-to-add', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: `${source.intentToAdd.join('\0')}\0` })
  }
  for (const [name, text] of Object.entries(source.underWay)) if (/^[A-Z_]+$/.test(name)) await writeFile(join(place.gitDir, name), text)
  for (const file of source.largeFiles) {
    for (const path of [file.path, ...file.copies ?? []]) {
      if (!path || changed.has(path)) continue
      assertSafePath(path)
      await removePath(folder, path)
      await mkdir(dirname(inFolder(folder, path)), { recursive: true })
      await pipeline(reader.stream(file.entry), createWriteStream(inFolder(folder, path)))
      await noteFetchedLargeFile(folder, path)
    }
  }
  await rememberUpstream(folder, source, branch)
  await gitSays(folder, ['update-index', '-q', '--refresh'])
}

async function writeIndex(folder: string, index: readonly PackedIndexEntry[]): Promise<void> {
  if (index.length === 0) return
  const nothing = '0'.repeat(index.find(entry => entry.sha)?.sha?.length ?? 40)
  const lines: string[] = []
  // A path in conflict stands there two or three times and not as itself
  for (const path of new Set(index.filter(entry => entry.stage !== 0 || entry.sha === null).map(entry => entry.path))) lines.push(`0 ${nothing} 0\t${path}\0`)
  for (const { path, mode, sha, stage } of index) {
    if (sha === null) continue
    if (!/^[0-9a-f]{40,64}$/.test(sha) || !/^(100644|100755|120000|160000)$/.test(mode)) throw new CannotTakeError('damaged', 'The staged changes of this chat can not be read.')
    lines.push(`${mode} ${sha} ${stage}\t${path}\0`)
  }
  await git(folder, ['update-index', '-z', '--index-info'], { input: lines.join('') })
}

async function rememberUpstream(folder: string, source: PackedGit, branch: string | null): Promise<void> {
  const { upstream } = source
  // Under another name `git push` would send this branch to a place that belongs to somebody else's
  if (!upstream || !branch || upstream.branch !== branch || !/^[\w.-]+$/.test(upstream.remote) || !validBranch(upstream.branch)) return
  const ref = `refs/remotes/${upstream.remote}/${upstream.branch}`
  if (!(await gitSays(folder, ['show-ref', '--verify', '--quiet', ref]))) {
    if (!upstream.tip || !/^[0-9a-f]{40,64}$/.test(upstream.tip) || !(await gitSays(folder, ['cat-file', '-e', `${upstream.tip}^{commit}`]))) return
    await git(folder, ['update-ref', ref, upstream.tip])
  }
  await gitSays(folder, ['branch', `--set-upstream-to=${upstream.remote}/${upstream.branch}`, branch])
}

/** Behind the name of a file that is not whole yet. */
export const HALF_FILE = '.moving~'

async function writeFiles(reader: PackReader, packed: PackedFolder, folder: string): Promise<void> {
  for (const file of packed.files) if (file.kind === 'gone') await removePath(folder, file.path)
  for (const file of packed.files) {
    if (file.kind === 'gone') continue
    if (!file.entry) throw new CannotTakeError('damaged', 'A file of this chat has no content.')
    await assertNoLinkAbove(folder, file.path)
    const at = inFolder(folder, file.path)
    await rm(at, { recursive: true, force: true })
    await mkdir(dirname(at), { recursive: true })
    if (file.kind === 'link') {
      await symlink(await reader.text(file.entry), at)
      continue
    }
    // Under its name it is whole, whenever this is cut off
    const half = `${at}${HALF_FILE}`
    await rm(half, { recursive: true, force: true })
    await pipeline(reader.stream(file.entry), createWriteStream(half, { flags: 'wx' }))
    if (process.platform !== 'win32') await chmod(half, file.executable ? 0o755 : 0o644)
    await rename(half, at)
  }
}

/** Takes one path away, and the folders that are empty without it. */
export async function removePath(folder: string, path: string): Promise<void> {
  if (await linkAbove(folder, path)) return
  await rm(inFolder(folder, path), { recursive: true, force: true })
  const parts = path.split('/')
  for (let n = parts.length - 1; n > 0; n--) {
    const above = inFolder(folder, parts.slice(0, n).join('/'))
    if ((await readdir(above).catch(() => ['?'])).length) return
    await rmdir(above).catch(() => {})
  }
}

/** Whether a folder on the way to `path` is a link: writing there would write somewhere else. */
export async function linkAbove(folder: string, path: string): Promise<boolean> {
  const parts = path.split('/')
  for (let n = 1; n < parts.length; n++) {
    const stat = await lstat(inFolder(folder, parts.slice(0, n).join('/'))).catch(() => null)
    if (!stat) return false
    if (stat.isSymbolicLink()) return true
  }
  return false
}

async function assertNoLinkAbove(folder: string, path: string): Promise<void> {
  if (await linkAbove(folder, path)) throw new CannotTakeError('unsafe_path', `The chat names a file that lies behind a link: ${path.slice(0, 200)}`)
}

/** What is not as it was on the other side: empty when `git status` says the same. */
export async function differences(packed: PackedFolder, folder: string): Promise<string[]> {
  const expected = packed.git?.status
  if (!expected) return []
  const now = (await readGitState((await gitPlaceOf(folder))!)).status
  const [there, here] = [new Set(expected), new Set(now)]
  const pathOf = (line: string) => line.startsWith('? ') ? line.slice(2) : line.split(' ').slice(line.startsWith('u ') ? 10 : 8).join(' ')
  return [...new Set([...expected.filter(line => !here.has(line)), ...now.filter(line => !there.has(line))].map(pathOf))].sort()
}

/** Takes away what a move that did not end has made at a place, and nothing else. */
export async function removePlace(place: ChosenPlace, head: string | null): Promise<void> {
  if (place.checkout) {
    await gitSays(place.checkout, ['worktree', 'remove', '--force', '--force', place.folder])
    await rm(place.folder, { recursive: true, force: true })
    await gitSays(place.checkout, ['worktree', 'prune'])
    if (place.branch && place.makesBranch) {
      const at = await gitLine(place.checkout, ['rev-parse', '--verify', '--quiet', `refs/heads/${place.branch}^{commit}`])
      // Git refuses a branch that another folder stands on
      if (at !== null && at === head) await gitSays(place.checkout, ['branch', '-D', '--', place.branch])
    }
    return
  }
  await rm(place.folder, { recursive: true, force: true })
}

async function there(path: string): Promise<boolean> {
  return (await lstat(path).catch(() => null)) !== null
}
