/**
 * What the preview of a ```mermaid fence shows (SPC-09 step 7), without the DOM: the drawing, the parser's error, a
 * note for a diagram type `beautiful-mermaid` does not draw ("Shown on GitHub; no preview here"), or a note for a
 * diagram over 50 KB of source. The drawing is the chat's (`renderInlineMermaidSvg`: `beautiful-mermaid`, then
 * DOMPurify with its SVG profiles); the fence's text is only read, never changed.
 */
import { utf8Length } from '@nexgile/spec-editor'

export const MERMAID_PREVIEW_MAX_BYTES = 50 * 1024
/** The preview is drawn this long after the last keystroke. */
export const MERMAID_PREVIEW_DEBOUNCE_MS = 300

/** The diagram types `beautiful-mermaid` draws (its README, version 1.1). */
export const DRAWN_DIAGRAM_TYPES = ['graph', 'flowchart', 'sequenceDiagram', 'classDiagram', 'stateDiagram', 'stateDiagram-v2', 'erDiagram', 'xychart', 'xychart-beta'] as const

export type MermaidPreview =
  | { kind: 'svg'; svg: string }
  | { kind: 'error'; message: string }
  | { kind: 'notDrawn'; type: string }
  | { kind: 'tooLarge' }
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

/** The parser's message on one line, without the stack. */
export function errorLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const first = message.split('\n').map(l => l.trim()).find(Boolean) ?? ''
  return first.length > 240 ? `${first.slice(0, 239)}…` : first
}

/** The preview of `source`, drawn with `render` (cleaned SVG text; throws when the source does not parse). */
export function previewOf(source: string, render: (code: string) => string): MermaidPreview {
  if (utf8Length(source) > MERMAID_PREVIEW_MAX_BYTES) return { kind: 'tooLarge' }
  const type = diagramType(source)
  if (!type) return { kind: 'empty' }
  if (!(DRAWN_DIAGRAM_TYPES as readonly string[]).includes(type)) return { kind: 'notDrawn', type }
  try {
    const svg = render(source)
    // nothing left after cleaning (or no DOM): shown as an error rather than a blank block
    return svg ? { kind: 'svg', svg } : { kind: 'error', message: '' }
  } catch (error) {
    return { kind: 'error', message: errorLine(error) }
  }
}

/**
 * What the block shows after a new preview: an error keeps the last drawing (and shows the error under it); anything
 * else replaces it.
 */
export function nextShown(last: { svg: string | null }, preview: MermaidPreview): { svg: string | null; error: string | null; note: 'notDrawn' | 'tooLarge' | null } {
  switch (preview.kind) {
    case 'svg':
      return { svg: preview.svg, error: null, note: null }
    case 'error':
      return { svg: last.svg, error: preview.message, note: null }
    case 'notDrawn':
      return { svg: null, error: null, note: 'notDrawn' }
    case 'tooLarge':
      return { svg: null, error: null, note: 'tooLarge' }
    case 'empty':
      return { svg: null, error: null, note: null }
  }
}
