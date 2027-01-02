/**
 * What Git leaves behind when it is ended in the middle of its work on a folder (CLI-6): on Windows it goes with the app, and
 * everywhere when the computer goes off or a container is ended as a whole. Some of the files are those of the new commit then,
 * one of them may be written by half, and its lock stays, which every other Git takes for one that works.
 */
import { execFile } from 'node:child_process'
import { lstat, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { git, nameOf, zeroEnded } from './git-call'
import { inFolder, LINK_MODE, linkTarget, type ChangedPath, type GitPlace } from './git-look'

/** How long a lock has to lie there unchanged, with no Git of ours at work, until it is taken for one that was left. */
const QUIET_MS = 3_000
/** A Git that goes on without the app is waited for as long as the app itself would have. */
const LONGEST_MS = 600_000
/** Some disks count in steps of two seconds. */
const CLOCK_MS = 2_000

/** Whether this Git still works. After a restart of the computer another program can have its number. */
async function isGitAtWork(pid: number): Promise<boolean> {
  // There it goes with the program that started it
  if (process.platform === 'win32') return false
  const name = process.platform === 'linux' ? await readFile(`/proc/${pid}/comm`, 'utf8').catch(() => '')
    : await new Promise<string>(resolve => execFile(programOnPath('ps'), ['-p', String(pid), '-o', 'comm='], (error, out) => resolve(error ? '' : out)))
  return /(?:^|\/)git\s*$/.test(name)
}

/**
 * Waits for a Git of the move that still works, and takes away the locks that one has left. False for a lock that is older than the
 * move, so it is somebody else's, and for a Git that does not come to its end. `since`: when the move began, `pid`: its Git, where it is known.
 * `found` is told of locks that were left, before they go.
 */
export async function clearLocks({ gitDir, commonDir }: GitPlace, branches: ReadonlyArray<string | null>, { since = Infinity, pid, found }: { since?: number; pid?: number; found: () => Promise<void> }): Promise<boolean> {
  const places = [
    ...['index', 'HEAD', 'ORIG_HEAD'].map(name => join(gitDir, name)),
    ...['config', 'packed-refs', ...branches.flatMap(branch => (branch === null ? [] : [`refs/heads/${branch}`]))].map(name => join(commonDir, ...name.split('/'))),
  ].map(path => `${path}.lock`)
  const end = Date.now() + LONGEST_MS
  let seen = ''
  for (let quietSince = Date.now(); ; await new Promise(resolve => setTimeout(resolve, 100))) {
    const locks = (await Promise.all(places.map(async path => ({ path, stat: await lstat(path).catch(() => null) })))).filter(lock => lock.stat !== null)
    if (locks.length === 0) return true
    if (locks.some(({ stat }) => stat!.mtimeMs < since - CLOCK_MS) || Date.now() > end) return false
    const now = locks.map(({ path, stat }) => `${path} ${stat!.size} ${stat!.mtimeMs}`).join('\n')
    if (now !== seen || (pid !== undefined && await isGitAtWork(pid))) {
      seen = now
      quietSince = Date.now()
    } else if (Date.now() - quietSince >= QUIET_MS) {
      await found()
      // Windows refuses it while somebody has it open
      for (const { path } of locks) await rm(path, { force: true })
      return true
    }
  }
}

interface Version { mode: string; sha: string }
/** A path that two commits hold otherwise, as each of them has it; null: it has none. */
export interface Changed { before: Version | null; after: Version | null }

export async function changedBetween(root: string, before: string, after: string): Promise<Map<string, Changed>> {
  const changed = new Map<string, Changed>()
  const parts = zeroEnded(await git(root, ['diff-tree', '-r', '--raw', '-z', '--no-renames', '--no-abbrev', before, after]))
  const version = (mode: string, sha: string): Version | null => (/^0+$/.test(mode) ? null : { mode, sha })
  for (let n = 0; n + 1 < parts.length; n += 2) {
    const [was = '', is = '', wasSha = '', isSha = ''] = parts[n]!.toString('latin1').slice(1).split(' ')
    const path = nameOf(parts[n + 1]!)
    if (path !== null) changed.set(path, { before: version(was, wasSha), after: version(is, isSha) })
  }
  return changed
}

/** As `hash-object --stdin-paths` reads a name that a line alone could not hold. */
const quoted = (path: string): string => (/^"|\n/.test(path) ? `"${path.replace(/[\\"]/g, '\\$&').replaceAll('\n', '\\n')}"` : path)

type Stands = 'before' | 'after' | 'gone' | 'neither'

/**
 * Those of these paths at which neither of the two commits stands: somebody wrote there since. Git writes one file after the other, by their
 * names, so at most one is half of what it was to become, and none behind it is there yet. `wasCutOff`: a lock was left, so there can be one.
 */
export async function otherwise(root: string, paths: readonly ChangedPath[], changed: ReadonlyMap<string, Changed>, wasCutOff: boolean): Promise<string[]> {
  const plain: ChangedPath[] = []
  const stands = new Map<string, Stands>()
  for (const one of paths) {
    const { path } = one
    const both = changed.get(path)
    const stat = both ? await lstat(inFolder(root, path)).catch(() => null) : null
    if (!both) stands.set(path, 'neither')
    // It was about to be written
    else if (!stat) stands.set(path, 'gone')
    else if ([both.before, both.after].some(version => version?.mode === LINK_MODE)) {
      const target = await linkTarget(root, path)
      const is = async (version: Version | null) => version?.mode === LINK_MODE && (await git(root, ['cat-file', 'blob', version.sha])).toString('utf8') === target
      stands.set(path, await is(both.after) ? 'after' : await is(both.before) ? 'before' : 'neither')
    } else if (stat.isFile()) plain.push(one)
    else stands.set(path, 'neither')
  }
  // Git itself turns what lies there into what a commit holds: line ends, large files
  const shas = plain.length === 0 ? [] : (await git(root, ['hash-object', '--stdin-paths'], { input: `${plain.map(({ path }) => quoted(path)).join('\n')}\n`, timeoutMs: LONGEST_MS })).toString('utf8').trim().split('\n')
  for (const [n, { path, mode, change }] of plain.entries()) {
    const { before, after } = changed.get(path)!
    // Windows does not say of a new file whether it may be run
    const is = (version: Version | null) => version !== null && version.sha === shas[n] && (version.mode === mode || (change === '?' && process.platform === 'win32'))
    stands.set(path, is(after) ? 'after' : is(before) ? 'before' : 'neither')
  }

  const others = [...stands].filter(([, at]) => at === 'neither').map(([path]) => path)
  const half = others[0]
  if (!wasCutOff || others.length !== 1 || !plain.some(({ path }) => path === half)) return others
  const isBehind = (path: string) => Buffer.compare(Buffer.from(path), Buffer.from(half!)) > 0
  for (const to of ['after', 'before'] as const) {
    const version = changed.get(half!)![to]
    if (!version || [...stands].some(([path, at]) => at === to && isBehind(path))) continue
    const [is, whole] = [await readFile(inFolder(root, half!)), await git(root, ['cat-file', '--filters', `--path=${half}`, version.sha], { timeoutMs: LONGEST_MS })]
    if (is.length < whole.length && whole.subarray(0, is.length).equals(is)) return []
  }
  return others
}
