/**
 * A repository that is only in the memory, for the tests of packages (TOL-5): the Runtime makes it out of the files that a test names, a workbench clones it, and
 * a push of the Runtime goes into it. It speaks the protocol of Git over HTTPS, so nothing in between knows that it is a made-up one.
 *
 * https://git-scm.com/docs/http-protocol and https://git-scm.com/docs/gitprotocol-pack
 */
import { inflateSync } from 'node:zlib'
import type { GivenRepository } from '../contracts/index.ts'
import { commitBytes, END, GIT_ID, type GitObject, idOfObject, line, type Line, NO_ID, packOf, readCommit, readLines, readTree, treeBytes, type TreeEntry } from '../git/index.ts'

const FETCH = 'side-band-64k shallow deepen-relative no-progress ofs-delta'
const PUSH = 'report-status delete-refs side-band-64k ofs-delta'
/** So many bytes of a part go behind one another in one line. */
const MOST_IN_LINE = 65_000
const KINDS = { 1: 'commit', 2: 'tree', 3: 'blob', 4: 'tag' } as const

const textOf = (one: Line | undefined): string => (Buffer.isBuffer(one) ? one.toString('utf8').replace(/\n$/, '') : '')

export class RepositoryInMemory {
  private readonly objects = new Map<string, GitObject>()
  /** By the whole name: `refs/heads/main`. */
  readonly refs = new Map<string, string>()

  constructor(files: Readonly<Record<string, string | Uint8Array>>, readonly mainBranch: string, at: Date) {
    const who = { name: 'Someone', email: 'someone@example.test', at }
    this.refs.set(`refs/heads/${mainBranch}`, this.add('commit', commitBytes({ tree: this.folder(new Map(Object.entries(files))), parents: [], author: who, committer: who, message: 'Begin\n' })))
  }

  /** The same one on the other side of a port. */
  static of({ mainBranch, refs, pack }: GivenRepository): RepositoryInMemory {
    const one = new RepositoryInMemory({}, mainBranch, new Date(0))
    one.refs.clear()
    for (const [name, id] of Object.entries(refs)) one.refs.set(name, id)
    for (const each of unpacked(Buffer.from(pack, 'base64'))) one.objects.set(each.id, each)
    return one
  }
  given = (): GivenRepository => ({ mainBranch: this.mainBranch, refs: Object.fromEntries(this.refs), pack: Buffer.from(packOf([...this.objects.values()])).toString('base64') })

  private add(kind: GitObject['kind'], content: Uint8Array): string {
    const id = idOfObject(kind, content)
    this.objects.set(id, { id, kind, content })
    return id
  }
  private folder(files: ReadonlyMap<string, string | Uint8Array>): string {
    const inside = new Map<string, Map<string, string | Uint8Array>>()
    const entries: TreeEntry[] = []
    for (const [path, content] of files) {
      const at = path.indexOf('/')
      if (at < 0) entries.push({ name: path, is: typeof content === 'string' && content.startsWith('#!') ? 'program' : 'file', id: this.add('blob', Buffer.from(content)) })
      else inside.set(path.slice(0, at), (inside.get(path.slice(0, at)) ?? new Map<string, string | Uint8Array>()).set(path.slice(at + 1), content))
    }
    for (const [name, all] of inside) entries.push({ name, is: 'folder', id: this.folder(all) })
    return this.add('tree', treeBytes(entries))
  }

  /** Every file of a commit with its text. */
  filesOf(commit: string): Record<string, string> {
    const files: Record<string, string> = {}
    const look = (tree: string, before: string): void => {
      for (const { name, is, id } of readTree(this.objects.get(tree)!.content)) {
        if (is === 'folder') look(id, `${before}${name}/`)
        else if (is !== 'other') files[`${before}${name}`] = new TextDecoder().decode(this.objects.get(id)!.content)
      }
    }
    look(this.commit(commit).tree, '')
    return files
  }
  commit = (id: string): ReturnType<typeof readCommit> => readCommit(this.objects.get(id)!)
  has = (id: string): boolean => this.objects.has(id)
  /** So many commits lead to this one, with itself. */
  lengthOf = (commit: string): number => this.commitsFrom([commit], new Set()).size
  /** Whether one commit stands on another one. */
  isOn(later: string, earlier: string): boolean {
    return this.commitsFrom([later], new Set()).has(earlier)
  }
  /** One commit more on a branch. Without `by`, a person has made it. A new branch begins at `from`. */
  change(branch: string, files: Readonly<Record<string, string>>, message: string, at: Date, { by = { name: 'Someone', email: 'someone@example.test' }, from = this.mainBranch }: { by?: { name: string; email: string }; from?: string } = {}): string {
    const before = this.refs.get(`refs/heads/${branch}`) ?? this.refs.get(`refs/heads/${from}`)!
    const who = { ...by, at }
    const id = this.add('commit', commitBytes({ tree: this.folder(new Map(Object.entries({ ...this.filesOf(before), ...files }))), parents: [before], author: who, committer: who, message }))
    this.refs.set(`refs/heads/${branch}`, id)
    return id
  }

  /** For a push: what stands in `later` and not in `earlier`. */
  objectsBetween = (earlier: string, later: string): GitObject[] => {
    const there = this.commitsFrom([earlier], new Set())
    return this.closureOf(new Set([...this.commitsFrom([later], new Set())].filter((id) => !there.has(id))), there)
  }

  advertised(service: 'git-upload-pack' | 'git-receive-pack'): Uint8Array {
    const can = `${service === 'git-upload-pack' ? `${FETCH} symref=HEAD:refs/heads/${this.mainBranch}` : PUSH} object-format=sha1 agent=made-up`
    const head = this.refs.get(`refs/heads/${this.mainBranch}`)!
    const all = [...(service === 'git-upload-pack' ? [['HEAD', head] as const] : []), ...[...this.refs].sort(([a], [b]) => (a < b ? -1 : 1))]
    return Buffer.concat([line(`# service=${service}\n`), END, ...all.map(([name, id], nth) => line(`${id} ${name}${nth === 0 ? `\0${can}` : ''}\n`)), END])
  }

  /** The answer to a fetch: all that is wanted and not there yet. */
  uploadPack(body: Uint8Array): Uint8Array {
    const { lines } = readLines(body)
    const [wants, haves, shallow] = [[] as string[], [] as string[], new Set<string>()]
    let depth = Infinity
    let isDone = false
    let banded = false
    let isRelative = false
    const answer: Uint8Array[] = []
    for (const one of lines) {
      const [word = '', value = '', ...can] = textOf(one).split(' ')
      if (word === 'want') wants.push(value)
      if (word === 'want' && can.includes('side-band-64k')) banded = true
      if (word === 'want' && can.includes('deepen-relative')) isRelative = true
      if (word === 'have') haves.push(value)
      if (word === 'shallow') shallow.add(value)
      if (word === 'deepen') depth = Number(value)
      if (word === 'done') isDone = true
    }
    const wrong = wants.find((id) => !this.objects.has(id))
    if (wrong !== undefined || wants.length === 0) return line(`ERR upload-pack: not our ref ${wrong ?? ''}\n`)
    let cut = shallow
    if (depth !== Infinity) {
      cut = new Set<string>()
      const near = new Set<string>()
      // "so many more than I have" counts from where the short copy ends today
      const wanted = this.commitsFrom(wants, new Set())
      for (let [round, next] = isRelative ? [0, [...shallow].filter((id) => wanted.has(id))] : [1, wants]; next.length > 0; round++) {
        const later: string[] = []
        for (const id of next) {
          if (near.has(id)) continue
          near.add(id)
          const { parents } = this.commit(id)
          if (round < depth) later.push(...parents)
          else if (parents.length > 0) cut.add(id)
        }
        next = later
      }
      for (const id of cut) if (!shallow.has(id)) answer.push(line(`shallow ${id}`))
      for (const id of shallow) if (near.has(id) && !cut.has(id)) answer.push(line(`unshallow ${id}`))
      answer.push(END)
    }
    // somebody who first wants to know where a short copy ends asks for the rest with another call
    if (lines.indexOf(null) === lines.length - 1) return Buffer.concat(answer)
    const common = haves.find((id) => this.objects.has(id))
    answer.push(line(common === undefined ? 'NAK\n' : `ACK ${common}\n`))
    if (!isDone) return Buffer.concat(answer)
    // what the other side has of a short copy ends where that ends
    const there = this.commitsFrom(haves.filter((id) => this.objects.has(id)), shallow)
    const pack = packOf(this.closureOf(new Set([...this.commitsFrom(wants, cut)].filter((id) => !there.has(id))), there))
    for (let at = 0; at < pack.byteLength; at += MOST_IN_LINE) {
      const part = pack.subarray(at, at + MOST_IN_LINE)
      answer.push(banded ? line(Buffer.concat([Buffer.from([1]), part])) : part)
    }
    if (banded) answer.push(END)
    return Buffer.concat(answer)
  }

  private commitsFrom(from: readonly string[], cut: ReadonlySet<string>): Set<string> {
    const found = new Set<string>()
    const open = [...from]
    while (open.length > 0) {
      const id = open.pop()!
      if (found.has(id) || !this.objects.has(id)) continue
      found.add(id)
      if (!cut.has(id)) open.push(...this.commit(id).parents)
    }
    return found
  }
  private closureOf(commits: ReadonlySet<string>, there: ReadonlySet<string>): GitObject[] {
    const known = new Set<string>()
    const look = (id: string, into: GitObject[] | null): void => {
      if (known.has(id)) return
      known.add(id)
      const one = this.objects.get(id)!
      into?.push(one)
      if (one.kind === 'tree') for (const entry of readTree(one.content)) if (entry.is !== 'other') look(entry.id, into)
    }
    for (const id of there) look(this.commit(id).tree, null)
    const all: GitObject[] = []
    for (const id of commits) {
      all.push(this.objects.get(id)!)
      look(this.commit(id).tree, all)
    }
    return all
  }

  /** The answer to a push, and what it has changed. A branch of its own rules says no with words. */
  receivePack(body: Uint8Array, no: (ref: string, to: string) => string | null = () => null): { answer: Uint8Array; changed: Array<{ ref: string; from: string; to: string }> } {
    const orders: Buffer[] = []
    let at = 0
    // the pack behind the orders has no lines
    for (let isOver = false; !isOver; ) {
      const { lines: [one], read } = readLines(body.subarray(at), 1)
      at += read
      if (Buffer.isBuffer(one)) orders.push(one)
      else isOver = true
    }
    const banded = orders[0]?.includes('side-band-64k') ?? false
    for (const one of unpacked(body.subarray(at))) this.objects.set(one.id, one)
    const changed: Array<{ ref: string; from: string; to: string }> = []
    const said = orders.map((order) => {
      const [from = '', to = '', ref = ''] = textOf(order).split('\0')[0]!.trim().split(' ')
      const why = !GIT_ID.test(to) || (this.refs.get(ref) ?? NO_ID) !== from ? 'fetch first' : to !== NO_ID && !this.isWhole(to) ? 'missing necessary objects' : no(ref, to)
      if (why !== null) return `ng ${ref} ${why}\n`
      if (to === NO_ID) this.refs.delete(ref)
      else this.refs.set(ref, to)
      changed.push({ ref, from, to })
      return `ok ${ref}\n`
    })
    const report = Buffer.concat([line('unpack ok\n'), ...said.map(line), END])
    return { answer: banded ? Buffer.concat([line(Buffer.concat([Buffer.from([1]), report])), END]) : report, changed }
  }
  private isWhole(id: string): boolean {
    const [open, seen] = [[id], new Set<string>()]
    while (open.length > 0) {
      const next = open.pop()!
      if (seen.has(next)) continue
      seen.add(next)
      const one = this.objects.get(next)
      if (!one) return false
      if (one.kind === 'commit') open.push(readCommit(one).tree, ...readCommit(one).parents)
      if (one.kind === 'tree') open.push(...readTree(one.content).filter(({ is }) => is !== 'other').map((entry) => entry.id))
    }
    return true
  }
}

/** The objects of a pack in which each stands by itself, as the Runtime sends them. */
export function unpacked(pack: Uint8Array): GitObject[] {
  if (pack.byteLength === 0) return []
  const bytes = Buffer.from(pack.buffer, pack.byteOffset, pack.byteLength)
  if (bytes.toString('latin1', 0, 4) !== 'PACK') throw new TypeError('This is no pack of Git.')
  const all: GitObject[] = []
  let at = 12
  for (let left = bytes.readUInt32BE(8); left > 0; left--) {
    let byte = bytes[at++]!
    const kind = KINDS[((byte >> 4) & 7) as keyof typeof KINDS]
    while (byte & 0x80) byte = bytes[at++]!
    if (kind === undefined) throw new TypeError('This pack only says what is different from another object. The made-up server takes none like this.')
    const { buffer, engine } = inflateSync(bytes.subarray(at), { info: true }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } }
    at += engine.bytesWritten
    all.push({ id: idOfObject(kind, buffer), kind, content: buffer })
  }
  return all
}
