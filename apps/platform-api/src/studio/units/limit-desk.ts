/**
 * Hands out the shares of the limits of units (BLD-10, docs/agents/units.md#limits-over-several-runtimes). Whenever a Runtime says how its limits stand,
 * and whenever what holds changes, each limit is looked at once more, one after the other in an organisation. A Runtime whose share is another one now is
 * woken, and hears it with its open question.
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioLinkAsk, StudioLinkShare } from '@nexgile/agent-spec/studio-link'
import { tellRuntime } from '../runtimes/orders.ts'
import { countsIn, unitTree, type RulesForRuntimes } from './for-runtimes.ts'
import { AWAY_MS, limitsOf, type DividedLimit, type Member, type SaidOfLimits, settled, shareFor, type ShareRow } from './limits.ts'
import { dropShares, holdShares, runtimesOfLimits, sharesOf, writeShares } from './limits-store.ts'
import { rulesOfAll } from './rules-store.ts'
import { packagesOfUnits } from './store.ts'

export interface LimitDesk {
  /** In the transaction that keeps what the Runtime says, as the last thing. */
  heard(tx: OrgTx, runtimeId: string, ask: Pick<StudioLinkAsk, 'limits'>, now: number): Promise<void>
  /** The shares of a Runtime. Undefined: it knows no limits. */
  news(tx: OrgTx, runtimeId: string, ask: Pick<StudioLinkAsk, 'limits'>, now: number): Promise<StudioLinkShare[] | undefined>
}

/** Which limits there are and who belongs to them. It changes with the rules and the tree, and else only when a Runtime installs something. */
interface World {
  mark: string
  at: number
  limits: ReadonlyArray<{ limit: DividedLimit; members: ReadonlyMap<string, Member> }>
  /** Those that go by shares. */
  runtimes: ReadonlySet<string>
}
/** So long a list of the Runtimes is good for, unless somebody writes a rule. */
const WORLD_MS = 30_000
const MOST_WORLDS = 10_000

const isSame = (a: ShareRow | undefined, b: ShareRow): boolean => a !== undefined && JSON.stringify(a) === JSON.stringify(b)

export function limitDesk(rules: Pick<RulesForRuntimes, 'mark'>): LimitDesk {
  const worlds = new Map<string, World>()

  /** As it is for whoever holds the shares: two Runtimes that come at once do not both count as the only one. */
  async function read(tx: OrgTx, mark: string, now: number): Promise<World> {
    if (mark !== '') await holdShares(tx)
    const world = await lookAt(tx, mark, now)
    if (worlds.size >= MOST_WORLDS) worlds.clear()
    worlds.set(tx.orgId, world)
    return world
  }
  async function lookAt(tx: OrgTx, mark: string, now: number): Promise<World> {
    const limits = mark === '' ? [] : limitsOf(await rulesOfAll(tx), now)
    if (limits.length === 0) return { mark, at: now, limits: [], runtimes: new Set() }
    const [units, packages, runtimes] = [await unitTree(tx), await packagesOfUnits(tx), (await runtimesOfLimits(tx)).filter(({ divides }) => divides)]
    const counts = countsIn({ units, packages })
    return {
      mark, at: now, runtimes: new Set(runtimes.map(({ id }) => id)),
      limits: limits.map((limit) => ({
        limit,
        members: new Map(runtimes.flatMap((runtime): Array<[string, Member]> => {
          const those = counts.of(limit.of?.id ?? null, runtime)
          if (those?.length === 0) return []
          return [[runtime.id, { id: runtime.id, isIdle: those !== null && !those.some((name) => runtime.active.includes(name)), isHere: runtime.seenAt !== null && now - runtime.seenAt.getTime() < AWAY_MS }]]
        })),
      })),
    }
  }

  /** What holds now. `isFresh`: it was read this moment, so every limit has to be looked at. */
  async function worldOf(tx: OrgTx, runtimeId: string, now: number): Promise<{ world: World; isFresh: boolean }> {
    const [mark, known] = [await rules.mark(tx), worlds.get(tx.orgId)]
    // a Runtime that has just been connected, or brought up to date, does not wait
    if (known?.mark === mark && now >= known.at && now - known.at < WORLD_MS && (known.limits.length === 0 || known.runtimes.has(runtimeId))) return { world: known, isFresh: false }
    return { world: await read(tx, mark, now), isFresh: true }
  }

  async function settle(tx: OrgTx, known: World, runtimeId: string, now: number, said?: SaidOfLimits): Promise<void> {
    await holdShares(tx)
    const rows = await sharesOf(tx)
    // another program of Studio has heard of one that is not known here yet
    const isOld = [...rows.values()].flat().some(({ id, leavesAt, toldAt }) => leavesAt === null && toldAt.getTime() >= known.at && !known.runtimes.has(id))
    const world = isOld ? await read(tx, known.mark, now) : known
    const [write, drop, tell] = [[] as Array<ShareRow & { limitId: string }>, [] as Array<{ limitId: string; runtimeId: string }>, new Set<string>()]
    for (const { limit, members } of world.limits) {
      const before = new Map(rows.get(limit.id)?.map((row) => [row.id, row]))
      const next = settled(limit, [...before.values()], { members, now, ...(said && { said }) })
      for (const row of next) {
        const was = before.get(row.id)
        if (!isSame(was, row)) write.push({ ...row, limitId: limit.id })
        if (row.id !== runtimeId && row.leavesAt === null && row.number !== (was?.number ?? 0)) tell.add(row.id)
        before.delete(row.id)
      }
      drop.push(...[...before.keys()].map((id) => ({ limitId: limit.id, runtimeId: id })))
      rows.delete(limit.id)
    }
    // nobody has written these any more
    for (const [limitId, those] of rows) drop.push(...those.map(({ id }) => ({ limitId, runtimeId: id })))
    await writeShares(tx, write)
    await dropShares(tx, drop)
    for (const id of tell) await tellRuntime(tx, id)
  }

  return {
    async heard(tx, runtimeId, { limits }, now) {
      if (!limits) return
      const { world, isFresh } = await worldOf(tx, runtimeId, now)
      if (world.limits.length === 0 && limits.length === 0 && !isFresh) return
      await settle(tx, world, runtimeId, now, { runtimeId, limits })
    },

    async news(tx, runtimeId, { limits }, now) {
      if (!limits) return undefined
      const { world, isFresh } = await worldOf(tx, runtimeId, now)
      if (isFresh) await settle(tx, world, runtimeId, now)
      if (world.limits.length === 0) return []
      const rows = await sharesOf(tx, { ofRuntime: runtimeId })
      return world.limits.flatMap(({ limit, members }) => {
        const share = members.has(runtimeId) ? shareFor(limit, rows.get(limit.id) ?? [], runtimeId, { members, now }) : null
        return share ? [share] : []
      })
    },
  }
}
