/**
 * RPO-8: which files came to a branch between two commits, and which of those only moved. Pure.
 *
 * A Git host's comparison answers both for a normal push. It is cut for a large one (300 files on GitHub, 3,000 on
 * GitLab.com), and after a forced push it starts at the commit both histories share, so it would call files new that the
 * branch had all along. Then the two lists of files are compared (`changesOfTrees`):
 *
 * 1. a path only the newer list has came; a path only the older one has went;
 * 2. one that came with the content of one that went is moved (the same blob, the same name first);
 * 3. what those moves say of folders holds for the files that were also edited on the way: when `lib/pay/a.ts` is now
 *    `src/pay/a.ts`, a new `src/pay/b.ts` for a missing `lib/pay/b.ts` is moved too.
 */
import type { CommitComparison } from '../../modules/git/github/client.ts'
import type { TreeFile } from '../design-docs/tree-cache.ts'

export interface BranchChanges {
  /** The files that came, moved ones not among them. */
  added: string[]
  /** The files that moved: the new path, and the path it had. */
  moved: Map<string, string>
}

type FileList = ReadonlyMap<string, Pick<TreeFile, 'sha'>>

/** What a host's comparison says; null when it was cut, or does not start at the older commit. */
export function changesOfComparison(c: Pick<CommitComparison, 'status' | 'files' | 'truncated'>): BranchChanges | null {
  if (c.truncated || c.status === 'diverged') return null
  const added: string[] = []
  const moved = new Map<string, string>()
  for (const f of c.files) {
    if (f.status === 'added' || f.status === 'copied') added.push(f.path)
    else if (f.status === 'renamed' && f.previousPath) moved.set(f.path, f.previousPath)
  }
  return { added, moved }
}

/** The renames a comparison names, also one that was cut: what it lists is right, it only may not list all. */
export function renamesOf(c: Pick<CommitComparison, 'files'> | null): Map<string, string> {
  return new Map((c?.files ?? []).flatMap((f) => (f.status === 'renamed' && f.previousPath ? [[f.path, f.previousPath] as const] : [])))
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const join = (folder: string, rest: string): string => (folder === '' ? rest : `${folder}/${rest}`)

/** The folders two paths of one file differ in: what is left of each without the end they share. */
function foldersOfMove(to: string, from: string): { to: string; from: string } | null {
  const a = to.split('/')
  const b = from.split('/')
  let same = 0
  while (same < a.length && same < b.length && a[a.length - 1 - same] === b[b.length - 1 - same]) same++
  return same === 0 ? null : { to: a.slice(0, a.length - same).join('/'), from: b.slice(0, b.length - same).join('/') }
}

/** Every folder above `path`, the nearest first, and the root (''). */
function* foldersAbove(path: string): Generator<string> {
  for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) yield path.slice(0, i)
  yield ''
}

/** The changes between two lists of files; `renames` are the ones a host named (see the file comment). */
export function changesOfTrees(before: FileList, after: FileList, renames: ReadonlyMap<string, string> = new Map()): BranchChanges {
  const came = [...after.keys()].filter((p) => !before.has(p)).sort()
  const gone = new Set([...before.keys()].filter((p) => !after.has(p)))
  const moved = new Map<string, string>()
  const move = (to: string, from: string) => {
    moved.set(to, from)
    gone.delete(from)
  }
  for (const to of came) {
    const from = renames.get(to)
    if (from !== undefined && gone.has(from)) move(to, from)
  }
  // the same content under another path; a file that kept its name goes first, so that ten equal files pair up right
  const byBlob = new Map<string, string[]>()
  for (const p of [...gone].sort()) {
    const sha = before.get(p)!.sha
    if (!sha) continue
    const list = byBlob.get(sha)
    if (list) list.push(p)
    else byBlob.set(sha, [p])
  }
  for (const sameName of [true, false]) {
    for (const to of came) {
      if (moved.has(to)) continue
      const from = byBlob.get(after.get(to)!.sha)?.find((p) => gone.has(p) && (!sameName || nameOf(p) === nameOf(to)))
      if (from !== undefined) move(to, from)
    }
  }
  const folders = new Map<string, Set<string>>()
  for (const [to, from] of moved) {
    const pair = foldersOfMove(to, from)
    if (!pair) continue
    const known = folders.get(pair.to)
    if (known) known.add(pair.from)
    else folders.set(pair.to, new Set([pair.from]))
  }
  for (const to of came) {
    if (moved.has(to)) continue
    search: for (const folder of foldersAbove(to)) {
      const rest = folder === '' ? to : to.slice(folder.length + 1)
      for (const old of folders.get(folder) ?? []) {
        const from = join(old, rest)
        if (!gone.has(from)) continue
        move(to, from)
        break search
      }
    }
  }
  return { added: came.filter((p) => !moved.has(p)), moved }
}
