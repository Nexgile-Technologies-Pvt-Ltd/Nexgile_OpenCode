/**
 * Where on this computer a chat that comes from the cloud can go on (CLI-6): beside each checkout of its repository in a folder of its own,
 * in the folder that is here while nothing is open in it, or in a new folder when the repository is not here. Nothing is changed by a look.
 */
import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { isSameRepository } from '@nexgile/shared/chat-moves/addresses'
import type { FolderAnswer, PlaceBlock, PlaceHere } from '@nexgile/shared/chat-moves/to-computer'
import { commonGitDir, findRepoDirs, mapLimited, repoCommandDir, repoHome, scanRoots } from '../services/coding-repos/discover'
import { chooseBranch, choosePlace, validBranch } from './git-apply'
import { gitLine, gitSays } from './git-call'
import { gitPlaceOf, remotesOf } from './git-look'
import { whyNotInPlace } from './in-place'

/** A repository of this computer: its main folder, or the bare one between its worktrees. */
export interface CheckoutHere {
  gitDir: string
  folder: string
  isBare: boolean
  remotes: string[]
}

/** The folder of a chat over there. */
export interface FolderThere {
  name: string
  isRepository: boolean
  remotes: string[]
  /** Commits that may be here too, the one that it stands at among them. */
  commits: string[]
  head: string | null
  branch: string | null
}

const CONCURRENCY = 8

async function checkoutOf(gitDir: string): Promise<CheckoutHere> {
  const folder = repoCommandDir(gitDir)
  return { gitDir, folder, isBare: folder === gitDir, remotes: (await remotesOf(folder).catch(() => [])).map(remote => remote.url) }
}

/** The repositories in which chats of this computer work, those used last first, and the others that lie beside them. */
export async function checkoutsHere({ recent, codeFolders, skip }: { recent: readonly string[]; codeFolders: readonly string[]; skip: readonly string[] }): Promise<CheckoutHere[]> {
  const isFolder = async (path: string) => (await stat(path).catch(() => null))?.isDirectory() ?? false
  const there = (await mapLimited(recent, CONCURRENCY, async path => (await isFolder(path) ? path : null))).filter(path => path !== null)
  const used = (await mapLimited(there, CONCURRENCY, commonGitDir)).filter(dir => dir !== null)
  const roots = [...codeFolders, undefined].flatMap(workspaceFolder => scanRoots({ workspaceFolder, recentGitDirs: used, skipDirs: skip }))
  const beside = (await mapLimited(await findRepoDirs(roots, skip), CONCURRENCY, commonGitDir)).filter(dir => dir !== null)
  return mapLimited([...new Set([...used, ...beside.toSorted((a, b) => a.localeCompare(b))])], CONCURRENCY, checkoutOf)
}

/** The folder in which most repositories of this computer lie. */
export function codeFolderOf(checkouts: readonly CheckoutHere[]): string | null {
  const counts = new Map<string, number>()
  for (const { gitDir } of checkouts) counts.set(repoHome(gitDir), (counts.get(repoHome(gitDir)) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

/** Whether this is the repository over there: one of its Git hosts, or, for one that nobody published, one of its commits. */
export async function isRepositoryOf(checkout: Pick<CheckoutHere, 'folder' | 'remotes'>, there: Pick<FolderThere, 'remotes' | 'commits'>): Promise<boolean> {
  if (there.remotes.length && checkout.remotes.length) return there.remotes.some(url => checkout.remotes.some(own => isSameRepository(own, url)))
  for (const sha of there.commits) if (await gitSays(checkout.folder, ['cat-file', '-e', `${sha}^{commit}`])) return true
  return false
}

export function shownPath(path: string, home: string = homedir()): string {
  const way = relative(home, path)
  return way === '' ? '~' : way.startsWith('..') || resolve(home, way) !== path || way === path ? path : `~${sep}${way}`
}

const BLOCKS: Record<NonNullable<Awaited<ReturnType<typeof whyNotInPlace>>>, PlaceBlock> = {
  no_repository: 'no_commit', open_changes: 'open_changes', git_busy: 'git_busy', submodules: 'submodules',
}

/** A folder of its own beside this checkout, as it will be called. */
async function besidePlace(there: FolderThere, checkout: CheckoutHere, home?: string): Promise<PlaceHere | null> {
  if (!there.head) return null
  const { folder, branch } = await choosePlace({ name: there.name, git: { head: there.head, branch: there.branch } }, { checkout: checkout.folder, parent: dirname(checkout.folder) })
  return { kind: 'beside', at: checkout.folder, folder, shown: shownPath(folder, home), beside: shownPath(checkout.folder, home), branch }
}

/** The folder that is here. */
async function inPlace(there: FolderThere, folder: string, home?: string): Promise<PlaceHere | null> {
  if (!there.head) return null
  const why = await whyNotInPlace(folder)
  const branchNow = await gitLine(folder, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  const wanted = validBranch(there.branch)
  const branch = why === null && wanted !== branchNow ? (await chooseBranch(folder, wanted, there.head)).branch : wanted
  return { kind: 'in', at: folder, folder, shown: shownPath(folder, home), beside: shownPath(folder, home), branch, branchNow, ...(why ? { blocked: BLOCKS[why] } : {}) }
}

/** A new folder in this one, with all of it. */
async function newPlace(there: FolderThere, parent: string, home?: string): Promise<PlaceHere> {
  const git = there.isRepository ? { head: there.head, branch: there.branch } : null
  const { folder, branch } = await choosePlace({ name: there.name, git }, { checkout: null, parent })
  return { kind: 'new', at: parent, folder, shown: shownPath(folder, home), branch }
}

export interface PlacesOptions {
  checkouts: readonly CheckoutHere[]
  /** The folder in which the chat worked here before it went; null when nobody knows it, or the chat there went on. */
  firstChats: string | null
  /** Where a new folder goes. */
  parent: string
  home?: string
}

/** The best one first. */
export async function placesFor(there: FolderThere, { checkouts, firstChats, parent, home }: PlacesOptions): Promise<PlaceHere[]> {
  const mine: CheckoutHere[] = []
  if (there.isRepository) for (const checkout of checkouts) if (await isRepositoryOf(checkout, there)) mine.push(checkout)
  const was = firstChats ? await gitPlaceOf(firstChats).catch(() => null) : null
  const first = was && there.isRepository ? { root: was.root, gitDir: await commonGitDir(was.root) } : null
  // The repository of the first chat before the others
  mine.sort((a, b) => Number(b.gitDir === first?.gitDir) - Number(a.gitDir === first?.gitDir))
  const isFirstHere = first !== null && mine.some(checkout => checkout.gitDir === first.gitDir)
  const own = isFirstHere && !mine.some(checkout => checkout.folder === first.root) ? await inPlace(there, first.root, home) : null
  const beside = (await Promise.all(mine.map(checkout => besidePlace(there, checkout, home)))).filter(place => place !== null)
  const inside = (await Promise.all(mine.filter(checkout => !checkout.isBare).map(checkout => inPlace(there, checkout.folder, home)))).filter(place => place !== null)
  // A folder that was made for this chat is no place of open work: with nothing open in it, it is the one to go on in
  const places = [...(own && !own.blocked ? [own] : []), ...beside, ...(own?.blocked ? [own] : []), ...inside]
    .map((place): PlaceHere => (place.kind === 'in' && place.at === first?.root ? { ...place, isOfFirstChat: true } : place))
  return places.length ? places : [await newPlace(there, parent, home)]
}

/** What the folder is that the person chose. */
export async function placesIn(there: FolderThere, folder: string, home?: string): Promise<FolderAnswer> {
  if (!(await stat(folder).catch(() => null))?.isDirectory()) return { problem: 'no_folder' }
  const place = await gitPlaceOf(folder).catch(() => null)
  if (!place) {
    if (!(await access(folder, constants.W_OK).then(() => true, () => false))) return { problem: 'no_access' }
    return { places: [await newPlace(there, folder, home)] }
  }
  const gitDir = await commonGitDir(place.root)
  const checkout = gitDir && await checkoutOf(gitDir)
  if (!there.isRepository || !checkout || !(await isRepositoryOf(checkout, there))) return { problem: 'other_repository' }
  const places = [await besidePlace(there, checkout, home), await inPlace(there, place.root, home)].filter(one => one !== null)
  return places.length ? { places } : { places: [await newPlace(there, dirname(checkout.folder), home)] }
}

/** The folder that the chat's first chat worked in lies in a workspace of the app: nothing new is made there. */
export const isInside = (folder: string, path: string): boolean => {
  const way = relative(folder, path)
  return way === '' || (way !== '..' && !way.startsWith(`..${sep}`) && join(folder, way) === path)
}
