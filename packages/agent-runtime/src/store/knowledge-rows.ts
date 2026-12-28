/** How the files of the store about knowledge bases read a document, and how they write a list of words. Nobody outside of the store needs it. */
import { type AreaTx, partOf } from './internal.ts'
import type { AboutBaseDocument, BaseDocumentRow } from './knowledge-bases.ts'

/** A list as an array of PostgreSQL. */
export const words = (tx: AreaTx, list: readonly string[]) => partOf(tx)`array(select jsonb_array_elements_text(${JSON.stringify(list)}::text::jsonb))`

/** One from before documents had fields has none, and each of its notes was about something that is missing. */
export const aboutFrom = (json: string): AboutBaseDocument => {
  const about = JSON.parse(json) as Partial<AboutBaseDocument>
  return { fields: {}, set: {}, noticed: null, isInPart: (about.notes?.length ?? 0) > 0, ...about } as AboutBaseDocument
}
export type RawDocument = Omit<BaseDocumentRow, 'about' | 'readers'> & { about: string; readers: string | null }
export const toDocument = ({ about, readers, ...row }: RawDocument): BaseDocumentRow => ({ ...row, about: aboutFrom(about), readers: readers === null ? null : (JSON.parse(readers) as string[]) })
export const documentColumns = (tx: AreaTx) => partOf(tx)`d.id::text as id, d.name, d.title, d.about::text as about, d.parts, d.words, to_jsonb(d.readers)::text as readers`
