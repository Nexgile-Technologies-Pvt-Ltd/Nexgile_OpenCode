/**
 * NXT-1: the content of an entry, exactly as it is sent (docs/specs/outside-actions.md).
 *
 * - `digestOf` is what a person says yes to: where it goes and every sign of it. The page gets it with the entry and sends it back; the
 *   program does the entry only while the digest of what is stored is the same.
 * - `plainText` reads a text of the other system that has no form in it. One with a form (bold letters, a table, a picture) is null: such a
 *   text is never written over as a whole, for a person would not see here what gets lost there.
 */
import { createHash } from 'node:crypto'
import type { OutsideActionKind, OutsideContent } from '@nexgile/platform-client'
import { visibleText } from '@nexgile/spec-model/outside-text'
import { readMarkdown, type Block, type Inline } from '../../trackers/markdown.ts'

/** What is written to, as the store has it. */
export interface TargetThere {
  what: 'project' | 'ticket' | 'page' | 'feedback'
  key: string | null
  name: string
  place: string | null
  type: string | null
  url: string | null
  /** A message of Feedback. */
  itemId?: string
  /** The project of the tracker here, and its id and the ticket's there. */
  trackerId?: string
  project?: string
  ticket?: string
  typeId?: string
  /** The page there, and its copy among the files here: who may not open that does not see the entry. */
  page?: string
  fileId?: string
}

export const NOTHING: OutsideContent = { title: null, text: null, status: null, was: null, after: null }

/** The same whatever order the keys have. */
export function digestOf(a: { kind: OutsideActionKind; connectionId: string | null; target: TargetThere; content: OutsideContent; version: number }): string {
  const { target: t, content: c } = a
  const told = [a.version, a.kind, a.connectionId, t.what, t.key, t.name, t.place, t.type, t.itemId ?? null, t.trackerId ?? null, t.project ?? null, t.ticket ?? null, t.typeId ?? null, t.page ?? null, c.title, c.text, c.status?.id ?? null, c.status?.name ?? null, c.was, c.after]
  return createHash('sha256').update(JSON.stringify(told)).digest('hex')
}

const isItsOwnAddress = (href: string, text: string) => href === text || href === `${text}/` || href === `mailto:${text}` || decodedOf(href) === decodedOf(text)
const decodedOf = (address: string) => {
  try {
    return decodeURI(address)
  } catch {
    return address
  }
}

/** The words of a text without any form; null for one that has a form. */
export function plainText(markdown: string): string | null {
  const lines: string[] = []
  for (const block of readMarkdown(markdown)) {
    if (block.is !== 'paragraph') return null
    let line = ''
    for (const w of block.words) {
      if (w === null) line += '\n'
      else if (w.bold || w.italic || w.strike || w.code || (w.href !== undefined && !isItsOwnAddress(w.href, w.text))) return null
      else line += w.text
    }
    lines.push(line)
  }
  return visibleText(lines.join('\n\n'))
}

/** A text as a person reads it, without its forms: one line for each paragraph, point and row. */
export function readableText(markdown: string): string {
  const words = (all: readonly Inline[]): string => all.map((w) => (w === null ? ' ' : w.text)).join('')
  const lines = (blocks: readonly Block[]): string[] =>
    blocks.flatMap((b): string[] => {
      switch (b.is) {
        case 'paragraph':
        case 'heading':
          return [words(b.words)]
        case 'quote':
          return lines(b.blocks)
        case 'list':
          return b.items.flatMap(lines)
        case 'table':
          return b.rows.map((row) => row.map((cell) => words(cell.words)).join(' | '))
        case 'code':
          return b.text.split('\n')
        case 'rule':
          return []
      }
    })
  return visibleText(lines(readMarkdown(markdown)).join('\n'))
}
