/**
 * What an agent wants to push (TOL-5, docs/agents/repositories.md): the new commits of a repository on its workbench, read by the Runtime object by object, with
 * the difference as people know it from a review. It is kept from the moment at which it was read: what a person has seen is what goes out, whatever
 * happens on the workbench meanwhile, because the commit in the question is counted from everything in it.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { createHmac } from 'node:crypto'
import { checkOut } from '../code/content.ts'
import { type Changes, CONTENT_SHAPES, type ContentChecks, type ContentShape, MOST_OF_GIT, type PreparedChange, type RunScope } from '../contracts/index.ts'
import { BadGit, between, type ChangedFile, type Diff, diffOf, type GitObject, type Hunk, readBatch, readChange, type ReadChange, type TreeEntry } from '../git/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { CannotDecrypt, decrypt, encrypt, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { addBenchChange, type AreaTx, getBenchChange, getRun, type ObjectStore, type Store } from '../store/index.ts'
import { folderOf } from './folder.ts'
import { repositoriesOf } from './repositories.ts'
import type { BenchPlace } from './work.ts'

/** Of one file, as people read it. */
export interface FileDifference {
  path: string
  /** It had this name before. */
  from?: string
  is: 'new' | 'changed' | 'gone' | 'moved'
  /** `other`: it only names a commit of another repository. */
  kind: TreeEntry['is']
  added: number
  removed: number
  hunks: Hunk[]
  isEndOther?: true
  /** Nobody can read it line by line. */
  isBinary?: true
  /** It is so long that only its size is shown. */
  isLong?: true
  /** The rules of the area let whoever asks read none of it. */
  isHidden?: true
  /** The names of the pictures of before and after, for `pictureOf`. */
  pictures?: { type: string; before: string | null; after: string | null }
  size: { before: number | null; after: number | null }
}
export interface Difference {
  files: FileDifference[]
  added: number
  removed: number
  commits: Array<{ id: string; title: string; at: string }>
}
interface Seen {
  commits: string[]
  rests: string[]
  files: string[]
  authors: string[]
  holds: Array<{ shape: ContentShape; place: string }>
  difference: Difference
  /** So many bytes of the objects stand behind this. Behind them, the pictures of before. */
  objects: number
}

/** People read no more of one file, and of all together. */
const MOST_LINES = 3_000
const MOST_ALL_LINES = 20_000
const MOST_TEXT = 1024 * 1024
const MOST_PICTURE = 3 * 1024 * 1024
/** With one look, a check gets so many signs. */
const ONE_LOOK = 200_000
const POINTER = 'version https://git-lfs.github.com/spec/v1\n'

const placeOf = ({ areaId, runId, step }: BenchPlace, name: string): string => `workbench-change ${canonicalJson([areaId, runId, step, name])}`

/** Kept beside the folder of the workbench, for as long as that is. */
export class StoredChanges implements Changes {
  constructor(private readonly options: { store: Store; objects: ObjectStore; keys: RuntimeKeys }) {}

  async put(at: BenchPlace, caseKey: Uint8Array, { read, seen, pictures }: { read: ReadChange; seen: Omit<Seen, 'objects'>; pictures: readonly GitObject[] }): Promise<string> {
    const objects = batchOf(read.objects)
    const head = Buffer.from(JSON.stringify({ ...seen, objects: objects.length } satisfies Seen))
    const size = Buffer.alloc(4)
    size.writeUInt32BE(head.length)
    const all = Buffer.concat([size, head, objects, batchOf(pictures)])
    const name = `change-${createHmac('sha256', caseKey).update(all).digest('hex')}`
    await this.options.objects.put(`${folderOf(at)}${name}`, encrypt(caseKey, placeOf(at, name), await Bun.zstdCompress(all, { level: 3 })))
    return name
  }

  /** For the gateway: exactly what was read of the workbench. */
  async of({ areaId, runId, connection, repository, commit }: Parameters<Changes['of']>[0], signal: AbortSignal): Promise<PreparedChange | null> {
    const found = await this.find({ areaId, runId, commit, of: { connection, repository } })
    signal.throwIfAborted()
    if (found === null) return null
    const { commits, rests, files, authors, holds } = found.seen
    return { commits, rests, files, authors, holds, objects: async () => [...readBatch(found.objects).values()].filter((one) => one !== null) }
  }

  /** For people who are asked. Null: its time is over, or the data of the case is deleted. */
  async differenceOf(asked: { areaId: string; runId: string; repository: string; commit: string }): Promise<Difference | null> {
    return (await this.find({ ...asked, of: { connection: null, repository: asked.repository } }))?.seen.difference ?? null
  }
  /** A picture that stands in the difference, by its name there. */
  async pictureOf(asked: { areaId: string; runId: string; repository: string; commit: string; picture: string }): Promise<{ type: string; bytes: Uint8Array } | null> {
    const found = await this.find({ ...asked, of: { connection: null, repository: asked.repository } })
    const file = found?.seen.difference.files.find(({ pictures }) => pictures && (pictures.before === asked.picture || pictures.after === asked.picture))
    if (!found || !file) return null
    const one = readBatch(found.pictures).get(asked.picture) ?? readBatch(found.objects).get(asked.picture)
    return one ? { type: file.pictures!.type, bytes: one.content } : null
  }

  private async find({ areaId, runId, commit, of: { connection, repository } }: { areaId: string; runId: string; commit: string; of: { connection: string | null; repository: string } }): Promise<{ seen: Seen; objects: Uint8Array; pictures: Uint8Array } | null> {
    const { store, keys, objects } = this.options
    const found = await store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      const caseKey = run && (await readCaseKey(keys, tx, { areaId, caseId: run.caseId }))
      if (!caseKey) return null
      for (const one of await repositoriesOf(tx, { areaId, runId }, caseKey)) {
        if ((connection !== null && one.account !== connection) || one.repository !== repository) continue
        const row = await getBenchChange(tx, runId, { step: one.step, number: one.number, commit })
        if (row) return { caseKey, at: { areaId, runId, step: row.step }, name: row.holds }
      }
      return null
    }, 'workbenches.change')
    if (found === null) return null
    const { caseKey, at, name } = found
    const closed = await objects.get(`${folderOf(at)}${name}`)
    if (closed === null) return null
    let all: Buffer
    try {
      all = Buffer.from(await Bun.zstdDecompress(decrypt(caseKey, placeOf(at, name), closed)))
    } catch (error) {
      if (error instanceof CannotDecrypt) return null
      throw error
    }
    const end = 4 + all.readUInt32BE(0)
    const seen = JSON.parse(all.toString('utf8', 4, end)) as Seen
    return { seen, objects: all.subarray(end, end + seen.objects), pictures: all.subarray(end + seen.objects) }
  }

  static keep(tx: AreaTx, runId: string, change: Parameters<typeof addBenchChange>[2]): Promise<void> {
    return addBenchChange(tx, runId, change)
  }
}

/** As `readBatch` reads it. */
const batchOf = (objects: readonly GitObject[]): Buffer => Buffer.concat(objects.flatMap(({ id, kind, content }) => [Buffer.from(`${id} ${kind} ${content.byteLength}\n`), content, Buffer.from('\n')]))

/** How the Runtime asks the Git of the box. */
export type AsksGit = (args: readonly string[], options?: { body?: string; most?: number }) => Promise<{ code: number | null; body: Uint8Array; errors: string; total: number }>

/** So much of a repository one answer brings. */
const ONE_ANSWER = 48 * 1024 * 1024
/** One object of more than this is read by nobody. It is larger than all that may go out at a time. */
const MOST_OBJECT = 50 * 1024 * 1024

export interface ReadHere {
  /** The branch and its last commit. Null: a commit that belongs to no branch. */
  branch: string | null
  head: string
  /** What stands in the folder and in no commit. */
  left: string[]
}
/** Where the repository stands. */
export async function whereIs(git: AsksGit): Promise<ReadHere> {
  const [branch, head, left] = [await git(['symbolic-ref', '-q', '--short', 'HEAD']), await git(['rev-parse', '--verify', 'HEAD^{commit}']), await git(['status', '--porcelain=v1', '-z', '--no-renames'], { most: 100_000 })]
  if (head.code !== 0) throw new BadGit('This folder is no Git repository any more, or it has no commit.')
  return { branch: branch.code === 0 ? line(branch.body) : null, head: line(head.body), left: text(left.body).split('\0').filter((one) => one !== '').map((one) => one.slice(3)) }
}

/** The new commits up to this one, with everything in them. `known`: what the server itself has given. */
export async function readFromBox(git: AsksGit, { head, known, into }: { head: string; known: ReadonlySet<string>; /** The last commit that is known of the branch into which it goes. */ into: string | null }, signal: AbortSignal): Promise<{ read: ReadChange; difference: Difference; pictures: GitObject[]; texts: Map<string, string> }> {
  const objects = async (ids: readonly string[]): Promise<Map<string, GitObject | null>> => {
    const found = new Map<string, GitObject | null>()
    for (let wanted = [...ids]; wanted.length > 0; ) {
      signal.throwIfAborted()
      // the sizes first, so that one answer never has to hold more than it can
      const sizes = text((await git(['cat-file', '--batch-check'], { body: `${wanted.join('\n')}\n`, most: ONE_ANSWER })).body).split('\n')
      const [now, later]: [string[], string[]] = [[], []]
      let sum = 0
      for (const [nth, id] of wanted.entries()) {
        const size = Number(sizes[nth]?.split(' ')[2] ?? 0)
        if (size > MOST_OBJECT) throw new BadGit(`A file with ${Math.ceil(size / 1024 / 1024)} MB is in these commits. Nobody pushes such a large one here. Take it out of every commit.`)
        sum += size + 100
        if (now.length === 0 || sum <= ONE_ANSWER) now.push(id)
        else later.push(id)
      }
      const { body, total } = await git(['cat-file', '--batch'], { body: `${now.join('\n')}\n`, most: MOST_OF_GIT })
      if (total > body.byteLength) throw new BadGit('The repository in the box gives more than it has said.')
      for (const [id, one] of readBatch(body)) found.set(id, one)
      wanted = later
    }
    return found
  }
  const not = [...known].map((id) => `^${id}`)
  const listed = async (args: readonly string[]): Promise<string[]> => text((await git(['rev-list', '--ignore-missing', '--topo-order', '--max-count=2000', '--stdin'], { body: `${args.join('\n')}\n` })).body).split('\n').filter((one) => one !== '')
  const read = await readChange({
    head, isKnown: (id) => known.has(id), fresh: new Set(await listed([head, ...not])), objects,
    wayTo: (id) => listed([...known, `^${id}`]),
  })
  const old = read.rests.includes(into ?? '') ? into! : read.rests[0]!
  const files = await between(old, head, objects)
  const blobs = await objects([...new Set(files.flatMap(({ before, after }) => [before, after]).flatMap((one) => (one && one.is !== 'other' ? [one.id] : [])))])
  const { difference, pictures } = differenceOf(files, read, blobs)
  const fresh = new Set(read.objects.map(({ id }) => id))
  return { read, difference, pictures: pictures.filter(({ id }) => !fresh.has(id)), texts: await newTexts(read, objects) }
}

/** What is new in each file, in all commits: also what a later one takes back, because the history keeps it. */
async function newTexts({ commits, changes }: ReadChange, objects: (ids: readonly string[]) => Promise<ReadonlyMap<string, GitObject | null>>): Promise<Map<string, string>> {
  const texts = new Map<string, string>()
  const add = (place: string, more: string) => void (more !== '' && texts.set(place, `${texts.get(place) ?? ''}${more}\n`))
  const all = [...changes.values()].flat()
  const contents = await objects([...new Set(all.flatMap(({ before, after }) => [before, after]).flatMap((one) => (one && one.is !== 'other' ? [one.id] : [])))])
  const textOf = (entry: TreeEntry | null): string => {
    const content = entry && entry.is !== 'other' ? contents.get(entry.id)?.content : undefined
    return content && !isBinary(content) ? text(content) : ''
  }
  for (const { path, before, after } of all) {
    const now = textOf(after)
    if (now.startsWith(POINTER)) throw new BadGit(`"${path}" is kept as a large file (Git LFS), and agents cannot push such files. Leave it as it was.`)
    add(path, now === '' ? '' : diffOf(textOf(before), now).hunks.flatMap(({ lines }) => lines.flatMap((one) => (one.is === 'new' ? [one.text] : []))).join('\n'))
  }
  for (const { message, author, committer, id } of commits) add(`the message of the commit ${id.slice(0, 10)}`, `${message}\n${author.name}\n${committer.name}`)
  add('the names of the files', [...new Set(all.map(({ path }) => path))].join('\n'))
  return texts
}

/** The difference for somebody who does not decide about it: what the rules of the area hide in texts from outside stands there as a sign. */
export async function hiddenIn(content: ContentChecks, scope: RunScope, difference: Difference, signal: AbortSignal): Promise<Difference> {
  const linesOf = ({ hunks }: FileDifference) => hunks.flatMap(({ lines }) => lines)
  const names = [...difference.files.flatMap(({ path, from }) => [path, from ?? '']), ...difference.commits.map(({ title }) => title)]
  // a name that says of which kind a file is would let its text be read as a table
  const files = difference.files.map((file, nth) => ({ name: `${nth}.txt`, bytes: new TextEncoder().encode(linesOf(file).map((one) => one.text).join('\n')) }))
  const { shown } = await checkOut(content, scope, { output: names.join('\n'), errors: '', files }, signal)
  const words = shown?.output.split('\n') ?? []
  if (shown === null || words.length !== names.length) return { ...difference, files: [], commits: [] }
  return {
    ...difference,
    files: difference.files.map((file, nth): FileDifference => {
      const about = { ...file, path: words[nth * 2]!, ...(file.from !== undefined && { from: words[nth * 2 + 1]! }) }
      const texts = text(shown.files[nth]!.bytes).split('\n')
      const lines = linesOf(file)
      // something that goes over several lines, such as a key, is one sign then
      if (lines.length > 0 && texts.length !== lines.length) return { ...about, hunks: [], isHidden: true }
      let next = 0
      return { ...about, hunks: file.hunks.map((hunk) => ({ ...hunk, lines: hunk.lines.map(({ is }) => ({ is, text: texts[next++]! })) })) }
    }),
    commits: difference.commits.map((one, nth) => ({ ...one, title: words[difference.files.length * 2 + nth]! })),
  }
}

const isShape = (kind: string): kind is ContentShape => (CONTENT_SHAPES as readonly string[]).includes(kind)
/** What of it no push may hold, by the settings of the connection, and whether the rules of the area let it out at all. */
export async function lookAtTexts(content: ContentChecks, scope: RunScope, texts: ReadonlyMap<string, string>, { hides, about }: { hides: readonly ContentShape[]; about: { run: string; workflow: string; agent: string } }, signal: AbortSignal): Promise<{ holds: Seen['holds']; notLetOut: string | null }> {
  const holds: Seen['holds'] = []
  const where = { areaId: scope.areaId, caseId: scope.caseId, place: 'to_system' as const, about }
  for (const [place, all] of texts) {
    for (let from = 0; from < all.length; from += ONE_LOOK) {
      // a number that the cut would halve stands whole in one of the two
      const value = all.slice(Math.max(0, from - 200), from + ONE_LOOK)
      const { found } = await content.check({ ...where, hides, onlyHere: true, value }, signal)
      for (const { kind } of found) if (isShape(kind) && !holds.some((one) => one.shape === kind && one.place === place)) holds.push({ shape: kind, place })
      const { verdict, value: goes } = await content.check({ ...where, value }, signal)
      if (verdict !== 'pass' || goes !== value) return { holds, notLetOut: place }
    }
  }
  return { holds, notLetOut: null }
}

// --- The difference -------------------------------------------------------------------------------------------------------------------------------

const PICTURES: ReadonlyArray<[type: string, begins: string]> = [['image/png', '\x89PNG\r\n\x1a\n'], ['image/jpeg', '\xff\xd8\xff'], ['image/gif', 'GIF8'], ['image/webp', 'RIFF']]
const pictureType = (content: Uint8Array): string | null => {
  const begins = Buffer.from(content.buffer, content.byteOffset, Math.min(12, content.byteLength)).toString('latin1')
  return PICTURES.find(([type, sign]) => begins.startsWith(sign) && (type !== 'image/webp' || begins.endsWith('WEBP')))?.[0] ?? null
}

function differenceOf(files: ReadonlyArray<ChangedFile & { from?: string }>, { commits }: ReadChange, blobs: ReadonlyMap<string, GitObject | null>): { difference: Difference; pictures: GitObject[] } {
  const pictures: GitObject[] = []
  let lines = 0
  const contentOf = (entry: TreeEntry | null): Uint8Array | null => (entry === null ? null : entry.is === 'other' ? Buffer.from(`Subproject commit ${entry.id}\n`) : blobs.get(entry.id)?.content ?? null)
  const all = files.map(({ path, from, before, after }): FileDifference => {
    const [was, is] = [contentOf(before), contentOf(after)]
    const about = {
      path, ...(from !== undefined && { from }), is: from !== undefined ? 'moved' as const : before === null ? 'new' as const : after === null ? 'gone' as const : 'changed' as const, kind: (after ?? before)!.is,
      size: { before: was?.byteLength ?? null, after: is?.byteLength ?? null }, added: 0, removed: 0, hunks: [],
    }
    const type = [is, was].map((one) => (one === null ? null : pictureType(one))).find((one) => one !== null) ?? null
    if (type !== null && (was?.byteLength ?? 0) <= MOST_PICTURE && (is?.byteLength ?? 0) <= MOST_PICTURE) {
      const shown = (entry: TreeEntry | null) => {
        const one = entry && entry.is === 'file' ? blobs.get(entry.id) : null
        if (one) pictures.push(one)
        return one?.id ?? null
      }
      return { ...about, isBinary: true, pictures: { type, before: shown(before), after: shown(after) } }
    }
    if ([was, is].some((one) => one !== null && isBinary(one))) return { ...about, isBinary: true }
    if ([was, is].some((one) => (one?.byteLength ?? 0) > MOST_TEXT)) return { ...about, isLong: true }
    const { added, removed, hunks, isEndOther }: Diff = diffOf(text(was ?? new Uint8Array()), text(is ?? new Uint8Array()))
    const own = hunks.reduce((sum, one) => sum + one.lines.length, 0)
    const isLong = own > MOST_LINES || lines + own > MOST_ALL_LINES
    if (!isLong) lines += own
    return { ...about, added, removed, hunks: isLong ? [] : hunks, ...(isEndOther && { isEndOther }), ...(isLong && { isLong }) }
  })
  const sum = (field: 'added' | 'removed') => all.reduce((total, one) => total + one[field], 0)
  return { difference: { files: all, added: sum('added'), removed: sum('removed'), commits: commits.map(({ id, message, author }) => ({ id, title: startOf(message.split('\n', 1)[0]!, 500), at: author.at.toISOString() })) }, pictures }
}

/** As Git tells it: a zero in the first part of it. */
const isBinary = (content: Uint8Array): boolean => content.subarray(0, 8_000).includes(0)
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const line = (bytes: Uint8Array): string => text(bytes).trim()
