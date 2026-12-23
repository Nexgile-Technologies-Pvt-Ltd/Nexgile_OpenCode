/**
 * Git's own objects, made without Git (DBR-1.2): an import has no Git host, so the platform makes the blobs, the trees and
 * one commit for each upload, and gives them to a runner that clones (`git-http.ts`).
 *
 * An object's name is the SHA-1 of `<type> <size>\0<content>`; its content is kept packed with zlib, which is what a pack
 * holds of it too, so an object is packed once. A tree lists its entries by the bytes of their names, a folder as if its
 * name ended in `/`.
 */
import { createHash } from 'node:crypto'
import { deflateSync, inflateSync } from 'node:zlib'

export type GitObjectType = 'commit' | 'tree' | 'blob'

export interface GitObject {
  sha: string
  type: GitObjectType
  /** Of the content, unpacked. */
  size: number
  /** The content, packed with zlib. */
  data: Uint8Array
}

const utf8 = new TextEncoder()

/** An object's name. */
export function gitObjectSha(type: GitObjectType, content: Uint8Array): string {
  return createHash('sha1').update(`${type} ${content.byteLength}\0`).update(content).digest('hex')
}

/** Collects objects, each once; those of `known` are named but not packed again. */
export class GitObjects {
  readonly made = new Map<string, GitObject>()

  constructor(private readonly known: ReadonlySet<string> = new Set()) {}

  add(type: GitObjectType, content: Uint8Array): string {
    const sha = gitObjectSha(type, content)
    if (!this.known.has(sha) && !this.made.has(sha)) this.made.set(sha, { sha, type, size: content.byteLength, data: new Uint8Array(deflateSync(content, { level: 6 })) })
    return sha
  }
}

/** A file, one that may be started, and a link (its content is where it leads). */
export type FileMode = '100644' | '100755' | '120000'

interface Folder {
  files: Map<string, { sha: string; mode: FileMode }>
  folders: Map<string, Folder>
}

const folder = (): Folder => ({ files: new Map(), folders: new Map() })

/** An entry of a tree with the bytes of its name, a character each: Git does not say what letters they stand for. */
export interface RawTreeEntry {
  mode: string
  name: string
  sha: string
}

const rawName = (name: string) => Buffer.from(name).toString('latin1')

/** The content of a tree with these entries, in Git's order. */
export function treeObject(entries: readonly RawTreeEntry[]): Uint8Array {
  const sorted = entries.map((e) => ({ ...e, key: Buffer.from(e.mode === '40000' ? `${e.name}/` : e.name, 'latin1') })).sort((a, b) => Buffer.compare(a.key, b.key))
  return Buffer.concat(sorted.map((e) => Buffer.concat([Buffer.from(`${e.mode} ${e.name}\0`, 'latin1'), Buffer.from(e.sha, 'hex')])))
}

/** The most folders a file may be in. */
const DEPTH = 100

/** Makes the trees of `files` (path to blob) and answers the root's name. */
export function addTree(objects: GitObjects, files: ReadonlyMap<string, string | { sha: string; mode: FileMode }>): string {
  const root = folder()
  for (const [path, file] of files) {
    const parts = path.split('/')
    const name = parts.pop()!
    if (parts.length > DEPTH || [...parts, name].some((p) => p === '' || p === '.' || p === '..' || p.toLowerCase() === '.git' || p.includes('\0'))) throw new TypeError('not a path of a repository')
    let at = root
    for (const part of parts) {
      let next = at.folders.get(part)
      if (!next) at.folders.set(part, (next = folder()))
      at = next
    }
    if (at.folders.has(name)) throw new TypeError('a file and a folder have one name')
    at.files.set(name, typeof file === 'string' ? { sha: file, mode: '100644' } : file)
  }
  const write = (f: Folder): string => {
    const entries = [
      ...[...f.files].map(([name, { sha, mode }]) => ({ mode, name: rawName(name), sha })),
      ...[...f.folders].map(([name, sub]) => ({ mode: '40000', name: rawName(name), sha: write(sub) })),
    ]
    return objects.add('tree', treeObject(entries))
  }
  return write(root)
}

export interface CommitInput {
  tree: string
  parent: string | null
  message: string
  at: Date
  /** When what it holds was made, if that is another time than the commit's own. */
  dated?: Date
}

/** Who makes the commits of an import. The address is no mailbox (RFC 2606). */
const AUTHOR = 'Nexgile <import@nexgile.invalid>'

export function addCommit(objects: GitObjects, c: CommitInput): string {
  const who = (at: Date) => `${AUTHOR} ${Math.floor(at.getTime() / 1000)} +0000`
  return objects.add('commit', utf8.encode(`tree ${c.tree}\n${c.parent ? `parent ${c.parent}\n` : ''}author ${who(c.dated ?? c.at)}\ncommitter ${who(c.at)}\n\n${c.message.trim()}\n`))
}

/** The content of a kept object. */
export const unpackObject = (data: Uint8Array): Uint8Array => new Uint8Array(inflateSync(data))

export interface TreeEntry {
  mode: string
  name: string
  sha: string
}

/** The entries of a tree's content. */
export const readTreeObject = (content: Uint8Array): TreeEntry[] => rawTreeEntries(content).map((e) => ({ ...e, name: Buffer.from(e.name, 'latin1').toString('utf8') }))

export function rawTreeEntries(content: Uint8Array): RawTreeEntry[] {
  const out: RawTreeEntry[] = []
  const bytes = Buffer.from(content.buffer, content.byteOffset, content.byteLength)
  for (let at = 0; at < bytes.length; ) {
    const space = bytes.indexOf(0x20, at)
    const end = bytes.indexOf(0, space)
    if (space < 0 || end < 0 || end + 21 > bytes.length) throw new TypeError('not a tree')
    out.push({ mode: bytes.toString('latin1', at, space), name: bytes.toString('latin1', space + 1, end), sha: bytes.toString('hex', end + 1, end + 21) })
    at = end + 21
  }
  return out
}

// ── the pack ────────────────────────────────────────────────────────────────

const PACK_TYPE: Readonly<Record<GitObjectType, number>> = { commit: 1, tree: 2, blob: 3 }

export function packHead(count: number): Uint8Array {
  const head = Buffer.alloc(12)
  head.write('PACK', 0, 'latin1')
  head.writeUInt32BE(2, 4)
  head.writeUInt32BE(count, 8)
  return head
}

/** The type and the unpacked size in front of an object's packed content: 4 bits of the size, then 7 a byte. */
export function packEntryHead(type: GitObjectType, size: number): Uint8Array {
  const out: number[] = []
  let rest = Math.floor(size / 16)
  let byte = (PACK_TYPE[type] << 4) | (size % 16)
  while (rest > 0) {
    out.push(byte | 0x80)
    byte = rest % 128
    rest = Math.floor(rest / 128)
  }
  out.push(byte)
  return Uint8Array.from(out)
}
