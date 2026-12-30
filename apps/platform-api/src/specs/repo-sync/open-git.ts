/**
 * A repository that is open to everybody, read over Git itself and without a sign-in (BLD-7, `git-fetch.ts`): its branches and tags, the files of a
 * commit, when a folder changed last, and whether a commit still belongs to the history. No `git` binary, and no interface of the host, which would
 * count the calls of everybody behind this address together.
 *
 * What a server can do it says itself, and that of the four large hosts is known (tried on 30 December 2026):
 *
 * - GitHub, GitLab and Bitbucket Cloud speak version 2 of the protocol, leave out what is not asked for (`filter`), and give each object by its id.
 *   One request says at which commits the branches are.
 * - Azure DevOps speaks version 0 only. It leaves files out too, and gives each object by its id.
 * - Any other server is asked first. One that cannot leave anything out gives the whole commit at once, and says nothing about its history.
 */
import type { FetchRules } from '../../modules/git/gitlab.ts'
import { askGit, fetchObjects, GitFetchError, helloOf, lsRefs, packets, PACK_MAX_BYTES, parentsOfCommit, pktLine, readPack, refused, textOf, timeOfCommit, treeOfCommit, type GitObjectRead, type GitRef, type GitRemote } from './git-fetch.ts'
import { readTreeObject } from '../code-imports/git-objects.ts'
import type { GitTreeEntry } from './git-host.ts'

/** What a server can do. */
export interface GitAbilities {
  /** Of the protocol. */
  version: 0 | 2
  /** It leaves out files, or files and folders, and gives an object by its id. */
  picks: boolean
}
export const AS_THE_LARGE_HOSTS: GitAbilities = { version: 2, picks: true }
export const AS_AZURE: GitAbilities = { version: 0, picks: true }

type Objects = Map<string, GitObjectRead>
type Filter = 'blob:none' | 'tree:0'
/** Of a list of trees and commits: what is larger waits for a folder that a person names. */
const TREES_MAX_BYTES = PACK_MAX_BYTES
/** So much is worth asking for at once. A repository with more folders is walked down to the one that is meant. */
const FEW_BYTES = 6 * 1024 * 1024
const COMMITS_MAX_BYTES = 12 * 1024 * 1024
/** Commits, one after the other, that are looked through for the last change of a folder. Where many people merge, a hundred of them lead to too many others. */
const HISTORIES = [100, 15] as const
/** And for a commit that was there before. */
const LONG_HISTORY = 1_000

export interface OpenTree {
  /** All that is below the folder, each with its whole path, a folder before what is in it. */
  entries: GitTreeEntry[]
  /** What stands in the folders above it, one after the other from the top, without what is in them. */
  above: GitTreeEntry[][]
  /** The folder itself. Null: there is none at this path. */
  tree: string | null
  /** At this path stands a file. */
  isFile: boolean
}
/** When something changed last. `isOlder`: before this moment, and the history was not read further. */
export interface LastChange {
  at: Date
  isOlder: boolean
}

const ENTRIES_MAX = 1_000_000

export class OpenGit {
  private readonly remote: GitRemote
  /** All of a commit, from a server that leaves nothing out. */
  private readonly whole = new Map<string, Promise<Objects>>()

  constructor(readonly cloneUrl: string, rules: FetchRules, private can: GitAbilities | null = null) {
    this.remote = { cloneUrl, authorization: null, rules }
  }

  /** What the server can do. Null: nobody has asked it yet. */
  get abilities(): GitAbilities | null {
    return this.can
  }

  /** The refs whose names begin with one of `prefixes`. An annotated tag comes with its commit. */
  async refs(prefixes: readonly string[]): Promise<GitRef[]> {
    if (this.can?.version === 2) return lsRefs(this.remote, prefixes)
    const hello = helloIn(await helloOf(this.remote, this.can === null ? 2 : 0))
    this.can ??= hello.can
    return hello.refs === null ? lsRefs(this.remote, prefixes) : hello.refs.filter(({ name }) => prefixes.some((one) => name.startsWith(one)))
  }

  private async objects(wants: readonly string[], { filter, depth = 1, maxBytes = TREES_MAX_BYTES }: { filter?: Filter; depth?: number; maxBytes?: number } = {}): Promise<Objects> {
    if (this.can?.version !== 0) return fetchObjects(this.remote, wants, { ...(filter && { filter }), depth, maxBytes })
    if (wants.length === 0) return new Map()
    const [first, ...rest] = [...new Set(wants)] as [string, ...string[]]
    const asked = [`want ${first} ${CAN_0}`, ...rest.map((one) => `want ${one}`), `deepen ${depth}`, ...(filter ? [`filter ${filter}`] : [])]
    return readPack(packIn(await askGit(this.remote, 'git-upload-pack', `${asked.map(pktLine).join('')}0000${pktLine('done')}`, { maxBytes, version: 0 })))
  }

  private wholeOf(commit: string): Promise<Objects> {
    const known = this.whole.get(commit) ?? this.objects([commit])
    this.whole.set(commit, known)
    return known
  }

  // ── the files of a commit ──────────────────────────────────────────────────

  /** The tree of a commit. Throws `no_object` when the repository does not have it. */
  async rootOf(commit: string): Promise<string> {
    const found = this.can?.picks === false ? await this.wholeOf(commit) : await this.objects([commit], { filter: 'tree:0' })
    return rootIn(found, commit)
  }

  /** What is in a folder of a commit, `''` for all of it. */
  async tree(commit: string, folder: string): Promise<OpenTree> {
    if (this.can?.picks === false) return treeIn(await this.wholeOf(commit), commit, folder)
    if (folder === '') return treeIn(await this.objects([commit], { filter: 'blob:none' }), commit, '')
    try {
      return treeIn(await this.objects([commit], { filter: 'blob:none', maxBytes: FEW_BYTES }), commit, folder)
    } catch (err) {
      if (!(err instanceof GitFetchError && err.reason === 'too_large')) throw err
    }
    // so many folders: only those on the way are asked for, and what is below the last one
    const known: Objects = await this.objects([commit], { filter: 'tree:0' })
    let here = rootIn(known, commit)
    for (const name of folder.split('/')) {
      for (const [sha, one] of await this.objects([here], { filter: 'tree:0' })) known.set(sha, one)
      const next = ownEntries(known, here).find((one) => one.path === name)
      if (next?.type !== 'tree') return treeIn(known, commit, folder)
      here = next.sha
    }
    for (const [sha, one] of await this.objects([here], { filter: 'blob:none' })) known.set(sha, one)
    return treeIn(known, commit, folder)
  }

  /**
   * Files by their ids. Null: this one is larger than `each`. All of them come with one request. When together they are more than their number lets
   * expect, one of them is too large, and it is searched for by halves. Throws `too_large` when all of them are more than `all` bytes.
   */
  async files(commit: string, ids: readonly string[], { each, all }: { each: number; all: number }): Promise<Map<string, Uint8Array | null>> {
    const wanted = [...new Set(ids)]
    const out = new Map<string, Uint8Array | null>()
    let left = all
    const take = (found: Objects, some: readonly string[]) => {
      for (const id of some) {
        const content = found.get(id)?.content
        if (!content) throw new GitFetchError('bad_answer', 'The Git server left out a file.')
        out.set(id, content.byteLength > each ? null : content)
        left -= Math.min(content.byteLength, each)
      }
      if (left < 0) throw new GitFetchError('too_large', 'These files are too large together.')
    }
    if (this.can?.picks === false) {
      take(await this.wholeOf(commit), wanted)
      return out
    }
    const read = async (some: readonly string[]): Promise<void> => {
      if (some.length === 0) return
      let found: Objects
      try {
        found = await this.objects(some, { maxBytes: Math.min(all, some.length * (each + 65_536)) })
      } catch (err) {
        if (!(err instanceof GitFetchError && err.reason === 'too_large')) throw err
        if (some.length === 1 && all >= each + 65_536) return void out.set(some[0]!, null)
        if (some.length === 1) throw err
        const half = some.length >> 1
        await read(some.slice(0, half))
        return read(some.slice(half))
      }
      take(found, some)
    }
    await read(wanted)
    return out
  }

  // ── its history ────────────────────────────────────────────────────────────

  /** When each of these folders of a commit changed last: the time of the commit on the branch that brought the change. Empty from a server that does not tell. */
  async lastChanges(commit: string, folders: readonly string[]): Promise<Map<string, LastChange>> {
    const out = new Map<string, LastChange>()
    if (this.can?.picks === false || folders.length === 0) return out
    let known: Objects | undefined
    for (const depth of HISTORIES) {
      known ??= await this.objects([commit], { filter: 'tree:0', depth, maxBytes: COMMITS_MAX_BYTES }).catch((err: unknown) => {
        if (err instanceof GitFetchError && err.reason === 'too_large') return undefined
        throw err
      })
    }
    if (!known) return out
    // the line of the branch itself: what came with a merge came with its commit
    const line: Array<{ root: string; at: Date; isFirst: boolean }> = []
    for (let id: string | undefined = commit; id !== undefined; ) {
      const one: Uint8Array | undefined = known.get(id)?.content
      if (!one) break
      const [before] = parentsOfCommit(one)
      line.push({ root: rootIn(known, id), at: timeOfCommit(one), isFirst: before === undefined })
      id = before
    }
    const at = new Map(folders.map((folder) => [folder, line.map(({ root }): string | null => root)]))
    const deepest = Math.max(0, ...folders.map((folder) => (folder === '' ? 0 : folder.split('/').length)))
    for (let level = 0; level < deepest; level++) {
      const open = folders.filter((folder) => folder !== '' && folder.split('/').length > level)
      const wanted = [...new Set(open.flatMap((folder) => at.get(folder)!))].filter((id): id is string => id !== null && !known.has(id))
      for (const [sha, one] of await this.objects(wanted, { filter: 'tree:0', maxBytes: COMMITS_MAX_BYTES })) known.set(sha, one)
      for (const folder of open) {
        const name = folder.split('/')[level]!
        at.set(folder, at.get(folder)!.map((id) => (id === null || known.get(id)?.type !== 'tree' ? null : ownEntries(known, id).find((one) => one.path === name)?.sha ?? null)))
      }
    }
    for (const [folder, ids] of at) {
      const other = ids.findIndex((id) => id !== ids[0])
      if (other > 0) out.set(folder, { at: line[other - 1]!.at, isOlder: false })
      else if (line.length > 0) out.set(folder, { at: line.at(-1)!.at, isOlder: !line.at(-1)!.isFirst })
    }
    return out
  }

  /**
   * Whether `before` is a commit that `now` was made on. `gone`: the history was written anew, or it is that of another repository. Null: nobody can
   * say, because the history is longer than what was read.
   */
  async isAbove(before: string, now: string): Promise<'yes' | 'gone' | null> {
    if (before === now) return 'yes'
    if (this.can?.picks === false) return null
    let known: Objects
    try {
      known = await this.objects([now, before], { filter: 'tree:0', depth: LONG_HISTORY, maxBytes: COMMITS_MAX_BYTES })
    } catch (err) {
      if (err instanceof GitFetchError && err.reason === 'no_object') return 'gone'
      if (err instanceof GitFetchError && err.reason === 'too_large') return null
      throw err
    }
    const made = timeOfCommit(known.get(before)!.content)
    const [seen, waiting] = [new Set<string>([now]), [now]]
    let isCut = false
    for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
      const parents = parentsOfCommit(known.get(id)!.content)
      if (parents.includes(before)) return 'yes'
      for (const parent of parents) {
        if (seen.has(parent)) continue
        seen.add(parent)
        if (known.has(parent)) waiting.push(parent)
        // what was read ends here. A line that is older already cannot lead to it
        else if (timeOfCommit(known.get(id)!.content) >= made) isCut = true
      }
    }
    return isCut ? null : 'gone'
  }
}

// ── version 0 of the protocol ────────────────────────────────────────────────

/** What this side takes. A server that offers less leaves the rest out. */
const CAN_0 = 'multi_ack_detailed no-done side-band-64k no-progress shallow filter agent=nexgile'

/** The first answer of a server: that it speaks version 2 and what it can, or with version 0 all of its refs. */
export function helloIn(body: Uint8Array): { can: GitAbilities; refs: GitRef[] | null } {
  const lines = [...packets(body)].filter((one): one is Uint8Array => typeof one !== 'string').map(textOf).filter((line) => !line.startsWith('# service='))
  const [first = ''] = lines
  if (first.startsWith('ERR ')) throw refused(first)
  if (first === 'version 2') return { can: { version: 2, picks: lines.some((line) => /^fetch=(?:.* )?filter(?: |$)/.test(line)) }, refs: null }
  const words = first.slice(first.indexOf('\0') + 1).split(' ')
  // Git itself says "any" in two words
  const givesAny = words.includes('allow-any-sha1-in-want') || (words.includes('allow-tip-sha1-in-want') && words.includes('allow-reachable-sha1-in-want'))
  const can: GitAbilities = { version: 0, picks: words.includes('filter') && givesAny }
  const target = words.find((word) => word.startsWith('symref=HEAD:'))?.slice('symref=HEAD:'.length) ?? null
  const refs = new Map<string, GitRef>()
  for (const line of lines) {
    const [, sha, name] = /^([0-9a-f]{40}) ([^\0]+)/.exec(line) ?? []
    if (sha === undefined || name === undefined) throw new GitFetchError('bad_answer', 'The Git server named a branch without its commit.')
    // a repository without a commit
    if (name === 'capabilities^{}') continue
    const own = name.replace(/\^\{\}$/, '')
    refs.set(own, { name: own, sha, target: own === 'HEAD' ? target : null })
  }
  return { can, refs: [...refs.values()] }
}

/** The pack in an answer of version 0: lines about where the history is cut, and then its parts, each behind a byte that says what it is. */
function packIn(body: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = []
  let isPack = false
  for (const one of packets(body)) {
    if (typeof one === 'string') continue
    const text = one.byteLength < 1_000 ? textOf(one) : ''
    if (text.startsWith('ERR ')) throw refused(text)
    if (one[0] === 3) throw refused(textOf(one.subarray(1)))
    if (one[0] !== 1) continue
    isPack = true
    parts.push(one.subarray(1))
  }
  if (!isPack) throw new GitFetchError('bad_answer', 'The Git server sent no pack.')
  return Buffer.concat(parts)
}

// ── trees ────────────────────────────────────────────────────────────────────

function rootIn(objects: Objects, commit: string): string {
  const found = objects.get(commit)
  if (!found) throw new GitFetchError('no_object', 'The repository has no such commit.')
  const root = found.type === 'commit' ? treeOfCommit(found.content) : null
  if (root === null) throw new GitFetchError(found.type === 'commit' ? 'bad_answer' : 'no_object', 'This is no commit.')
  return root
}

function ownEntries(objects: Objects, tree: string): GitTreeEntry[] {
  const found = objects.get(tree)
  if (found?.type !== 'tree') throw new GitFetchError('bad_answer', 'The Git server left out a folder.')
  try {
    return readTreeObject(found.content).map(({ name, mode, sha }) => {
      const whole = mode.padStart(6, '0')
      return { path: name, mode: whole, type: whole === '040000' ? 'tree' : whole === '160000' ? 'commit' : 'blob', sha }
    })
  } catch {
    throw new GitFetchError('bad_answer', 'The Git server sent a folder that cannot be read.')
  }
}

function treeIn(objects: Objects, commit: string, folder: string): OpenTree {
  let here = rootIn(objects, commit)
  let before = ''
  const above: GitTreeEntry[][] = []
  for (const name of folder === '' ? [] : folder.split('/')) {
    const own = ownEntries(objects, here).map((one) => ({ ...one, path: `${before}${one.path}` }))
    above.push(own)
    const next = own.find((one) => one.path === `${before}${name}`)
    if (next?.type !== 'tree') return { entries: [], above, tree: null, isFile: next !== undefined && `${before}${name}` === folder }
    here = next.sha
    before = `${before}${name}/`
  }
  const entries: GitTreeEntry[] = []
  const folders: Array<{ before: string; rest: GitTreeEntry[] }> = [{ before, rest: ownEntries(objects, here).reverse() }]
  while (folders.length > 0) {
    const last = folders.at(-1)!
    const next = last.rest.pop()
    if (!next) {
      folders.pop()
      continue
    }
    // a small tree that names itself over and over can stand for billions of files
    if (entries.length >= ENTRIES_MAX) throw new GitFetchError('too_large', 'This folder has too many files.')
    const path = `${last.before}${next.path}`
    entries.push({ ...next, path })
    if (next.type === 'tree') folders.push({ before: `${path}/`, rest: ownEntries(objects, next.sha).reverse() })
  }
  return { entries, above, tree: here, isFile: false }
}
