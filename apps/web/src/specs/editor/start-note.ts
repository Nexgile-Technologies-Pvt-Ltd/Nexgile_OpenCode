/**
 * The note of an empty plan. A new plan says in a comment how its tasks are written, for whoever writes the first ones. Once a task
 * is there the note has done its work, and a reader of the finished plan has no use for it, so the page leaves it out. It stays in the
 * document as it is, and shows again when the last task goes. Any other comment is a person's own, and always shows.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { isComment } from './nodes/RawBlockView'

/** What the note holds in every language a project writes in (`STARTER_TEXTS`): the example of a task's requirement. */
const EXAMPLE = '"_Requirements: 1.1_"'

/** The place of the note of a plan that has a task, else null. A pending task counts: the note goes with it and comes back with it. */
export function startNoteDone(doc: ProseMirrorNode): { from: number; to: number } | null {
  let note: { from: number; to: number } | null = null
  let hasTask = false
  doc.descendants((node, pos) => {
    if (hasTask) return false
    if (node.type.name === 'specTaskItem') hasTask = true
    else if (!note && node.type.name === 'rawBlock' && isComment(node.textContent) && node.textContent.includes(EXAMPLE)) note = { from: pos, to: pos + node.nodeSize }
    return !hasTask
  })
  return hasTask ? note : null
}

const decorationsOf = (doc: ProseMirrorNode): DecorationSet => {
  const note = startNoteDone(doc)
  return note ? DecorationSet.create(doc, [Decoration.node(note.from, note.to, { class: 'spec-start-note-done' })]) : DecorationSet.empty
}

const startNoteKey = new PluginKey<DecorationSet>('specStartNote')

export const startNotePlugin = (): Plugin<DecorationSet> =>
  new Plugin<DecorationSet>({
    key: startNoteKey,
    state: { init: (_config, state) => decorationsOf(state.doc), apply: (tr, old) => (tr.docChanged ? decorationsOf(tr.doc) : old) },
    props: { decorations: state => startNoteKey.getState(state) },
  })
