/** What a search in documents may ask about the records that they name (`RecordsOfCall`): which source, under which rule, and why one of them cannot be asked. */
import type { NamedRecord, RecordsAway, RecordsOfCall, WithinOfRecords } from '../contracts/index.ts'
import { isNone, type NoRecords, RecordDoor, type RecordDoorParts, type RecordNow } from './door.ts'
import { type RecordSource, spaceOf } from './source.ts'

export interface WayToRecords extends RecordDoorParts {
  sources: readonly RecordSource[]
  /** The connection of the area behind the name in the package. */
  accountOf(connection: string): string | undefined
  /** Why this source may not be asked now, in words for whoever asked. Null: it may. Asked once for each call. */
  whyNot(source: RecordSource): Promise<string | null>
}

/** So long one source may take. The documents are there by then, and nobody waits half a minute for a name. */
const SOURCE_WITHIN_MS = 12_000

export function recordsOfCall({ sources, accountOf, whyNot, ...parts }: WayToRecords): RecordsOfCall {
  const door = new RecordDoor(parts)
  const all = sources.flatMap((source) => { const account = accountOf(source.connection); return account === undefined ? [] : [{ source, space: spaceOf(source, account) }] })
  const why = new Map<string, Promise<string | null>>()
  const named = ({ thing, title, connection }: RecordSource, space: string, { key, name, keys }: RecordNow): NamedRecord => ({ thing, title, connection, key, name, space, keys })
  /** One question of a thing. Null: its source could not be asked, and `away` says why. */
  const asked = async <T extends object>(source: RecordSource, away: RecordsAway[], { signal, withinMs = SOURCE_WITHIN_MS }: WithinOfRecords, ask: (signal: AbortSignal) => Promise<T | NoRecords>): Promise<T | null> => {
    const say = (message: string): null => {
      if (!away.some(({ connection, title }) => connection === source.connection && title === source.title)) away.push({ connection: source.connection, title: source.title, message })
      return null
    }
    if (!why.has(source.connection)) why.set(source.connection, whyNot(source))
    const no = await why.get(source.connection)!
    if (no !== null) return say(no)
    const late = AbortSignal.timeout(Math.max(1, Math.round(withinMs)))
    try {
      const found = await ask(AbortSignal.any([signal, late]))
      return isNone(found) ? say(found.why === 'many' ? `"${source.connection}" has more rows for this than one may read here.` : `"${source.connection}" gave no answer.`) : found
    } catch (error) {
      if (signal.aborted || !late.aborted) throw error
      return say(`"${source.connection}" gave no answer in time.`)
    }
  }
  return {
    things: all.map(({ source: { thing, title, connection }, space }) => ({ thing, title, connection, space })),
    async find(said, within) {
      const away: RecordsAway[] = []
      const found = await Promise.all(all.map(async ({ source, space }) => {
        const got = await asked(source, away, within, (signal) => door.find(source, said, signal))
        return { records: got?.records.map((one) => named(source, space, one)) ?? [], hasMore: got?.hasMore ?? false }
      }))
      return { records: found.flatMap(({ records }) => records), hasMore: found.some(({ hasMore }) => hasMore), away }
    },
    async seen(keys, within) {
      const away: RecordsAway[] = []
      const found = new Map<string, NamedRecord>()
      await Promise.all(all.map(async ({ source, space }) => {
        const own = keys.flatMap((one) => (one.space === space ? [one.key] : []))
        if (own.length === 0) return
        const got = await asked(source, away, within, (signal) => door.seen(source, own, signal))
        for (const [key, record] of got ?? []) found.set(`${space}\n${key}`, named(source, space, record))
      }))
      return { records: keys.map(({ space, key }) => found.get(`${space}\n${key}`) ?? null), away }
    },
  }
}
