/**
 * SOU-2: where a flag of a proposed page stands: in the text that the agent wrote (`textUnder`, before the proposal is kept), and in the live document
 * once the page is there (`placeFlags`). There the text waits as suggestions, which `toMarkdown` leaves out, so its blocks are read as they
 * are in the editor. A flag stands at the words it quotes in the line of its criterion; without a quote at the whole line. One whose line
 * is not there has no place, and becomes a comment on the whole document.
 */
import { COMMENT_LIMITS } from '@nexgile/platform-client'
import type { SpecAnchor, SpecDocumentKind } from '@nexgile/spec-editor'
import type { CollabDocAdapter } from '@nexgile/spec-editor'
import { wordsOf, type SourceAnchor } from '@nexgile/spec-model'
import { quoteForms } from '../../mcp/tools/quote-forms.ts'
import type { LiveDoc } from '../rule-ids.ts'

const folded = (text: string) => wordsOf(text).join(' ')

/** The lines of the text that a place of it has: its own, and of a heading all that stands under it. */
export function textUnder(markdown: string, anchor: Pick<SourceAnchor, 'kind' | 'line' | 'endLine'>): string {
  const lines = markdown.split(/\r?\n/)
  if (anchor.kind !== 'heading') return lines.slice(anchor.line - 1, anchor.endLine).join('\n')
  const level = (line: string) => /^ {0,3}(#{1,6})[ \t]/.exec(line)?.[1]!.length ?? 0
  const own = level(lines[anchor.line - 1] ?? '') || 6
  let end = anchor.line
  while (end < lines.length && !(level(lines[end]!) > 0 && level(lines[end]!) <= own)) end++
  return lines.slice(anchor.line - 1, end).join('\n')
}

/** Whether the words stand in this part of the text, however they were copied. */
export const holdsQuote = (text: string, quote: string): boolean => {
  const words = folded(quote)
  return words !== '' && quoteForms({ exact: quote }).some(({ quote: form }) => text.includes(form.exact) || folded(text).includes(folded(form.exact)))
}

/** What is looked for in the document. */
export interface FlagPlace {
  anchor: string
  anchorText: string
  quote: string | null
}

interface Block {
  /** Where its text begins. */
  from: number
  text: string
  /** Of a heading its level, 0 for any other block. */
  level: number
}

/** Where a flag stands, and the words of its whole line (`markOf`). */
export interface PlacedFlag {
  anchor: SpecAnchor
  line: string
  /** The words of the heading that it stands at, all of it; null at any other place (`belowHeading`). */
  heading: string | null
}

/** The words of a quote with anything between them that is no letter and no digit: marks, a line that was broken elsewhere. */
function patternOf(quote: string): RegExp | null {
  const words = wordsOf(quote)
  return words.length === 0 ? null : new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^\\p{L}\\p{N}]+'), 'iu')
}

function quoteIn(text: string, quote: string): { from: number; to: number } | null {
  for (const { quote: form } of quoteForms({ exact: quote })) {
    const at = text.indexOf(form.exact)
    if (at >= 0) return { from: at, to: at + form.exact.length }
  }
  const found = patternOf(quote)?.exec(text)
  return found ? { from: found.index, to: found.index + found[0].length } : null
}

/** The block that begins with the ID, else the one that says the words of the place; the headings first for the words of a heading. */
function blockOf(blocks: readonly Block[], { anchor, anchorText }: FlagPlace): number {
  const isHeading = anchor.startsWith('#')
  const words = folded(anchorText)
  if (!isHeading) {
    const id = anchor.replace(/~\d{1,6}$/, '')
    const begins = new RegExp(`^\\s*${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}.-]*\\d)`, 'iu')
    const named = blocks.findIndex((b) => begins.test(b.text))
    if (named >= 0) return named
  }
  if (words === '') return -1
  const kept = blocks.map((b, i) => ({ i, level: b.level, words: folded(b.text) })).filter((b) => (b.level > 0) === isHeading)
  return (kept.find((b) => b.words === words) ?? kept.find((b) => b.words !== '' && (b.words.includes(words) || (words.length > 40 && words.includes(b.words)))))?.i ?? -1
}

/** Where each flag stands in the live document; null for one whose line is not there. */
export function placeFlags(live: LiveDoc, adapter: CollabDocAdapter, kind: SpecDocumentKind, flags: readonly FlagPlace[]): Array<PlacedFlag | null> {
  const blocks: Block[] = []
  adapter.read(live, kind).descendants((node, pos) => {
    if (!node.isTextblock) return true
    // a leaf that is no text counts as one character, so that a place in the text is one in the document
    blocks.push({ from: pos + 1, text: node.textBetween(0, node.content.size, undefined, '\ufffc'), level: node.type.name === 'heading' ? Number(node.attrs.level ?? 1) : 0 })
    return false
  })
  const ranges = flags.map((flag) => {
    const i = blockOf(blocks, flag)
    const line = blocks[i]
    if (!line) return null
    const whole = { from: line.from, to: line.from + Math.min(line.text.length, COMMENT_LIMITS.quoteExact), line: line.text, heading: line.level > 0 ? line.text : null }
    if (flag.quote === null) return whole
    let end = i + 1
    if (line.level > 0) while (end < blocks.length && !(blocks[end]!.level > 0 && blocks[end]!.level <= line.level)) end++
    // the paragraphs of an item stand in blocks of their own under its first line
    else end = Math.min(blocks.length, i + 1 + ITEM_BLOCKS)
    for (const block of blocks.slice(i, end)) {
      if (block !== line && line.level === 0 && (block.level > 0 || BEGINS_WITH_ID.test(block.text))) break
      const at = quoteIn(block.text, flag.quote)
      if (at) return { from: block.from + at.from, to: block.from + at.to, line: block.text, heading: block.level > 0 && block.text.slice(at.from, at.to).trim() === block.text.trim() ? block.text : null }
    }
    return whole
  })
  const found = ranges.flatMap((r) => (r && r.from < r.to ? [r] : []))
  const anchors = adapter.anchorsAt(live, kind, found)
  let next = 0
  return ranges.map((r) => (r && r.from < r.to ? { anchor: anchors[next++]!, line: r.line, heading: r.heading } : null))
}

/** Of a line without a level: how many blocks after it are looked at. */
const ITEM_BLOCKS = 6
const BEGINS_WITH_ID = /^\s*(?:REQ|AC)-[A-Z0-9-]*\d/i
