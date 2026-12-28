/**
 * The same draft for somebody who cannot take the progress and go on, such as a page that waits for a Runtime (DAT-4). When the database
 * stops answering, or the model does, the draft is made of what is there by then, and says what is missing.
 */
import { ConnectionLost, tableKey, type DatabaseReader, type TableName } from './describe.ts'
import { draftFromDatabase, emptyProgress, type DatabaseDrafts, type DraftOptions } from './draft.ts'
import type { DraftModel } from './model.ts'

export interface DraftedSoFar {
  drafts: DatabaseDrafts
  /** The tables that nobody got to. */
  missed: TableName[]
  /** Why the database stopped. Null: it did not. */
  broke: string | null
  /** Why the model stopped. Its answers before that count. */
  modelBroke: string | null
}

class ModelStopped extends Error {
  override name = 'ModelStopped'
}

const untilItStops = (model: DraftModel, signal: AbortSignal | undefined): DraftModel => ({
  async ask(request) {
    try {
      return await model.ask(request)
    } catch (error) {
      signal?.throwIfAborted()
      throw new ModelStopped(error instanceof Error ? error.message : 'It did not say why.', { cause: error })
    }
  },
})

/** Knows nothing more: each question that is still open stays open. */
const silent = (reader: DatabaseReader): DatabaseReader => ({
  engine: reader.engine, name: reader.name,
  account: async () => ({ name: '', tooMuch: [] }), list: async () => [], find: async (names) => names.map(() => null), describe: async () => ({ tables: [], notRead: [] }),
  matches: async () => null, search: async () => null, isKey: async () => null, examples: async () => null,
})

/** Rejects like `draftFromDatabase`, when not even one table was read. */
export async function draftAsFarAsItGoes({ reader, tables, model, progress = emptyProgress(), ...options }: DraftOptions): Promise<DraftedSoFar> {
  let [broke, modelBroke]: [string | null, string | null] = [null, null]
  for (;;) {
    const had = new Set([...progress.tables, ...progress.notRead.map(({ table }) => table)].map(tableKey))
    const chosen = broke === null ? tables : tables.filter((table) => had.has(tableKey(table)))
    try {
      const drafts = await draftFromDatabase({
        ...options, progress, tables: chosen, reader: broke === null ? reader : silent(reader), ...(model && modelBroke === null && { model: untilItStops(model, options.signal) }),
      })
      return { drafts, missed: tables.filter((table) => !chosen.includes(table)), broke, modelBroke }
    } catch (error) {
      if (error instanceof ModelStopped && modelBroke === null) modelBroke = error.message
      else if (error instanceof ConnectionLost && broke === null && progress.tables.length > 0) broke = error.message
      else throw error
    }
  }
}
