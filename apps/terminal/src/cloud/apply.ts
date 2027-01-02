/**
 * `nexgile cloud apply`: what a thread changed comes into the folder of the person, with Git and as Git does it. A file that only the thread changed
 * is taken as it is there. One that both changed is merged, and where both changed the same lines it becomes a conflict of Git: markers in the file,
 * and the three versions in the index. Before a file with work that is not committed changes, what the folder held goes into the stash.
 *
 * Nothing is written before everything is known: first the conflicts stand in the index, then each file takes its place in one step. Whoever is killed
 * in between starts it again: no file is ever half written, and what is there already is not touched.
 */
import { copyFile, lstat, mkdir, mkdtemp, readdir, readlink, rename, rm, rmdir, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import type { CoworkThread } from '@nexgile/platform-client/schemas/cowork-threads'
import type { CoworkThreadPatch, CoworkThreadPatchText } from '@nexgile/platform-client/schemas/cowork-threads-api'
import { git, gitLine, gitSays, nameOf, zeroEnded } from '@nexgile/server-core/chat-moves/git-call'
import { inFolder, type GitPlace } from '@nexgile/server-core/chat-moves/git-look'
import { FailedError } from '../exit-codes'
import { clean } from '../screen/text'
import { copyOfIndex, placeOf, remotesOf } from './folder'
import { shortId } from './where'

/** A file in one version: null when there is none. */
type Version = { mode: string; sha: string } | null
const isSame = (a: Version, b: Version): boolean => a?.sha === b?.sha && a?.mode === b?.mode
const SUBMODULE = '160000'
const nameOnly = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const isFile = (one: Version): one is NonNullable<Version> => one !== null && one.mode.startsWith('100')

export interface AppliedFile {
  path: string
  /** What the thread did with it */
  change: 'added' | 'modified' | 'deleted'
  /** `there`: the folder had it already. `skipped`: a submodule, which Git does not write into a folder by itself. */
  result: 'taken' | 'merged' | 'conflict' | 'there' | 'skipped'
}

export interface Applied {
  files: AppliedFile[]
  /** The commit in the stash that holds the files as they were; null: nothing of the person was changed */
  kept: string | null
}

export const changedOf = ({ files }: Applied): AppliedFile[] => files.filter((one) => one.result === 'taken' || one.result === 'merged' || one.result === 'conflict')

/** The three states that Git needs: where the thread began, that with the changes that were sent along, and what it made of it. */
interface Trees {
  base: string
  sent: string
  result: string
}

const bytesOf = ({ encoding, text }: CoworkThreadPatchText): Buffer => Buffer.from(text, encoding === 'base64' ? 'base64' : 'utf8')

async function hasCommit(root: string, commit: string): Promise<boolean> {
  return gitSays(root, ['cat-file', '-e', `${commit}^{commit}`])
}

/** Gets what the folder does not have yet, with the person's own way to the host. */
async function fetch(root: string, branch: string | null, what: string[]): Promise<boolean> {
  for (const { name } of await remotesOf(root, branch)) {
    if (await gitSays(root, ['fetch', '--quiet', '--no-tags', name, ...what], { timeoutMs: 300_000 })) return true
  }
  return false
}

async function treesOfPatch(place: GitPlace, dir: string, thread: CoworkThread, { base, baseCommit, sent, patch }: CoworkThreadPatch): Promise<Trees> {
  const { root } = place
  const commit = baseCommit!
  const branch = await gitLine(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  if (!(await hasCommit(root, commit))) {
    if (base !== null) await fetch(root, branch, [`refs/heads/${base}`])
    if (!(await hasCommit(root, commit))) await fetch(root, branch, [commit])
    if (!(await hasCommit(root, commit))) throw new FailedError(`This folder does not have the commit ${commit.slice(0, 10)} that the thread began with, and its Git host does not give it. Is this a folder of ${clean(thread.repository ?? 'another repository')}?`)
  }
  const env = { GIT_INDEX_FILE: join(dir, 'thread') }
  await git(root, ['read-tree', `${commit}^{tree}`], { env })
  const tree = async () => (await git(root, ['write-tree'], { env })).toString('latin1').trim()
  const put = async (one: CoworkThreadPatchText | null) => {
    if (one) await git(root, ['apply', '--cached', '--binary', '--whitespace=nowarn', '-'], { env, input: bytesOf(one) })
    return tree()
  }
  const before = await put(sent)
  return { base: commit, sent: before, result: await put(patch) }
}

/** When the workspace sleeps, or there is more than the API gives: the branch of the thread at the host. */
async function treesOfBranch({ root }: GitPlace, { id, branch, baseBranch }: CoworkThread): Promise<Trees | null> {
  if (branch === null) return null
  const own = await gitLine(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  const there = `refs/nexgile/threads/${id}`
  const begin = `refs/nexgile/threads/${id}-base`
  if (!(await fetch(root, own, [`+refs/heads/${branch}:${there}`, ...(baseBranch === null ? [] : [`+refs/heads/${baseBranch}:${begin}`])]))) return null
  try {
    const base = await gitLine(root, ['merge-base', there, baseBranch === null ? 'HEAD' : begin])
    const result = await gitLine(root, ['rev-parse', `${there}^{tree}`])
    return base && result ? { base, sent: base, result } : null
  } finally {
    for (const ref of [there, begin]) await gitSays(root, ['update-ref', '-d', ref])
  }
}

interface Change {
  path: string
  /** In the three states of the thread */
  base: Version
  sent: Version
  result: Version
}

const versionOf = (mode: string, sha: string): Version => (/^0+$/.test(mode) ? null : { mode, sha })

async function differences(root: string, from: string, to: string): Promise<Map<string, { from: Version; to: Version }>> {
  const parts = zeroEnded(await git(root, ['diff-tree', '-r', '-z', '--raw', '--no-renames', '--no-abbrev', `${from}^{tree}`, `${to}^{tree}`]))
  const found = new Map<string, { from: Version; to: Version }>()
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [was = '', is = '', wasSha = '', isSha = ''] = parts[i]!.toString('latin1').slice(1).split(' ')
    const path = nameOf(parts[i + 1]!)
    if (path === null) throw new FailedError('The thread changed a file whose name is no text. Take its branch with Git instead.')
    found.set(path, { from: versionOf(was, wasSha), to: versionOf(is, isSha) })
  }
  return found
}

async function changesOf(root: string, { base, sent, result }: Trees): Promise<Change[]> {
  const [sentAlong, all, made] = await Promise.all([differences(root, base, sent), differences(root, base, result), differences(root, sent, result)])
  const paths = [...new Set([...sentAlong.keys(), ...all.keys(), ...made.keys()])].toSorted()
  return paths.map((path) => {
    // A file that is not in one of the three is null there, and one that did not change is not in the list
    const [first, second] = [sentAlong.get(path), made.get(path)]
    const begun = first ? first.from : second ? second.from : all.get(path)!.from
    const atStart = first ? first.to : begun
    return { path, base: begun, sent: atStart, result: second ? second.to : atStart }
  })
}

/** As this system compares names: one that takes README.md and Readme.md for the same file has one name for both. */
type NameHere = (path: string) => string

async function nameHereOf(root: string): Promise<NameHere> {
  if ((await gitLine(root, ['config', '--type=bool', '--get', 'core.ignorecase'])) !== 'true') return (path) => path
  // Up and down again: some signs have the same capital and are not the same sign, and a Mac takes those for one name as well
  return (path) => (process.platform === 'darwin' ? path.normalize('NFC') : path).toUpperCase().toLowerCase()
}

/** How what lies at `path` is written in the folder itself; null when nothing lies there. */
function spellings(root: string, nameHere: NameHere): (path: string) => Promise<string | null> {
  const folders = new Map<string, Promise<string[]>>()
  const namesIn = (folder: string) => folders.get(folder) ?? folders.set(folder, readdir(inFolder(root, folder)).catch(() => [])).get(folder)!
  return async (path) => {
    let at = ''
    for (const name of path.split('/')) {
      const names = await namesIn(at || '.')
      const here = names.includes(name) ? name : names.find((one) => nameHere(one) === nameHere(name))
      if (here === undefined) return null
      at = at ? `${at}/${here}` : here
    }
    return at
  }
}

const sameFile = (path: string, who: string, other: string): never => inTheWay(path, `${who} ${clean(other)}, and this system takes the two for the same file`)

interface Ours {
  versions: Map<string, Version>
  /** What lies in the place of a file under a name that only this system takes for the same */
  others: Map<string, string>
  /** When each file was written last, to see whether it changes under our hands */
  times: Map<string, string>
}

const timeOf = async (at: string): Promise<string> => {
  const stat = await lstat(at, { bigint: true }).catch(() => null)
  return stat ? `${stat.mtimeNs} ${stat.size} ${stat.mode}` : ''
}

const inTheWay = (path: string, what: string): never => { throw new FailedError(`${clean(path)}: ${what}, so what the thread made cannot go there. Nothing was changed.`) }

/** The first thing above a file that is no folder. */
async function notFolderAbove(root: string, path: string): Promise<{ path: string; isLink: boolean } | null> {
  const names = path.split('/')
  for (let depth = 1; depth < names.length; depth++) {
    const above = names.slice(0, depth).join('/')
    const stat = await lstat(inFolder(root, above)).catch(() => null)
    if (stat === null) return null
    if (!stat.isDirectory()) return { path: above, isLink: stat.isSymbolicLink() }
  }
  return null
}

/** What lies in the folder now, as `git add` would keep it. Says no when something is in the way that is no file. */
async function oursOf(place: GitPlace, dir: string, changes: Change[], nameHere: NameHere): Promise<Ours> {
  const { root } = place
  const spelled = spellings(root, nameHere)
  const asked = new Set(changes.map((one) => one.path))
  const others = new Map<string, string>()
  const times = new Map<string, string>()
  const present: string[] = []
  for (const { path } of changes) {
    // A link would lead out of the folder: what lies behind it is not this file
    if (await notFolderAbove(root, path)) { times.set(path, ''); continue }
    const at = inFolder(root, path)
    const stat = await lstat(at).catch(() => null)
    if (stat?.isDirectory()) { times.set(path, await timeOf(at)); continue }
    if (stat && !stat.isFile() && !stat.isSymbolicLink()) inTheWay(path, 'it is no file here')
    times.set(path, await timeOf(at))
    // A folder that is written in another way holds the same files, unless the thread gave it that other name: then the old one goes
    const other = await spelled(path)
    if (other !== null && nameOnly(other) !== nameOnly(path) || other !== null && other !== path && asked.has(other)) others.set(path, other)
    else if (stat) present.push(path)
  }
  const env = { GIT_INDEX_FILE: join(dir, 'ours') }
  await copyOfIndex(place, env.GIT_INDEX_FILE)
  const versions = new Map<string, Version>()
  if (present.length) {
    await git(root, ['update-index', '--add', '--replace', '-z', '--stdin'], { env, input: `${present.join('\0')}\0` })
    const wanted = new Set(present)
    for (const bytes of zeroEnded(await git(root, ['ls-files', '-s', '-z'], { env }))) {
      const match = /^(\d{6}) ([0-9a-f]+) 0\t([\s\S]+)$/.exec(nameOf(bytes) ?? '')
      if (match && wanted.has(match[3]!)) versions.set(match[3]!, { mode: match[1]!, sha: match[2]! })
    }
  }
  return { versions, times, others }
}

interface Decided extends AppliedFile {
  ours: Version
  /** What the folder holds afterwards */
  becomes: Version
  /** With a conflict: the version that both began with, and the one of the thread */
  stages?: { base: Version; theirs: Version }
}

interface ToMerge {
  path: string
  ours: NonNullable<Version>
  base: Version
  theirs: NonNullable<Version>
}

/** The contents of versions, by their id. One Git for all of them: a folder can have hundreds of files that both changed. */
async function contentsOf(root: string, shas: string[]): Promise<Map<string, Buffer>> {
  const found = new Map<string, Buffer>()
  if (!shas.length) return found
  const output = await git(root, ['cat-file', '--batch'], { input: shas.map((sha) => `${sha}\n`).join('') })
  for (let at = 0; at < output.length;) {
    const end = output.indexOf(10, at)
    const [sha = '', kind, size] = output.subarray(at, end).toString('latin1').split(' ')
    if (kind !== 'blob') throw new FailedError('Git does not find what the thread made. Nothing was changed.')
    found.set(sha, output.subarray(end + 1, end + 1 + Number(size)))
    at = end + 1 + Number(size) + 1
  }
  return found
}

/** Git's merge of one file: the text, and whether it has conflicts. Null for one that is no text. */
async function mergeOf(root: string, words: string[]): Promise<{ text: Buffer; isConflict: boolean } | null> {
  const { spawn } = await import('node:child_process')
  const { gitEnv } = await import('@nexgile/server-core/chat-moves/git-call')
  return new Promise((done, failed) => {
    const child = spawn(programOnPath('git'), ['merge-file', '-p', '-q', ...words], { cwd: root, env: gitEnv(), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    child.once('error', failed)
    // It ends with the number of conflicts, and above 127 with an error
    child.once('close', (code) => done(code === null || code > 127 ? null : { text: Buffer.concat(chunks), isConflict: code > 0 }))
  })
}

const AT_ONCE = 4
const IN_MEMORY = 50

/** Merges what both changed. The new contents are in Git's store afterwards, and nothing in the folder has changed. */
async function mergeAll(root: string, dir: string, files: ToMerge[], label: string): Promise<Map<string, { becomes: Version; isConflict: boolean }>> {
  const merged = new Map<string, { becomes: Version; isConflict: boolean }>()
  const labels = ['your file', 'before the thread', label].flatMap((one) => ['-L', one])
  for (let from = 0; from < files.length; from += IN_MEMORY) {
    const some = files.slice(from, from + IN_MEMORY)
    const contents = await contentsOf(root, [...new Set(some.flatMap(({ ours, base, theirs }) => [ours.sha, theirs.sha, ...(base ? [base.sha] : [])]))])
    const made: Array<{ file: ToMerge; at: string; isConflict: boolean }> = []
    const one = async (file: ToMerge, i: number) => {
      const put = async (name: string, version: Version) => {
        const at = join(dir, `${name}${i}`)
        await writeFile(at, version ? contents.get(version.sha)! : '')
        return at
      }
      const found = await mergeOf(root, [...labels, await put('a', file.ours), await put('b', file.base), await put('c', file.theirs)])
      if (!found) { merged.set(file.path, { becomes: file.ours, isConflict: true }); return }
      const at = join(dir, `m${i}`)
      await writeFile(at, found.text)
      made.push({ file, at, isConflict: found.isConflict })
    }
    for (let i = 0; i < some.length; i += AT_ONCE) await Promise.all(some.slice(i, i + AT_ONCE).map((file, j) => one(file, i + j)))
    if (!made.length) continue
    const shas = (await git(root, ['hash-object', '-w', '--no-filters', '--stdin-paths'], { input: made.map(({ at }) => `${at}\n`).join('') })).toString('latin1').trim().split('\n')
    made.forEach(({ file: { path, ours, base, theirs }, isConflict }, i) => {
      merged.set(path, { becomes: { mode: base && ours.mode === base.mode ? theirs.mode : ours.mode, sha: shas[i]! }, isConflict })
    })
  }
  return merged
}

async function decide(root: string, dir: string, changes: Change[], { versions }: Ours, label: string): Promise<Decided[]> {
  // Nothing of what was sent along lies here: another folder than the one it came from, which wants that too
  const own = changes.filter((one) => !isSame(one.base, one.sent))
  const isOther = own.length > 0 && own.every((one) => isSame(versions.get(one.path) ?? null, one.base) && !isSame(one.base, one.sent))
  const decided: Decided[] = []
  const both: ToMerge[] = []
  for (const { path, base, sent, result } of changes) {
    const ours = versions.get(path) ?? null
    const before = isOther ? base : sent
    const change = result === null ? 'deleted' as const : before === null ? 'added' as const : 'modified' as const
    const put = (kind: AppliedFile['result'], becomes: Version, stages?: Decided['stages']) => { decided.push({ path, change, result: kind, ours, becomes, ...(stages ? { stages } : {}) }) }
    if (isSame(before, result)) continue
    if (ours?.mode === SUBMODULE || base?.mode === SUBMODULE || result?.mode === SUBMODULE) { put('skipped', ours); continue }
    if (isSame(ours, result)) { put('there', ours); continue }
    if (isSame(ours, before)) { put('taken', result); continue }
    if (isFile(ours) && isFile(result) && (before === null || isFile(before))) {
      // Both changed it: what becomes of it is filled in below
      both.push({ path, ours, base: before, theirs: result })
      put('merged', ours)
      continue
    }
    // One of the two deleted it, or it is a link: nobody can merge that, and the file that there is stays
    put('conflict', ours ?? result, { base: before, theirs: result })
  }
  const merged = await mergeAll(root, dir, both, label)
  const asked = new Map(both.map((one) => [one.path, one]))
  return decided.map((one) => {
    const found = one.result === 'merged' ? merged.get(one.path) : undefined
    if (!found) return one
    const { base, theirs } = asked.get(one.path)!
    if (found.isConflict) return { ...one, result: 'conflict' as const, becomes: found.becomes, stages: { base, theirs } }
    return isSame(found.becomes, one.ours) ? { ...one, result: 'there' as const } : { ...one, becomes: found.becomes }
  })
}

/** A thread may make a folder of a file, or the other way round. Then the old one has to go as a whole, and nothing of the person may be in it. */
async function makeSureOfRoom(root: string, decided: Decided[], { others }: Ours, nameHere: NameHere): Promise<void> {
  const gone = new Set(decided.filter((one) => one.becomes === null).map((one) => nameHere(one.path)))
  const files = new Map<string, string>()
  const here = new Set(decided.filter((one) => one.ours !== null).map((one) => one.path))
  for (const { path, becomes } of decided) {
    if (becomes === null) continue
    const other = files.get(nameHere(path))
    if (other !== undefined && here.has(path)) sameFile(other, 'the folder has', path)
    if (other !== undefined) sameFile(path, here.has(other) ? 'the folder has' : 'the thread has', other)
    files.set(nameHere(path), path)
  }
  for (const { path, ours, becomes, result } of decided) {
    if (becomes === null || result === 'skipped' || isSame(ours, becomes)) continue
    // A link and a folder whose names are the same here: what belongs into the folder would go where the link leads
    for (let end = path.indexOf('/'); end !== -1; end = path.indexOf('/', end + 1)) {
      const folder = path.slice(0, end)
      const other = files.get(nameHere(folder))
      if (other !== undefined && other !== folder) sameFile(path, 'the thread has', other)
    }
    const other = others.get(path)
    if (other !== undefined && !decided.some((one) => one.path === other && one.becomes === null)) sameFile(path, 'the folder has', other)
    const above = await notFolderAbove(root, path)
    if (above && !gone.has(nameHere(above.path))) inTheWay(above.path, above.isLink ? 'it is a link here' : 'it is a file here')
    if (above || !(await lstat(inFolder(root, path)).catch(() => null))?.isDirectory()) continue
    for (const inside of await readdir(inFolder(root, path), { recursive: true, withFileTypes: true })) {
      if (inside.isDirectory()) continue
      const name = relative(root, join(inside.parentPath, inside.name)).split(sep).join('/')
      if (!gone.has(nameHere(name))) inTheWay(path, 'it is a folder here')
    }
  }
}

const PERSON = { GIT_AUTHOR_NAME: 'nexgile', GIT_AUTHOR_EMAIL: 'nexgile@localhost', GIT_COMMITTER_NAME: 'nexgile', GIT_COMMITTER_EMAIL: 'nexgile@localhost' }

/** What the folder held goes into the stash, as `git stash` would keep it, with the new files among it too. */
async function keepBefore(place: GitPlace, dir: string, title: string): Promise<string> {
  const { root } = place
  const head = (await git(root, ['rev-parse', 'HEAD^{commit}'])).toString('latin1').trim()
  const commit = async (index: string, parents: string[], words: string) => {
    const tree = (await git(root, ['write-tree'], { env: { GIT_INDEX_FILE: index } })).toString('latin1').trim()
    return (await git(root, ['commit-tree', tree, ...parents.flatMap((one) => ['-p', one]), '-m', words], { env: PERSON })).toString('latin1').trim()
  }
  const index = join(dir, 'index')
  await copyOfIndex(place, index)
  const staged = await commit(index, [head], `index before ${title}`)
  const kept = await commit(join(dir, 'ours'), [head, staged], `before ${title}`)
  await git(root, ['stash', 'store', '-m', `nexgile: before ${title}`, kept], { env: PERSON })
  return kept
}

/** The folder above a file that is gone goes too when nothing is in it, as Git does it. */
async function removeFile(root: string, path: string): Promise<void> {
  await unlink(inFolder(root, path)).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error })
  for (let above = dirname(path); above !== '.'; above = dirname(above)) {
    if (!(await rmdir(inFolder(root, above)).then(() => true, () => false))) return
  }
}

/** Takes the place of what is there in one step. A program that looks at the file just then, such as a virus scanner, holds it for a moment on Windows. */
async function moveInto(from: string, to: string): Promise<void> {
  for (let tries = 0; ; tries++) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException
      if (code === 'EXDEV') break
      if (tries === 10 || !['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '')) throw error
      await new Promise((done) => { setTimeout(done, 50) })
    }
  }
  // The folder of Git lies on another disk: the file is made beside its place first
  const beside = `${to}.nexgile-${process.pid}`
  try {
    if ((await lstat(from)).isSymbolicLink()) await symlink(await readlink(from), beside)
    else await copyFile(from, beside)
    await rename(beside, to)
  } catch (error) {
    await rm(beside, { force: true })
    throw error
  }
}

/** A folder in which nothing but empty folders is left, where a file is to go. A file in it stays, and then the folder does too. */
async function removeEmpty(at: string): Promise<void> {
  for (const inside of await readdir(at, { withFileTypes: true })) if (inside.isDirectory()) await removeEmpty(join(at, inside.name))
  await rmdir(at)
}

const BESIDE = 'nexgile-apply-'

/** What somebody left behind whose program was killed. Another one may be at work, so a young one stays. */
async function tidy(gitDir: string): Promise<void> {
  for (const name of await readdir(gitDir)) {
    if (!name.startsWith(BESIDE)) continue
    const at = join(gitDir, name)
    const age = Date.now() - await stat(at).then((one) => one.mtimeMs, () => Date.now())
    if (age > 3_600_000) await rm(at, { recursive: true, force: true })
  }
}

/**
 * Git makes the files beside the folder, with the line ends, the links and the rights that this system has, and then each takes its place. `ready` is
 * called in between: what can go wrong until then leaves the folder as it was.
 */
async function writeFiles({ root, gitDir }: GitPlace, dir: string, files: Array<{ path: string; becomes: NonNullable<Version> }>, ready: () => Promise<void>): Promise<void> {
  if (!files.length) { await ready(); return }
  await tidy(gitDir)
  const env = { GIT_INDEX_FILE: join(dir, 'after') }
  await git(root, ['read-tree', '--empty'], { env })
  await git(root, ['update-index', '-z', '--index-info'], { env, input: `${files.map(({ path, becomes }) => `${becomes.mode} ${becomes.sha} 0\t${path}`).join('\0')}\0` })
  const beside = await mkdtemp(join(gitDir, BESIDE))
  try {
    await git(root, ['checkout-index', '--force', '--all', `--prefix=${beside.split(sep).join('/')}/`], { env })
    // Whatever this system takes for the same name: a file is only taken from a folder, never from where a link leads
    for (const { path } of files) {
      const above = await notFolderAbove(beside, path)
      if (above) inTheWay(path, `the thread has ${clean(above.path)}, which is no folder on this system`)
    }
    await ready()
    for (const { path } of files) {
      const to = inFolder(root, path)
      const above = await notFolderAbove(root, path)
      if (above) throw new FailedError(`${clean(above.path)} became something else while this wrote. What the folder held is in the stash or in Git; look at it with git status.`)
      await mkdir(dirname(to), { recursive: true })
      if ((await lstat(to).catch(() => null))?.isDirectory()) await removeEmpty(to)
      await moveInto(inFolder(beside, path), to)
    }
  } finally {
    await rm(beside, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
}

export interface ApplyOptions {
  folder: string
  thread: CoworkThread
  patch: CoworkThreadPatch
  /** Only look */
  isCheck: boolean
}

/** Null: the thread changed nothing. */
export async function apply({ folder, thread, patch, isCheck }: ApplyOptions): Promise<Applied | null> {
  const place = await placeOf(folder)
  const { root } = place
  if ((await git(root, ['ls-files', '-u', '-z'])).length) throw new FailedError('There are conflicts in this folder that are not solved yet. Solve them first (git status shows them), then bring the change.')
  const dir = await mkdtemp(join(tmpdir(), 'nexgile-apply-'))
  try {
    let trees: Trees | null
    if (patch.state === 'read' && !patch.tooLarge) {
      if (patch.patch === null || patch.baseCommit === null) return null
      trees = await treesOfPatch(place, dir, thread, patch)
    } else {
      trees = await treesOfBranch(place, thread)
      if (!trees) throw new FailedError(`${patch.tooLarge ? 'The change is larger than 8 MB.' : clean(patch.notice ?? 'Its workspace does not answer.')} The branch of the thread is not at the Git host of this folder either. Open the thread, and it wakes up: ${thread.link ?? `nexgile cloud open ${shortId(thread.id)}`}`)
    }
    const changes = await changesOf(root, trees)
    const nameHere = await nameHereOf(root)
    const ours = await oursOf(place, dir, changes, nameHere)
    const decided = await decide(root, dir, changes, ours, `thread ${shortId(thread.id)}`)
    const files = decided.map(({ path, change, result }) => ({ path, change, result }))
    const written = decided.filter((one) => !isSame(one.ours, one.becomes) || one.result === 'conflict')
    await makeSureOfRoom(root, decided, ours, nameHere)
    if (isCheck || !written.length) return { files, kept: null }

    for (const { path } of written) {
      if (await timeOf(inFolder(root, path)) !== ours.times.get(path)) throw new FailedError(`${clean(path)} changed while this looked at it. Nothing was written; do it again.`)
    }
    const staged = new Map<string, Version>()
    for (const bytes of zeroEnded(await git(root, ['ls-tree', '-r', '-z', 'HEAD']))) {
      const match = /^(\d{6}) \w+ ([0-9a-f]+)\t([\s\S]+)$/.exec(nameOf(bytes) ?? '')
      if (match) staged.set(match[3]!, { mode: match[1]!, sha: match[2]! })
    }
    // What is committed is safe; anything else of the person that changes now is kept first
    const isAtRisk = written.some(({ path, ours: mine }) => mine !== null && !isSame(mine, staged.get(path) ?? null))
    const kept = isAtRisk ? await keepBefore(place, dir, `thread ${shortId(thread.id)}`) : null

    const conflicts = decided.filter((one) => one.stages)
    await writeFiles(place, dir, written.flatMap(({ path, ours: mine, becomes }) => (becomes !== null && !isSame(mine, becomes) ? [{ path, becomes }] : [])), async () => {
      if (conflicts.length) {
        const nothing = '0'.repeat(trees.base.length)
        const lines = conflicts.flatMap(({ path, ours: mine, stages }) => [
          `0 ${nothing}\t${path}`,
          ...([[stages!.base, 1], [mine, 2], [stages!.theirs, 3]] as const).flatMap(([version, stage]) => (version ? [`${version.mode} ${version.sha} ${stage}\t${path}`] : [])),
        ])
        await git(root, ['update-index', '-z', '--index-info'], { input: `${lines.join('\0')}\0` })
      }
      // What goes makes room for what comes, where a file became a folder
      for (const { path, becomes } of written) if (becomes === null) await removeFile(root, path)
    })
    return { files, kept }
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
}
