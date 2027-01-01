/**
 * Which days the documents of a knowledge base have (KNW-9), for whoever decides which of them says how old a document is. A document without the day counts
 * as neither new nor old, so somebody has to see how many there are: before they choose, and when a new version has none of them any more.
 */
import { type AreaTx, type BaseRow, hasDayIn, type VersionRow } from '../store/index.ts'

/** The field whose days should count, when no document of this version has one. Null: the age counts by something else, or not at all, or there are some. */
export async function fieldWithoutDays(tx: AreaTx, base: Pick<BaseRow, 'shelf'>, { number, settings, documents }: Pick<VersionRow, 'number' | 'settings' | 'documents'>): Promise<string | null> {
  const field = settings?.age?.day === 'field' ? settings.age.field : null
  if (field === null || documents === 0) return null
  return (await hasDayIn(tx, base.shelf, field, { edition: number })) ? null : field
}

/** What the record says of it when the version is made. */
export async function saidOfDays(tx: AreaTx, base: Pick<BaseRow, 'shelf'>, version: Pick<VersionRow, 'number' | 'settings' | 'documents'>): Promise<{ withoutDays?: string }> {
  const field = await fieldWithoutDays(tx, base, version)
  return field === null ? {} : { withoutDays: field }
}
