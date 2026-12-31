/**
 * What the branches of a project have of each other (BLD-9, docs/agents/bring-into.md). Pure: it knows numbers of versions alone, no file.
 *
 * A branch has its own versions, and what came in from others: with the version from which it was made, and with each one that somebody brought
 * into it. So everything that a version has is a number for each branch, `up to this version of that branch`. Somebody may have brought a
 * change back: then the branch does not have it any more, and neither does one that took it over after that. But a branch that took it before
 * still has it, until it meets the version that brought it back.
 *
 * To bring one branch into another is to join two changes, and for that Studio has to know what both had before (`basesOf`). Too old a version
 * asks people about things that both have already, and a wrong one loses a change or brings an old one again without a word. The test makes
 * thousands of histories by chance and looks at each single change.
 */

/** A version of a branch. */
export interface Point {
  branch: string
  version: number
}

/** `from` up to `s` came into `to` with its version `t`: a branch was made (`made`), or one was brought into another. */
export interface Edge {
  from: string
  s: number
  to: string
  t: number
  /** The version of `to` that brought it back. Null: it is still there. */
  undone: number | null
  made: boolean
}

/** For each branch the last of its versions that is there. */
export type Has = ReadonlyMap<string, number>

const NOTHING: Has = new Map()
const NONE: ReadonlySet<Edge> = new Set()
const upTo = (has: Has, branch: string): number => has.get(branch) ?? 0

/** Versions of a branch, from after one up to another. */
export interface Part {
  branch: string
  after: number
  upTo: number
}
/** What goes besides, the last one first, and what belongs into the files and is not in them, because news took it away that somebody brought back. */
export interface Rest {
  parts: Part[]
  back: Part[]
}
const without = (parts: readonly Part[], { after, upTo }: Part): Part[] =>
  parts.flatMap((part) => [{ ...part, upTo: Math.min(part.upTo, after) }, { ...part, after: Math.max(part.after, upTo) }].filter((one) => one.after < one.upTo))

/** Which changes the files have while versions are taken out of them. */
class Files {
  private readonly there: Map<string, Part[]>

  constructor(has: Has) {
    this.there = new Map([...has].map(([branch, version]) => [branch, [{ branch, after: 0, upTo: version }]]))
  }

  change(out: readonly Part[], back: readonly Part[]): void {
    for (const part of [...out, ...back]) this.there.set(part.branch, without(this.there.get(part.branch) ?? [], part))
    for (const part of back) this.there.get(part.branch)!.push(part)
  }

  rest(known: Has): Rest {
    const parts = [...this.there].flatMap(([branch, all]) => without(all, { branch, after: 0, upTo: upTo(known, branch) }))
    const back = [...known].flatMap(([branch, version]) => (this.there.get(branch) ?? []).reduce<Part[]>(without, [{ branch, after: 0, upTo: version }]))
    return { parts: parts.toSorted((a, b) => b.upTo - a.upTo), back: back.toSorted((a, b) => a.upTo - b.upTo) }
  }
}

export class BranchHistory {
  private readonly into: ReadonlyMap<string, readonly Edge[]>
  /** So that each one comes after everything that led to it, whatever the clocks of two machines said. */
  readonly edges: readonly Edge[]

  constructor(edges: readonly Edge[]) {
    this.into = new Map([...Map.groupBy(edges, ({ to }) => to)].map(([to, all]) => [to, all.toSorted((a, b) => a.t - b.t)]))
    const inOrder: Edge[] = []
    const taken = new Map<string, number>()
    const reach = (branch: string, version: number): void => {
      const all = this.into.get(branch) ?? []
      for (let at; (at = taken.get(branch) ?? 0) < all.length && all[at]!.t <= version; ) {
        const edge = all[at]!
        taken.set(branch, at + 1)
        reach(edge.from, edge.s)
        inOrder.push(edge)
      }
    }
    for (const { to } of edges) reach(to, Infinity)
    this.edges = inOrder
  }

  /** From the last edge to the first: whatever could lead further into a branch was looked at before. */
  private walk(starts: readonly Point[], isUndone: (edge: Edge & { undone: number }, has: Has) => boolean, without: ReadonlySet<Edge> = NONE): Map<string, number> {
    const has = new Map<string, number>()
    const reach = ({ branch, version }: Point): void => { if (upTo(has, branch) < version) has.set(branch, version) }
    starts.forEach(reach)
    for (let at = this.edges.length - 1; at >= 0; at--) {
      const edge = this.edges[at]!
      if (!without.has(edge) && upTo(has, edge.to) >= edge.t && !(edge.undone !== null && isUndone(edge as Edge & { undone: number }, has))) reach({ branch: edge.from, version: edge.s })
    }
    return has
  }

  /** What a version has. With `seen`, as somebody sees it who knows of everything in there: a change that was brought back there is not in it. */
  has(of: Point, seen?: Has): Has {
    return this.walk([of], ({ to, undone }, has) => upTo(seen ?? has, to) >= undone)
  }

  /** What there is when two versions come together. Something that was brought back is away, and so is what was known through it alone. */
  together(a: Point, b: Point): Has {
    return this.walk([a, b], ({ to, undone }, has) => upTo(has, to) >= undone)
  }

  /** The newest versions that both have, none of which has another of them. More than one: each was brought into the other, crosswise. Those that `there` does not know any more are left out. */
  basesOf(a: Point, b: Point, seen: Has, there: (branch: string) => boolean = () => true): Point[] {
    const [one, other] = [this.has(a, seen), this.has(b, seen)]
    const all = [...one].flatMap(([branch, version]): Point[] => {
      const both = Math.min(version, upTo(other, branch))
      return both > 0 && there(branch) ? [{ branch, version: both }] : []
    })
    return all.filter((point) => !all.some((next) => next !== point && upTo(this.has(next, seen), point.branch) >= point.version))
  }

  /**
   * What came in with a version of a branch and was not there before, from after the first number up to the second, for each branch. With the changes of `from` that can be
   * something that was brought back before, when `from` says that this was brought back itself.
   */
  brought({ to, t }: Edge): Part[] {
    return this.more(this.has({ branch: to, version: t }), t > 1 ? this.has({ branch: to, version: t - 1 }) : NOTHING).filter(({ branch }) => branch !== to)
  }

  /** What `has` has and `was` does not. */
  more(has: Has, was: Has): Part[] {
    return [...has].flatMap(([branch, version]) => (version > upTo(was, branch) ? [{ branch, after: upTo(was, branch), upTo: version }] : []))
  }

  /**
   * How the files of this version become those that `seen` knows: without what somebody brought back since. First the `edges` go as a whole, the last one first: before
   * each of them there is a version without it, also in the places about which a person decided. Then the rest.
   */
  toTakeOut(of: Point, seen: Has): { edges: Edge[] } & Rest {
    const known = this.has(of, seen)
    const gone = new Set<Edge>()
    let own: Has = this.has(of)
    const files = new Files(own)
    for (const edge of this.edges.toReversed()) {
      const { to, t, undone } = edge
      if (undone === null || upTo(seen, to) < undone || upTo(own, to) < t || upTo(own, to) >= undone) continue
      const came = this.brought(edge)
      // some of it came in another way too
      if (came.length === 0 || came.some(({ branch, after }) => upTo(known, branch) > after)) continue
      files.change(came, this.lost(edge))
      own = this.walk([of], ({ to: branch, undone: until }, has) => upTo(has, branch) >= until, gone.add(edge))
    }
    return { edges: [...gone], ...files.rest(known) }
  }

  /** What is left to do in the files of the newest version, `now`, after this was taken out of them. */
  afterUndo(edge: Edge, now: Point): Rest {
    const files = new Files(this.has(now))
    files.change(this.brought(edge), this.lost(edge))
    return files.rest(this.walk([now], ({ to, undone }, has) => upTo(has, to) >= undone, new Set([edge])))
  }

  /** What went away with a version, because it had the news that somebody brought it back. */
  private lost({ to, t }: Edge): Part[] {
    return t > 1 ? this.more(this.has({ branch: to, version: t - 1 }), this.has({ branch: to, version: t })) : []
  }

  /** The versions of this branch, the last one first, that brought in some of what came in with this one. They are brought back first: otherwise that would stay. */
  laterWith(edge: Edge): Edge[] {
    const now = this.brought(edge)
    return (this.into.get(edge.to) ?? []).filter((one) => {
      if (one === edge || one.made || one.undone !== null || one.t < edge.t) return false
      const has = this.has({ branch: one.from, version: one.s })
      return now.some(({ branch, after }) => upTo(has, branch) > after)
    }).toReversed()
  }

  /** A version that only brought others together or brought something back, or began a branch, is no change of its own. */
  isJoint({ branch, version }: Point): boolean {
    return (this.into.get(branch) ?? []).some(({ t, undone }) => t === version || undone === version)
  }
}
