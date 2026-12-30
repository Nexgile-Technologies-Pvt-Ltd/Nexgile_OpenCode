/**
 * CWK-8 (#1922): which work item is the next one to build. One rule for the button in the list, the run's page, the REST route and
 * the agents' tools (`next.ts` reads the items and asks here), apart from the database:
 *
 * 1. The phase work goes on in: those of today's date that have something left to do, else the first one that has.
 * 2. An item that nobody works on (Backlog or Ready, no run), that waits for nothing, whose sub-items are done, that is this
 *    person's or nobody's, and that says when it is done.
 * 3. Of those: the priority, then the order of the phases, then the order of the list.
 *
 * When there is none, `Way` is the shortest way out: the item that holds the others up, and what it waits for.
 */
import { WORK_ITEM_PRIORITIES, type WorkItemNextHeldBy, type WorkItemNextPlace, type WorkItemPriority, type WorkItemStatus } from '@nexgile/platform-client'

/** An item that is not done, as the rule needs it. */
export interface NextRow {
  id: string
  key: string
  title: string
  status: Exclude<WorkItemStatus, 'done' | 'canceled'>
  priority: WorkItemPriority
  /** Its own phase, or its parent's where it has none. */
  phaseId: string | null
  assigneeId: string | null
  /** A run of Cowork does it, or its parent. */
  isRunning: boolean
  /** What it waits for in the project, and its sub-items: they have to be done before it. Those that are not among the rows are. */
  before: readonly string[]
  /** What it waits for in other projects, by name. */
  elsewhere: readonly string[]
}

export interface NextPhase {
  id: string
  startDate: string | null
  targetDate: string | null
}

export interface NextInput {
  /** The items that are not done, in the order of the list. */
  rows: readonly NextRow[]
  /** The phases in their order. */
  phases: readonly NextPhase[]
  /** `YYYY-MM-DD`, for the person who asks. */
  today: string
  me: string
  /** Look into this phase only (null: what has no phase); undefined: where work goes on. */
  phaseId?: string | null
  /** Whether an item says when it is done, as far as it was looked up. */
  saysWhenDone: ReadonlyMap<string, boolean>
}

export interface Way {
  heldBy: WorkItemNextHeldBy
  /** The item to look at: the one that holds the others up. */
  row: NextRow
  /** How many of the phase wait for it. */
  holds: number
  /** Everything else of the phase waits for it. */
  isAll: boolean
}

export type NextVerdict =
  /** It has to be known first whether this item says when it is done. */
  | { kind: 'look'; id: string }
  | { kind: 'next'; row: NextRow; place: WorkItemNextPlace }
  /** Nothing can start. `way` null: there is nothing left to do. */
  | { kind: 'none'; way: Way | null }

/** The phases work goes on in; `[null]`: only what has no phase is left, `[]`: nothing is left. */
export function phasesOfNow({ rows, phases, today }: Pick<NextInput, 'rows' | 'phases' | 'today'>): Array<string | null> {
  const left = new Set(rows.map((row) => row.phaseId))
  const open = phases.filter((phase) => left.has(phase.id))
  const now = open.filter(({ startDate, targetDate }) => startDate !== null && targetDate !== null && startDate <= today && today <= targetDate)
  if (now.length > 0) return now.map((phase) => phase.id)
  return open[0] ? [open[0].id] : left.has(null) ? [null] : []
}

/** What helps soonest stands first: what a person can do now, then what somebody else has to do, then what only time does. */
const SOONEST: readonly WorkItemNextHeldBy[] = ['free', 'review', 'criteria', 'circle', 'blocked', 'person', 'running', 'started', 'elsewhere']

export function nextOf(input: NextInput): NextVerdict {
  return nextAmong(input)(input.phaseId)
}

/**
 * The same rule, to be asked again and again of the same items while `saysWhenDone` fills up: what does not change in between, above
 * all the order of the items, is worked out once. (With 5,000 items it took 6 ms at each of up to 100 looks, and nobody else got an
 * answer from the server in that time.)
 */
export function nextAmong(input: Omit<NextInput, 'phaseId'>): (phaseId?: string | null) => NextVerdict {
  const { rows, me } = input
  const known = new Map(rows.map((row) => [row.id, row]))
  const at = new Map(rows.map((row, i) => [row.id, i]))
  const isOpenBefore = (row: NextRow) => row.before.some((id) => known.has(id))
  const mayBegin = (row: NextRow) =>
    (row.status === 'backlog' || row.status === 'ready') && !row.isRunning && !isOpenBefore(row) && row.elsewhere.length === 0 && (row.assigneeId === null || row.assigneeId === me)
  const read = (phaseId?: string | null): Among => {
    const scope = phaseId === undefined ? phasesOfNow(input) : [phaseId]
    const inScope = rows.filter((row) => scope.includes(row.phaseId))
    const placed = inScope.filter(mayBegin).map((row) => ({ row, place: [WORK_ITEM_PRIORITIES.indexOf(row.priority), scope.indexOf(row.phaseId), at.get(row.id)!] }))
    return { known, at, isOpenBefore, mayBegin, inScope, candidates: placed.sort((a, b) => compare(a.place, b.place)).map(({ row }) => row) }
  }
  const among = new Map<string | null | undefined, Among>()
  return (phaseId) => {
    const items = among.get(phaseId) ?? read(phaseId)
    among.set(phaseId, items)
    return verdictOf(items, input)
  }
}

/** The items of one question, as far as they are the same at every look. */
interface Among {
  known: ReadonlyMap<string, NextRow>
  /** Where each stands in the list. */
  at: ReadonlyMap<string, number>
  isOpenBefore(row: NextRow): boolean
  mayBegin(row: NextRow): boolean
  /** Those of the phases that are asked about, in the order of the list. */
  inScope: readonly NextRow[]
  /** Those of them that may begin, the first to take first. */
  candidates: readonly NextRow[]
}

function verdictOf({ known, at, isOpenBefore, mayBegin, inScope, candidates }: Among, { me, saysWhenDone }: Pick<NextInput, 'me' | 'saysWhenDone'>): NextVerdict {
  for (const row of candidates) {
    const said = saysWhenDone.get(row.id)
    if (said === undefined) return { kind: 'look', id: row.id }
    if (!said) continue
    const above = inScope.filter((other) => other.phaseId === row.phaseId && at.get(other.id)! < at.get(row.id)!)
    return { kind: 'next', row, place: above.length === 0 ? 'first' : above.some((other) => mayBegin(other) && saysWhenDone.get(other.id) !== false) ? 'priority' : 'free' }
  }

  // Nothing can start: the items that the others wait for in the end, each with what it waits for itself
  const ways = new Map<string, { heldBy: WorkItemNextHeldBy; row: NextRow; held: Set<string> }>()
  let look: string | undefined
  const heldBy = (row: NextRow): WorkItemNextHeldBy | undefined => {
    if (row.isRunning) return 'running'
    if (row.status === 'in_review') return 'review'
    if (row.status === 'blocked') return 'blocked'
    if (row.status === 'in_progress') return 'started'
    if (isOpenBefore(row)) return undefined
    if (row.elsewhere.length > 0) return 'elsewhere'
    if (row.assigneeId !== null && row.assigneeId !== me) return 'person'
    const said = saysWhenDone.get(row.id)
    if (said === undefined) look ??= row.id
    return said ? 'free' : 'criteria'
  }
  for (const start of inScope) {
    const seen = new Set<string>()
    const path = new Set<string>()
    const follow = (row: NextRow): void => {
      if (path.has(row.id)) {
        // the same one of them for everybody who comes to the circle: the first of the list
        const circle = [...path].slice([...path].indexOf(row.id)).sort((a, b) => at.get(a)! - at.get(b)!)
        return hold('circle', known.get(circle[0]!)!)
      }
      if (seen.has(row.id)) return
      seen.add(row.id)
      const why = heldBy(row)
      if (why !== undefined) return hold(why, row)
      path.add(row.id)
      for (const id of row.before) {
        const before = known.get(id)
        if (before) follow(before)
      }
      path.delete(row.id)
    }
    const hold = (why: WorkItemNextHeldBy, row: NextRow): void => {
      const way = ways.get(row.id) ?? { heldBy: why, row, held: new Set<string>() }
      if (start.id !== row.id) way.held.add(start.id)
      ways.set(row.id, way)
    }
    follow(start)
  }
  if (look !== undefined) return { kind: 'look', id: look }
  const [way] = [...ways.values()].sort((a, b) => SOONEST.indexOf(a.heldBy) - SOONEST.indexOf(b.heldBy) || b.held.size - a.held.size || at.get(a.row.id)! - at.get(b.row.id)!)
  if (!way) return { kind: 'none', way: null }
  const others = inScope.filter((row) => row.id !== way.row.id)
  return { kind: 'none', way: { heldBy: way.heldBy, row: way.row, holds: way.held.size, isAll: others.length > 0 && others.every((row) => way.held.has(row.id)) } }
}

function compare(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!
  return 0
}
