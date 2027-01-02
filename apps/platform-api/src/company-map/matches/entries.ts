/**
 * ONE-3 (#2443): a match as the map has it now, for somebody: its entry, the two objects that it names, and the connection of Cowork that leads to each of their sources. What this
 * person may not see is not there, and a match without one of its parts is none for them.
 */
import { type BusinessObject, ObjectSchema } from '@nexgile/agent-spec/schema'
import { type MatchEntry, MatchEntrySchema } from '@nexgile/data-across/match'
import type { OrgTx } from '@nexgile/db'
import type { SourcesEnv } from '../sources/env.ts'
import { waysTo } from '../sources/ways.ts'
import type { Reader } from './lists.ts'
import { matchOf } from './resolve.ts'
import { NoMatch } from './why.ts'
import type { MatchEntries } from './work.ts'

/** The store of the map (CMP-1). `counts`: the text that somebody approved. `now`: the newest one, also when nobody has decided about it. Null: none, or not for this person. */
export interface MapTexts {
  text(tx: OrgTx, reader: Reader, kind: 'object' | 'match', id: string, which: 'counts' | 'now'): Promise<unknown>
}

/** The map keeps what somebody writes also with gaps, and its state beside what an entry says. Throws `NoMatch`. */
function whole<T>(schema: { safeParse(text: unknown): { success: true; data: T } | { success: false } }, text: unknown, id: string): T {
  const read = schema.safeParse({ ...(text as object), state: 'draft' })
  if (read.success) return read.data
  const { title } = text as { title?: unknown }
  throw new NoMatch('not_complete', { entry: typeof title === 'string' && title.trim() !== '' ? title : id })
}

export function matchEntries(env: Pick<SourcesEnv, 'isDataOn' | 'now'>, map: MapTexts): MatchEntries & { entry(tx: OrgTx, reader: Reader, id: string, which: 'counts' | 'now'): Promise<MatchEntry | null> } {
  const entry = async (tx: OrgTx, reader: Reader, id: string, which: 'counts' | 'now'): Promise<MatchEntry | null> => {
    const text = await map.text(tx, reader, 'match', id, which)
    return text === null ? null : whole(MatchEntrySchema, text, id)
  }
  return {
    entry,
    async find(tx, reader, entryId, which) {
      const match = await entry(tx, reader, entryId, which)
      if (!match) return null
      const objects = new Map<string, BusinessObject>()
      const connections = new Map<string, string>()
      for (const { object: id } of [match.from, match.to]) {
        // an approved match stands on approved objects. Before that it can be tried with what somebody has written
        const text = (await map.text(tx, reader, 'object', id, 'counts')) ?? (which === 'now' ? await map.text(tx, reader, 'object', id, 'now') : null)
        if (text === null) continue
        const object: BusinessObject = whole(ObjectSchema, text, id)
        objects.set(id, object)
        const source = object.questions?.connection
        if (source === undefined || connections.has(source)) continue
        const ways = (await waysTo(env, tx, source, reader))?.ways.flatMap((way) => (way.kind === 'cowork' && way.connectionId !== null ? [{ id: way.connectionId, isReady: way.state === 'ready' }] : [])) ?? []
        // one that is not ready says itself why, when it is asked
        const way = ways.find(({ isReady }) => isReady) ?? ways[0]
        if (way) connections.set(source, way.id)
      }
      return { title: match.title, match: matchOf(match, { object: (id) => objects.get(id) ?? null, connection: (source) => connections.get(source) ?? null }) }
    },
  }
}
