/**
 * The Markdown of the open document with its line map, once for each state of it: the checks (`runner.ts`) and the
 * sources (`sources/useRequirementSources.ts`) both read the text a moment after somebody typed.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { serializeSpecDocWithLines, type SerializedLines } from '@nexgile/spec-editor/codec'

let last: { doc: ProseMirrorNode; out: SerializedLines } | null = null

/** `serializeSpecDocWithLines(doc)`, kept for the last document asked for. */
export function serializedDoc(doc: ProseMirrorNode): SerializedLines {
  if (last?.doc !== doc) last = { doc, out: serializeSpecDocWithLines(doc) }
  return last.out
}
