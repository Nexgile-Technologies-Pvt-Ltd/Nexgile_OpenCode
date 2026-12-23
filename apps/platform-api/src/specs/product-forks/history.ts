/**
 * RPO-15 step 1: what two repositories have in common in Git: the last commit that both have, how many commits of the base
 * the fork does not have, and how many of its own it has.
 *
 * Nothing ties the two repositories together at their host (a copy that was pushed into a new repository is no fork there), so
 * neither can be asked about a commit of the other. Both histories are read a page at a time, the newest commits first,
 * always the one that is behind in time, until a commit is in both lists and both were read as far back as it. A fork that
 * took over the base's newer commits by a merge has them in its history, so the common commit is the last one it took.
 *
 * `none`: both were read to their first commit and have none in common, such as a copy without its history. `unknown`: nothing
 * was found in the newest `FORK_LIMITS.commits` commits of either, or a host does not tell a history.
 */
import { FORK_LIMITS, type ForkHistory } from '@nexgile/platform-client'
import type { GitHostClient, HistoryPage, RepoRef } from '../repo-sync/git-host.ts'

export interface HistorySide {
  host: Pick<GitHostClient, 'historyPage'>
  ref: RepoRef
  commit: string
}

export type CommonHistory =
  | { state: 'common'; ancestor: string; ancestorAt: Date; behind: number; ahead: number }
  | { state: Exclude<ForkHistory, 'common'>; ancestor: null; ancestorAt: null; behind: null; ahead: null }

const without = (state: Exclude<ForkHistory, 'common'>): CommonHistory => ({ state, ancestor: null, ancestorAt: null, behind: null, ahead: null })

/** One side's commits as far as they were read. */
class Read {
  /** Each commit with its place in the list. */
  readonly places = new Map<string, number>()
  /** The time of each; a commit counts as no newer than the one before it, whatever its clock said. */
  readonly times: number[] = []
  private cursor: string | null = null
  isWhole = false

  constructor(private readonly side: HistorySide) {}

  /** How far back it was read. */
  get until(): number {
    return this.isWhole ? Number.NEGATIVE_INFINITY : (this.times.at(-1) ?? Number.POSITIVE_INFINITY)
  }

  /** Reads the next page and answers its commits; null when the host does not tell. */
  async next(): Promise<string[] | null> {
    const page: HistoryPage | null = (await this.side.host.historyPage?.(this.side.ref, this.side.commit, this.cursor)) ?? null
    if (!page) return null
    for (const { sha, at } of page.commits) {
      if (this.places.has(sha)) continue
      this.places.set(sha, this.times.length)
      this.times.push(Math.min(at.getTime(), this.times.at(-1) ?? Number.POSITIVE_INFINITY))
    }
    this.cursor = page.next
    this.isWhole = page.next === null
    return page.commits.map((c) => c.sha)
  }

  /** Its commits that the other does not have, down to where both were read. */
  notIn(other: Read, ancestor: string): number {
    const from = this.places.get(ancestor)!
    let count = 0
    for (const [sha, place] of this.places) if (!other.places.has(sha) && (place < from || this.times[place]! > other.until)) count++
    return count
  }
}

export async function commonHistory(base: HistorySide, fork: HistorySide, max: number = FORK_LIMITS.commits): Promise<CommonHistory> {
  const [a, b] = [new Read(base), new Read(fork)]
  let common: string | null = null
  while (!a.isWhole || !b.isWhole) {
    if (common !== null && Math.max(a.until, b.until) <= a.times[a.places.get(common)!]!) break
    const [read, other] = !a.isWhole && a.until >= b.until ? [a, b] : [b, a]
    if (read.times.length >= max) return without('unknown')
    const shas = await read.next()
    if (!shas) return without('unknown')
    for (const sha of shas) if (other.places.has(sha) && (common === null || a.places.get(sha)! < a.places.get(common)!)) common = sha
  }
  if (common === null) return without('none')
  return { state: 'common', ancestor: common, ancestorAt: new Date(a.times[a.places.get(common)!]!), behind: a.notIn(b, common), ahead: b.notIn(a, common) }
}
