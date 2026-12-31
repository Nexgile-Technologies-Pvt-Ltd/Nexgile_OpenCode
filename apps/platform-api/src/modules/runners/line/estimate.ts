/**
 * About how long a request waits (TIM-4). It plays the line through: each workspace that runs is free once the work in it has probably ended, and each
 * request takes the first place that is free, in the order of the line. How long work takes comes from what this organisation did in the last 30 days
 * (`workspace_line`, the median of the same kind); before there is anything, from `USUAL_MS`.
 *
 * It is an estimate, and the pages say "about". A person who looks at one waits for minutes, so the medians decide, not the few that took an hour.
 */
import type { LineKind } from './order.ts'

const MIN = 60_000
/** How long work of a kind takes where nobody has done any yet. */
export const USUAL_MS: Readonly<Record<LineKind, number>> = {
  chat: 1.5 * MIN,
  draft: 4 * MIN,
  review: 4 * MIN,
  run: 6 * MIN,
  test: 5 * MIN,
  automation: 4 * MIN,
  session: 6 * MIN,
  studio: 2 * MIN,
  cloud: 20 * MIN,
  cowork: 45 * MIN,
  reading: 0.5 * MIN,
  pull_request: 4 * MIN,
  search: 30 * MIN,
}
/** From the end of the work in one workspace until another one runs: the first goes to sleep, the next one starts. */
export const USUAL_CHANGE_MS = 1.25 * MIN
/** Fewer ended pieces of work than this say too little: the usual time counts as well. */
export const ENOUGH = 5

export function median(sorted: readonly number[]): number {
  const n = sorted.length
  if (n === 0) return 0
  return n % 2 === 1 ? sorted[(n - 1) / 2]! : (sorted[n / 2 - 1]! + sorted[n / 2]!) / 2
}

/** How long work took, by kind: what `took` answers from, shortest first. */
export type Took = Partial<Record<LineKind, readonly number[]>>

/** The probable length of work of this kind; `sinceMs`: it has gone on for so long already, and the answer is how much longer it takes. */
export function probably(kind: LineKind, took: Took, sinceMs = 0): number {
  const known = took[kind] ?? []
  const all = known.length >= ENOUGH ? known : [...known, ...Array<number>(ENOUGH - known.length).fill(USUAL_MS[kind])].sort((a, b) => a - b)
  if (sinceMs <= 0) return median(all)
  const longer = all.filter((ms) => ms > sinceMs)
  // It takes longer than any before it: a quarter of what it took so far is as good as any other answer.
  return longer.length > 0 ? median(longer) - sinceMs : sinceMs / 4
}

export interface AtWork {
  workspaceId: string
  /** What goes on in it; none: it only waits for its sleep. */
  work: ReadonlyArray<{ kind: LineKind; since: Date }>
  /** It was asked to stop. */
  isStopping?: boolean
}

export interface InLine {
  id: string
  workspaceId: string
  kind: LineKind
}

/**
 * Milliseconds until each request of the line begins, by its id. `places`: how many workspaces may run at once; null when there is no limit of the plan,
 * then only what runs now can free one.
 */
export function waitingTimes(o: { running: readonly AtWork[]; line: readonly InLine[]; places: number | null; took: Took; changeMs?: number; now: number }): Map<string, number> {
  const change = o.changeMs ?? USUAL_CHANGE_MS
  // When each place is free, and which workspace holds it until then.
  const places = o.running.map((w) => ({
    workspaceId: w.workspaceId,
    freeAt: w.isStopping ? change / 2 : Math.max(0, ...w.work.map((x) => probably(x.kind, o.took, Math.max(0, o.now - x.since.getTime())))),
  }))
  const count = Math.max(1, o.places ?? places.length)
  while (places.length < count) places.push({ workspaceId: '', freeAt: 0 })
  // More run than may, because the plan was lowered: the first ones that end free nothing.
  if (places.length > count) places.sort((a, b) => a.freeAt - b.freeAt).splice(0, places.length - count)
  const out = new Map<string, number>()
  for (const row of o.line) {
    let next = places[0]!
    for (const p of places) if (p.freeAt < next.freeAt) next = p
    // Its own workspace needs no change; it goes there when that is not later.
    const own = places.find((p) => p.workspaceId === row.workspaceId)
    const place = own && own.freeAt <= next.freeAt + change ? own : next
    const at = place.freeAt + (place === own || place.workspaceId === '' ? 0 : change)
    out.set(row.id, at)
    place.workspaceId = row.workspaceId
    place.freeAt = at + probably(row.kind, o.took)
  }
  return out
}
