/**
 * What the words of the company map mean in a document that was given to a guest (USE-5, docs/specs/guests.md#words-of-the-company-map). A guest with single documents cannot read the project, so they get
 * it with the document: the words that stand in this one, as `wordsForGuest` lets them out.
 */
import { asPlatform, type Db } from '@nexgile/db'
import type { SpecMapWordsOfDocument } from '@nexgile/platform-client'
import { termKey } from '@nexgile/spec-model/terms'
import { EVERYTHING } from '../../company-map/access.ts'
import { nameOf } from '../../company-map/needs.ts'
import { standingOfTerms } from '../../company-map/notes/store.ts'
import { projectWritingStandard } from '../templates.ts'
import { agreedTerms } from '../terms.ts'
import { type ReadsEnv, standingIn } from './reads.ts'
import { guestsSeeTheMap } from './settings.ts'
import { wordsForGuest } from './words.ts'

/** For a guest whose right to read the document was just asked. Null: nothing to show. */
export async function mapWordsOfDocument(db: Db, env: ReadsEnv, orgId: string, document: { projectId: string; documentId: string }): Promise<SpecMapWordsOfDocument | null> {
  return asPlatform(() => db.withOrg(orgId, async (tx) => {
    const { projectId, documentId } = document
    if (!(await guestsSeeTheMap(tx, projectId))) return null
    const words = await wordsForGuest(tx, env.now(), await standingIn(tx, projectId, documentId))
    if (words.length === 0) return null
    // their page does not know the project's own terms: a word that the project defines itself is not the map's there, and a term that took the map's meaning is another name of the entry
    const own = await agreedTerms(tx, env, projectId)
    const taken = await standingOfTerms(tx, EVERYTHING, own.map(({ id }) => id))
    const [defined, names] = [new Set<string>(), new Map<string, string[]>()]
    for (const { id, term, allowed } of own) {
      const entry = taken.get(id)
      const name = entry?.became === 'entry' ? nameOf({ kind: entry.kind, id: entry.entryId }) : null
      if (name === null) for (const word of [term, ...allowed]) defined.add(termKey(word))
      else names.set(name, [...(names.get(name) ?? []), term, ...allowed])
    }
    const items = words.flatMap((word) => {
      const also = [...new Set([...word.also, ...(names.get(word.entry) ?? [])])].filter((one) => !defined.has(termKey(one)) && termKey(one) !== termKey(word.title)).slice(0, 20)
      return defined.has(termKey(word.title)) ? [] : [{ ...word, also }]
    })
    return items.length === 0 ? null : { items, language: (await projectWritingStandard(tx, projectId)).language }
  }, { name: 'spec_map_words.of_guest_document' }))
}
