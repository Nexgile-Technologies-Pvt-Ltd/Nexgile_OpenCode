/**
 * What would go to the server with a push (TOL-5): the new commits of a branch, every file that they change, and the objects of them. It is read out of a
 * box in which foreign code has run, so nothing here believes what the box says. The box only hands over objects, each of which is what its name says, and
 * from the newest commit on everything is followed until a commit that the server itself has given.
 */
import { BadGit, type Commit, type GitObject, readCommit, readTree, type TreeEntry } from './objects.ts'

export const MOST_COMMITS = 200
export const MOST_CHANGED_FILES = 3_000
/** Of all new objects together. */
export const MOST_NEW_BYTES = 50 * 1024 * 1024

/** One entry that is another one after the change. Null: there is none. */
export interface ChangedFile { path: string; before: TreeEntry | null; after: TreeEntry | null }

export interface ReadChange {
  /** The new ones, the oldest first. */
  commits: Commit[]
  /** What each of them changes, by its id. Of one that joins two branches, only what is in none of the two. */
  changes: Map<string, ChangedFile[]>
  /** The new commits, folders and contents, which the server needs. */
  objects: GitObject[]
  /** The commits of the server on which the new ones stand. */
  rests: string[]
}

export interface ChangeOptions {
  head: string
  /** Whether the server has this commit. */
  isKnown(id: string): boolean
  /** Those that the box calls new. Any other one is looked for among the commits of the server first. */
  fresh: ReadonlySet<string>
  /** Of these objects, those that the box has. Each was held to its name. */
  objects(ids: readonly string[]): Promise<ReadonlyMap<string, GitObject | null>>
  /** Of a commit that is not known: the commits that lead to it from a known one, as the box says it. */
  wayTo(id: string): Promise<readonly string[]>
  most?: { commits: number; files: number; bytes: number }
}

export async function readChange({ head, isKnown, fresh: saysNew, objects, wayTo, most = { commits: MOST_COMMITS, files: MOST_CHANGED_FILES, bytes: MOST_NEW_BYTES } }: ChangeOptions): Promise<ReadChange> {
  const kept = new Map<string, GitObject>()
  const load = async (ids: Iterable<string>): Promise<void> => {
    const wanted = [...new Set(ids)].filter((id) => !kept.has(id))
    if (wanted.length === 0) return
    for (const [id, one] of await objects(wanted)) if (one) kept.set(id, one)
  }
  const need = (id: string, what: string): GitObject => {
    const one = kept.get(id)
    if (!one) throw new BadGit(`${what} is missing in this copy of the repository.`)
    return one
  }
  const folder = (id: string | null): Map<string, TreeEntry> => {
    if (id === null) return new Map()
    const one = need(id, 'A folder')
    if (one.kind !== 'tree') throw new BadGit('A folder of this repository cannot be read.')
    return new Map(readTree(one.content).map((entry) => [entry.name, entry]))
  }

  // the commits that are new
  const known = new Map<string, boolean>()
  const isOfServer = async (id: string): Promise<boolean> => {
    if (isKnown(id)) return true
    let is = known.get(id)
    if (is === undefined) known.set(id, (is = await leadsTo(id, await wayTo(id), isKnown, load, kept)))
    return is
  }
  const found = new Map<string, Commit>()
  const rests = new Set<string>()
  for (let next = [head]; next.length > 0; ) {
    const [ofServer, fresh]: [string[], string[]] = [[], []]
    for (const id of new Set(next)) (isKnown(id) ? ofServer : fresh).push(id)
    for (const id of ofServer) rests.add(id)
    await load(fresh)
    next = []
    for (const id of fresh) {
      if (found.has(id)) continue
      const one = kept.get(id)
      // of a short copy, the commits before the first one are not there
      if (!one) throw new BadGit('This branch rests on a commit that is neither in the box nor known from the server. Begin it at a branch of the server.')
      if (!saysNew.has(id) && (await isOfServer(id))) {
        rests.add(id)
        continue
      }
      const commit = readCommit(one)
      if (commit.parents.length === 0) throw new BadGit('This branch has nothing in common with the repository on the server. Begin it at a branch of the server.')
      found.set(id, commit)
      if (found.size > most.commits) throw new BadGit(`These are more than ${most.commits} new commits. Put them together, or begin the branch at a newer commit of the server.`)
      next.push(...commit.parents)
    }
  }
  const commits = inOrder([...found.values()], head)

  // what they change
  const fresh = new Map<string, GitObject>()
  const changes = new Map<string, ChangedFile[]>(commits.map(({ id }) => [id, []]))
  await load(commits.flatMap(({ parents }) => parents))
  const treeOf = (id: string): string => (found.get(id) ?? readCommit(need(id, 'A commit'))).tree
  let looks: Array<{ commit: string; path: string; after: string | null; before: Array<string | null> }> = []
  for (const { id, tree, parents } of commits) {
    fresh.set(id, need(id, 'A commit'))
    const before = parents.map(treeOf)
    if (!before.includes(tree)) looks.push({ commit: id, path: '', after: tree, before })
  }
  let count = 0
  const blobs = new Set<string>()
  while (looks.length > 0) {
    await load(looks.flatMap(({ after, before }) => [after, ...before]).filter((id) => id !== null))
    const deeper: typeof looks = []
    for (const { commit, path, after, before } of looks) {
      const now = folder(after)
      if (after !== null) fresh.set(after, need(after, 'A folder'))
      const then = before.map(folder)
      for (const name of new Set([...now.keys(), ...then.flatMap((one) => [...one.keys()])])) {
        const [is, was] = [now.get(name) ?? null, then.map((one) => one.get(name) ?? null)]
        if (was.some((one) => isSame(one, is))) continue
        const at = path === '' ? name : `${path}/${name}`
        const [nowFolder, thenFolders] = [is?.is === 'folder' ? is.id : null, was.map((one) => (one?.is === 'folder' ? one.id : null))]
        if (nowFolder !== null || thenFolders.some((one) => one !== null)) deeper.push({ commit, path: at, after: nowFolder, before: thenFolders })
        const [file, files] = [is?.is === 'folder' ? null : is, was.map((one) => (one?.is === 'folder' ? null : one))]
        if (files.some((one) => isSame(one, file))) continue
        if (++count > most.files) throw new BadGit(`These commits change more than ${most.files.toLocaleString('en-US')} files. Do it in parts, one pull request for each.`)
        changes.get(commit)!.push({ path: at, before: files[0] ?? null, after: file })
        if (file && file.is !== 'other') blobs.add(file.id)
      }
    }
    looks = deeper
  }
  await load(blobs)
  let bytes = 0
  for (const id of blobs) {
    const one = need(id, 'The content of a file')
    if (one.kind !== 'blob') throw new BadGit('A file of this repository cannot be read.')
    fresh.set(id, one)
  }
  for (const { content } of fresh.values()) bytes += content.byteLength
  if (bytes > most.bytes) throw new BadGit(`These commits bring ${Math.ceil(bytes / 1024 / 1024)} MB, and ${Math.floor(most.bytes / 1024 / 1024)} MB may go out at a time. Leave out what a program makes, or do it in parts.`)
  return { commits, changes, objects: [...fresh.values()], rests: [...rests] }
}

const isSame = (a: TreeEntry | null, b: TreeEntry | null): boolean => (a === null || b === null ? a === b : a.is === b.is && a.id === b.id)

/** Whether a commit of the server stands on this one: `way` has the commits between them, and each names the one before it. */
async function leadsTo(id: string, way: readonly string[], isKnown: (id: string) => boolean, load: (ids: readonly string[]) => Promise<void>, kept: ReadonlyMap<string, GitObject>): Promise<boolean> {
  await load(way)
  const among = new Set(way)
  const seen = new Set<string>()
  for (let next = way.filter(isKnown); next.length > 0; ) {
    const parents: string[] = []
    for (const one of next) {
      seen.add(one)
      const commit = kept.get(one)
      if (commit?.kind === 'commit') parents.push(...readCommit(commit).parents)
    }
    if (parents.includes(id)) return true
    next = [...new Set(parents)].filter((one) => among.has(one) && !seen.has(one))
  }
  return false
}

/** Each after those on which it stands. */
function inOrder(commits: readonly Commit[], head: string): Commit[] {
  const byId = new Map(commits.map((one) => [one.id, one]))
  const done = new Set<string>()
  const order: Commit[] = []
  const open = [head]
  while (open.length > 0) {
    const id = open.at(-1)!
    const one = byId.get(id)
    const before = one && !done.has(id) ? one.parents.filter((parent) => byId.has(parent) && !done.has(parent)) : []
    if (before.length > 0) {
      open.push(...before)
      continue
    }
    open.pop()
    if (one && !done.has(id)) order.push(one)
    done.add(id)
  }
  return order
}

/** What is different between two commits, whatever stands between them. A file that only has another name is found by what is in it. */
export async function between(before: string, after: string, objects: ChangeOptions['objects']): Promise<Array<ChangedFile & { from?: string }>> {
  const read = async (ids: readonly string[]): Promise<Map<string, GitObject>> => {
    const given = await objects([...new Set(ids)])
    return new Map([...given].flatMap(([id, one]) => (one ? [[id, one] as const] : [])))
  }
  const heads = await read([before, after])
  const tree = (id: string): string => {
    const one = heads.get(id)
    if (!one) throw new BadGit('A commit is missing in this copy of the repository.')
    return readCommit(one).tree
  }
  const files: ChangedFile[] = []
  let looks: Array<{ path: string; before: string | null; after: string | null }> = [{ path: '', before: tree(before), after: tree(after) }]
  while (looks.length > 0) {
    const folders = await read(looks.flatMap((one) => [one.before, one.after]).filter((id) => id !== null))
    const folder = (id: string | null): Map<string, TreeEntry> => {
      if (id === null) return new Map()
      const one = folders.get(id)
      if (one?.kind !== 'tree') throw new BadGit('A folder is missing in this copy of the repository.')
      return new Map(readTree(one.content).map((entry) => [entry.name, entry]))
    }
    const deeper: typeof looks = []
    for (const look of looks) {
      const [then, now] = [folder(look.before), folder(look.after)]
      for (const name of new Set([...then.keys(), ...now.keys()])) {
        const [was, is] = [then.get(name) ?? null, now.get(name) ?? null]
        if (isSame(was, is)) continue
        const path = look.path === '' ? name : `${look.path}/${name}`
        const [a, b] = [was?.is === 'folder' ? was.id : null, is?.is === 'folder' ? is.id : null]
        if (a !== null || b !== null) deeper.push({ path, before: a, after: b })
        const [x, y] = [was?.is === 'folder' ? null : was, is?.is === 'folder' ? null : is]
        if (!isSame(x, y)) files.push({ path, before: x, after: y })
      }
    }
    if (files.length > MOST_CHANGED_FILES) throw new BadGit(`More than ${MOST_CHANGED_FILES.toLocaleString('en-US')} files are different. Do it in parts, one pull request for each.`)
    looks = deeper
  }
  return withNames(files).sort((a, b) => (a.path < b.path ? -1 : 1))
}

/** Of a file that is gone here and there under another name, one line is enough. */
function withNames(files: readonly ChangedFile[]): Array<ChangedFile & { from?: string }> {
  const gone = new Map<string, ChangedFile[]>()
  for (const one of files) if (one.before && !one.after) gone.set(one.before.id, [...(gone.get(one.before.id) ?? []), one])
  const taken = new Set<ChangedFile>()
  const named = files.map((one) => {
    if (one.before || !one.after) return one
    const from = gone.get(one.after.id)?.find((other) => !taken.has(other))
    if (!from) return one
    taken.add(from)
    return { ...one, before: from.before, from: from.path }
  })
  return named.filter((one) => !taken.has(one as ChangedFile))
}
