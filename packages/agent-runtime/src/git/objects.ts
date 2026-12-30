/**
 * What Git keeps, as far as the Runtime reads it (TOL-5, docs/agents/repositories.md): commits, folders and the contents of files. Each has the SHA-1 of
 * what it is as its name. So whoever hands one over cannot say something wrong about it: a box in which an agent works gives them, and the Runtime counts
 * the name again before it believes a word.
 *
 * https://git-scm.com/docs/gitformat-pack and https://git-scm.com/book/en/v2/Git-Internals-Git-Objects
 */
import { createHash } from 'node:crypto'

export const GIT_KINDS = ['commit', 'tree', 'blob', 'tag'] as const
export type GitKind = (typeof GIT_KINDS)[number]
export interface GitObject { id: string; kind: GitKind; content: Uint8Array }

/** Forty digits. A repository that names its objects by SHA-256 has 64, and is told so. */
export const GIT_ID = /^[0-9a-f]{40}$/
export const NO_ID = '0'.repeat(40)

export const idOfObject = (kind: GitKind, content: Uint8Array): string => createHash('sha1').update(`${kind} ${content.byteLength}\0`).update(content).digest('hex')

/** What was handed over is no such object, or one that no server should get. The text is for the agent and for people. */
export class BadGit extends Error {
  override readonly name = 'BadGit'
}

export const MODES = { file: '100644', program: '100755', link: '120000', folder: '40000', other: '160000' } as const
export interface TreeEntry {
  name: string
  /** `other`: a commit of another repository (a submodule). */
  is: keyof typeof MODES
  id: string
}
const BY_MODE: Readonly<Record<string, TreeEntry['is']>> = { ...Object.fromEntries(Object.entries(MODES).map(([is, mode]) => [mode, is as TreeEntry['is']])), '100664': 'file' }

/** Signs that some systems leave out when they compare names, so that `.g\u200cit` is `.git` there. */
const UNSEEN = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g
/** A folder with one of these names would be read as the inside of the repository, on one system or another. */
const isInside = (name: string): boolean => /^(?:\.git|git~\d+)[. ]*(?::.*)?$/i.test(name.replace(UNSEEN, ''))

export function readTree(content: Uint8Array): TreeEntry[] {
  const bytes = Buffer.from(content.buffer, content.byteOffset, content.byteLength)
  const entries: TreeEntry[] = []
  const names = new Set<string>()
  for (let at = 0; at < bytes.length; ) {
    const space = bytes.indexOf(0x20, at)
    const end = space < 0 ? -1 : bytes.indexOf(0, space)
    if (end < 0 || end + 21 > bytes.length) throw new BadGit('A folder of this repository cannot be read.')
    const mode = bytes.toString('latin1', at, space)
    const raw = bytes.subarray(space + 1, end)
    const name = raw.toString('utf8')
    const is = BY_MODE[mode]
    if (is === undefined) throw new BadGit(`"${name}" is neither a file nor a folder, a link or another repository.`)
    if (name.includes('\ufffd') && !raw.includes('\ufffd')) throw new BadGit('The name of a file is not written in UTF-8, so nobody can say what it is.')
    if (name === '' || name === '.' || name === '..' || name.includes('/')) throw new BadGit('A file has a name that no file can have.')
    if (isInside(name)) throw new BadGit(`Nothing may be called "${name}": Git keeps its own things under this name.`)
    if (names.has(name)) throw new BadGit(`"${name}" stands twice in the same folder.`)
    names.add(name)
    entries.push({ name, is, id: bytes.toString('hex', end + 1, end + 21) })
    at = end + 21
  }
  return entries
}

export interface Signature { name: string; email: string; at: Date }
export interface Commit { id: string; tree: string; parents: string[]; author: Signature; committer: Signature; message: string }

const SIGNATURE = /^(.*?) ?<([^<>\n]*)> (-?\d+) [+-]\d{4}$/
const signature = (line: string | undefined): Signature => {
  const [, name, email, seconds] = SIGNATURE.exec(line ?? '') ?? []
  if (name === undefined) throw new BadGit('A commit does not say who has made it.')
  return { name, email: email!, at: new Date(Number(seconds) * 1000) }
}

export function readCommit({ id, kind, content }: GitObject): Commit {
  if (kind !== 'commit') throw new BadGit(`${id.slice(0, 10)} is no commit.`)
  const text = new TextDecoder().decode(content)
  const end = text.indexOf('\n\n')
  const [head, message] = end < 0 ? [text, ''] : [text.slice(0, end), text.slice(end + 2)]
  const fields: Array<[string, string]> = []
  for (const line of head.split('\n')) {
    // a line that begins with a space goes on with the one before, such as the lines of a signature
    if (line.startsWith(' ')) continue
    const at = line.indexOf(' ')
    fields.push([line.slice(0, at), line.slice(at + 1)])
  }
  const all = (name: string) => fields.filter(([is]) => is === name).map(([, value]) => value)
  const [tree] = all('tree')
  const parents = all('parent')
  if (tree === undefined || ![tree, ...parents].every((one) => GIT_ID.test(one))) throw new BadGit(`The commit ${id.slice(0, 10)} cannot be read.`)
  return { id, tree, parents, author: signature(all('author')[0]), committer: signature(all('committer')[0]), message }
}

/** The same as bytes, for whoever makes one. */
export function commitBytes({ tree, parents, author, committer, message }: Omit<Commit, 'id'>): Uint8Array {
  const who = ({ name, email, at }: Signature) => `${name} <${email}> ${Math.floor(at.getTime() / 1000)} +0000`
  return Buffer.from([`tree ${tree}`, ...parents.map((one) => `parent ${one}`), `author ${who(author)}`, `committer ${who(committer)}`, '', message].join('\n'))
}
/** The entries of a folder in the order in which Git keeps them: a folder is compared as if a slash stood behind its name. */
export function treeBytes(entries: readonly TreeEntry[]): Uint8Array {
  const key = ({ name, is }: TreeEntry) => Buffer.from(is === 'folder' ? `${name}/` : name)
  return Buffer.concat([...entries].sort((a, b) => Buffer.compare(key(a), key(b))).flatMap(({ name, is, id }) => [Buffer.from(`${MODES[is]} ${name}\0`), Buffer.from(id, 'hex')]))
}

/** What `git cat-file --batch` prints: a line with the name, the kind and the size of each, and its content (https://git-scm.com/docs/git-cat-file#_batch_output). Null: there is none. */
export function readBatch(printed: Uint8Array): Map<string, GitObject | null> {
  const bytes = Buffer.from(printed.buffer, printed.byteOffset, printed.byteLength)
  const found = new Map<string, GitObject | null>()
  for (let at = 0; at < bytes.length; ) {
    const end = bytes.indexOf(0x0a, at)
    if (end < 0) throw new BadGit('The repository in the box gives an answer that nobody can read.')
    const [id = '', kind = '', size = ''] = bytes.toString('latin1', at, end).split(' ')
    if (kind === 'missing') {
      found.set(id, null)
      at = end + 1
      continue
    }
    const until = end + 1 + Number(size)
    if (!GIT_ID.test(id) || !(GIT_KINDS as readonly string[]).includes(kind) || !/^\d+$/.test(size) || until >= bytes.length || bytes[until] !== 0x0a) throw new BadGit('The repository in the box gives an answer that nobody can read.')
    const content = bytes.subarray(end + 1, until)
    if (idOfObject(kind as GitKind, content) !== id) throw new BadGit(`${id.slice(0, 10)} is not what its name says. The repository in the box is broken.`)
    found.set(id, { id, kind: kind as GitKind, content })
    at = until + 1
  }
  return found
}
