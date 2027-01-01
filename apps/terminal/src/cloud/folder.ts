/** The folder of the person as a thread in the cloud needs it: which repository it is, where its branch stands, and what of it is at no host yet. */
import { spawn } from 'node:child_process'
import { copyFile, lstat, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { git, gitLine, gitSays, nameOf, zeroEnded } from '@nexgile/server-core/chat-moves/git-call'
import { gitPlaceOf, inFolder, withoutCredentials, type GitPlace } from '@nexgile/server-core/chat-moves/git-look'
import { isKeyFileName, keyLines, looksLikeText } from '@nexgile/shared/chat-moves/keys'
import { FailedError } from '../exit-codes'

/** As the API takes them. */
export const MOST_BYTES = 5 * 1024 * 1024

export interface Remote {
  name: string
  /** Without a password */
  url: string
}

export async function placeOf(folder: string): Promise<GitPlace> {
  const place = await gitPlaceOf(folder, { isOwnCommand: true })
  if (place) return place
  if (await gitLine(folder, ['--version']) === null) throw new FailedError('Git is not installed on this computer.')
  throw new FailedError('This folder belongs to no Git repository. Go into one, or name the repository with --repo owner/name.')
}

/** The hosts that this folder knows, the one of its branch first: that is the one that a person means. */
export async function remotesOf(root: string, branch: string | null): Promise<Remote[]> {
  const names = (await gitLine(root, ['remote']))?.split('\n') ?? []
  const own = branch === null ? null : await gitLine(root, ['config', '--get', `branch.${branch}.remote`])
  const first = [own, 'origin'].filter((name): name is string => name !== null && names.includes(name))
  // `get-url` and not the setting itself: a person may write short addresses that Git makes long (`insteadOf`)
  const all = await Promise.all([...new Set([...first, ...names])].map(async (name) => ({ name, url: withoutCredentials(await gitLine(root, ['remote', 'get-url', '--', name]) ?? '') })))
  return all.filter((one) => one.url !== '')
}

export interface Stand {
  place: GitPlace
  head: string
  /** Null: no branch is checked out */
  branch: string | null
}

export async function standOf(folder: string): Promise<Stand> {
  const place = await placeOf(folder)
  const head = await gitLine(place.root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
  if (!head) throw new FailedError('This repository has no commit yet. Commit something and push it once: the cloud begins with what is at the Git host.')
  return { place, head, branch: await gitLine(place.root, ['symbolic-ref', '--quiet', '--short', 'HEAD']) }
}

export interface NotPushed {
  /** The newest commit of this branch that the host has; null: it has none of them. */
  base: string | null
  /** The branch there that holds it; null: none that this folder knows of. */
  branch: string | null
  /** How many commits the host does not have. */
  commits: number
  /** Files that are changed, new or gone against the last commit. */
  files: string[]
  /** What does not go along, and why: for a person to read. */
  left: Array<{ path: string; why: string }>
  /** The branch at the host has commits that this folder does not have. */
  isBehind: boolean
}

interface Changed {
  path: string
  isNew: boolean
}

async function changedFiles(root: string): Promise<{ changed: Changed[]; left: NotPushed['left'] }> {
  const changed: Changed[] = []
  const left: NotPushed['left'] = []
  for (const bytes of zeroEnded(await git(root, ['status', '--porcelain=v2', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=none']))) {
    const line = nameOf(bytes)
    if (line === null) { left.push({ path: new TextDecoder().decode(bytes).split(' ').at(-1)!, why: 'its name is no text' }); continue }
    if (line.startsWith('u ')) throw new FailedError('There are conflicts in this folder that are not solved yet. Solve them first, then start the thread.')
    if (line.startsWith('? ')) {
      const path = line.slice(2)
      if (path.endsWith('/')) left.push({ path, why: 'it is a repository of its own' })
      else changed.push({ path, isNew: true })
      continue
    }
    if (!line.startsWith('1 ')) continue
    // `1 XY sub mH mI mW hH hI path`: only the first eight spaces count
    let at = 0
    for (let n = 0; n < 8; n++) at = line.indexOf(' ', at) + 1
    const path = line.slice(at)
    if (line.slice(5, 6) === 'S') left.push({ path, why: 'it is a repository of its own (a submodule)' })
    else changed.push({ path, isNew: false })
  }
  return { changed, left }
}

/** What may hold a key and is not in Git yet stays here: nobody committed it, so nobody decided that others may read it. */
async function holdsKey(root: string, path: string): Promise<boolean> {
  if (isKeyFileName(path)) return true
  const at = inFolder(root, path)
  const stat = await lstat(at).catch(() => null)
  if (!stat?.isFile() || stat.size > 1_000_000) return false
  const bytes = await readFile(at).catch(() => null)
  return bytes !== null && looksLikeText(bytes) && keyLines(bytes.toString('utf8')).length > 0
}

/** Files that Git LFS keeps: their content is in no patch. */
async function largeFiles(root: string, paths: string[]): Promise<Set<string>> {
  if (!paths.length) return new Set()
  const said = zeroEnded(await git(root, ['check-attr', '--stdin', '-z', 'filter'], { input: `${paths.join('\0')}\0` })).map((part) => part.toString('utf8'))
  const found = new Set<string>()
  for (let i = 0; i + 2 < said.length; i += 3) if (said[i + 2] === 'lfs') found.add(said[i]!)
  return found
}

/** What the host of `remote` does not have of this folder. `usual`: the branch that the repository begins with there. */
export async function notPushed({ place: { root }, head, branch }: Stand, remote: string, usual: string | null): Promise<NotPushed> {
  const own = (await git(root, ['rev-list', '--first-parent', head, '--not', `--remotes=${remote}`])).toString('latin1').split('\n').filter(Boolean)
  const count = own.length ? Number(await gitLine(root, ['rev-list', '--count', head, '--not', `--remotes=${remote}`])) : 0
  const base = own.length ? await gitLine(root, ['rev-parse', '--verify', '--quiet', `${own.at(-1)!}^1`]) : head
  const merge = branch === null ? null : await gitLine(root, ['config', '--get', `branch.${branch}.merge`])
  const isItsRemote = branch !== null && (await gitLine(root, ['config', '--get', `branch.${branch}.remote`])) === remote
  // Another name at the host, or the same one; then the usual branch, and then any that has the commit
  const names = [isItsRemote && merge?.startsWith('refs/heads/') ? merge.slice('refs/heads/'.length) : null, branch, usual].filter((name): name is string => name !== null)
  const refOf = (name: string) => `refs/remotes/${remote}/${name}`
  let there: string | null = null
  let isBehind = false
  if (base !== null) {
    for (const name of new Set(names)) if (there === null && await gitSays(root, ['merge-base', '--is-ancestor', base, refOf(name)])) there = name
    there ??= (await gitLine(root, ['for-each-ref', `--contains=${base}`, '--format=%(refname)', refOf('')]))?.split('\n').map((ref) => ref.slice(refOf('').length)).find((name) => name !== 'HEAD') ?? null
    isBehind = there !== null && (await gitLine(root, ['rev-parse', refOf(there)])) !== base
  }
  const { changed, left } = await changedFiles(root)
  const [large, secret] = await Promise.all([
    largeFiles(root, changed.map((one) => one.path)),
    Promise.all(changed.map(async (one) => one.isNew && await holdsKey(root, one.path))),
  ])
  const files: string[] = []
  changed.forEach((one, i) => {
    if (secret[i]) left.push({ path: one.path, why: 'it may hold a key' })
    else if (large.has(one.path)) left.push({ path: one.path, why: 'Git LFS keeps it: commit and push it' })
    else files.push(one.path)
  })
  return { base, branch: there, commits: count, files, left, isBehind }
}

/** A store of Git beside the one of the person, so that nothing is added to theirs. */
async function withOwnStore<T>({ commonDir }: GitPlace, work: (env: Record<string, string>) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'nexgile-cloud-'))
  try {
    const objects = join(dir, 'objects')
    await mkdir(join(objects, 'info'), { recursive: true })
    await writeFile(join(objects, 'info', 'alternates'), `${join(commonDir, 'objects')}\n`)
    return await work({ GIT_OBJECT_DIRECTORY: objects, GIT_INDEX_FILE: join(dir, 'index') })
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
}

export interface SentChanges {
  baseCommit: string
  patch: string
  encoding: 'utf-8' | 'base64'
}

/** Everything from `base` to what the folder holds now, as one patch; null when there is nothing. */
export async function packChanges({ place, head }: Stand, { base, files }: Pick<NotPushed, 'base' | 'files'>): Promise<SentChanges | null> {
  if (base === null) throw new FailedError('The Git host has no commit of this branch, so there is nothing that the changes could go onto. Push the branch: --push.')
  const { root } = place
  return withOwnStore(place, async (env) => {
    await git(root, ['read-tree', head], { env })
    if (files.length) await git(root, ['update-index', '--add', '--remove', '--replace', '-z', '--stdin'], { env, input: `${files.join('\0')}\0` })
    const tree = (await git(root, ['write-tree'], { env })).toString('latin1').trim()
    const patch = await git(root, ['diff-tree', '-r', '-p', '--binary', '--full-index', '--no-renames', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/', `${base}^{tree}`, tree], { env })
    if (patch.length === 0) return null
    if (patch.length > MOST_BYTES) throw new FailedError(`What is not pushed is ${(patch.length / 1024 / 1024).toFixed(1)} MB, and at most ${MOST_BYTES / 1024 / 1024} MB go along. Commit it and push it: --push.`)
    const text = nameOf(patch)
    return text === null || text.includes('\0') ? { baseCommit: base, patch: patch.toString('base64'), encoding: 'base64' } : { baseCommit: base, patch: text, encoding: 'utf-8' }
  })
}

/**
 * Pushes the commits of the branch as the person would: with their hooks, and Git may ask them for a password. Never by force. Returns the branch
 * at the host.
 */
export async function push({ place: { root }, branch }: Stand, remote: string, say: (line: string) => void): Promise<string> {
  if (branch === null) throw new FailedError('No branch is checked out here, so there is none to push. Make one with git switch -c <name>, or send the commits along: --send-changes.')
  const isItsRemote = (await gitLine(root, ['config', '--get', `branch.${branch}.remote`])) === remote
  const merge = isItsRemote ? await gitLine(root, ['config', '--get', `branch.${branch}.merge`]) : null
  const there = merge?.startsWith('refs/heads/') ? merge.slice('refs/heads/'.length) : branch
  say(`git push ${remote} ${branch}${there === branch ? '' : `:${there}`}`)
  const code = await new Promise<number>((done, failed) => {
    // What Git says goes to the error output: the output of the program is for its answer
    const child = spawn(programOnPath('git'), ['push', ...(isItsRemote ? [] : ['--set-upstream']), remote, `refs/heads/${branch}:refs/heads/${there}`], { cwd: root, stdio: ['inherit', 2, 2] })
    child.once('error', failed)
    child.once('close', (number) => done(number ?? 1))
  })
  if (code !== 0) throw new FailedError('The push did not work, so nothing was started.')
  return there
}

/**
 * A copy of the index of the person in a file of our own. Git takes a file for unchanged when its time and size are those in the index, unless the index
 * is not newer than the file. So the copy keeps the time of the first one, to the second before: with its own, a file that was written in the same moment as
 * the index would be taken for what was committed, and then be written over.
 */
export async function copyOfIndex({ gitDir }: GitPlace, to: string): Promise<void> {
  const from = join(gitDir, 'index')
  const time = await stat(from).then((one) => Math.floor(one.mtimeMs / 1_000), (error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error })
  if (time === null) return
  await copyFile(from, to)
  await utimes(to, time, time)
}

