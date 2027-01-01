/**
 * A change that somebody made in a copy of a document, as a suggestion or a comment in the document itself: in a Word file
 * that came back (SGN-3.3), or in the published page (SRC-18). `returned-places.ts` says where it goes.
 */
import { COMMENT_LIMITS, type ReturnedItem } from '@nexgile/platform-client'
import { placedTexts, serializeSpecDoc, type PlacedText, type SpecAnchor } from '@nexgile/spec-editor'
import { ApiError } from '../../http/errors.ts'
import { createBlockSuggestion, makeSuggestion, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'

export type PlacedAnchor = NonNullable<ReturnedItem['anchor']>

export const anchorOf = (a: SpecAnchor): PlacedAnchor => ({ start: a.start, end: a.end, quote: a.quote.exact ? a.quote : null, ...(a.alike && { alike: a.alike }) }) as PlacedAnchor

/** As much of a range as a quote holds. */
export const quotable = (range: { from: number; to: number } | null) => (range && range.to > range.from ? { from: range.from, to: Math.min(range.to, range.from + COMMENT_LIMITS.quoteExact) } : null)
/** The whole text of a block. */
export const textRange = (block: PlacedText | null) => (block?.textual ? quotable({ from: block.positions[0]!, to: block.positions.at(-1)! }) : null)

/** The block that a change is in. */
export interface ChangeTarget {
  /** Its text, and how many blocks stand before it. */
  block: { text: string; index: number; topLevel: boolean }
  /** All of its text. */
  around: PlacedAnchor | null
  /** New paragraphs stand beside the list, the table or the quote that the block is at the end of, and not in it. */
  outside?: boolean
}

/** Whether a block is the last, or the first, of the list, the table or the quote that it stands in: `beside` is a place of its own there. */
export function atEdge(doc: Parameters<typeof placedTexts>[0], blocks: readonly PlacedText[], index: number, beside: 'after' | 'before'): boolean {
  const top = (i: number) => (blocks[i] ? doc.resolve(blocks[i].positions[0]!).index(0) : null)
  return top(index) !== top(beside === 'after' ? index + 1 : index - 1)
}

export interface NewBlock {
  text: string
  level: number
}

export interface PlacedChange {
  id: string
  kind: 'insert' | 'delete' | 'replace'
  /** `after` and `before`: new paragraphs beside the block; `whole`: the block is taken out; null: a change inside it. */
  paragraph: 'after' | 'before' | 'whole' | null
  text: string
  anchor: PlacedAnchor
  /** The new paragraphs, where some are headings (`level` 1 to 6); else they are in `text`, with an empty line between them. */
  blocks?: readonly NewBlock[]
  note?: string
}

const sha256 = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

/** The same change is the same suggestion, so that two calls at once cannot make two of it. */
export function ownSuggestionId(documentId: string, key: string): string {
  const hex = sha256(`${documentId} ${key}`)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** The suggestion's id; null when the document cannot hold it as a suggestion. */
export async function suggestChange(env: SuggestionsEnv, orgId: string, author: SuggestionActor, documentId: string, change: PlacedChange, target: ChangeTarget): Promise<string | null> {
  const { id, paragraph, text, anchor } = change
  const note = change.note === undefined ? {} : { note: change.note }
  try {
    const outside = target.outside === true && (paragraph === 'after' || paragraph === 'before') ? paragraph : null
    if (paragraph && (target.block.topLevel || outside)) {
      const made = await createBlockSuggestion(env, author, orgId, documentId, {
        id,
        ...note,
        place: (doc) => {
          // the block, wherever the items before this one moved it
          const near = placedTexts(doc)
            .map((b, i, all) => ({ b, away: Math.abs(i - target.block.index), there: b.topLevel || (outside !== null && atEdge(doc, all, i, outside)) }))
            .filter(({ b, there }) => there && b.text === target.block.text)
            .sort((a, b) => a.away - b.away)[0]
          if (!near) return null
          const at = doc.resolve(near.b.positions[0]!)
          if (paragraph === 'whole') return { from: at.before(1), to: at.after(1), markdown: '' }
          const beside = paragraph === 'before' ? at.before(1) : at.after(1)
          return { from: beside, to: beside, markdown: asMarkdown(change.blocks ?? text.split(/\n{2,}/).map((paragraph) => ({ text: paragraph, level: 0 }))) }
        },
      })
      return 'skipped' in made ? null : id
    }
    if (paragraph === 'after' || paragraph === 'before') return null
    await makeSuggestion(
      env,
      author,
      orgId,
      documentId,
      { kind: paragraph === 'whole' ? 'delete' : change.kind, anchor: { relative: { start: anchor.start, end: anchor.end }, ...(anchor.quote ? { quote: anchor.quote } : {}) }, ...(change.kind === 'delete' ? {} : { text }), ...note },
      undefined,
      id,
    )
    return id
  } catch (err) {
    if (err instanceof ApiError && ['validation_failed', 'anchor_not_found', 'anchor_ambiguous'].includes(err.code)) return null
    throw err
  }
}

/** New paragraphs and headings as Markdown: their text means nothing but itself. */
function asMarkdown(blocks: readonly NewBlock[]): string {
  const content = blocks.map(({ text, level }) => ({
    ...(level > 0 ? { type: 'heading', attrs: { level } } : { type: 'paragraph' }),
    content: text.split('\n').flatMap((line, i) => [...(i > 0 ? [{ type: 'hardBreak' }] : []), ...(line ? [{ type: 'text', text: line }] : [])]),
  }))
  return serializeSpecDoc({ type: 'doc', content })
}

/** Splits a text that is longer than one comment, between two words where it can. */
export function pieces(text: string, max: number): string[] {
  const out: string[] = []
  let rest = text
  while (rest.length > max) {
    const window = rest.slice(0, max)
    const gap = Math.max(window.lastIndexOf('\n'), window.lastIndexOf(' '))
    // never between the two halves of one character
    const at = gap > max / 2 ? gap : /[\uD800-\uDBFF]$/.test(window) ? max - 1 : max
    out.push(rest.slice(0, at).trimEnd())
    rest = rest.slice(at).trimStart()
  }
  if (rest) out.push(rest)
  return out
}
