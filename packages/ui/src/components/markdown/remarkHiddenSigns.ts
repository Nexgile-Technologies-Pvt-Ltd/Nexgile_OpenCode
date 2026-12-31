/**
 * Signs of hidden values in Markdown (CTL-13): where a rule of the organisation kept a value from the model, the text has `[email 1 kfzqt]`. A person reads
 * "[hidden: email address]" there (HiddenSign.tsx). In code, and where the text is copied from its message, the sign stays as it is.
 */
import type { Plugin } from 'unified'
import type { Parent, PhrasingContent, Root } from 'mdast'
import { signPieces } from '@nexgile/shared/message-rules/signs'

/** The hast element (and react-markdown component name) that a sign renders as, and what it carries. */
export const HIDDEN_SIGN_ELEMENT = 'hidden-sign'
export const HIDDEN_SIGN_KIND = 'data-hidden-kind'
export const HIDDEN_SIGN_NUMBER = 'data-hidden-number'

function walk(parent: Parent): void {
  parent.children = parent.children.flatMap((child) => {
    if ('children' in child) walk(child as Parent)
    if (child.type !== 'text' || !child.value.includes('[')) return [child]
    const pieces = signPieces(child.value)
    if (pieces.length === 1 && typeof pieces[0] === 'string') return [child]
    return pieces.map((piece) => (typeof piece === 'string' ? { type: 'text', value: piece } : {
      type: 'hiddenSign', children: [], data: { hName: HIDDEN_SIGN_ELEMENT, hProperties: { [HIDDEN_SIGN_KIND]: piece.kind, [HIDDEN_SIGN_NUMBER]: piece.number } },
    }) as unknown as PhrasingContent)
  })
}

const remarkHiddenSigns: Plugin<[], Root> = () => (tree: Root) => walk(tree)
export default remarkHiddenSigns
