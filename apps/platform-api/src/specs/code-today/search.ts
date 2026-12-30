/**
 * QAL-2: a hit of the search whose words are a rule that the code does not follow today says so (`SpecsSearchResult.codeToday`). Who searched
 * "unpaid 60 days" read "lapse starts on the 61st day late" there and took it for what happens to a contract. Only what somebody found or decided
 * is asked for here (a difference, an open point), not every line that a push touched: a search is to be fast.
 */
import type { OrgTx } from '@nexgile/db'
import { isOtherToday, SPECS_SEARCH_LIMITS, type SpecsSearchResult } from '@nexgile/platform-client'
import { kindOfAnchorId, sourceAnchorsOf, writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { todayFor } from './pages.ts'
import { placeKey } from './read.ts'

/** So many words in a row, the same in both, are out of the same sentence. */
const RUN = 5
const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/**
 * Of which of these sentences what is shown of a hit is a part, by their place in the list. A snippet joins pieces of a text with "…". Rules of one
 * feature begin alike ("WHEN a premium stays unpaid for 21 days", "… for 60 days"), so each word belongs to the sentence with which it goes on the longest.
 */
export function sentencesIn(snippet: string, sentences: readonly string[]): Set<number> {
  const all = sentences.map((sentence) => ` ${wordsOf(sentence).join(' ')} `)
  const found = new Set<number>()
  for (const piece of snippet.split(/…|\.\.\./)) {
    const words = wordsOf(piece)
    // a shorter piece only as a whole and when one sentence alone has it ("the system shall" is in all of them), and never one or two words
    const size = Math.min(RUN, words.length)
    if (size < 3) continue
    for (let from = 0; from + size <= words.length; ) {
      const run = (length: number): string => ` ${words.slice(from, from + length).join(' ')} `
      let having = all.flatMap((sentence, i) => (sentence.includes(run(size)) ? [i] : []))
      if (having.length === 0 || (size < RUN && having.length > 1)) {
        from += 1
        continue
      }
      let length = size
      while (from + length < words.length) {
        const longer = having.filter((i) => all[i]!.includes(run(length + 1)))
        if (longer.length === 0) break
        having = longer
        length += 1
      }
      for (const i of having) found.add(i)
      from += length
    }
  }
  return found
}

/** Writes it to these hits, for one person. */
export async function sayTodayOfHits(tx: OrgTx, userId: string, hits: readonly SpecsSearchResult[]): Promise<void> {
  const mine = hits.filter((h) => h.objectType === 'document' && h.documentId !== undefined)
  for (const projectId of new Set(mine.map((h) => h.projectId))) {
    const ofProject = mine.filter((h) => h.projectId === projectId)
    const today = await todayFor(tx, userId, projectId, ofProject.map((h) => h.documentId!), { onlyDecided: true })
    if (today.size === 0) continue
    const documents = [...new Set(ofProject.map((h) => h.documentId!))].filter((id) => [...today.keys()].some((key) => key.startsWith(placeKey(id, ''))))
    const texts = await tx.named('specs.code_today.texts')<{ id: string; kind: string; markdown: string }>`
      select id, kind, markdown from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(documents)}::uuid[]) and deleted_at is null`
    for (const d of texts) {
      const anchors = sourceAnchorsOf(d.markdown, d.kind)
      const known = anchors.map((anchor) => (today.get(placeKey(d.id, anchor.id)) ?? []).filter(isOtherToday))
      if (known.every((k) => k.length === 0)) continue
      const sentences = anchors.map((anchor) => anchor.whole ?? anchor.text)
      for (const hit of ofProject.filter((h) => h.documentId === d.id)) {
        const shown = sentencesIn(hit.snippet.text, sentences)
        const said = anchors.flatMap((anchor, i) => (shown.has(i) && known[i]!.length > 0 ? [{ anchor, known: known[i]! }] : [])).slice(0, SPECS_SEARCH_LIMITS.codeToday)
        if (said.length > 0) hit.codeToday = said.map(({ anchor, known: k }) => ({ place: (kindOfAnchorId(anchor.id) === 'heading' ? anchor.text : writtenAnchorId(anchor.id).id).slice(0, SPECS_SEARCH_LIMITS.codeTodayPlaceChars), known: k }))
      }
    }
  }
}
