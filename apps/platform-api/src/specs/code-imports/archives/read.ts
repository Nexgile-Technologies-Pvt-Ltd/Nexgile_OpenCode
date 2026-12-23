/**
 * Makes one version of an uploaded folder of code out of its archive (RPO-17): Git's blobs, trees and one commit, without
 * Git and without writing a file. It runs in a thread of its own (`worker.ts`); the archive is read through `source` and
 * the packed files leave through `keep` in pieces of some 16 MB, so neither is ever here as a whole.
 *
 * The archive is taken as it is or not at all: a name that leads out of the folder, a link out of it, a file that grows
 * without measure and one that needs a password refuse it with that file's name. What a repository cannot hold is left
 * out and listed.
 */
import { deflateSync, gunzipSync } from 'node:zlib'
import { addCommit, addTree, gitObjectSha, GitObjects, packEntryHead, type FileMode, type GitObject } from '../git-objects.ts'
import type { ArchiveEntry } from './entry.ts'
import { ArchiveError, type ArchiveLimits, type LeftOutReason } from './failure.ts'
import { isGitModules, linkStaysInside, placeOf, shownName } from './paths.ts'
import { type ArchiveSource, Window } from './source.ts'
import { isTarHeader, tarEntries } from './tar.ts'
import { zipEntries } from './zip.ts'

export type ArchiveFormat = 'zip' | 'tar' | 'tar.gz'

/** Packed files as they are kept: each as a Git pack has it, its head and its zlib stream, one after the other. */
export interface PackedFiles {
  bytes: Uint8Array<ArrayBuffer>
  /** `size`: unpacked. */
  objects: Array<{ sha: string; size: number; at: number; length: number }>
}

export interface ArchiveInput {
  source: ArchiveSource
  limits: ArchiveLimits
  /** The blobs and trees the import has already. */
  known: ReadonlySet<string>
  /** Some paths of the version before: they decide if a folder around everything is part of the paths. */
  before: readonly string[]
  parent: string | null
  message: string
  /** When the code was as it is here, as the person said, and now. */
  dated: Date
  at: Date
  keep(files: PackedFiles): Promise<void>
}

export interface ArchiveResult {
  format: ArchiveFormat
  commitSha: string
  treeSha: string
  /** The trees and the commit that are new. */
  objects: GitObject[]
  files: number
  links: number
  /** Bytes of the files, unpacked. */
  bytes: number
  /** The folder around everything that is not part of the paths. */
  folder: string | null
  leftOut: { total: number; items: Array<{ path: string; reason: LeftOutReason }> }
}

const PACK_BYTES = 16 * 1024 * 1024

async function formatOf(source: ArchiveSource): Promise<ArchiveFormat> {
  const head = source.size === 0 ? Buffer.alloc(0) : Buffer.from(await source.read(0, Math.min(source.size, 64 * 1024)))
  if (head.length >= 4 && head.readUInt16BE(0) === 0x504b && [0x0304, 0x0506, 0x0708].includes(head.readUInt16BE(2))) return 'zip'
  if (isTarHeader(head)) return 'tar'
  if (head[0] === 0x1f && head[1] === 0x8b) {
    try {
      const first = gunzipSync(head, { finishFlush: 2 /* Z_SYNC_FLUSH: the end is not here */, maxOutputLength: 256 * 1024 * 1024 })
      if (isTarHeader(first) || first.subarray(0, 512).every((b) => b === 0)) return 'tar.gz'
    } catch {
      return 'tar.gz'
    }
    throw new ArchiveError('not_an_archive')
  }
  // a program that unpacks itself has its archive at the end
  if (head[0] === 0x4d && head[1] === 0x5a) return 'zip'
  throw new ArchiveError('not_an_archive')
}

/** Folders that stay in the paths also when nothing is beside them: they say what is in them. */
const TELLING_FOLDERS: ReadonlySet<string> = new Set(['src', 'source', 'lib', 'app', 'apps', 'test', 'tests', 'docs', 'packages'])

/** The folder around everything, when it is not a part of the paths. */
function outerFolder(paths: Iterable<string>, before: readonly string[], has: (path: string) => boolean): string | null {
  let folder: string | null = null
  for (const path of paths) {
    const slash = path.indexOf('/')
    if (slash < 0) return null
    const first = path.slice(0, slash)
    if (folder === null) folder = first
    else if (folder !== first) return null
  }
  if (folder === null) return null
  // the next version is laid out as the one before, so that a file has the same path in both
  let [as, without] = [0, 0]
  for (const path of before) {
    if (has(path)) as++
    if (has(`${folder}/${path}`)) without++
  }
  if (as !== without) return without > as ? folder : null
  return TELLING_FOLDERS.has(folder.toLowerCase()) ? null : folder
}

interface Kept {
  sha: string
  mode: FileMode
  size: number
}

export async function readArchive(input: ArchiveInput): Promise<ArchiveResult> {
  const { source, limits } = input
  const format = await formatOf(source)
  const entries: AsyncIterable<ArchiveEntry> = format === 'zip' ? zipEntries(new Window(source), limits) : tarEntries(source, format === 'tar.gz', limits)

  const files = new Map<string, Kept>()
  const links = new Map<string, string>()
  const leftOut = new Map<string, LeftOutReason>()
  const packed = new Set<string>()
  let pack: Array<{ sha: string; size: number; pieces: Uint8Array[]; length: number }> = []
  let packBytes = 0
  const send = async () => {
    if (pack.length === 0) return
    const out: PackedFiles = { bytes: new Uint8Array(packBytes), objects: [] }
    let at = 0
    for (const o of pack) {
      out.objects.push({ sha: o.sha, size: o.size, at, length: o.length })
      for (const piece of o.pieces) {
        out.bytes.set(piece, at)
        at += piece.byteLength
      }
    }
    pack = []
    packBytes = 0
    await input.keep(out)
  }
  const blob = async (bytes: Uint8Array, zlib?: Uint8Array): Promise<string> => {
    const sha = gitObjectSha('blob', bytes)
    if (input.known.has(sha) || packed.has(sha)) return sha
    packed.add(sha)
    const pieces = [packEntryHead('blob', bytes.byteLength), zlib ?? deflateSync(bytes, { level: 6 })]
    const length = pieces[0]!.byteLength + pieces[1]!.byteLength
    pack.push({ sha, size: bytes.byteLength, pieces, length })
    packBytes += length
    if (packBytes >= PACK_BYTES) await send()
    return sha
  }

  for await (const e of entries) {
    const place = placeOf(e.name)
    if ('outside' in place) throw new ArchiveError('path_outside', shownName(e.name))
    if ('leftOut' in place) {
      if (place.at) leftOut.set(place.at, place.leftOut)
      continue
    }
    const { path } = place
    if (e.kind === 'folder' || path === '') continue
    if (e.kind === 'special') {
      leftOut.set(path, 'special')
      continue
    }
    if (e.kind === 'link') {
      // as Git does: a link with the name of its own settings, or one to nowhere, is not taken
      if (isGitModules(path.slice(path.lastIndexOf('/') + 1)) || e.target === '' || /\p{Cc}/u.test(e.target)) {
        leftOut.set(path, 'special')
        continue
      }
      files.delete(path)
      links.set(path, e.target.replaceAll('\\', '/'))
      continue
    }
    if (e.kind === 'same') {
      const as = placeOf(e.as)
      if ('outside' in as) throw new ArchiveError('link_outside', shownName(e.name))
      const file = 'path' in as ? files.get(as.path) : undefined
      const link = 'path' in as ? links.get(as.path) : undefined
      if (file) files.set(path, { ...file, mode: e.executable ? '100755' : file.mode })
      else if (link !== undefined) links.set(path, link)
      else leftOut.set(path, 'path' in as ? (leftOut.get(as.path) ?? 'special') : as.leftOut)
      continue
    }
    if (e.size > limits.fileBytes) {
      leftOut.set(path, 'too_large')
      continue
    }
    const { bytes, packed: zlib } = await e.content()
    links.delete(path)
    leftOut.delete(path)
    files.set(path, { sha: await blob(bytes, zlib), mode: e.executable ? '100755' : '100644', size: bytes.byteLength })
  }
  if (files.size === 0) throw new ArchiveError('no_files')

  // a file below a link would be written where the link leads, and one below a file nowhere
  const checked = new Set<string>()
  for (const path of [...files.keys(), ...links.keys()]) {
    for (let slash = path.lastIndexOf('/'); slash > 0; slash = path.lastIndexOf('/', slash - 1)) {
      const folder = path.slice(0, slash)
      if (checked.has(folder)) break
      if (links.has(folder)) throw new ArchiveError('path_outside', path)
      if (files.has(folder)) throw new ArchiveError('archive_damaged', path)
      checked.add(folder)
    }
  }

  const all = [...files.keys(), ...links.keys()]
  const folder = outerFolder(all, input.before, (path) => files.has(path) || links.has(path))
  const inside = (path: string) => (folder ? path.slice(folder.length + 1) : path)
  const ownLinks = new Map([...links].map(([path, target]) => [inside(path), target]))
  const tree = new Map<string, { sha: string; mode: FileMode }>()
  let bytes = 0
  for (const [path, { sha, mode, size }] of files) {
    tree.set(inside(path), { sha, mode })
    bytes += size
  }
  for (const [path, target] of links) {
    if (!linkStaysInside(inside(path), ownLinks)) throw new ArchiveError('link_outside', path)
    tree.set(inside(path), { sha: await blob(new TextEncoder().encode(target)), mode: '120000' })
  }
  await send()

  const objects = new GitObjects(input.known)
  const treeSha = addTree(objects, tree)
  const commitSha = addCommit(objects, { tree: treeSha, parent: input.parent, message: input.message, at: input.at, dated: input.dated })
  const left = [...leftOut].map(([path, reason]) => ({ path, reason })).sort((a, b) => (a.path < b.path ? -1 : 1))
  return { format, commitSha, treeSha, objects: [...objects.made.values()], files: files.size, links: links.size, bytes, folder, leftOut: { total: left.length, items: left.slice(0, limits.listed) } }
}
