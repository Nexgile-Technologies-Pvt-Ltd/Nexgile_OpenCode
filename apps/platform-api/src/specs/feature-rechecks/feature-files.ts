/**
 * RUL-7: the files of a feature at two commits of a repository, and which of them have to be read to know what changed.
 * Pure.
 *
 * A feature's files are those its code links cover (as the code coverage has them) and those that hold evidence for its
 * rules, which can be anywhere. A file that moved stays the feature's, also when its link still names the old place: the
 * two lists of files say what moved (`new-code/changes.ts`), whatever their number. A file with the same content is never
 * read. Of what only a link to a folder covers, tests, settings and texts say nothing about the product
 * (`isWorthDocumenting`); a file that a link names itself, or that holds evidence, counts whatever it is.
 */
import { isWorthDocumenting } from '@nexgile/shared/codebase-index/worth-documenting'
import { isCovered } from '../../drift/uncovered.ts'
import type { TreeFile } from '../design-docs/tree-cache.ts'
import type { BranchChanges } from '../new-code/changes.ts'

type Files = ReadonlyMap<string, TreeFile>

/** A repository's files at the commit of before and now. */
export interface TwoTrees {
  before: Files
  now: Files
  moved: BranchChanges['moved']
  /** Whether a file is the repository's own code (not copied, generated, or one of the project's documents). */
  isCode: (path: string, file: TreeFile) => boolean
}

export interface FeatureCode {
  /** The files and folders its code links name. */
  targets: ReadonlySet<string>
  /** Files that hold evidence for its rules: where the lines are now, and those a push took away, where they were. */
  evidence: { now: readonly string[]; gone: readonly string[] }
  /** Files with lines of now that a person said are still right: they held evidence before the lines changed too. */
  keptIn?: readonly string[]
}

export interface PairToRead {
  /** Null: the file is gone. */
  path: string | null
  /** Null: the file is new. */
  previousPath: string | null
}

/** `unsure`: only evidence says that it is the feature's, so it may have been another one's before lines of the feature went into it. */
export interface OwnPair extends PairToRead {
  unsure?: true
}

export interface FeatureFiles {
  /** The files it has now, by path. */
  now: string[]
  /** How many it had. */
  before: number
  /** Those that have another path and the same content. */
  moved: number
  /** Those with another content, with their earlier path: what has to be read. */
  pairs: OwnPair[]
}

export function filesOfFeature(code: FeatureCode, trees: TwoTrees): FeatureFiles {
  const { before, now, moved } = trees
  const own = (files: Files, named: ReadonlySet<string>): Set<string> => {
    const out = new Set<string>()
    for (const [path, file] of files) {
      if (named.has(path) || code.targets.has(path)) {
        if (file.type === 'blob' && !file.link) out.add(path)
      } else if (isCovered(path, code.targets) && isWorthDocumenting(path) && trees.isCode(path, file)) out.add(path)
    }
    return out
  }
  const mine = own(now, new Set(code.evidence.now))
  const had = own(before, new Set(code.evidence.gone))
  const wentTo = new Map([...moved].map(([to, from]) => [from, to]))
  for (const path of had) {
    const to = wentTo.get(path)
    if (to !== undefined && now.has(to)) mine.add(to)
  }
  const known = new Set(had)
  const kept = new Set(code.keptIn)
  const pairs: OwnPair[] = []
  let same = 0
  for (const path of [...mine].sort()) {
    const from = moved.get(path) ?? (before.has(path) ? path : null)
    const unsure = from !== null && !known.has(from) && !kept.has(path) && !isCovered(path, code.targets)
    if (from !== null) had.add(from)
    const old = from === null ? undefined : before.get(from)
    // a blob that is not known (a list made from a comparison) has to be read
    if (old && old.sha !== '' && old.sha === now.get(path)!.sha) {
      if (from !== path) same++
    } else pairs.push({ path, previousPath: old ? from : null, ...(unsure && old ? { unsure: true } : {}) })
  }
  for (const path of [...had].sort()) if (!wentTo.has(path) && !now.has(path)) pairs.push({ path: null, previousPath: path })
  return { now: [...mine].sort(), before: had.size, moved: same, pairs }
}

const extensionOf = (path: string) => /\.[^./]*$/.exec(path)?.[0] ?? ''
const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

/** Other files that came, went or changed: where lines of a feature may have gone, those most like its own first. */
export function otherPairs(of: readonly PairToRead[], trees: TwoTrees, max: number): PairToRead[] {
  const { before, now, moved } = trees
  const pathOf = (p: PairToRead) => p.path ?? p.previousPath!
  const known = new Set(of.map(pathOf))
  const out: PairToRead[] = []
  for (const [path, file] of now) {
    if (known.has(path) || !isWorthDocumenting(path) || !trees.isCode(path, file)) continue
    const from = moved.get(path) ?? (before.has(path) ? path : null)
    const old = from === null ? undefined : before.get(from)
    if (!old || old.sha === '' || old.sha !== file.sha) out.push({ path, previousPath: old ? from : null })
  }
  const from = new Set(moved.values())
  for (const [path, file] of before) if (!now.has(path) && !from.has(path) && !known.has(path) && isWorthDocumenting(path) && trees.isCode(path, file)) out.push({ path: null, previousPath: path })
  return mostAlike(of, out, max)
}

/** At most `max` of these files, those with the ending and the folder of a file of `of` first. */
export function mostAlike<P extends PairToRead>(of: readonly PairToRead[], others: readonly P[], max: number): P[] {
  const pathOf = (p: PairToRead) => p.path ?? p.previousPath!
  const extensions = new Set(of.map((p) => extensionOf(pathOf(p))))
  const folders = new Set(of.map((p) => folderOf(pathOf(p))))
  const unlike = (path: string) => (extensions.has(extensionOf(path)) ? 0 : 2) + (folders.has(folderOf(path)) ? 0 : 1)
  return [...others].sort((a, b) => unlike(pathOf(a)) - unlike(pathOf(b)) || (pathOf(a) < pathOf(b) ? -1 : 1)).slice(0, max)
}
