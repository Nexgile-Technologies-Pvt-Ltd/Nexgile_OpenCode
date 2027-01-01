/** What a read with "things" asks beside its search (USE-11, #2475): whose documents are searched, and which records stand beside each part. Another read asks nothing here. */
import type { ToolCall } from '../../contracts/index.ts'
import type { AboutPart, Narrowed, RecordsInSearch } from '../../document-records/index.ts'
import type { FoundPart } from '../../search/index.ts'
import { CallFailure } from '../failure.ts'
import { aboutIn } from '../search.ts'

/** What an agent hears beside the first parts of the documents about one record. For a decision there are none: what does not fit the question is no reason for anything. */
export const ONLY_BEGINS = 'No part of the documents about it fits what was searched. So these are only the first parts of each, to show which documents there are. When what you need is not in them, search once more with words that such a document has, in its language.'

const NOT_HERE = { code: 'no_records', message: 'Whose documents these are cannot be looked up here.' }

type Part = Pick<FoundPart, 'of' | 'number'>
interface Beside {
  /** Only these documents are searched. Null: all. */
  only: Narrowed['only']
  /** `of`: undefined where the read has no things. Where nobody can look them up it says none, because its package can want to hear that. The documents have their own ids here, also where several bases are searched as one. */
  of(parts: readonly Part[]): Promise<{ of: ((part: Part) => AboutPart) | undefined; notes: string[] }>
}

/** `ends`: of the whole search, by `performance.now`. */
export async function recordsBeside({ records, call, bases, ends, signal }: { records: RecordsInSearch | undefined; call: ToolCall; bases: ReadonlyArray<{ id: string; version: number | null }>; ends: number; signal: AbortSignal }): Promise<Beside> {
  if (!('things' in call.operation)) return { only: null, of: () => Promise.resolve({ of: undefined, notes: [] }) }
  const said = aboutIn(call.operation, call)
  const asks = call.records
  if (records === undefined || asks === undefined || 'code' in asks) {
    const { code, message } = asks !== undefined && 'code' in asks ? asks : NOT_HERE
    if (said !== null) throw new CallFailure('refused', code, `${message} Nothing was searched.`)
    return { only: null, of: () => Promise.resolve({ of: () => ({ named: [], open: [] }), notes: [message] }) }
  }
  const left = (): { signal: AbortSignal; leftMs: number } => ({ signal, leftMs: Math.max(1, ends - performance.now()) })
  const narrowed: Narrowed = said === null ? { only: null, asked: [], notes: [] } : await records.narrow(call.areaId, bases, asks, said, left())
  return {
    only: narrowed.only,
    async of(parts) {
      const beside = await records.beside(call.areaId, parts.map(({ of: { id }, number }) => ({ document: id, number })), asks, narrowed.asked, left())
      return { of: ({ of: { id }, number }) => beside.of({ document: id, number }), notes: [...narrowed.notes, ...beside.notes] }
    },
  }
}
