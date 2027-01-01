/**
 * Another map than the one that counts, for a question that only tries something out. A measurement asks with a version that waits (PRV-2, quality/gate.ts), and "This is wrong" with a change that
 * nobody has approved yet (DRF-5, wrong/look.ts). Nothing of it is written anywhere, and no answer for somebody is ever made with it.
 *
 * It opens nothing: only an entry that counts for whoever asks says something else here, and whatever it names then has to be there for them as well.
 */
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { digestOf } from '../studio/ontology/store.ts'
import type { CompanyMapKind } from '@nexgile/platform-client'
import { nameOf } from './needs.ts'

export interface TriedText {
  kind: CompanyMapKind
  id: string
  content: EntryContent
  digest: string
}
export interface TriedMap {
  /** The map of this moment, and not that of now. */
  at?: string | undefined
  /** What these entries would say. */
  with: readonly TriedText[]
}
/** A moment, or a map that is only tried. */
export type MapAt = string | TriedMap

export const momentOf = (at: MapAt | undefined): string | undefined => (typeof at === 'string' ? at : at?.at)
const textsOf = (at: MapAt | undefined): readonly TriedText[] => (typeof at === 'object' ? at.with : [])

export async function triedMap(entries: ReadonlyArray<Omit<TriedText, 'digest'>>, at?: string): Promise<TriedMap> {
  return { at, with: await Promise.all(entries.map(async (one) => ({ ...one, digest: (await digestOf({ kind: one.kind as 'number', content: one.content })) ?? '' }))) }
}
/** What says which map it is, for whoever keeps an answer as long as the map is the same. */
export const markOfTried = (at: MapAt): unknown => (typeof at === 'string' ? at : [at.at ?? null, ...at.with.map((one) => `${nameOf(one)} ${one.digest}`).sort()])

/** The rows that count, with what is tried in the place of what they say. A row that this person does not get stays away, whatever is tried. */
export function withTried<T extends { kind: CompanyMapKind; content: EntryContent; digest: string }>(rows: readonly T[], at: MapAt | undefined): T[] {
  const tried = new Map(textsOf(at).map((one) => [nameOf(one), one]))
  return rows.map((row) => { const one = tried.get(nameOf({ kind: row.kind, id: row.content.id })); return one ? { ...row, content: one.content, digest: one.digest } : row })
}
