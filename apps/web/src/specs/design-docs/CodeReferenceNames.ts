/**
 * A reference to code reads as its file and its lines (DGN-3): `#[[file:acme/shop//services/orders/src/cancel-order.ts#L7-L14]]` stands
 * in the text as `cancel-order.ts:7-14`. A design names its code behind each statement, and forty whole addresses between the
 * words of a page leave nobody the thread.
 *
 * Only decorations: the document's text is the whole reference, so what is stored, copied and searched is what it always was. What is not
 * seen is drawn without a size and not left out: beside text with `display: none` a browser deletes and writes in the wrong place.
 * What is said of it is in `code-reference-text.ts`, and the title has all of it. While somebody edits, a caret inside a reference shows the reference as it is written.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { N } from '@nexgile/spec-editor'
import { referencesIn, shownReferences, type ReferenceInText, type ShownReference } from './code-reference-text'

/** Every reference of the document. A code span and a link show what they hold. */
export function referencesOf(doc: ProseMirrorNode): ReferenceInText[] {
  const out: ReferenceInText[] = []
  doc.descendants((node, pos) => {
    if (node.type.spec.code) return false
    if (node.isText && node.text!.includes('#[[') && !node.marks.some((m) => m.type.name === N.code || m.type.name === N.link)) out.push(...referencesIn(node.text!, pos))
    return true
  })
  return out
}

const CUT = { class: 'spec-code-ref-cut', 'aria-hidden': 'true' }

/** How `references` are shown: the name and the lines of each, and nothing of the rest. */
export function referenceDecorations(references: readonly ShownReference[]): Decoration[] {
  return references.flatMap((r) => {
    // `of` is found again on each of its decorations, so that those of one reference can be left out together
    const of = { reference: r.from }
    const out = [
      Decoration.inline(r.from, r.to, { class: 'spec-code-ref', 'data-code-ref': r.written, title: r.whole }, of),
      Decoration.inline(r.from, r.seenFrom, CUT, of),
      Decoration.inline(r.seenFrom, r.pathTo, { class: `spec-code-ref-name${r.isFolder ? ' spec-code-ref-folder' : ''}${r.lines.length === 0 ? ' spec-code-ref-end' : ''}` }, of),
    ]
    let at = r.pathTo
    for (const [i, line] of r.lines.entries()) {
      out.push(Decoration.inline(at, line.from, CUT, of), Decoration.inline(line.from, line.to, { class: `spec-code-ref-line${i === 1 ? ' spec-code-ref-to' : ''}${i === r.lines.length - 1 ? ' spec-code-ref-end' : ''}` }, of))
      at = line.to
    }
    out.push(Decoration.inline(at, r.to, CUT, of))
    return out
  })
}

interface ReferenceNames {
  references: readonly ShownReference[]
  decorations: DecorationSet
}

export const codeReferenceNamesKey = new PluginKey<ReferenceNames>('specCodeReferenceNames')

const read = (doc: ProseMirrorNode): ReferenceNames => {
  const references = shownReferences(referencesOf(doc))
  return { references, decorations: references.length === 0 ? DecorationSet.empty : DecorationSet.create(doc, referenceDecorations(references)) }
}

/** The reference that the caret, or all of what is selected, is inside of. Beside one, before its first or behind its last sign, is not in it. */
export function openReference<R extends ReferenceInText>(state: Pick<EditorState, 'selection'>, references: readonly R[]): R | undefined {
  const { from, to } = state.selection
  return references.find((r) => from > r.from && to < r.to)
}

/**
 * Where a caret goes that is put at the edge of a short reference: beside it. A press on the end of `cancel-order.ts:14` may be behind the
 * 4, which is in front of the two brackets that nobody sees. A step from beside it goes into it. Null: it stays.
 */
export function besideReference(before: EditorState, now: EditorState): number | null {
  if (!now.selection.empty || before.doc !== now.doc) return null
  const { references } = codeReferenceNamesKey.getState(now)!
  const open = openReference(now, references)
  if (!open || (before.selection.from >= open.from && before.selection.to <= open.to)) return null
  const { head } = now.selection
  return head >= open.seenTo ? open.to : head <= open.seenFrom ? open.from : null
}

export function codeReferenceNamesPlugin(): Plugin<ReferenceNames> {
  let view: EditorView | null = null
  return new Plugin<ReferenceNames>({
    key: codeReferenceNamesKey,
    state: {
      init: (_config, state) => read(state.doc),
      apply: (tr, value) => (tr.docChanged ? read(tr.doc) : value),
    },
    view(shown) {
      view = shown
      return { destroy: () => { view = null } }
    },
    appendTransaction(_trs, before, now) {
      const at = view?.editable ? besideReference(before, now) : null
      return at === null ? null : now.tr.setSelection(TextSelection.create(now.doc, at))
    },
    props: {
      decorations(state) {
        const { references, decorations } = codeReferenceNamesKey.getState(state)!
        // whoever only reads has no use for how it is written
        const open = view?.editable ? openReference(state, references) : undefined
        return open ? decorations.remove(decorations.find(open.from, open.to, (spec) => spec.reference === open.from)) : decorations
      },
    },
  })
}
