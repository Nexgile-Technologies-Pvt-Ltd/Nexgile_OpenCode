/**
 * The spec sections a drift check may propose to update (SAG-06 step 5): a heading of level 2 to 6 that appears once
 * in its document, with the blocks under it down to the next heading of the same or a higher level. Pure: SPC-15's
 * top-level blocks (`splitSpecBlocks`, so a `#` line inside a code fence is no heading), no database.
 */
import { splitSpecBlocks, type SpecDocumentKind } from '@nexgile/spec-editor'
import { driftHeadingKey } from '@nexgile/spec-model/agent-jobs-drift'
import { blockKey, headingLevel } from '../specs/agent-jobs/block-diff.ts'

/** The headings a spec update may name: level 2 or deeper, once in the document (as `driftHeadingKey` compares them). */
export function driftHeadings(markdown: string, kind: SpecDocumentKind): string[] {
  const seen = new Map<string, number>()
  for (const block of splitSpecBlocks(markdown, kind)) {
    if (headingLevel(block) < 2) continue
    const key = driftHeadingKey(blockKey(block))
    if (key) seen.set(key, (seen.get(key) ?? 0) + 1)
  }
  return [...seen].filter(([, n]) => n === 1).map(([key]) => key)
}

/**
 * The section under `heading` as blocks `[from, to)` of `splitSpecBlocks(markdown)`: its heading block and the blocks
 * down to the next heading of the same or a higher level. Null when the heading is not one of `driftHeadings`.
 */
export function driftSectionRange(markdown: string, kind: SpecDocumentKind, heading: string): { from: number; to: number } | null {
  if (!driftHeadings(markdown, kind).includes(heading)) return null
  const blocks = splitSpecBlocks(markdown, kind)
  const from = blocks.findIndex((b) => headingLevel(b) >= 2 && driftHeadingKey(blockKey(b)) === heading)
  if (from < 0) return null
  const level = headingLevel(blocks[from]!)
  let to = from + 1
  while (to < blocks.length) {
    const l = headingLevel(blocks[to]!)
    if (l > 0 && l <= level) break
    to++
  }
  return { from, to }
}

/**
 * `section` with its own heading at `level` and the headings under it moved by as much: a reply that wrote the section
 * of a `####` with a `###` would take it, and all that follows it, out of its chapter.
 */
function atLevel(section: string, kind: SpecDocumentKind, level: number): string {
  const by = level - headingLevel(section.split('\n', 1)[0] ?? '')
  if (by === 0) return section
  return splitSpecBlocks(section, kind)
    .map((block) => {
      const old = headingLevel(block)
      return old === 0 ? block : block.replace(/^( {0,3})#+/, `$1${'#'.repeat(Math.min(6, Math.max(1, old + by)))}`)
    })
    .join('')
}

/**
 * `markdown` with the section under `heading` replaced by `section` (its heading line first; the old heading line is
 * kept when `section` starts without it, and the section keeps its level). Null when the heading is not one of
 * `driftHeadings`.
 */
export function replaceDriftSection(markdown: string, kind: SpecDocumentKind, heading: string, section: string): string | null {
  const range = driftSectionRange(markdown, kind, heading)
  if (!range) return null
  const blocks = splitSpecBlocks(markdown, kind)
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n'
  let body = section.replace(/\r\n?/g, '\n').replace(/^\n+/, '').replace(/(?<!\s)\s+$/, '')
  const own = headingLevel(blocks[range.from]!)
  const firstLine = body.split('\n', 1)[0] ?? ''
  const first = headingLevel(firstLine)
  // Another heading that is deeper is the first one under the section's own, which the reply left out
  if (first === 0 || (first > own && driftHeadingKey(firstLine) !== heading)) body = `${blockKey(blocks[range.from]!)}\n\n${body}`
  else body = atLevel(body, kind, own)
  if (eol === '\r\n') body = body.replace(/\n/g, '\r\n')
  const after = blocks.slice(range.to).join('')
  return `${blocks.slice(0, range.from).join('')}${body}${eol}${after ? eol : ''}${after}`
}
