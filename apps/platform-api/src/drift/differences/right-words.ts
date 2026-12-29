/**
 * QAL-2: words that a person decided to be right, while the code still says something else (docs/specs/drift-checks.md, "What follows from
 * an answer"). Until the code is changed, whoever reads it finds the same difference again, and an agent that reads a rule beside its
 * code writes what the code says: exactly what was decided to be wrong. So
 *
 * - no agent's reading of the code writes the value of the code into these words (`rightIn`, `bringsBack`; findings.ts, rule-verdicts), and
 * - what agents suggested before the answer, and what brings that value, is withdrawn (contrary.ts), so that nobody accepts it
 *   with all the others.
 *
 * A change that has nothing to do with the value stays. Where the sides have no number to tell it by, any change does.
 */
import type { OrgTx } from '@nexgile/db'
import { numbersOf } from '@nexgile/spec-model/differences'
import { writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { otherPlacesOf, rightPlaceOf } from './sides.ts'
import { placesOf, readRows, type DifferenceRow, type PlaceRow } from './store.ts'

/** Words in a document that are right by a person's answer. */
export interface RightWords {
  difference: { id: string; number: number }
  documentId: string
  anchor: string | null
  says: string
  /** The numbers of the code, which are wrong; null when nothing tells the sides apart by a number. */
  wrong: ReadonlySet<string> | null
}

export const plain = (text: string): string => text.replace(/[*_`\\]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
const numbers = (places: readonly PlaceRow[], side: 'code' | 'requirement'): string[] => places.flatMap((p) => (p.value !== null ? numbersOf(p.value, 'requirement') : numbersOf(p.says ?? '', side)))

/** The words of the documents that an answer says to be right: the right side, and every other text that says the same. */
export function rightWordsOf(row: Pick<DifferenceRow, 'id' | 'number' | 'state' | 'rightPosition' | 'beforeMerge'>, places: readonly PlaceRow[]): RightWords[] {
  const right = row.state === 'code_wrong' && !row.beforeMerge ? rightPlaceOf(row, places) : null
  if (!right) return []
  const others = new Set(otherPlacesOf(right, places, 'text'))
  const texts = places.filter((p) => p.kind !== 'code' && p.goneAt === null && !others.has(p) && p.documentId !== null && p.says !== null)
  const own = new Set([...numbers(texts, 'requirement'), ...texts.flatMap((p) => numbersOf(p.says!, 'requirement'))])
  const wrong = numbers(otherPlacesOf(right, places, 'code'), 'code').filter((n) => !own.has(n))
  return texts.map((p) => ({ difference: { id: row.id, number: row.number }, documentId: p.documentId!, anchor: p.anchor, says: p.says!, wrong: wrong.length > 0 ? new Set(wrong) : null }))
}

/** The words of a document that people decided to be right and the code does not follow yet. */
export async function rightIn(tx: OrgTx, documentId: string): Promise<RightWords[]> {
  const found = await tx.named('drift.differences.right_in')<{ id: string }>`
    select d.id from drift_differences d where d.org_id = ${tx.orgId} and d.state = 'code_wrong' and not d.before_merge
      and exists (select 1 from drift_difference_places x where x.org_id = d.org_id and x.difference_id = d.id and x.document_id = ${documentId} and x.gone_at is null)`
  const ids = found.map((f) => f.id)
  if (ids.length === 0) return []
  const places = await placesOf(tx, ids)
  return [...(await readRows(tx, ids)).values()].flatMap((row) => rightWordsOf(row, places.get(row.id) ?? [])).filter((w) => w.documentId === documentId)
}

/** The difference whose answer says that these words of a rule are right; `ref`: its ID, when it has one. */
export const rightAbout = (words: readonly RightWords[], rule: { ref: string | null; text: string }): RightWords[] =>
  words.filter((w) => (rule.ref !== null && w.anchor !== null && writtenAnchorId(w.anchor).id === rule.ref) || plain(w.says) === plain(rule.text))

/** Whether words that take the place of others say what was decided to be wrong; `after` null: they are taken out. */
export function bringsBack(words: Pick<RightWords, 'wrong'>, before: string, after: string | null): boolean {
  if (after === null) return true
  if (words.wrong === null) return plain(before) !== plain(after)
  const had = new Set(numbersOf(before, 'requirement'))
  return numbersOf(after, 'requirement').some((n) => words.wrong!.has(n) && !had.has(n))
}
