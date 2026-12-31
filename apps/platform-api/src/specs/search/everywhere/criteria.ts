/**
 * EAS-5: which criterion of a page of requirements a passage was found for, so that a result says its ID and opens at it: a passage is a whole
 * requirement, and its criteria are what somebody looks for. The one that has the most of the words, among those that the snippet shows.
 */
import type { OrgTx } from '@nexgile/db'
import { sourceAnchorsOf, type SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { baseLetters } from '../../../text-search/accents.ts'
import type { Question } from '../../../text-search/words.ts'
import { MARK_END, MARK_START } from '../marks.ts'
import { uuids, type HitRow } from '../query.ts'

const WORD = /[\p{L}\p{M}\p{N}]+/gu
const wordsOf = (text: string): string[] => (baseLetters(text.normalize('NFC')).toLowerCase().match(WORD) ?? [])
/** Words in a row that say that a snippet shows a criterion. */
const RUN = 4

/** The words that a snippet marks, by their first letters, and all of its words in a line. */
interface Shown {
  marked: Set<string>
  text: string
}

const formOf = (word: string): string => [...word].slice(0, 5).join('')

function shownOf(row: Pick<HitRow, 'snippet' | 'whole'>, marks: Question['marks']): Shown {
  const marked = new Set<string>()
  if (row.whole) for (const word of marks.words.flatMap(wordsOf)) marked.add(formOf(word))
  else for (const [, words] of row.snippet.matchAll(new RegExp(`${MARK_START}([^${MARK_END}]*)${MARK_END}`, 'g'))) for (const word of wordsOf(words!)) marked.add(formOf(word))
  return { marked, text: ` ${wordsOf(row.snippet.replaceAll(MARK_START, '').replaceAll(MARK_END, '')).join(' ')} ` }
}

/** Whether the snippet has some words in a row of the criterion, or all of a short one. */
function shows({ text }: Shown, words: readonly string[]): boolean {
  if (words.length <= RUN) return words.length > 0 && text.includes(` ${words.join(' ')} `)
  return words.some((_, i) => i + RUN <= words.length && text.includes(` ${words.slice(i, i + RUN).join(' ')} `))
}

/** The criterion of `anchors` that the snippet was found for; null when none of those it shows has a word of the question. */
export function criterionOf(anchors: ReadonlyArray<Pick<SourceAnchor, 'id' | 'kind' | 'text'>>, row: Pick<HitRow, 'snippet' | 'whole'>, marks: Question['marks']): string | null {
  const shown = shownOf(row, marks)
  let best: { id: string; held: number } | null = null
  for (const anchor of anchors) {
    if (anchor.kind !== 'criterion') continue
    const words = wordsOf(anchor.text)
    const held = new Set(words.map(formOf).filter((form) => shown.marked.has(form))).size
    if (held > (best?.held ?? 0) && shows(shown, words)) best = { id: anchor.id, held }
  }
  return best?.id ?? null
}

/** The criterion of each passage of requirements or a feature, by the id of the passage. */
export async function criteriaOf(tx: OrgTx, hits: readonly HitRow[], marks: Question['marks']): Promise<Map<string, string>> {
  const ids = [...new Set(hits.flatMap((h) => (h.objectType === 'document' && h.documentId ? [h.documentId] : [])))]
  if (ids.length === 0) return new Map()
  const documents = await tx.named('specs.search.criteria')<{ id: string; kind: string; markdown: string }>`
    select id, kind, markdown from spec_documents where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[]) and kind in ('requirements', 'bugfix', 'feature') and deleted_at is null`
  const anchors = new Map(documents.map((d) => [d.id, sourceAnchorsOf(d.markdown, d.kind)]))
  return new Map(
    hits.flatMap((h): Array<[string, string]> => {
      const id = h.objectType === 'document' && h.documentId ? criterionOf(anchors.get(h.documentId) ?? [], h, marks) : null
      return id ? [[h.id, id]] : []
    }),
  )
}
