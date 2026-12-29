/**
 * What a ```mermaid block shows (SPC-09 step 7), without the DOM: the drawing, the parser's error, or a note: a diagram type
 * `beautiful-mermaid` does not draw ("Shown on GitHub; no preview here"), over 50 KB of source, nothing in it to draw, or more than
 * the time that a drawing has (`diagram-drawer.ts`). The block's text is only read, never changed.
 */
import { unreadMermaidStatement } from '@nexgile/shared/utils/mermaid-source'
import { utf8Length } from '@nexgile/spec-editor/kinds'

export const MERMAID_PREVIEW_MAX_BYTES = 50 * 1024
/** The preview is drawn this long after the last keystroke. */
export const MERMAID_PREVIEW_DEBOUNCE_MS = 300

/** The diagram types `beautiful-mermaid` draws (its README, version 1.1). */
export const DRAWN_DIAGRAM_TYPES = ['graph', 'flowchart', 'sequenceDiagram', 'classDiagram', 'stateDiagram', 'stateDiagram-v2', 'erDiagram', 'xychart', 'xychart-beta'] as const

/** Why there is no drawing, where the text itself has no mistake. */
export type MermaidNote = 'notDrawn' | 'tooLarge' | 'tooSlow' | 'nothing'

export type MermaidPreview =
  /** `unread`: the first statement that is not in the drawing, because it could not be read. */
  | { kind: 'svg'; svg: string; unread: string | null }
  | { kind: 'error'; message: string }
  | { kind: MermaidNote }
  | { kind: 'empty' }

/** The diagram type: the first word of the first line that is not front matter, a comment or blank. */
export function diagramType(source: string): string | null {
  const lines = source.replace(/^﻿/, '').split(/\r?\n/)
  let i = 0
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, k) => k > 0 && l.trim() === '---')
    i = end === -1 ? 0 : end + 1
  }
  for (; i < lines.length; i++) {
    const line = lines[i]!.trim()
    if (!line || line.startsWith('%%')) continue
    return line.split(/[\s;]/)[0] ?? null
  }
  return null
}

/** On one line, without the stack, and short enough to stand under a drawing. */
function oneLine(text: string): string {
  const first = text.split('\n').map(l => l.trim()).find(Boolean) ?? ''
  return first.length > 240 ? `${first.slice(0, 239)}…` : first
}

/** What can be said before anything is drawn; null when it has to be tried. */
export function previewWithoutDrawing(source: string): MermaidPreview | null {
  if (utf8Length(source) > MERMAID_PREVIEW_MAX_BYTES) return { kind: 'tooLarge' }
  const type = diagramType(source)
  if (!type) return { kind: 'empty' }
  return (DRAWN_DIAGRAM_TYPES as readonly string[]).includes(type) ? null : { kind: 'notDrawn' }
}

/** The preview of `source`, drawn with `render` (SVG text; throws when the source does not parse). */
export function previewOf(source: string, render: (code: string) => string): MermaidPreview {
  const known = previewWithoutDrawing(source)
  if (known) return known
  try {
    const svg = render(source)
    // Words the renderer does not know it leaves out: without a box, a line or a word nothing is there to see
    return /<(?:text|rect|line|poly|circle|ellipse)\b/.test(svg.replace(/<defs>[\s\S]*?<\/defs>/g, '')) ? { kind: 'svg', svg, unread: oneLine(unreadMermaidStatement(source) ?? '') || null } : { kind: 'nothing' }
  } catch (error) {
    return { kind: 'error', message: oneLine(error instanceof Error ? error.message : String(error)) }
  }
}

const NOTE_KEYS: Record<MermaidNote, string> = {
  notDrawn: 'specs.designDocs.mermaid.notDrawn',
  tooLarge: 'specs.designDocs.mermaid.tooLarge',
  tooSlow: 'specs.designDocs.mermaid.tooSlow',
  nothing: 'specs.designDocs.mermaid.nothing',
}

/** The line under the block, or '' when there is nothing to say. */
export function previewMessage(preview: MermaidPreview, t: (key: string, values?: Record<string, unknown>) => string): string {
  switch (preview.kind) {
    case 'svg':
      return preview.unread === null ? '' : t('specs.designDocs.mermaid.unread', { text: preview.unread })
    case 'error':
      return preview.message ? t('specs.designDocs.mermaid.error', { message: preview.message }) : t('specs.designDocs.mermaid.errorUnknown')
    case 'empty':
      return ''
    default:
      return t(NOTE_KEYS[preview.kind])
  }
}
