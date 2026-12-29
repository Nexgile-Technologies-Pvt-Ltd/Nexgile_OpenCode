/**
 * Backspace at the start of a text and Delete at its end, where the block beside it cannot be joined to it. ProseMirror then chooses that
 * whole block, a heading or all tasks of a plan. Nothing shows that, and the next letter took it away. So the key does nothing there; an
 * empty line goes. What shows that it is chosen (a picture, a rule, a table) is still chosen first.
 */
import { Extension } from '@tiptap/core'
import { joinBackward, joinForward, selectNodeBackward, selectNodeForward } from '@tiptap/pm/commands'
import { NodeSelection, type Command, type Selection } from '@tiptap/pm/state'
import { N } from '@nexgile/spec-editor'

export function keepsBlockBeside(direction: 1 | -1): Command {
  return (state, dispatch) => {
    const [join, choose] = direction < 0 ? [joinBackward, selectNodeBackward] : [joinForward, selectNodeForward]
    if (join(state)) return false
    const chosen: Selection[] = []
    choose(state, (tr) => chosen.push(tr.selection))
    const [beside] = chosen
    if (!(beside instanceof NodeSelection) || beside.node.isAtom || beside.node.type.name === N.specTable) return false
    if (beside.node.isTextblock && beside.node.content.size === 0) dispatch?.(state.tr.delete(beside.from, beside.to).scrollIntoView())
    return true
  }
}

export const SpecBlockEdgeKeys = Extension.create({
  name: 'specBlockEdgeKeys',
  addKeyboardShortcuts() {
    const key = (direction: 1 | -1) => () => this.editor.isEditable && keepsBlockBeside(direction)(this.editor.state, this.editor.view.dispatch)
    return { Backspace: key(-1), 'Mod-Backspace': key(-1), Delete: key(1), 'Mod-Delete': key(1) }
  },
})
