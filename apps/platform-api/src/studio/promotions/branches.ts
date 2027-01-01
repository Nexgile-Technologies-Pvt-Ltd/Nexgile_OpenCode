/**
 * The branches of one project with all that ever went from one to another (BLD-9): what joining two of them needs, whose words come, and how far they are apart.
 */
import type { OrgTx } from '@nexgile/db'
import { beginBranches } from '../branches/store.ts'
import { writersIn } from '../releases/service.ts'
import { BranchHistory, type Has, type Point } from './history.ts'
import { allBranches, countVersionsIn, readEdges, setCounts, type BranchPlace, type KnownEdge, type Range } from './store.ts'
import { Trees, versionsIn } from './trees.ts'

/** Everything about the branches of a project that joining two of them needs. */
export class Branches {
  private constructor(readonly tx: OrgTx, readonly mainId: string, readonly places: ReadonlyMap<string, BranchPlace>, readonly edges: readonly KnownEdge[], readonly history: BranchHistory) {}

  static async of(tx: OrgTx, mainId: string): Promise<Branches> {
    const [places, edges] = [await allBranches(tx, mainId), await readEdges(tx, mainId)]
    return new Branches(tx, mainId, new Map(places.map((place) => [place.id, place])), edges, new BranchHistory(edges))
  }
  there = (branch: string): boolean => this.places.has(branch)
  trees(): Trees {
    return new Trees(versionsIn(this.tx), this.history, this.there)
  }

  /** Whose words come with what `source` has and `target` does not. Null: somebody nobody knows any more. */
  async writers(target: Point, source: Point): Promise<Array<string | null>> {
    const seen = this.history.together(target, source)
    const writers = new Set<string | null>()
    for (const { branch, after, upTo } of this.history.more(this.history.has(source, seen), this.history.has(target, seen))) {
      if (!this.there(branch)) continue
      // who wrote what came in from a branch that is gone for good stands only here
      const joint = new Map(this.edges.flatMap(({ to, t, from, deciders }) => (to === branch && this.there(from) ? [[t, deciders] as const] : [])))
      for (const writer of await writersIn(this.tx, branch, { after, upTo }, joint)) writers.add(writer)
    }
    return [...writers]
  }

  private ranges(key: string, has: Has, was: Has): Range[] {
    return this.history.more(has, was).map((range) => ({ for: key, ...range }))
  }
  /** How many versions each of two has that the other one does not have. */
  async apart(pairs: ReadonlyArray<{ key: string; a: Point; b: Point }>): Promise<Map<string, { a: number; b: number }>> {
    const ranges = pairs.flatMap(({ key, a, b }) => {
      const seen = this.history.together(a, b)
      const [one, other] = [this.history.has(a, seen), this.history.has(b, seen)]
      return [...this.ranges(`a ${key}`, one, other), ...this.ranges(`b ${key}`, other, one)]
    })
    const joint = this.edges.filter(({ deciders }) => deciders.length === 0).map(({ to, t }) => ({ branch: to, version: t }))
    const counts = await countVersionsIn(this.tx, ranges, joint)
    return new Map(pairs.map(({ key }) => [key, { a: counts.get(`a ${key}`) ?? 0, b: counts.get(`b ${key}`) ?? 0 }]))
  }
}

/** Counts anew how far branches are from the main one, after something came into one of them or left it. Into the main one: all of them. */
export async function countAgain(tx: OrgTx, mainId: string, changed: string): Promise<void> {
  await beginBranches(tx, mainId)
  const all = await Branches.of(tx, mainId)
  const main = all.places.get(mainId)!
  const others = [...all.places.values()].filter(({ id, isMain }) => !isMain && (changed === mainId || id === changed))
  const counts = await all.apart(others.map(({ id, version }) => ({ key: id, a: { branch: id, version }, b: { branch: mainId, version: main.version } })))
  await setCounts(tx, others.map(({ id, version }) => ({ id, own: version, main: main.version, ahead: counts.get(id)!.a, behind: counts.get(id)!.b })))
}
