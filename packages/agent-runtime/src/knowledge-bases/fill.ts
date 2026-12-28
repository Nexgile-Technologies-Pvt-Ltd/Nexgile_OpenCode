/**
 * A knowledge base that is there at once with its documents, and approved: for a test of a package, which has an area of its own. Nobody hands
 * in files there, and nobody reads in the background. What agents find in it is the same as after `./bases.ts`.
 */
import { partsOfDocument } from '@nexgile/agent-spec/documents'
import { putDocument } from '../search/index.ts'
import { addBase, type AreaTx, type BaseSettings, getBase, letAnswer, openFirstVersion, setReaders } from '../store/index.ts'

export interface FilledDocument {
  /** It names the document in the base. */
  name: string
  title: string
  /** In Markdown. */
  text: string
  changedOn: Date | null
  /** `person:<id>`, `role:hr`. Null: whoever may search in the base. */
  readers: readonly string[] | null
}

/** `until`: the last day on which agents may decide by it. */
export async function fillBase(tx: AreaTx, { id, documents, until, by, ...settings }: BaseSettings & { id: string; documents: readonly FilledDocument[]; until: string; by: string }, at: Date): Promise<void> {
  const madeBy = { kind: 'system' as const, id: by }
  await addBase(tx, { ...settings, id, madeBy }, at)
  const base = (await getBase(tx, id, { holds: true }))!
  for (const { name, title, text, changedOn, readers } of documents) {
    const { parts, notes } = partsOfDocument({ body: text })
    const about = { address: null, changedAt: changedOn?.toISOString() ?? null, version: '1', notes, file: null, type: 'text/markdown', bytes: Buffer.byteLength(text), source: null }
    await putDocument(tx, base.shelf, { name, title, about, parts }, at, { fromEdition: null })
    if (readers !== null) await setReaders(tx, base.shelf, name, readers)
  }
  await openFirstVersion(tx, base, { madeBy, at })
  await letAnswer(tx, id, 1, at, { by, at, note: null, until })
}
