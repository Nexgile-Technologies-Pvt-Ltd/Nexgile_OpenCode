/**
 * EAS-5: the passage that a result was found in, for the page that shows it beside the results: its text as it was read, with its line breaks
 * and the words marked, cut around the first of them when it is long. Rights were asked by what found it: only ids that a search of this
 * transaction answered come here.
 */
import type { OrgTx } from '@nexgile/db'
import { SEARCH_EVERYWHERE_LIMITS, type SpecsSearchSnippet } from '@nexgile/platform-client'
import { unbreakTags } from '../../../text-search/breaks.ts'
import { markWords, type QuestionQueries } from '../../../text-search/store.ts'
import type { Question } from '../../../text-search/words.ts'
import { texts } from '../query.ts'

/** Marks that one passage can hold. */
const MARKS_MAX = 200

/** A passage of the index by its id, or the text itself. */
export type PassageSource = { chunk: string } | { text: string }

/** The passages of `sources`, in their order; null for one that went meanwhile. */
export async function passagesAround(tx: OrgTx, sources: ReadonlyArray<PassageSource | null>, asked: QuestionQueries | null, marks: Question['marks']): Promise<Array<SpecsSearchSnippet | null>> {
  const ids = sources.flatMap((s) => (s && 'chunk' in s && /^\d+$/.test(s.chunk) ? [s.chunk] : []))
  const rows = ids.length === 0 ? [] : await tx.named('specs.search.around')<{ id: string; text: string }>`
    select id::text as id, text from spec_search_chunks where org_id = ${tx.orgId} and id = any(${texts(ids)}::bigint[])`
  const byId = new Map(rows.map((r) => [r.id, r.text]))
  const read = sources.map((s) => (s === null ? '' : unbreakTags('text' in s ? s.text : (byId.get(s.chunk) ?? '')).replace(/\n{3,}/g, '\n\n').trim()))
  const places = asked ? await markWords(tx, read, asked, marks) : read.map(() => [])
  return read.map((text, i) => (text === '' ? null : windowAround(text, places[i]!)))
}

/** `text` with at most `max` characters: from a little before its first mark on, from space to space, with an ellipsis where it is cut. */
export function windowAround(text: string, marks: ReadonlyArray<[number, number]>, max: number = SEARCH_EVERYWHERE_LIMITS.aroundChars): SpecsSearchSnippet {
  if (text.length <= max) return { text, marks: marks.slice(0, MARKS_MAX) }
  const room = max - 2
  let from = Math.max(0, Math.min((marks[0]?.[0] ?? 0) - Math.floor(room / 4), text.length - room))
  if (from > 0) from = afterSpace(text, from, marks[0]?.[0] ?? from)
  let to = Math.min(text.length, from + room)
  if (to < text.length) to = beforeSpace(text, to, from)
  const lead = from > 0 ? '…' : ''
  const shift = lead.length - from
  return {
    text: `${lead}${text.slice(from, to)}${to < text.length ? '…' : ''}`,
    marks: marks.filter(([start, end]) => start >= from && end <= to).slice(0, MARKS_MAX).map(([start, end]) => [start + shift, end + shift]),
  }
}

/** The start of the next word, not after `last`, or `at` where no space comes soon (Chinese, a long address). */
function afterSpace(text: string, at: number, last: number): number {
  const space = text.slice(at, Math.min(at + 60, last)).search(/\s/u)
  return space >= 0 ? at + space + 1 : wholeCharacter(text, at)
}

function beforeSpace(text: string, at: number, first: number): number {
  const from = Math.max(first, at - 60)
  const space = text.slice(from, at).search(/\s\S*$/u)
  return space > 0 ? from + space : wholeCharacter(text, at)
}

/** Never between the halves of a surrogate pair. */
const wholeCharacter = (text: string, at: number): number => (/[\uDC00-\uDFFF]/.test(text[at] ?? '') && at > 0 ? at - 1 : at)
