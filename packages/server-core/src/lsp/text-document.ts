/**
 * The text of a document the editor has open, kept in step with its edits, so a server that
 * wants the whole text on every change (TextDocumentSyncKind.Full) or one that starts after the
 * file was opened gets the current content.
 */

import type { LspContentChange } from '@nexgile/shared/protocol'

/** Offset (UTF-16 code units) of a 1-based line and column; positions past the end are clamped. */
export function offsetAt(text: string, line: number, column: number): number {
  let offset = 0
  for (let current = 1; current < line; current++) {
    const next = text.indexOf('\n', offset)
    if (next < 0) return text.length
    offset = next + 1
  }
  const lineEnd = text.indexOf('\n', offset)
  const end = lineEnd < 0 ? text.length : lineEnd
  return Math.min(offset + Math.max(0, column - 1), end)
}

/** Applies the editor's changes in order, each against the text the previous one left. */
export function applyContentChanges(text: string, changes: readonly LspContentChange[]): string {
  let result = text
  for (const change of changes) {
    if (!change.range) {
      result = change.text
      continue
    }
    const start = offsetAt(result, change.range.startLine, change.range.startColumn)
    const end = Math.max(start, offsetAt(result, change.range.endLine, change.range.endColumn))
    result = result.slice(0, start) + change.text + result.slice(end)
  }
  return result
}

export interface OpenDocument {
  root: string
  path: string
  uri: string
  languageId: string
  version: number
  text: string
  /** Windows / clients that have it open, each with the text it shows: it closes when the last one does */
  owners: Map<string, string>
  /** Servers it was opened in (keys from LspManager) */
  servers: Set<string>
}
