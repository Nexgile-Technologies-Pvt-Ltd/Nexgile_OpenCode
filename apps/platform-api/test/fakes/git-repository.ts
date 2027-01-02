/**
 * A real bare Git repository behind a made-up Git host (RPO-3.2, #971): what a host's REST API answers about trees, blobs,
 * comparisons and commits is read from it, and `git http-backend` serves it, so that a commit of the API is one a clone gets.
 * Nothing in it knows which host asks.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { branchMoves, branchSha, commits, git, gitEnv, isAncestor, keepMoves, listBranches, movedBy, revParse, type BranchMove, type CommitInfo } from '../../../../infra/dev/fake-github/repos.ts'

export interface TreeEntry {
  path: string
  mode: string
  type: 'blob' | 'tree' | 'commit'
  sha: string
  /** Of a blob. */
  size: number | null
}

export interface TreeChange {
  /** `T`: another kind of entry (a file that became a link). */
  status: 'A' | 'D' | 'M' | 'R' | 'T'
  path: string
  /** Where a renamed file was. */
  previous: string | null
  mode: string
  /** Its blob before and after; null when there is none. */
  before: string | null
  after: string | null
}

/** A file's content; null takes it away. `link`, `submodule` and `executable` are entries of another mode. */
export type FileContent = string | Uint8Array | null | { link: string } | { submodule: string } | { executable: string }

const NOBODY = '0'.repeat(40)
const PERSON = { name: 'A Person', email: 'person@example.test' }

export class FakeGitRepository {
  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true })
    this.git(['init', '-q', '--bare', '-b', 'main', '.'])
    this.git(['config', 'http.receivepack', 'true'])
    this.git(['config', 'uploadpack.allowFilter', 'true'])
    this.git(['config', 'uploadpack.allowAnySHA1InWant', 'true'])
    keepMoves(dir)
  }

  private git(args: string[], input?: string): string {
    const r = git(args, { cwd: this.dir, input })
    if (r.code !== 0) throw new Error(`git ${args[0]} failed: ${(r.stderr || r.stdout).trim()}`)
    return r.stdout
  }

  /** Whether it leaves files out, and gives an object by its id. An old server does neither. */
  allows(leavesOut: boolean): void {
    for (const what of ['allowFilter', 'allowAnySHA1InWant']) this.git(['config', `uploadpack.${what}`, String(leavesOut)])
  }

  /** Name and commit of every branch. */
  branches(): Record<string, string> {
    return Object.fromEntries(listBranches(this.dir).map((b) => [b.name, b.sha]))
  }

  /** The branch a clone checks out. */
  pointHeadAt(branch: string): void {
    this.git(['symbolic-ref', 'HEAD', `refs/heads/${branch}`])
  }

  head(branch: string): string | null {
    return branchSha(this.dir, branch)
  }

  /** The commit of a commit id, a branch or a full ref; null when it is none. */
  commitOf(ref: string): string | null {
    return revParse(this.dir, ref)
  }

  commit(sha: string): CommitInfo | null {
    return commits(this.dir, sha, 1)[0] ?? null
  }

  /** Puts a tag at a commit: a plain one, or with `message` an annotated one, which is an object of its own. Answers that object, or the commit. */
  tag(name: string, sha: string, message?: string): string {
    if (message === undefined) this.git(['update-ref', `refs/tags/${name}`, sha])
    else this.git(['-c', `user.name=${PERSON.name}`, '-c', `user.email=${PERSON.email}`, 'tag', '-a', '-f', '-F', '-', name, sha], message)
    return this.git(['rev-parse', '--verify', `refs/tags/${name}`]).trim()
  }

  /** Every tag: its own object or the commit, and the commit it stands for. */
  tags(): Array<{ name: string; object: string; commit: string; annotated: boolean }> {
    return this.git(['for-each-ref', '--sort=refname', '--format=%(refname:lstrip=2)%09%(objectname)%09%(objecttype)', 'refs/tags'])
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [name, object, type] = line.split('\t') as [string, string, string]
        return { name, object, commit: this.commitOf(`refs/tags/${name}`)!, annotated: type === 'tag' }
      })
  }

  /** `true` when the ref was as `old` says (null: not there) and is `sha` now (null: gone). */
  setRef(ref: string, sha: string | null, old: string | null, by?: string): boolean {
    if (git(['check-ref-format', ref], { cwd: this.dir }).code !== 0) return false
    return git(sha === null ? ['update-ref', '-d', ref, old ?? NOBODY] : ['update-ref', ref, sha, old ?? NOBODY], { cwd: this.dir, env: gitEnv(by === undefined ? {} : movedBy(by)) }).code === 0
  }

  /** Moves a branch to one commit after the other, each as a push of its own. */
  moveAlong(branch: string, commits: readonly string[], by: string): void {
    const moved = git(['update-ref', '--stdin'], { cwd: this.dir, env: gitEnv(movedBy(by)), input: commits.map((sha) => `start\nupdate refs/heads/${branch} ${sha}\ncommit\n`).join('') })
    if (moved.code !== 0) throw new Error(`git update-ref failed: ${moved.stderr.trim()}`)
  }

  /** Who pushed to the branch, the newest first. */
  moves(branch: string): BranchMove[] {
    return branchMoves(this.dir, branch)
  }

  isAncestor(a: string, b: string): boolean {
    return isAncestor(this.dir, a, b)
  }

  mergeBase(a: string, b: string): string | null {
    return git(['merge-base', a, b], { cwd: this.dir }).stdout.trim() || null
  }

  /** How many commits `to` has that `from` has not. */
  count(from: string, to: string): number {
    return Number(this.git(['rev-list', '--count', `${from}..${to}`]))
  }

  /** `ref` and the commits before it, the newest first. */
  history(ref: string, max: number, skip = 0): CommitInfo[] {
    return commits(this.dir, ref, max, skip)
  }

  /** The newest commit up to `ref` that changed `path`. */
  lastCommitOf(ref: string, path: string): CommitInfo | null {
    const sha = git(['log', '-1', '--format=%H', ref, '--', path], { cwd: this.dir }).stdout.trim()
    return sha ? this.commit(sha) : null
  }

  /** What an object is; null when it is not there. */
  typeOf(sha: string): string | null {
    const r = git(['cat-file', '-t', sha], { cwd: this.dir })
    return r.code === 0 ? r.stdout.trim() : null
  }

  /** The entries of a tree (`<tree>` or `<commit>:<path>`), those below its folders too when `recursive`; null for none. */
  tree(spec: string, recursive = false): TreeEntry[] | null {
    const out = git(['ls-tree', '-z', '-l', ...(recursive ? ['-r', '-t'] : []), spec], { cwd: this.dir })
    if (out.code !== 0) return null
    return out.stdout.split('\0').filter(Boolean).map((line) => {
      const tab = line.indexOf('\t')
      const [mode, type, sha, size] = line.slice(0, tab).split(/ +/) as [string, TreeEntry['type'], string, string]
      return { path: line.slice(tab + 1), mode, type, sha, size: size === '-' ? null : Number(size) }
    })
  }

  /** The entry at a path of a commit; null when there is none. The root is its tree. */
  entry(commit: string, path: string): TreeEntry | null {
    if (path === '') return { path: '', mode: '040000', type: 'tree', sha: this.git(['rev-parse', `${commit}^{tree}`]).trim(), size: null }
    const out = git(['ls-tree', '-z', '-l', commit, '--', path], { cwd: this.dir }).stdout.split('\0')[0] ?? ''
    const tab = out.indexOf('\t')
    if (tab < 0) return null
    const [mode, type, sha, size] = out.slice(0, tab).split(/ +/) as [string, TreeEntry['type'], string, string]
    return { path, mode, type, sha, size: size === '-' ? null : Number(size) }
  }

  blob(sha: string): Buffer {
    const r = spawnSync('git', ['cat-file', 'blob', sha], { cwd: this.dir, env: gitEnv(), maxBuffer: 512 * 1024 * 1024 })
    if (r.status !== 0) throw new Error(`no blob ${sha}`)
    return r.stdout
  }

  sizeOf(sha: string): number {
    return Number(this.git(['cat-file', '-s', sha]))
  }

  /** What differs between two commits or trees, as `git diff --raw -M` says. */
  changes(from: string, to: string): TreeChange[] {
    const words = this.git(['diff', '-M', '--raw', '-z', '--no-abbrev', from, to]).split('\0').filter(Boolean)
    const out: TreeChange[] = []
    for (let i = 0; i < words.length; ) {
      const [, mode, before, after, status] = words[i++]!.slice(1).split(' ') as [string, string, string, string, string]
      const kind = status[0] as TreeChange['status']
      const first = words[i++]!
      const path = kind === 'R' ? words[i++]! : first
      out.push({ status: kind, path, previous: kind === 'R' ? first : null, mode, before: before === NOBODY ? null : before, after: after === NOBODY ? null : after })
    }
    return out
  }

  /** The unified diff between two commits, of these paths only when some are named. */
  diff(from: string, to: string, paths: readonly string[] = []): string {
    return this.git(['diff', '-M', '--no-color', from, to, '--', ...paths.map((p) => `:(literal)${p}`)])
  }

  /** How many lines each file won and lost, by its path now (of one that is gone, where it was). */
  lineCounts(from: string, to: string): Map<string, { added: number; removed: number }> {
    const words = this.git(['diff', '-M', '--numstat', '-z', from, to]).split('\0').filter(Boolean)
    const out = new Map<string, { added: number; removed: number }>()
    for (let i = 0; i < words.length; ) {
      const [added, removed, path] = words[i++]!.split('\t') as [string, string, string]
      // a renamed file has its two paths after the numbers
      const name = path || (i++, words[i++]!)
      out.set(name, { added: Number(added) || 0, removed: Number(removed) || 0 })
    }
    return out
  }

  /**
   * One commit with these files on `branch`, on `parent` (the branch's head without it; null for a first commit); `merges`
   * makes it a merge of these commits too, whose files are to be given. Answers the commit, or null when the branch is not at
   * `parent` any more; `force` (PRQ-3) puts it there wherever it is, as a forced push does.
   */
  write(branch: string, files: Record<string, FileContent>, o: { message?: string; parent?: string | null; merges?: readonly string[]; at?: Date; author?: { name: string; email: string }; force?: boolean; /** Who pushes it. */ by?: string } = {}): string | null {
    const current = this.head(branch)
    const parent = o.parent === undefined ? current : o.parent
    const who = o.author ?? PERSON
    const when = `${Math.floor((o.at ?? new Date()).getTime() / 1000)} +0000`
    const parts: Uint8Array[] = []
    const text = (t: string) => parts.push(Buffer.from(t))
    const data = (bytes: Uint8Array) => {
      text(`data ${bytes.byteLength}\n`)
      parts.push(bytes)
      text('\n')
    }
    // a ref of its own first: the branch moves only from where it was
    const made = `refs/made/${crypto.randomUUID()}`
    text(`commit ${made}\nauthor ${who.name} <${who.email}> ${when}\ncommitter ${who.name} <${who.email}> ${when}\n`)
    data(Buffer.from(o.message ?? 'A change'))
    if (parent) text(`from ${parent}\n`)
    for (const merged of o.merges ?? []) text(`merge ${merged}\n`)
    for (const [path, content] of Object.entries(files)) {
      const name = JSON.stringify(path)
      if (content === null) text(`D ${name}\n`)
      else if (typeof content === 'string' || content instanceof Uint8Array) {
        text(`M 100644 inline ${name}\n`)
        data(typeof content === 'string' ? Buffer.from(content) : content)
      } else if ('submodule' in content) text(`M 160000 ${content.submodule} ${name}\n`)
      else {
        text(`M ${'link' in content ? '120000' : '100755'} inline ${name}\n`)
        data(Buffer.from('link' in content ? content.link : content.executable))
      }
    }
    // nothing is checked out here, so a file may have a name that Windows does not have
    const r = spawnSync('git', ['-c', 'core.protectNTFS=false', 'fast-import', '--quiet', '--date-format=raw'], { cwd: this.dir, env: gitEnv(), input: Buffer.concat(parts), maxBuffer: 16 * 1024 * 1024 })
    if (r.status !== 0) throw new Error(`git fast-import failed: ${r.stderr.toString().slice(0, 500)}`)
    const sha = this.git(['rev-parse', made]).trim()
    const moved = this.setRef(`refs/heads/${branch}`, sha, current === null || o.force ? current : parent, o.by)
    this.git(['update-ref', '-d', made])
    return moved ? sha : null
  }

  /** The merge of `head` into the branch (a merge commit, or one commit with all of it); null when it conflicts. */
  merge(branch: string, head: string, o: { message: string; squash?: boolean }): string | null {
    const base = this.head(branch)!
    const sha = this.merged(base, head, o)
    return sha && this.setRef(`refs/heads/${branch}`, sha, base) ? sha : null
  }

  /** The merge of two commits, on no branch; null when they conflict. */
  merged(base: string, head: string, o: { message: string; squash?: boolean }): string | null {
    const tree = git(['merge-tree', '--write-tree', base, head], { cwd: this.dir })
    if (tree.code !== 0) return null
    const env = gitEnv({ GIT_AUTHOR_NAME: PERSON.name, GIT_AUTHOR_EMAIL: PERSON.email, GIT_COMMITTER_NAME: PERSON.name, GIT_COMMITTER_EMAIL: PERSON.email })
    return git(['commit-tree', tree.stdout.split('\n')[0]!.trim(), '-p', base, ...(o.squash ? [] : ['-p', head]), '-F', '-'], { cwd: this.dir, env, input: o.message }).stdout.trim()
  }

  conflicts(a: string, b: string): boolean {
    return git(['merge-tree', '--write-tree', a, b], { cwd: this.dir }).code === 1
  }
}
