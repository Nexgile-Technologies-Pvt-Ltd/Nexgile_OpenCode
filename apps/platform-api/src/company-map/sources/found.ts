/**
 * CMP-3 (#2435): what is not in the list of sources yet, and which two of them are the same system. Marks say it (marks.ts), and a person decides: nothing is joined
 * by itself. Only people who look after the databases are told.
 */
import { type SameSource, sameSource } from '@nexgile/agent-runtime/connectors/sql/alone'
import type { OrgTx } from '@nexgile/db'
import type { CompanySourceSide, CompanySourceWayState } from '@nexgile/platform-client'
import type { ConnectionRow } from '../../data-connections/store.ts'
import type { SourcesEnv } from './env.ts'
import { type Marks, marksOfConnections, secretFor } from './marks.ts'
import { allWays, namesOfSources, saidApart, type WayRow } from './store.ts'
import { type RuntimeOf, type ToldAt, type ToldRow } from './told.ts'
import { type Around, around, stateOfTold, toldKey } from './ways.ts'

/** A way in the words of `company_sources_apart`. */
export const wordOfConnection = (connectionId: string): string => `c:${connectionId}`
export const wordOfTold = ({ runtimeId, area, connection }: ToldAt): string => `r:${runtimeId}:${area}:${connection}`
export const wordOfWay = (way: Pick<WayRow, 'kind' | 'connectionId' | 'runtimeId' | 'area' | 'connection'>): string =>
  way.kind === 'cowork' ? wordOfConnection(way.connectionId!) : wordOfTold({ runtimeId: way.runtimeId!, area: way.area!, connection: way.connection! })
const pairOf = (one: string, other: string): string => (one < other ? `${one}\n${other}` : `${other}\n${one}`)

/** One side of a pair: a source with all its ways, or a way that is in none. */
interface Side {
  side: CompanySourceSide
  name: string
  system: string
  state: CompanySourceWayState | null
  runtime: RuntimeOf | null
  area: string | null
  /** Each way with its marks. */
  ways: Array<{ word: string; marks: Marks }>
}
export interface Found extends Omit<Side, 'ways'> {
  fits: (Pick<Side, 'side' | 'name' | 'runtime' | 'area'> & { how: SameSource }) | null
}

/** All sides by their marks, so that 1,000 of them are not each compared with each. */
class ByMarks {
  private readonly sides = new Map<string, Set<Side>>()
  constructor(all: readonly Side[]) {
    for (const side of all) for (const { marks } of side.ways) for (const mark of [...marks.exact, ...marks.short]) this.sides.set(mark, (this.sides.get(mark) ?? new Set()).add(side))
  }
  near({ ways }: Side): Set<Side> {
    return new Set(ways.flatMap(({ marks }) => [...marks.exact, ...marks.short].flatMap((mark) => [...(this.sides.get(mark) ?? [])])))
  }
}

/** Null: nothing says so, or somebody said that they are two. */
function howSame(one: Side, other: Side, apart: ReadonlySet<string>): SameSource | null {
  let best: SameSource | null = null
  for (const a of one.ways) {
    for (const b of other.ways) {
      if (apart.has(pairOf(a.word, b.word))) return null
      const how = sameSource(a.marks, b.marks)
      if (how === 'sure' || (how === 'maybe' && best === null)) best = how
    }
  }
  return best
}

interface All {
  around: Around
  listed: Side[]
  unlisted: { cowork: Side[]; runtime: Side[] }
  apart: ReadonlySet<string>
}
async function allSides(env: SourcesEnv, tx: OrgTx): Promise<All> {
  const all = await around(env, tx, { userId: null, manages: true })
  const marks = await marksOfConnections(tx, await secretFor(env, tx), [...all.connections.values()])
  const marksOfTold = ({ exact, short, isOnlyHere }: ToldRow): Marks => ({ exact, short, isOnlyHere })
  const ofConnection = (row: ConnectionRow): Side['ways'] => { const own = marks.get(row.id); return own ? [{ word: wordOfConnection(row.id), marks: own }] : [] }
  const ofTold = (row: ToldRow): Side['ways'] => [{ word: wordOfTold(row), marks: marksOfTold(row) }]

  const [ways, names] = [await allWays(tx), await namesOfSources(tx)]
  const waysOf = Map.groupBy(ways, ({ rootId }) => rootId)
  const listed = names.map(({ id, key, name, system }): Side => ({
    side: { kind: 'source', key }, name, system, state: null, runtime: null, area: null,
    ways: (waysOf.get(id) ?? []).flatMap((way) => {
      if (way.kind === 'cowork') { const row = all.connections.get(way.connectionId!); return row ? ofConnection(row) : [] }
      const row = all.told.get(toldKey({ runtimeId: way.runtimeId!, area: way.area!, connection: way.connection! }))
      return row ? ofTold(row) : []
    }),
  }))
  const taken = new Set(ways.map(wordOfWay))
  return {
    around: all, listed, apart: await saidApart(tx),
    unlisted: {
      cowork: [...all.connections.values()].filter((row) => !taken.has(wordOfConnection(row.id))).map((row) => ({ side: { kind: 'cowork', connectionId: row.id }, name: row.name, system: row.system, state: all.stateOfConnection(row), runtime: null, area: null, ways: ofConnection(row) })),
      runtime: [...all.told.values()].filter((row) => !taken.has(wordOfTold(row))).map((row) => {
        const runtime = all.runtimes.get(row.runtimeId) ?? null
        const { runtimeId, area, connection } = row
        return { side: { kind: 'runtime', runtimeId, area, connection }, name: connection, system: row.system, state: stateOfTold(runtime ?? undefined, area, row, env.now()), runtime, area, ways: ofTold(row) }
      }),
    },
  }
}

const RANK: Readonly<Record<SameSource, number>> = { sure: 0, maybe: 1 }
function bestFor(one: Side, among: ByMarks, apart: ReadonlySet<string>, isLeftOut: (side: Side) => boolean = () => false): Found['fits'] {
  const fits = [...among.near(one)].filter((other) => other !== one && !isLeftOut(other)).flatMap((other) => { const how = howSame(one, other, apart); return how ? [{ other, how }] : [] })
  const best = fits.toSorted((a, b) => RANK[a.how] - RANK[b.how] || a.other.name.localeCompare(b.other.name, 'en'))[0]
  return best ? { side: best.other.side, name: best.other.name, runtime: best.other.runtime, area: best.other.area, how: best.how } : null
}

/** What waits for a word of somebody, the pairs first. Each pair is said once. */
export async function findSources(env: SourcesEnv, tx: OrgTx): Promise<Found[]> {
  const { listed, unlisted, apart } = await allSides(env, tx)
  const inList = new ByMarks(listed)
  const free = [...unlisted.cowork, ...unlisted.runtime]
  const notInList = new ByMarks(free)
  const found: Found[] = []
  const said = new Set<Side>()
  const add = (one: Side, fits: Found['fits']) => { const { ways: _, ...rest } = one; found.push({ ...rest, fits }) }
  for (const one of free) {
    if (said.has(one)) continue
    const fits = bestFor(one, inList, apart) ?? bestFor(one, notInList, apart, (side) => said.has(side))
    // the other half of a new pair is said with this one
    if (fits && fits.side.kind !== 'source') said.add(free.find(({ side }) => side === fits.side)!)
    said.add(one)
    add(one, fits)
  }
  const seen = new Set<Side>()
  for (const one of listed) {
    const fits = bestFor(one, inList, apart, (side) => seen.has(side))
    seen.add(one)
    if (fits) add(one, fits)
  }
  const kind = ({ side, fits }: Found): number => (fits ? 0 : 2) + (side.kind === 'source' ? 0 : 1)
  return found.toSorted((a, b) => kind(a) - kind(b) || a.name.localeCompare(b.name, 'en') || JSON.stringify(a.side).localeCompare(JSON.stringify(b.side)))
}

/**
 * Databases of Cowork that are in no source and fit none that is there: each is a source of its own, and nobody has to say so. What a Runtime tells holds none of
 * them back as long as nobody took it in: it can tell anything, and then waits as the second way of the new source.
 */
export async function newOfCowork(env: SourcesEnv, tx: OrgTx): Promise<ConnectionRow[]> {
  const { around: all, listed, unlisted, apart } = await allSides(env, tx)
  const inList = new ByMarks(listed)
  return unlisted.cowork.filter((one) => !bestFor(one, inList, apart)).map(({ side }) => all.connections.get((side as { connectionId: string }).connectionId)!)
}
