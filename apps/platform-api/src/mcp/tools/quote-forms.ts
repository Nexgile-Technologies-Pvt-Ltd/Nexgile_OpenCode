/**
 * AGT-2: the forms of a quoted passage that `suggest_spec_change` and `comment_on_document` look for, in order. A
 * client reads a document as Markdown (`read_spec_document`) and quotes it with its marks (`## Introduction`,
 * `1. WHEN …`, `**User Story:**`), but an anchor is the document's text, which holds none of them: the quote is tried
 * as written, then without each line's leading block marker, then also without bold markers and code ticks
 * (`markdownTextLevels`, as SAG-09's proposals do). Then each of those again with the indentation of continuation lines
 * removed: a list item's sentence that runs onto the next line of the Markdown (`- … stores an invitation and\n  queues
 * its email`) is one paragraph whose text holds the line break without the indentation (SYNC-2.1: real models quote
 * such sentences whole, and every one was refused). The prefix and the suffix are taken to the same level as the quote; a
 * replacement text loses its block markers with it and keeps its bold words and code, which the document formats
 * (`proposeSuggestion`'s `markdown`). Last come the forms whose prefix and suffix have one line ending between two blocks, as the
 * document's text has: the Markdown has a blank line there (`#### Acceptance Criteria\n\n1. WHEN …`), and a client may
 * leave the line ending out. Without them the block beside it never told one repeated heading from the others. A quote
 * with the pipes of a table (`| batch.size | 500 |`) is also looked for as the document's text has it, one cell to a line,
 * and then without its prefix and suffix, which only choose between places that the quote alone tells apart. A passage
 * with a link (`[Sign in](/.nexgile/features/sign-in.md)`) is looked for with the words of the link alone (WLK-1). A form
 * that is empty or repeats an earlier one is left out. One that changes nothing stays: where the passage is found, the
 * suggestion is refused for that (`replacesNothing`) and not for a passage that is not there.
 */
import { markdownTextLevels } from '@nexgile/shared/specs/agent-chat-prompt'
import { isTableDelimiterRow } from '@nexgile/spec-editor/lines'
import { splitTableRow } from '@nexgile/spec-editor/tables'
import { ApiError } from '../../http/errors.ts'

export interface QuotedPassage {
  exact: string
  prefix?: string
  suffix?: string
}

export interface QuoteForm {
  quote: QuotedPassage
  /** The replacement with the quote's block markers and indentation, or without them (only when one was given). */
  text?: string
  /** The quote was read as cells of a table, and `text` lost the pipes around a single one. */
  cells?: true
}

/** The forms to try, in order (see the file comment). With `replacement`, a form whose quote equals it is left out. */
export function quoteForms(quote: QuotedPassage, replacement?: string): QuoteForm[] {
  const isLinked = [quote.exact, quote.prefix, quote.suffix].some((s) => s !== undefined && linkWords(s) !== s)
  const levels = (s: string, words: (level: string) => string = linkWords): string[] => {
    const marks = markdownTextLevels(s)
    const all = [...marks, ...marks.map(unindented)]
    return isLinked ? [...all, ...all.map(words)] : all
  }
  const exact = levels(quote.exact)
  const prefix = quote.prefix !== undefined ? levels(quote.prefix) : null
  const suffix = quote.suffix !== undefined ? levels(quote.suffix) : null
  // a link of the replacement stays one: the document writes it as it is there
  const text = replacement !== undefined ? levels(replacement, (level) => level) : null
  const forms: QuoteForm[] = []
  const seen = new Set<string>()
  // of every three levels, the last one has no inline marks: the one before it says what the client wrote
  const marked = (level: string[], i: number) => level[i % 3 === 2 ? i - 1 : i]!
  const add = (q: QuotedPassage, i: number) => {
    if (!q.exact.trim()) return
    const key = JSON.stringify([q.exact, q.prefix ?? null, q.suffix ?? null])
    if (seen.has(key)) return
    seen.add(key)
    forms.push({ quote: q, ...(text ? { text: marked(text, i) } : {}) })
  }
  const passages = exact.map((words, i): QuotedPassage => ({ exact: words, ...(prefix ? { prefix: prefix[i]! } : {}), ...(suffix ? { suffix: suffix[i]! } : {}) }))
  passages.forEach(add)
  if (prefix || suffix) {
    // the marks say that another block begins there, also where the client wrote no line ending
    const newBlockAfterPrefix = BLOCK_START.test(quote.exact)
    const newBlockAtSuffix = BLOCK_START.test(quote.suffix ?? '') || HEADING_AT_END.test(quote.exact)
    passages.forEach((q, i) =>
      add(
        {
          exact: q.exact,
          ...(q.prefix !== undefined ? { prefix: newBlockAfterPrefix && q.prefix ? `${oneLineEnding(q.prefix).replace(/\n$/, '')}\n` : oneLineEnding(q.prefix) } : {}),
          ...(q.suffix !== undefined ? { suffix: newBlockAtSuffix && q.suffix ? `\n${oneLineEnding(q.suffix).replace(/^\n/, '')}` : oneLineEnding(q.suffix) } : {}),
        },
        i,
      ),
    )
  }
  // several paragraphs or criteria: the text has one line ending where the Markdown has a blank line
  if (/\n[ \t]*\n/.test(quote.exact.trim())) passages.forEach((q, i) => add({ ...q, exact: oneLineEnding(q.exact.trim()) }, i))
  exact.forEach((words, i) => {
    const cells = cellsOf(words)
    if (!cells) return
    const key = JSON.stringify([cells.join('\n'), null, null])
    if (cells.join('').trim() === '' || seen.has(key)) return
    seen.add(key)
    const written = text && marked(text, i)
    forms.push({ quote: { exact: cells.join('\n') }, ...(written !== null ? { text: cells.length === 1 ? withoutEdges(written, words) : written } : {}), cells: true })
  })
  return forms
}

/** The cells of a passage copied from a table's Markdown, in order; null when it has no pipe between or around cells. */
function cellsOf(words: string): string[] | null {
  if (!/(?<!\\)\|/.test(words)) return null
  return words
    .split('\n')
    .filter((line) => line.trim() !== '' && !isTableDelimiterRow(line))
    .flatMap((line) => splitTableRow(line).map((cell) => cell.trim().replaceAll('\\|', '|')))
}

/** The text for a single cell without the pipes that the quote has at its edges too. */
function withoutEdges(text: string, quote: string): string {
  let out = text.trim()
  if (/^\s*\|/.test(quote)) out = out.replace(/^\|/, '')
  if (/(?<!\\)\|\s*$/.test(quote)) out = out.replace(/(?<!\\)\|$/, '')
  return out.trim()
}

/** A block marker at the start of a passage: a heading's `#`s, a quote's `>`, a list item's bullet or number. */
const BLOCK_START = /^\s*(?:#{1,6}[ \t]|>|(?:[-*+]|\d{1,9}[.)])[ \t])/
/** A passage whose last line is a heading: whatever follows is another block. */
const HEADING_AT_END = /(?:^|\n) {0,3}#{1,6}[ \t][^\n]*$/

/** The text with one line ending where the Markdown has blank lines. */
const oneLineEnding = (s: string): string => s.replace(/\n(?:[ \t]*\n)+/g, '\n')

/** A link of the Markdown, without a picture's `!`: its words, and an address with at most one pair of brackets in it. */
const LINK = /(?<!!)\[((?:\\.|[^\]\\\n])+)\]\((?:<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:[ \t]+"[^"\n]*")?\)/g
/** WLK-1: the words of the links in place of the links: the document's text has no address. The pages of a run link to one another in every paragraph. */
const linkWords = (s: string): string => s.replace(LINK, '$1')

/** The text with the indentation at the start of each line after the first removed. */
const unindented = (s: string): string => s.replace(/\n[ \t]+/g, '\n')

/**
 * Runs `attempt` with each form until one's passage is found: `anchor_not_found` tries the next form, any other answer
 * (made, ambiguous, refused) is the answer. When none is found, the first refusal answers (it names the quote as the
 * client wrote it).
 */
export async function firstFoundForm<T>(forms: readonly QuoteForm[], attempt: (form: QuoteForm) => Promise<T>): Promise<T> {
  let refusal: unknown = null
  for (const form of forms) {
    try {
      return await attempt(form)
    } catch (err) {
      if (!(err instanceof ApiError && err.code === 'anchor_not_found')) throw err
      refusal ??= err
    }
  }
  throw refusal ?? new ApiError('anchor_not_found', undefined, { details: { reason: 'not_found' } })
}

/** The end of a sentence or of a part of one, with the marks and brackets that close there. */
const SENTENCE_END = /[.!?…:;,][*_"'”’»)\]]*$/u
/** A word, with the marks and brackets that open there, in a script that puts spaces between words. */
const WORD_START = /^[*_"'“‘«(\[]*(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}])\p{L}/u

/**
 * A text to insert after `quoted`, with the space between two sentences that a model leaves out: "The oldest goes first."
 * and "Severe ones before it." would become one word in the document. Every other text stays as written ("s" after "page").
 */
export function insertedAfter(quoted: string, text: string): string {
  return SENTENCE_END.test(quoted) && WORD_START.test(text) ? ` ${text}` : text
}
