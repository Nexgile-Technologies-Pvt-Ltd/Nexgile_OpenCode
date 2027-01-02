/**
 * PRQ-10 (#2324): takes an existing large branch apart into commits that stand on each other. Git says which files the branch changed, and Git checks at the end
 * that the last commit holds the very tree of the branch. Everything is put together in an index of its own: no checkout is touched, and the branch stays as it is.
 */
import { readFileSync, rmSync, statSync, writeFileSync } from '@nexgile/shared/utils/guarded-fs'
import { join } from 'path'
import { divideBranch, partFileName, type BranchChange, type BranchFile, type BranchPart } from '@nexgile/shared/threads/stack-parts'
import type { StackSize } from '@nexgile/shared/threads/stacks'
import type { Env, StackGit } from './stack-git'
import { gitReason } from '../services/coding-repos/worktree'
import { git, gitText, gitToFile } from './worktrees'

/** A branch with more files than that is no change that people read in a few steps. */
const FILES_MAX = 5_000
/** Above this the changes inside files are not listed, and files stay whole. */
const PATCH_MAX = 64 * 1024 * 1024
const READ_MS = 120_000
const ENGLISH = { LC_ALL: 'C' }

/** The same settings each time: the numbers of the changes have to mean the same when the parts are made. */
const DIFF = ['-c', 'diff.algorithm=histogram', '-c', 'diff.renameLimit=3000', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', '--submodule=short', '-M']

interface Entry { oldMode: string; mode: string; oldBlob: string; blob: string }

export interface LargeBranch {
  branch: string
  /** The branch that it goes into. */
  base: string
  commit: string
  /** Where it left its base. */
  from: string
  tree: string
  files: BranchFile[]
  size: StackSize
  /** Who wrote its commits, most of them first: `Name <address>`. */
  authors: string[]
  /** A commit of the first of them: the parts are their work. */
  mostBy?: string
}

const key = ({ oldBlob, blob }: Entry): string => `${oldBlob}..${blob}`
const isText = (mode: string): boolean => mode === '100644' || mode === '100755'
const sum = (files: readonly BranchFile[]): StackSize => ({ added: files.reduce((n, file) => n + file.added, 0), removed: files.reduce((n, file) => n + file.removed, 0) })

/** The lines of a file, each with its end: nothing is read as letters, so that every byte stays. */
function linesOf(bytes: Buffer): Buffer[] {
  const out: Buffer[] = []
  for (let at = 0; at < bytes.length;) {
    const end = bytes.indexOf(10, at)
    const next = end < 0 ? bytes.length : end + 1
    out.push(bytes.subarray(at, next))
    at = next
  }
  return out
}

/** `before` with some of the changes that lead to `after`. */
export function withChanges(before: Buffer, after: Buffer, changes: readonly BranchChange[]): Buffer {
  const [old, now] = [linesOf(before), linesOf(after)]
  const out: Buffer[] = []
  let at = 0
  for (const one of [...changes].sort((a, b) => a.oldStart - b.oldStart || a.newStart - b.newStart)) {
    // where nothing goes away, the line is the one before the change
    const start = one.oldLines === 0 ? one.oldStart : one.oldStart - 1
    out.push(...old.slice(at, start), ...(one.newLines === 0 ? [] : now.slice(one.newStart - 1, one.newStart - 1 + one.newLines)))
    at = start + one.oldLines
  }
  return Buffer.concat([...out, ...old.slice(at)])
}

export class BranchApart {
  constructor(private readonly git: StackGit, private readonly scratch: string) {}

  /** What `commit` changed since it left `into`. Throws, in words, when there is nothing that could be taken apart. */
  async read(dir: string, input: { branch: string; commit: string; base: string; into: string }): Promise<LargeBranch> {
    const { branch, commit, base, into } = input
    const from = await this.git.mergeBase(dir, into, commit)
    if (!from) throw new Error(`\`${branch}\` has nothing in common with \`${base}\`: it cannot go into it as it is.`)
    const entries = await this.entries(dir, from, commit)
    if (entries.size === 0) throw new Error(`\`${branch}\` changes nothing that \`${base}\` does not have already.`)
    if (entries.size > FILES_MAX) throw new Error(`\`${branch}\` changes ${entries.size} files. A branch with more than ${FILES_MAX} is not taken apart here: divide it by hand first.`)
    const numbers = await this.numbers(dir, from, commit)
    const changes = await this.changes(dir, from, commit)
    const files = [...entries].map(([path, { entry, from: before }]): BranchFile => {
      const count = numbers.get(path)
      const own = !before && count && entry.oldMode === entry.mode && isText(entry.mode) ? changes.get(key(entry)) : undefined
      return { path, ...(before ? { from: before } : {}), added: count?.added ?? 0, removed: count?.removed ?? 0, ...(own?.length ? { changes: own } : {}) }
    })
    const own = (await gitText(dir, ['log', '--no-merges', '--format=%H %an <%ae>', `${from}..${commit}`], { timeoutMs: READ_MS })).split('\n').filter(Boolean)
    const byAuthor = Map.groupBy(own, line => line.slice(line.indexOf(' ') + 1))
    const authors = [...byAuthor].sort(([, a], [, b]) => b.length - a.length)
    const mostBy = authors[0]?.[1][0]?.split(' ')[0]
    return { branch, base, commit, from, tree: await this.git.treeOf(dir, commit), files, size: sum(files), authors: authors.map(([name]) => name).slice(0, 20), ...(mostBy ? { mostBy } : {}) }
  }

  /** What the changes of some files are, for whoever proposes the parts. */
  async show(dir: string, large: LargeBranch, paths: readonly string[], room: number): Promise<string> {
    const out: string[] = []
    let left = room
    for (const path of paths) {
      const file = large.files.find(one => one.path === path || one.from === path)
      if (!file) throw new Error(`The branch does not change \`${path}\`.`)
      const said = await git(dir, [...DIFF, '-U0', large.from, large.commit, '--', ...(file.from ? [`:(literal)${file.from}`] : []), `:(literal)${file.path}`], { timeoutMs: READ_MS, env: ENGLISH })
      if (!said.ok) throw new Error(gitReason(said.stderr) || 'git diff failed')
      let number = 0
      const text = said.stdout.slice(said.stdout.search(/^@@ /m) >>> 0).split('\n').map(line => (line.startsWith('@@ ') ? `change ${number += 1}: ${line}` : line)).join('\n').trim()
      const shown = text ? text.slice(0, left) : '(no lines to show: it has other content than text, another name or other rights)'
      left -= shown.length
      out.push(`${path}${file.changes ? '' : ' (stays whole)'}\n${shown}${shown.length < text.length ? '\n… more than fits here: ask for fewer files' : ''}`)
      if (left <= 0) break
    }
    return out.join('\n\n')
  }

  /**
   * Makes the commits of the parts, each on the one before it; with a `name` they are kept under it. Throws, in words, when a part would be empty, and when the last one were
   * not the very tree of the branch.
   */
  async make(dir: string, large: LargeBranch, parts: ReadonlyArray<{ key: string; files?: readonly string[]; message: string }>, env: Env, name?: string): Promise<Array<BranchPart & { commit: string; names: string[] }>> {
    const divided = divideBranch(large.files, parts)
    const entries = await this.entries(dir, large.from, large.commit)
    const taken = new Map<BranchFile, Set<number>>()
    const out: Array<BranchPart & { commit: string; names: string[] }> = []
    await this.git.withIndex(async index => {
      await gitText(dir, ['read-tree', large.from], { env: index, timeoutMs: READ_MS })
      let [parent, before] = [large.from, await this.git.treeOf(dir, large.from)]
      for (const [at, part] of divided.entries()) {
        const gone: string[] = []
        const there: string[] = []
        for (const { file, changes } of part.files) {
          const { entry } = entries.get(file.path)!
          let { blob } = entry
          if (changes) {
            const own = taken.get(file) ?? new Set<number>()
            for (const n of changes) own.add(n)
            taken.set(file, own)
            if (own.size < file.changes!.length) blob = await this.partOfFile(dir, entry, [...own].map(n => file.changes![n - 1]!))
          }
          const nothing = '0'.repeat(blob.length)
          if (file.from) gone.push(`0 ${nothing}\t${file.from}\0`)
          if (entry.mode === '000000') gone.push(`0 ${nothing}\t${file.path}\0`)
          else there.push(`${entry.mode} ${blob}\t${file.path}\0`)
        }
        // what goes away first: a folder may come in the place of a file
        await this.intoIndex(dir, index, [...gone, ...there])
        const tree = await gitText(dir, ['write-tree'], { env: index, timeoutMs: READ_MS })
        if (tree === before) throw new Error(`The part "${part.key}" changes nothing.`)
        before = tree
        parent = await this.git.commit(dir, { tree, parents: [parent], message: parts[at]!.message, env, like: [large.commit], ...(large.mostBy ? { author: large.mostBy } : {}) })
        out.push({ ...part, commit: parent, names: part.files.map(partFileName) })
      }
      if (before !== large.tree) throw new Error(`The parts together are not what \`${large.branch}\` is, so nothing was made.`)
    })
    if (name) for (const one of out) await this.git.keep(dir, `${name}/${one.commit.slice(0, 12)}`, one.commit)
    return out
  }

  private async intoIndex(dir: string, index: Env, lines: readonly string[]): Promise<void> {
    const run = await git(dir, ['update-index', '-z', '--add', '--replace', '--index-info'], { env: index, input: lines.join(''), timeoutMs: READ_MS })
    if (!run.ok) throw new Error(gitReason(run.stderr) || 'git update-index failed')
  }

  /** A file with some of its changes, as an object of the repository. */
  private async partOfFile(dir: string, entry: Entry, changes: readonly BranchChange[]): Promise<string> {
    const [before, after] = [await this.bytes(dir, entry.oldBlob), await this.bytes(dir, entry.blob)]
    return this.inFile(async file => {
      writeFileSync(file, withChanges(before, after, changes), { mode: 0o600 })
      return gitText(dir, ['hash-object', '-w', '--no-filters', '--', file])
    })
  }

  private bytes(dir: string, blob: string): Promise<Buffer> {
    return this.inFile(async file => {
      const run = await gitToFile(dir, ['cat-file', 'blob', blob], file, { timeoutMs: READ_MS })
      if (!run.ok) throw new Error(gitReason(run.stderr) || 'git cat-file failed')
      return readFileSync(file)
    })
  }

  private async inFile<T>(work: (file: string) => Promise<T>): Promise<T> {
    return this.git.withIndex(async ({ GIT_INDEX_FILE = '' }) => {
      const file = join(this.scratch, `${GIT_INDEX_FILE.split(/[\\/]/).pop()}.part`)
      try {
        return await work(file)
      } finally {
        rmSync(file, { force: true })
      }
    })
  }

  /** Every file that is another one than before, by its name now. */
  private async entries(dir: string, from: string, to: string): Promise<Map<string, { entry: Entry; from?: string }>> {
    const said = await git(dir, [...DIFF, '--raw', '-z', '--no-abbrev', from, to], { timeoutMs: READ_MS })
    if (!said.ok) throw new Error(gitReason(said.stderr) || 'git diff failed')
    const out = new Map<string, { entry: Entry; from?: string }>()
    const pieces = said.stdout.split('\0')
    for (let i = 0; i < pieces.length - 1;) {
      const [oldMode = '', mode = '', oldBlob = '', blob = '', status = ''] = pieces[i]!.slice(1).split(' ')
      const isRenamed = status.startsWith('R') || status.startsWith('C')
      const [first = '', second = ''] = [pieces[i + 1], pieces[i + 2]]
      out.set(isRenamed ? second : first, { entry: { oldMode, mode, oldBlob, blob }, ...(status.startsWith('R') ? { from: first } : {}) })
      i += isRenamed ? 3 : 2
    }
    return out
  }

  /** Lines of each text file. */
  private async numbers(dir: string, from: string, to: string): Promise<Map<string, StackSize>> {
    const said = await git(dir, [...DIFF, '--numstat', '-z', from, to], { timeoutMs: READ_MS })
    if (!said.ok) throw new Error(gitReason(said.stderr) || 'git diff failed')
    const out = new Map<string, StackSize>()
    const pieces = said.stdout.split('\0')
    for (let i = 0; i < pieces.length - 1;) {
      const [added = '', removed = '', ...name] = pieces[i]!.split('\t')
      const path = name.join('\t')
      if (added !== '-') out.set(path || pieces[i + 2]!, { added: Number(added), removed: Number(removed) })
      i += path ? 1 : 3
    }
    return out
  }

  /** The changes inside the files that are still there under their name, by what the file was and is. */
  private changes(dir: string, from: string, to: string): Promise<Map<string, BranchChange[]>> {
    return this.inFile(async file => {
      const out = new Map<string, BranchChange[]>()
      const run = await gitToFile(dir, [...DIFF, '-U0', '--full-index', '--diff-filter=M', from, to], file, { timeoutMs: READ_MS })
      if (!run.ok) throw new Error(gitReason(run.stderr) || 'git diff failed')
      if (statSync(file).size > PATCH_MAX) return out
      let list: BranchChange[] = []
      for (const line of linesOf(readFileSync(file))) {
        // lines of files begin with a sign of their own, so these are Git's
        if (line[0] !== 64 && line[0] !== 105) continue
        const text = line.subarray(0, 200).toString('latin1')
        const blobs = /^index ([0-9a-f]{40,64})\.\.([0-9a-f]{40,64})/.exec(text)
        if (blobs) out.set(`${blobs[1]}..${blobs[2]}`, list = [])
        const at = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text)
        if (at) list.push({ oldStart: Number(at[1]), oldLines: Number(at[2] ?? 1), newStart: Number(at[3]), newLines: Number(at[4] ?? 1) })
      }
      return out
    })
  }
}
