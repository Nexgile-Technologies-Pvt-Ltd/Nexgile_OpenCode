/**
 * `nexgile cloud apply`: what a thread changed comes into the folder of the person, with Git and as Git does it. A file that only the thread changed
 * is taken as it is there. One that both changed is merged, and where both changed the same lines it becomes a conflict of Git: markers in the file,
 * and the three versions in the index. Before a file with work that is not committed changes, what the folder held goes into the stash.
 *
 * Nothing is written before everything is known: first the conflicts stand in the index, then the files are written. Whoever is killed in between
 * starts it again, and what is there already is not touched.
 */
import { lstat, mkdtemp, readdir, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { CoworkThread } from '@nexgile/platform-client/schemas/cowork-threads'
import type { CoworkThreadPatch, CoworkThreadPatchText } from '@nexgile/platform-client/schemas/cowork-threads-api'
import { git, gitLine, gitSays, MoveGitError, nameOf, zeroEnded } from '@nexgile/server-core/chat-moves/git-call'
import { inFolder, type GitPlace } from '@nexgile/server-core/chat-moves/git-look'
import { FailedError } from '../exit-codes'
import { clean } from '../screen/text'
import { copyOfIndex, placeOf, remotesOf } from './folder'
import { shortId } from './where'

/** A file in one version: null when there is none. */
type Version = { mode: string; sha: string } | null
const isSame = (a: Version, b: Version): boolean => a?.sha === b?.sha && a?.mode === b?.mode
const SUBMODULE = '160000'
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

interface Ours {
  versions: Map<string, Version>
  /** When each file was written last, to see whether it changes under our hands */
  times: Map<string, string>
}

const timeOf = async (at: string): Promise<string> => {
  const stat = await lstat(at, { bigint: true }).catch(() => null)
  return stat ? `${stat.mtimeNs} ${stat.size} ${stat.mode}` : ''
}

/** What lies in the folder now, as `git add` would keep it. Says no when something is in the way that is no file. */
async function oursOf(place: GitPlace, dir: string, changes: Change[]): Promise<Ours> {
  const { root } = place
  const isCaseBlind = (await gitLine(root, ['config', '--type=bool', '--get', 'core.ignorecase'])) === 'true'
  const times = new Map<string, string>()
  const present: string[] = []
  const inTheWay = (path: string, what: string): never => { throw new FailedError(`${clean(path)}: ${what}, so what the thread made cannot go there. Nothing was changed.`) }
  for (const { path, result } of changes) {
    const names = path.split('/')
    for (let depth = 1; depth < names.length; depth++) {
      const above = names.slice(0, depth).join('/')
      const stat = await lstat(inFolder(root, above)).catch(() => null)
      if (stat === null) break
      // A link would lead out of the folder
      if (!stat.isDirectory()) inTheWay(above, stat.isSymbolicLink() ? 'it is a link here' : 'it is a file here')
    }
    const at = inFolder(root, path)
    const stat = await lstat(at).catch(() => null)
    if (stat?.isDirectory()) { if (result !== null && result.mode !== SUBMODULE) inTheWay(path, 'it is a folder here'); continue }
    if (stat && !stat.isFile() && !stat.isSymbolicLink()) inTheWay(path, 'it is no file here')
    if (isCaseBlind) {
      const name = names.at(-1)!
      const other = (await readdir(dirname(at)).catch(() => [])).find((one) => one !== name && one.toLowerCase() === name.toLowerCase())
      if (other !== undefined) inTheWay(path, `the folder has ${clean(other)}, and this system takes the two for the same file`)
    }
    times.set(path, await timeOf(at))
    if (stat) present.push(path)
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
  return { versions, times }
}

interface Decided extends AppliedFile {
  ours: Version
  /** What the folder holds afterwards */
  becomes: Version
  /** With a conflict: the version that both began with, and the one of the thread */
  stages?: { base: Version; theirs: Version }
}

async function merged(root: string, dir: string, { path, ours, base, theirs, label }: { path: string; ours: NonNullable<Version>; base: Version; theirs: NonNullable<Version>; label: string }): Promise<{ becomes: Version; isConflict: boolean }> {
  const put = async (name: string, one: Version) => {
    const at = join(dir, name)
    await writeFile(at, one ? await git(root, ['cat-file', 'blob', one.sha]) : '')
    return at
  }
  const files = [await put('a', ours), await put('b', base), await put('c', theirs)]
  const mode = base && ours.mode === base.mode ? theirs.mode : ours.mode
  const labels = ['your file', 'before the thread', label].flatMap((one) => ['-L', one])
  const merge = async (more: string[]) => git(root, ['merge-file', '-p', '-q', ...more, ...labels, ...files])
  const keep = async (bytes: Buffer): Promise<Version> => ({ mode, sha: (await git(root, ['hash-object', '-w', '--stdin'], { input: bytes })).toString('latin1').trim() })
  try {
    return { becomes: await keep(await merge([])), isConflict: false }
  } catch (error) {
    if (!(error instanceof MoveGitError)) throw error
  }
  // Git ends with the number of conflicts, and the text with its markers is then an answer, not a failure
  const text = await conflictText(root, [...labels, ...files])
  return text === null ? { becomes: ours, isConflict: true } : { becomes: await keep(text), isConflict: true }
}

/** The file with Git's markers in it, or null for one that is no text. */
async function conflictText(root: string, words: string[]): Promise<Buffer | null> {
  const { spawn } = await import('node:child_process')
  const { gitEnv } = await import('@nexgile/server-core/chat-moves/git-call')
  return new Promise((done, failed) => {
    const child = spawn('git', ['merge-file', '-p', '-q', ...words], { cwd: root, env: gitEnv(), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    child.once('error', failed)
    child.once('close', (code) => done(code !== null && code > 0 && code < 128 ? Buffer.concat(chunks) : null))
  })
}

async function decide(root: string, dir: string, changes: Change[], { versions }: Ours, label: string): Promise<Decided[]> {
  // Nothing of what was sent along lies here: another folder than the one it came from, which wants that too
  const own = changes.filter((one) => !isSame(one.base, one.sent))
  const isOther = own.length > 0 && own.every((one) => isSame(versions.get(one.path) ?? null, one.base) && !isSame(one.base, one.sent))
  const decided: Decided[] = []
  for (const { path, base, sent, result } of changes) {
    const ours = versions.get(path) ?? null
    const change = result === null ? 'deleted' as const : (isOther ? base : sent) === null ? 'added' as const : 'modified' as const
    const before = isOther ? base : sent
    const put = (kind: AppliedFile['result'], becomes: Version, stages?: Decided['stages']) => { decided.push({ path, change, result: kind, ours, becomes, ...(stages ? { stages } : {}) }) }
    if (isSame(before, result)) continue
    if (ours?.mode === SUBMODULE || base?.mode === SUBMODULE || result?.mode === SUBMODULE) { put('skipped', ours); continue }
    if (isSame(ours, result)) { put('there', ours); continue }
    if (isSame(ours, before)) { put('taken', result); continue }
    // Both changed it
    if (isFile(ours) && isFile(result) && (before === null || isFile(before))) {
      const { becomes, isConflict } = await merged(root, dir, { path, ours, base: before, theirs: result, label })
      if (isConflict) put('conflict', becomes, { base: before, theirs: result })
      else if (isSame(becomes, ours)) put('there', ours)
      else put('merged', becomes)
      continue
    }
    // One of the two deleted it, or it is a link: nobody can merge that, and the file that there is stays
    put('conflict', ours ?? result, { base: before, theirs: result })
  }
  return decided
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
    const ours = await oursOf(place, dir, changes)
    const decided = await decide(root, dir, changes, ours, `thread ${shortId(thread.id)}`)
    const files = decided.map(({ path, change, result }) => ({ path, change, result }))
    const written = decided.filter((one) => !isSame(one.ours, one.becomes) || one.result === 'conflict')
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
    if (conflicts.length) {
      const nothing = '0'.repeat(trees.base.length)
      const lines = conflicts.flatMap(({ path, ours: mine, stages }) => [
        `0 ${nothing}\t${path}`,
        ...([[stages!.base, 1], [mine, 2], [stages!.theirs, 3]] as const).flatMap(([version, stage]) => (version ? [`${version.mode} ${version.sha} ${stage}\t${path}`] : [])),
      ])
      await git(root, ['update-index', '-z', '--index-info'], { input: `${lines.join('\0')}\0` })
    }
    const env = { GIT_INDEX_FILE: join(dir, 'after') }
    await git(root, ['read-tree', '--empty'], { env })
    const put = written.filter((one) => one.becomes !== null && !isSame(one.ours, one.becomes))
    if (put.length) {
      await git(root, ['update-index', '-z', '--index-info'], { env, input: `${put.map(({ path, becomes }) => `${becomes!.mode} ${becomes!.sha} 0\t${path}`).join('\0')}\0` })
      // Git writes them: with the line ends, the links and the rights that this system has
      await git(root, ['checkout-index', '--force', '--all'], { env })
    }
    for (const { path, becomes } of written) if (becomes === null) await removeFile(root, path)
    return { files, kept }
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
}
