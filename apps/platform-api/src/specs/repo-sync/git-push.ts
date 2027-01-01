/**
 * RPO-4 (#973): one commit put on a branch over Git itself, for a host whose REST API makes a commit of one file only
 * (Bitbucket Data Center). No `git` binary: the objects are made here (`code-imports/git-objects.ts`) and sent as a pack
 * with one request of Git's push over HTTPS (gitprotocol-pack, "Pushing Data To a Server").
 *
 * - `commitOn` makes the files' blobs, the trees of the folders on the way to them, and the commit. It reads those folders
 *   level by level, one request each, and leaves every other entry as it was, also one whose name is no UTF-8. A file that
 *   may be run stays one.
 * - `pushCommit` moves the branch from the commit it must be at, or makes it. The server refuses when it is somewhere else,
 *   and then nothing has changed there.
 */
import { createHash } from 'node:crypto'
import { GitObjects, packEntryHead, packHead, treeObject, type GitObject, type RawTreeEntry, rawTreeEntries } from '../code-imports/git-objects.ts'
import { askGit, GitFetchError, packets, pktLine, textOf, type GitObjectRead, type GitRemote } from './git-fetch.ts'
import type { GitFileChange } from './git-host.ts'

const ZERO = '0'.repeat(40)
const FOLDER = '40000'
const PROGRAM = '100755'
const PLAIN = '100644'
const PUSH_TIMEOUT_MS = 120_000
const REPORT_MAX_BYTES = 1024 * 1024
/** Of what a server says about a push. */
const SAID_MAX = 300

export interface GitPerson {
  name: string
  email: string
}

interface Folder {
  /** Its tree at the parent; null for a new one. */
  tree: string | null
  entries: Map<string, RawTreeEntry>
  /** The files that are put into it; null for one that goes. */
  files: Map<string, Uint8Array | null>
  below: Map<string, Folder>
}

const folder = (): Folder => ({ tree: null, entries: new Map(), files: new Map(), below: new Map() })
/** A name as the bytes it has in a tree. */
const bytesOf = (name: string) => Buffer.from(name).toString('latin1')

/** The folders on the way to the files, with the files in them. */
function foldersOf(files: ReadonlyArray<{ path: string; content: GitFileChange['content'] | null }>): Folder {
  const root = folder()
  for (const { path, content } of files) {
    const parts = path.split('/')
    if (parts.some((p) => p === '' || p === '.' || p === '..' || p.toLowerCase() === '.git' || p.includes('\0'))) throw new TypeError('not a path of a repository')
    const name = parts.pop()!
    let at = root
    for (const part of parts.map(bytesOf)) {
      if (!at.below.has(part)) at.below.set(part, folder())
      at = at.below.get(part)!
    }
    at.files.set(bytesOf(name), typeof content === 'string' ? Buffer.from(content) : content)
  }
  return root
}

/** The tree of a folder; null for one with nothing in it, which Git does not have. */
function writeTree(objects: GitObjects, f: Folder): string | null {
  for (const [name, content] of f.files) {
    if (content === null) f.entries.delete(name)
    else f.entries.set(name, { name, mode: f.entries.get(name)?.mode === PROGRAM ? PROGRAM : PLAIN, sha: objects.add('blob', content) })
  }
  for (const [name, below] of f.below) {
    const sha = writeTree(objects, below)
    if (sha === null) f.entries.delete(name)
    else f.entries.set(name, { name, mode: FOLDER, sha })
  }
  if (f.entries.size === 0) return null
  return objects.add('tree', treeObject([...f.entries.values()]))
}

/** Who made it, without the signs that end a name or a line in a commit. */
export const personOf = ({ name, email }: GitPerson) => `${name.replace(/[<>\r\n\0]/g, '').trim() || 'Nexgile'} <${email.replace(/[<>\s\0]/g, '')}>`

/**
 * The commit that `parent` with these files changed is, and its objects. `read` answers trees by their ids: those of one
 * level in one call.
 */
export async function commitOn(
  c: { parent: string; baseTree: string; files: readonly GitFileChange[]; deleted?: readonly string[]; message: string; by: GitPerson; at: Date },
  read: (trees: string[]) => Promise<ReadonlyMap<string, GitObjectRead>>,
): Promise<{ sha: string; objects: GitObject[] }> {
  const root = foldersOf([...c.files, ...(c.deleted ?? []).map((path) => ({ path, content: null }))])
  root.tree = c.baseTree
  for (let level = [root]; level.length > 0; level = level.flatMap((f) => [...f.below.values()])) {
    const wanted = [...new Set(level.flatMap((f) => f.tree ?? []))]
    const trees = wanted.length > 0 ? await read(wanted) : new Map<string, GitObjectRead>()
    for (const f of level) {
      if (f.tree !== null) {
        const tree = trees.get(f.tree)
        if (tree?.type !== 'tree') throw new GitFetchError('bad_answer', 'The Git server left out a folder.')
        for (const e of rawTreeEntries(tree.content)) f.entries.set(e.name, e)
      }
      for (const [name, below] of f.below) {
        const was = f.entries.get(name)
        if (was?.mode === FOLDER) below.tree = was.sha
      }
    }
  }
  const objects = new GitObjects()
  const tree = writeTree(objects, root) ?? objects.add('tree', new Uint8Array())
  const who = `${personOf(c.by)} ${Math.floor(c.at.getTime() / 1000)} +0000`
  const sha = objects.add('commit', Buffer.from(`tree ${tree}\nparent ${c.parent}\nauthor ${who}\ncommitter ${who}\n\n${c.message.trim()}\n`))
  return { sha, objects: [...objects.made.values()] }
}

export type PushAnswer = { done: true } | { done: false; /** The server's own words, at most 300 characters. */ said: string }

/** Moves `ref` from `before` (null: it is not there yet) to `after`, whose objects are sent along. */
export async function pushCommit(remote: GitRemote, c: { ref: string; before: string | null; after: string; objects: readonly GitObject[] }): Promise<PushAnswer> {
  const pack = Buffer.concat([packHead(c.objects.length), ...c.objects.flatMap((o) => [packEntryHead(o.type, o.size), o.data])])
  return change(remote, { ref: c.ref, before: c.before ?? ZERO, after: c.after }, [pack, createHash('sha1').update(pack).digest()])
}

/** Takes `ref` away, which has to be at `at`. */
export const deleteRef = (remote: GitRemote, { ref, at }: { ref: string; at: string }): Promise<PushAnswer> => change(remote, { ref, before: at, after: ZERO }, [])

/** One command of a push. A pack goes with every one but a deletion, which has none ("Pushing Data To a Server" of gitprotocol-pack). */
async function change(remote: GitRemote, c: { ref: string; before: string; after: string }, pack: readonly Uint8Array[]): Promise<PushAnswer> {
  const can = `report-status side-band-64k${c.after === ZERO ? ' delete-refs' : ''} agent=nexgile`
  const body = Buffer.concat([Buffer.from(`${pktLine(`${c.before} ${c.after} ${c.ref}\0 ${can}`)}0000`), ...pack])
  const answer = await askGit(remote, 'git-receive-pack', body, { maxBytes: REPORT_MAX_BYTES, timeoutMs: PUSH_TIMEOUT_MS })
  const report: Uint8Array[] = []
  const words: string[] = []
  for (const p of packets(answer)) {
    if (typeof p === 'string') continue
    if (p[0] === 1) report.push(p.subarray(1))
    else words.push(textOf(p.subarray(1)))
  }
  const lines = [...packets(Buffer.concat(report))].flatMap((p) => (typeof p === 'string' ? [] : [textOf(p)]))
  if (lines.includes('unpack ok') && lines.includes(`ok ${c.ref}`)) return { done: true }
  const refused = lines.find((l) => l.startsWith(`ng ${c.ref} `))?.slice(`ng ${c.ref} `.length)
  if (lines.length === 0 && words.length === 0) throw new GitFetchError('bad_answer', 'The Git server did not say what became of the push.')
  // a hook's own text says more than `pre-receive hook declined`
  const told = words.join(' ').replace(/\p{Cc}+/gu, ' ').replace(/-{3,}/g, ' ').replace(/ {2,}/g, ' ').trim()
  return { done: false, said: ([told, refused].filter(Boolean).join(': ') || 'The Git server refused the push.').slice(0, SAID_MAX) }
}
