/**
 * Backspace at the start of a text and Delete at its end, where the block beside it cannot be joined to it. ProseMirror then chooses that
 * whole block, a heading or all tasks of a plan. Nothing shows that, and the next letter took it away. So the key does nothing there; an
 * empty line goes. What shows that it is chosen (a picture, a rule, a table) is still chosen first.
 *
 * A drawing and the card of a component, a model or an integration are code to ProseMirror, which joined them to the text beside them: one
 * Delete at the end of a heading made the whole code of the drawing below it a part of that heading. They are chosen first as well, and the
 * next press takes them away. From inside their code neither key joins anything.
 */
import { Extension } from '@tiptap/core'
import { joinBackward, joinForward, selectNodeBackward, selectNodeForward } from '@tiptap/pm/commands'
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model'
import { NodeSelection, TextSelection, type Command, type Selection } from '@tiptap/pm/state'
import { N } from '@nexgile/spec-editor'
import { isDesignBlockFence } from '../design-docs/DesignBlockView'
import { isMermaidFence } from '../design-docs/MermaidNodeView'

/** A block of code that a person sees as a drawing or as a card. */
const isDrawn = (node: ProseMirrorNode): boolean => node.type.name === N.specCodeBlock && (isMermaidFence(node) || isDesignBlockFence(node))

/** Where the text before (-1) or after (1) the block of `$at` stands, whatever lists or quotes the two are in. */
function textBeside($at: ResolvedPos, direction: 1 | -1): { node: ProseMirrorNode; pos: number } | null {
  for (let depth = $at.depth - 1; depth >= 0; depth--) {
    const parent = $at.node(depth)
    const index = $at.index(depth) + direction
    if (index >= 0 && index < parent.childCount) {
      let node = parent.child(index)
      let pos = direction < 0 ? $at.before(depth + 1) - node.nodeSize : $at.after(depth + 1)
      while (!node.isTextblock && !node.isAtom && !node.type.spec.isolating) {
        const inner = direction < 0 ? node.lastChild : node.firstChild
        if (!inner) return null
        pos = direction < 0 ? pos + node.nodeSize - 1 - inner.nodeSize : pos + 1
        node = inner
      }
      return { node, pos }
    }
    if (parent.type.spec.isolating) return null
  }
  return null
}

export function keepsDrawing(direction: 1 | -1): Command {
  return (state, dispatch) => {
    const { selection } = state
    if (!(selection instanceof TextSelection) || !selection.$cursor) return false
    const { $cursor } = selection
    const { parent } = $cursor
    // an empty line goes as anywhere else, and so does a drawing without a word of code
    if (parent.content.size === 0 || $cursor.parentOffset !== (direction < 0 ? 0 : parent.content.size)) return false
    if (isDrawn(parent)) return true
    const beside = textBeside($cursor, direction)
    if (!beside || !isDrawn(beside.node)) return false
    dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, beside.pos)).scrollIntoView())
    return true
  }
}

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
    const key = (direction: 1 | -1) => () => this.editor.isEditable && [keepsDrawing, keepsBlockBeside].some((keeps) => keeps(direction)(this.editor.state, this.editor.view.dispatch))
    return { Backspace: key(-1), 'Mod-Backspace': key(-1), Delete: key(1), 'Mod-Delete': key(1) }
  },
})
