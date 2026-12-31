/**
 * A knowledge base that is there at once with its documents, and approved: for a test of a package, which has an area of its own, and for a hosted trial.
 * Nobody hands in files there, and nobody reads in the background. What agents find in it is the same as after `./bases.ts`.
 */
import { partsOfDocument } from '@nexgile/agent-spec/documents'
import { putDocument } from '../search/index.ts'
import { writable } from './fields.ts'
import { addBase, type AreaTx, type BroughtBy, getBase, letAnswer, type NewBaseSettings, openFirstVersion, setReaders } from '../store/index.ts'

export interface FilledDocument {
  /** It names the document in the base. */
  name: string
  title: string
  /** In Markdown. */
  text: string
  changedOn: Date | null
  /** When it was made first. Left out: nobody knows. */
  madeOn?: Date
  /** `person:<id>`, `role:hr`. Null: whoever may search in the base. */
  readers: readonly string[] | null
  /** What is known about it beside its text, such as its country. */
  fields: Readonly<Record<string, readonly string[]>>
  /** A step of this package has brought it, and may replace it. Left out: somebody did it by hand. */
  kept?: BroughtBy
}

/** It is searched as the reads of the package say it: a test that leaves something out gets what is usual. `until`: the last day on which agents may decide by it. */
export async function fillBase(tx: AreaTx, { id, documents, until, by, ...settings }: NewBaseSettings & { id: string; documents: readonly FilledDocument[]; until: string; by: string }, at: Date): Promise<void> {
  const madeBy = { kind: 'system' as const, id: by }
  await addBase(tx, { ...settings, id, madeBy, settings: null }, at)
  const base = (await getBase(tx, id, { holds: true }))!
  for (const { name, title, text, changedOn, madeOn, readers, fields, kept } of documents) {
    const { parts, notes } = partsOfDocument({ body: text })
    const about = { address: null, changedAt: changedOn?.toISOString() ?? null, ...(madeOn && { madeAt: madeOn.toISOString() }), version: '1', notes, noticed: null, isInPart: notes.length > 0, file: null, type: 'text/markdown', bytes: Buffer.byteLength(text), source: null, fields: writable(fields), set: writable(fields), ...(kept && { kept }) }
    await putDocument(tx, base.shelf, { name, title, about, parts }, at, { fromEdition: null, fields })
    if (readers !== null) await setReaders(tx, base.shelf, name, readers)
  }
  // not always 1: the numbers of a base that had this name go on
  const { number } = await openFirstVersion(tx, base, { madeBy, at })
  await letAnswer(tx, id, number, at, { by, at, note: null, until })
}
