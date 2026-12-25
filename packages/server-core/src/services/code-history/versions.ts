/**
 * Reads what a repository's history says of a file, and the file's old versions.
 *
 * The runner's clones are partial: they have every commit and folder, but only the contents that were checked out. Old
 * versions are fetched for one answer, many at a time, into a folder of their own that is deleted with it, so the clone
 * never grows by a question.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git, type GitRun } from './git.ts'
import { fileVersion, type FileVersion } from './lines.ts'
import { CODE_HISTORY_LIMITS } from './limits.ts'

/** The search ended before its end. */
export class Stopped extends Error {
  constructor(readonly why: 'time' | 'size' | 'unreachable') {
    super(why)
  }
}

/** One commit of a file's history. */
export interface FileCommit {
  commit: string
  /** The commits before it that changed the file too, as Git's simplified history joins them. */
  parents: string[]
  /** The file's content after the commit; null: the commit deleted it. */
  blob: string | null
}

export interface ChangedFile {
  path: string
  before: string | null
  after: string | null
}

type Held = { state: 'text'; bytes: number; version: FileVersion } | { state: 'too_large' | 'binary'; bytes: 0 }

const NONE = /^0+$/

export class Versions {
  private readonly held = new Map<string, Held>()
  private heldBytes = 0
  private readBytes = 0
  private partial: { remote: string; objects: string } | null | undefined
  private folder: string | null = null
  /** Kilobytes that were fetched. */
  fetchedKb = 0

  /** `fetchSettings`: arguments of the host for a call that talks to the remote (credentials, transports). */
  constructor(private readonly root: string, private readonly signal: AbortSignal, private readonly fetchSettings: readonly string[] = []) {}

  close(): void {
    if (this.folder) rmSync(this.folder, { recursive: true, force: true })
  }

  private async run(args: readonly string[], input?: string, maxBytes = 64 * 1024 * 1024): Promise<GitRun> {
    const env: Record<string, string> = this.folder && this.partial ? { GIT_OBJECT_DIRECTORY: this.folder, GIT_ALTERNATE_OBJECT_DIRECTORIES: this.partial.objects } : {}
    const run = await git(this.root, args, { signal: this.signal, input, maxBytes, env })
    if (run.stopped) throw new Stopped(run.stopped)
    return run
  }

  async text(args: readonly string[], input?: string): Promise<string | null> {
    const run = await this.run(args, input)
    return run.ok ? run.out.toString('utf8') : null
  }

  /** The remote that has what this clone leaves out; null for a clone with everything. */
  private async partialClone(): Promise<{ remote: string; objects: string } | null> {
    if (this.partial !== undefined) return this.partial
    const remote = /^remote\.(.*)\.promisor true$/m.exec((await this.text(['config', '--get-regexp', '^remote\\..*\\.promisor$'])) ?? '')?.[1]
    const objects = remote ? (await this.text(['rev-parse', '--path-format=absolute', '--git-path', 'objects']))?.trim() : undefined
    return (this.partial = remote && objects ? { remote, objects } : null)
  }

  private async fetch(ids: readonly string[]): Promise<void> {
    const partial = await this.partialClone()
    if (!partial) return
    // `--missing=print`: Git would otherwise fetch each one by itself as it looks
    const here = new Set((await this.text(['rev-list', '--objects', '--no-walk', '--missing=print', '--ignore-missing', '--stdin'], lines(ids)))?.split('\n').map(line => line.trim()))
    const missing = ids.filter(id => !here.has(id))
    if (missing.length === 0) return
    this.folder ??= mkdtempSync(join(tmpdir(), 'nexgile-code-history-'))
    const { ok } = await this.run([...this.fetchSettings, '-c', 'fetch.negotiationAlgorithm=noop', 'fetch', partial.remote, '--quiet', '--no-tags', '--no-write-fetch-head', '--recurse-submodules=no', '--filter=blob:none', '--stdin'], lines(missing))
    if (!ok) throw new Stopped('unreachable')
    const count = (await this.text(['count-objects', '-v'])) ?? ''
    this.fetchedKb = Number(/^size-pack: (\d+)$/m.exec(count)?.[1] ?? 0) + Number(/^size: (\d+)$/m.exec(count)?.[1] ?? 0)
  }

  /** Reads the contents with these ids, all in one call. */
  private async read(ids: readonly string[]): Promise<void> {
    const wanted = [...new Set(ids)].filter(id => !this.held.has(id))
    if (wanted.length === 0) return
    await this.fetch(wanted)
    const sizes = new Map((await this.text(['cat-file', '--batch-check'], lines(wanted)))?.split('\n').map(line => [line.split(' ')[0]!, Number(line.split(' ')[2])] as const))
    const small: string[] = []
    let room = CODE_HISTORY_LIMITS.readAtOnce
    for (const id of wanted) {
      const size = sizes.get(id)
      if (size === undefined || Number.isNaN(size)) throw new Stopped('unreachable')
      if (size > CODE_HISTORY_LIMITS.fileBytes) this.held.set(id, { state: 'too_large', bytes: 0 })
      // the first one always: the others are only read ahead
      else if (id === wanted[0] || room >= size) small.push(id)
      room -= size
    }
    if (small.length === 0) return
    const { out } = await this.run(['cat-file', '--batch'], lines(small), CODE_HISTORY_LIMITS.versionBytes - this.readBytes)
    this.readBytes += out.length
    for (const [id, held] of this.held) {
      if (this.heldBytes <= CODE_HISTORY_LIMITS.readAtOnce) break
      this.held.delete(id)
      this.heldBytes -= held.bytes
    }
    for (let at = 0; at < out.length; ) {
      const end = out.indexOf(10, at)
      const [id, , size] = out.toString('utf8', at, end).split(' ')
      const bytes = Number(size)
      if (end < 0 || Number.isNaN(bytes)) break
      const content = out.subarray(end + 1, end + 1 + bytes)
      this.held.set(id!, content.includes(0) ? { state: 'binary', bytes: 0 } : { state: 'text', bytes, version: fileVersion(content.toString('utf8')) })
      this.heldBytes += bytes
      at = end + 2 + bytes
    }
  }

  /** The content with this id, or why it cannot be read as lines. `ahead`: what is asked for next, read in the same call. */
  async version(id: string, ahead: readonly string[] = []): Promise<FileVersion | 'too_large' | 'binary'> {
    if (!this.held.has(id)) await this.read([id, ...ahead])
    const held = this.held.get(id)
    if (!held) throw new Stopped('unreachable')
    return held.state === 'text' ? held.version : held.state
  }

  /**
   * The commits that changed `file`, from `commit` back, the newest first. Merges that only joined other work are left out
   * (`--simplify-merges`): in a repository of many people there are thousands of them, and they took up the whole count.
   */
  async commitsOf(commit: string, file: string): Promise<Map<string, FileCommit>> {
    const out = await this.text(['log', '--format=%x01%H %P', '--parents', '--raw', '--no-abbrev', '--no-renames', '--diff-merges=separate', '--simplify-merges', '--topo-order', '-z', `--max-count=${CODE_HISTORY_LIMITS.versions}`, commit, '--', file])
    const commits = new Map<string, FileCommit>()
    /** Those whose content Git says: of a merge that has the file as all its parents have it, it says nothing. */
    const said = new Set<FileCommit>()
    let at: FileCommit | null = null
    for (const line of (out ?? '').split(/[\0\n]/)) {
      if (line.startsWith('\x01')) {
        const [hash, ...parents] = line.slice(1).split(' ').filter(Boolean)
        // a merge comes once for each parent
        at = commits.get(hash!) ?? { commit: hash!, parents, blob: null }
        commits.set(hash!, at)
      } else if (at && line.startsWith(':')) {
        const blob = line.split(' ')[3]
        said.add(at)
        if (blob && !NONE.test(blob)) at.blob = blob
      }
    }
    // the oldest first, so that a parent's content is known
    for (const merge of [...commits.values()].reverse()) {
      if (!said.has(merge)) merge.blob = merge.parents.map(parent => commits.get(parent)).find(parent => parent)?.blob ?? null
    }
    return commits
  }

  /** The files that a commit changed against its first parent; null for a first commit. */
  async changedFiles(commit: string): Promise<{ parent: string; files: ChangedFile[] } | null> {
    const parent = (await this.parentsOf(commit))[0]
    if (!parent) return null
    const parts = ((await this.text(['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', parent, commit])) ?? '').split('\0')
    const files: ChangedFile[] = []
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const [mode, , before, after] = parts[i]!.split(' ')
      if (mode === ':160000' || !before || !after) continue
      files.push({ path: parts[i + 1]!, before: NONE.test(before) ? null : before, after: NONE.test(after) ? null : after })
    }
    return { parent, files }
  }

  /** Those of `commits` that are merges, each with all its parents, also those that Git's simplified history leaves out. */
  async mergesOf(commits: Iterable<string>): Promise<Map<string, string[]>> {
    const out = await this.text(['rev-list', '--no-walk=unsorted', '--min-parents=2', '--parents', '--stdin'], lines([...commits]))
    return new Map((out ?? '').split('\n').filter(Boolean).map(line => line.split(' ')).map(([commit, ...parents]) => [commit!, parents] as const))
  }

  /** The files with these names at a commit: their contents by their names. Folders, links and submodules are left out. */
  async filesAt(commit: string, names: readonly string[]): Promise<Map<string, string>> {
    const out = await this.text(['ls-tree', '-z', commit, '--', ...names])
    return new Map((out ?? '').split('\0').flatMap(entry => {
      const [, blob, name] = /^100\d{3} blob ([0-9a-f]+)\t(.+)$/s.exec(entry) ?? []
      return blob && name ? [[name, blob] as const] : []
    }))
  }

  async parentsOf(commit: string): Promise<string[]> {
    return (await this.text(['rev-list', '--parents', '--max-count=1', commit]))?.trim().split(' ').slice(1) ?? []
  }
}

const lines = (values: readonly string[]) => `${values.join('\n')}\n`
