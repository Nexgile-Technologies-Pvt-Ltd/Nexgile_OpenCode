/**
 * Backspace between two lists of one kind. ProseMirror takes the empty item a person leaves with Backspace out of its
 * list, which splits the list in two, and the next Backspace takes away the paragraph between the halves but leaves them
 * apart: the second half counts from 1 again. Here they are one list again:
 *
 * - at the start of a paragraph between two lists of one kind, the paragraph's text goes to the end of the list above
 *   (as TipTap's own Backspace does) and the two lists become one;
 * - at the start of a list that stands right under a list of its kind, the two become one, so a list split earlier can
 *   be put together again.
 *
 * Everything else stays with the editor's own keys.
 */
import { Extension } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection, type Command } from '@tiptap/pm/state'
import { canJoin } from '@tiptap/pm/transform'
import { N } from './nodes.ts'

const LISTS: ReadonlySet<string> = new Set([N.bulletList, N.orderedList])

/** Whether `b` can go on with `a`: two bulleted lists, or two numbered ones. */
const sameKind = (a: ProseMirrorNode | null | undefined, b: ProseMirrorNode | null | undefined): boolean => a != null && b != null && LISTS.has(a.type.name) && a.type === b.type

export const joinListsBackward: Command = ({ doc, selection, tr }, dispatch) => {
  const { $from, empty } = selection
  if (!empty || $from.parentOffset !== 0 || $from.parent.type.name !== N.paragraph) return false

  // the paragraph between two lists
  const around = $from.node(-1)
  const at = $from.index(-1)
  if (at > 0 && sameKind(around.child(at - 1), around.maybeChild(at + 1))) {
    const before = $from.before()
    const end = TextSelection.findFrom(doc.resolve(before), -1, true)?.$head
    if (!end || end.pos < before - around.child(at - 1).nodeSize) return false
    if (!end.parent.inlineContent || !end.parent.canReplace(end.index(), end.index(), $from.parent.content)) return false
    if (dispatch) {
      const text = $from.parent.content
      tr.delete(before, $from.after())
      if (canJoin(tr.doc, before)) tr.join(before)
      if (text.size > 0) tr.insert(end.pos, text)
      dispatch(tr.setSelection(TextSelection.create(tr.doc, end.pos)).scrollIntoView())
    }
    return true
  }

  // the first line of a list right under another
  if ($from.depth < 3 || $from.index(-1) !== 0 || $from.index(-2) !== 0) return false
  const list = $from.node(-2)
  const above = $from.node(-3)
  const index = $from.index(-3)
  if (index === 0 || !sameKind(above.child(index - 1), list)) return false
  const place = $from.before(-2)
  if (!canJoin(doc, place)) return false
  dispatch?.(tr.join(place).scrollIntoView())
  return true
}

export const SpecListKeys = Extension.create({
  name: 'specListKeys',
  // before StarterKit's list keys, which leave the two lists apart
  priority: 900,
  addKeyboardShortcuts() {
    const backspace = () => {
      const { editor } = this
      if (!editor.isEditable) return false
      // "1. " typed a moment ago is text again, as with the editor's own Backspace
      if (editor.commands.undoInputRule()) return true
      return joinListsBackward(editor.state, editor.view.dispatch)
    }
    return { Backspace: backspace, 'Mod-Backspace': backspace }
  },
})
