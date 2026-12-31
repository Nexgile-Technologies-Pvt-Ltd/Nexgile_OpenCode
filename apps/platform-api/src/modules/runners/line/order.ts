/**
 * The order of the line (TIM-4): who gets the next free workspace. Pure functions; line.ts applies them under the organisation's limit lock.
 *
 * - Questions of people come first (rank 1), then work that somebody waits for (2), then runs and automations in the background (3).
 * - Nobody waits for ever: after `MOVES_UP_AFTER_MS` a request goes before all that came later or matter more.
 * - People take turns. Of two people the one who has had fewer workspaces since the line began is next, so ten requests of one person never hold up
 *   the one of another, and sending the same thing ten times moves nobody up.
 * - A workspace that runs already is no reason to go first: its next piece of work waits as well while somebody whose turn is earlier needs another one.
 *   Else a run that works part by part would keep its workspace for hours. Work of the same rank may still join for `JOIN_MS`, and work in a person's
 *   own workspace always (`isOfPerson`).
 */

export const LINE_KINDS = ['chat', 'draft', 'review', 'run', 'test', 'automation', 'session', 'studio', 'cloud', 'cowork', 'reading', 'pull_request', 'search'] as const
export type LineKind = (typeof LINE_KINDS)[number]
/** What goes on in the workspace of a person. It is never put to sleep for somebody else, so once it runs nobody gains when its work waits. */
const OF_A_PERSON: ReadonlySet<LineKind> = new Set(['cowork', 'cloud'])
export const isOfPerson = (kind: LineKind): boolean => OF_A_PERSON.has(kind)
/** 1: a person asked and looks at the answer. 2: somebody waits for it. 3: nobody does. */
export type LineRank = 1 | 2 | 3

/** After this time a request goes before every other one that has not waited as long. */
export const MOVES_UP_AFTER_MS = 15 * 60_000
/** So long after the first one began to wait, work of the same rank may still join a workspace that runs. */
export const JOIN_MS = 2 * 60_000

export interface Waiting {
  id: string
  workspaceId: string
  kind?: LineKind
  rank: LineRank
  /** Who asked; null: nobody, then the workspace takes the turn. */
  userId: string | null
  askedAt: Date
}

/** Whose turn a request counts as. */
export const turnOf = (r: Pick<Waiting, 'userId' | 'workspaceId'>): string => r.userId ?? `workspace:${r.workspaceId}`

/** The rank as it counts now: 0 once it has waited long enough. */
export function rankNow(r: Pick<Waiting, 'rank' | 'askedAt'>, now: number): 0 | LineRank {
  return now - r.askedAt.getTime() >= MOVES_UP_AFTER_MS ? 0 : r.rank
}

const earlier = (a: Waiting, b: Waiting) => a.askedAt.getTime() - b.askedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/**
 * The requests in the order in which they get a workspace. `had`: how many each one (`turnOf`) got since the oldest of these came.
 */
export function inOrder<T extends Waiting>(rows: readonly T[], now: number, had: ReadonlyMap<string, number> = new Map()): T[] {
  const turns = new Map<string, number>()
  const placed = [...rows].sort(earlier).map((row) => {
    const rank = rankNow(row, now)
    const key = `${rank}:${turnOf(row)}`
    const turn = turns.get(key) ?? had.get(turnOf(row)) ?? 0
    turns.set(key, turn + 1)
    return { row, rank, turn }
  })
  return placed.sort((a, b) => a.rank - b.rank || a.turn - b.turn || earlier(a.row, b.row)).map((p) => p.row)
}

/** What a request of the line waits for: the plan of the organisation, the whole environment, only its turn, or a machine of its pool (MCH-10). */
export const BLOCKED_BY = ['plan', 'capacity', 'turn', 'machine'] as const
export type BlockedBy = (typeof BLOCKED_BY)[number]

export interface Room {
  /** Workspaces that run, or are about to, and should go on: work may join them. */
  running: ReadonlySet<string>
  /** Workspaces that still have a machine and should no longer run. One that is asked for again keeps the place that it has. */
  draining: ReadonlySet<string>
  /** Most that the plan lets run at once; null: no limit. */
  max: number | null
  /** Places left in the environment, before this round. */
  capacity: number
  /** MCH-9: workspaces on machines of their organisation. They need no place in the environment, and nobody waits behind them for one. */
  elsewhere?: ReadonlySet<string>
  /**
   * MCH-10: whether the machine of such a workspace, or one of its pool, has room for it, asked in the order of the line; it keeps that room. One without room
   * holds up nobody who needs no machine of that pool.
   */
  hasMachine?: (workspaceId: string) => boolean
}

export interface Round<T> {
  /** They may begin now, in order. */
  begin: T[]
  /** They go on waiting, in order. */
  wait: Array<{ row: T; blockedBy: BlockedBy }>
  /** The workspaces that this round starts. */
  start: string[]
}

/** One round over the line: who begins, and what the others wait for. `ordered` comes from `inOrder`. */
export function nextRound<T extends Waiting>(ordered: readonly T[], room: Room, now: number): Round<T> {
  const round: Round<T> = { begin: [], wait: [], start: [] }
  const running = new Set(room.running)
  let held = running.size + [...room.draining].filter((id) => !running.has(id)).length
  let capacity = room.capacity
  // The workspaces of those that wait so far: a request behind another one that waits for a different workspace has none either.
  const waitedFor = new Set<string>()
  const waits = (row: T, blockedBy: BlockedBy) => {
    if (blockedBy !== 'machine') waitedFor.add(row.workspaceId)
    round.wait.push({ row, blockedBy })
  }
  const withoutMachine = new Set<string>()
  for (const row of ordered) {
    if (running.has(row.workspaceId)) {
      const mayJoin = (row.kind && isOfPerson(row.kind)) || round.wait.every((w) => w.row.workspaceId === row.workspaceId || w.blockedBy === 'machine' || (rankNow(w.row, now) >= rankNow(row, now) && now - w.row.askedAt.getTime() < JOIN_MS))
      if (mayJoin) round.begin.push(row)
      else waits(row, 'turn')
      continue
    }
    const isDraining = room.draining.has(row.workspaceId)
    const isElsewhere = room.elsewhere?.has(row.workspaceId) === true
    const before = round.wait.find((w) => w.blockedBy !== 'machine' && (!isElsewhere || (w.blockedBy !== 'capacity' && w.row.workspaceId !== row.workspaceId)))
    if (isElsewhere ? before !== undefined : waitedFor.size > (waitedFor.has(row.workspaceId) ? 1 : 0)) {
      // An earlier one found no place, so there is none for this one, whatever it needs.
      waits(row, before!.blockedBy)
      continue
    }
    if (room.max !== null && held - (isDraining ? 1 : 0) >= room.max) {
      waits(row, 'plan')
      continue
    }
    if (!isDraining && !isElsewhere && capacity <= 0) {
      waits(row, 'capacity')
      continue
    }
    if (isElsewhere && room.hasMachine && (withoutMachine.has(row.workspaceId) || !room.hasMachine(row.workspaceId))) {
      withoutMachine.add(row.workspaceId)
      waits(row, 'machine')
      continue
    }
    if (!isDraining) {
      held++
      if (!isElsewhere) capacity--
    }
    running.add(row.workspaceId)
    round.start.push(row.workspaceId)
    round.begin.push(row)
  }
  return round
}
