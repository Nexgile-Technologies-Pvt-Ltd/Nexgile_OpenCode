/**
 * The text of an API contract (DSI-1): the schema's `pre` with a line gutter beside it, so a finding's or a comment's
 * line is seen where it is. Lines do not wrap (a wrapped line would move the numbers below it away from their lines):
 * the block scrolls sideways, and the gutter stays in sight. The gutter is no part of the text: it is not selected,
 * copied or read out.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView, NodeView, ViewMutationRecord } from '@tiptap/pm/view'
import { gutterText } from '../../contracts/text'

export function createSourceBlockView(node: ProseMirrorNode, view: EditorView): NodeView {
  const doc = view.dom.ownerDocument
  const dom = doc.createElement('div')
  dom.className = 'spec-source-block'
  dom.dir = 'ltr'
  const gutter = doc.createElement('div')
  gutter.className = 'spec-source-gutter'
  gutter.contentEditable = 'false'
  gutter.setAttribute('aria-hidden', 'true')
  gutter.setAttribute('data-source-gutter', '')
  const lines = doc.createTextNode(gutterText(node))
  gutter.append(lines)
  const pre = doc.createElement('pre')
  pre.className = 'spec-source'
  dom.append(gutter, pre)
  return {
    dom,
    contentDOM: pre,
    update(next) {
      if (next.type !== node.type) return false
      const words = gutterText(next)
      if (lines.data !== words) lines.data = words
      return true
    },
    ignoreMutation: (mutation: ViewMutationRecord) => mutation.type !== 'selection' && !pre.contains(mutation.target as globalThis.Node),
  }
}
