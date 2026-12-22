/**
 * The Markdown of the open document with its line map, once for each state of it: the checks (`runner.ts`) and the
 * sources (`sources/useRequirementSources.ts`) both read the text a moment after somebody typed.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { serializeSpecDocWithLines } from '@nexgile/spec-editor/codec'

let last: { doc: ProseMirrorNode; out: { markdown: string; blockLines: number[] } } | null = null

/** `serializeSpecDocWithLines(doc)`, kept for the last document asked for. */
export function serializedDoc(doc: ProseMirrorNode): { markdown: string; blockLines: number[] } {
  if (last?.doc !== doc) last = { doc, out: serializeSpecDocWithLines(doc) }
  return last.out
}
