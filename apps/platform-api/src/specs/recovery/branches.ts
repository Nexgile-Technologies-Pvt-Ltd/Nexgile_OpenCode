/**
 * WHL-1: the work of a run is cut along its approved tree (docs/specs/recovery-runs.md, "Branches"). Pure.
 *
 * A branch is one family of features: a large feature with everything below it. A family with more pages or files than one
 * helper writes well is divided where the tree divides it, and small families go together. Each file is written down by one
 * branch; another one may read it. A branch knows its neighbours in the tree, so that a page links to another one in place
 * of describing it again.
 */
import { PAGES_OF_A_BRANCH } from '@nexgile/spec-model/product-tree'

export interface FeatureToCut {
  id: string
  parentId: string | null
  code: string
  name: string
  files: number
  /** Its page is there already, or nobody approved it (yet): no branch of now writes it, and the others may link to it. */
  isWritten: boolean
}

export interface Branch {
  /** What it is called: the names of its largest features. */
  name: string
  /** The features it writes, each behind the one above it. */
  features: string[]
  files: number
  /** Features beside, above and below its own, for links: the nearest first. */
  neighbours: string[]
}

export interface CutLimits {
  /** Pages of one branch. */
  pages: number
  /** Files that one branch writes down. */
  files: number
  neighbours: number
  nameChars: number
}
export const CUT_LIMITS: CutLimits = { pages: PAGES_OF_A_BRANCH, files: 100, neighbours: 40, nameChars: 200 }

interface Piece {
  features: FeatureToCut[]
  files: number
}
const pieceOf = (features: FeatureToCut[]): Piece => ({ features, files: features.reduce((n, f) => n + f.files, 0) })
const joined = (a: Piece, b: Piece): Piece => ({ features: [...a.features, ...b.features], files: a.files + b.files })

/** The branches of a tree, in its order. `features`: each behind the one above it. */
export function branchesOf(features: readonly FeatureToCut[], limits: CutLimits = CUT_LIMITS): Branch[] {
  const below = Map.groupBy(features, (f) => f.parentId)
  const fits = (p: Piece): boolean => p.features.length <= limits.pages && p.files <= limits.files
  /** One small thing beside another one: neither would fill a branch by itself. */
  const isSmall = (p: Piece): boolean => p.features.length * 2 <= limits.pages && p.files * 2 <= limits.files

  const familyOf = (f: FeatureToCut): FeatureToCut[] => [...(f.isWritten ? [] : [f]), ...(below.get(f.id) ?? []).flatMap(familyOf)]
  /** Pieces next to each other go together while they fit. */
  const packed = (pieces: readonly Piece[], may: (a: Piece, b: Piece) => boolean): Piece[] => {
    const out: Piece[] = []
    for (const p of pieces) {
      if (p.features.length === 0) continue
      const last = out.at(-1)
      const both = last && joined(last, p)
      if (both && fits(both) && may(last, p)) out[out.length - 1] = both
      else out.push(p)
    }
    return out
  }
  const piecesOf = (f: FeatureToCut): Piece[] => {
    const family = pieceOf(familyOf(f))
    if (family.features.length === 0) return []
    if (fits(family)) return [family]
    // the page of the family itself goes with the first of its children, which it links to
    return packed([pieceOf(f.isWritten ? [] : [f]), ...(below.get(f.id) ?? []).flatMap(piecesOf)], () => true)
  }
  const pieces = packed((below.get(null) ?? []).flatMap(piecesOf), (a, b) => isSmall(a) && isSmall(b))

  const byId = new Map(features.map((f) => [f.id, f]))
  return pieces.map(({ features: own, files }) => ({ name: familyName(own, limits.nameChars), features: own.map((f) => f.id), files, neighbours: neighboursOf(own, features, byId, below, limits.neighbours) }))
}

/** What features are called together: those that stand under none of the others. */
export function familyName(own: readonly Pick<FeatureToCut, 'id' | 'name' | 'parentId'>[], max = CUT_LIMITS.nameChars): string {
  const ids = new Set(own.map((f) => f.id))
  const tops = own.filter((f) => f.parentId === null || !ids.has(f.parentId))
  let name = tops[0]!.name
  for (const [i, f] of tops.entries()) {
    if (i === 0) continue
    const next = `${name}, ${f.name}`
    if (i > 2 || next.length > max - 10) return `${name} +${tops.length - i}`
    name = next
  }
  return name.length <= max ? name : `${name.slice(0, max - 1)}…`
}

/** Above, below and beside a branch's features first, then the large features of the product. */
function neighboursOf(own: readonly FeatureToCut[], features: readonly FeatureToCut[], byId: ReadonlyMap<string, FeatureToCut>, below: ReadonlyMap<string | null, FeatureToCut[]>, max: number): string[] {
  const mine = new Set(own.map((f) => f.id))
  const out = new Set<string>()
  const add = (f: FeatureToCut | undefined): void => {
    if (f && !mine.has(f.id) && out.size < max) out.add(f.id)
  }
  for (const f of own) add(f.parentId === null ? undefined : byId.get(f.parentId))
  for (const f of own) for (const child of below.get(f.id) ?? []) add(child)
  for (const f of own) if (f.parentId !== null) for (const beside of below.get(f.parentId) ?? []) add(beside)
  for (const f of features) if (f.parentId === null) add(f)
  return [...out]
}
