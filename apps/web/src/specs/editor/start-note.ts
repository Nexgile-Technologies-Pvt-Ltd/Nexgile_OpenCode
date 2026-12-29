/**
 * The note of an empty plan. A new plan says in a comment how its tasks are written, for whatever writes the first ones: agents and
 * editors outside read it in the file. On the page that is a line full of signs, so while no task is there the page says in plain words
 * what stands here, with a button for the first task; the comment itself shows while it is selected, so that nobody deletes it unseen.
 * Once a task is there the note has done its work and the page leaves it out. It stays in the document as it is, and the words come back
 * when the last task goes. Any other comment is a person's own, and always shows.
 */
import { insertTask, readSpecTasks } from '@nexgile/spec-editor'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type Selection } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { isComment } from './nodes/RawBlockView'
import type { Translate } from './nodes/SpecTaskItemView'

/** What the note holds in every language a project writes in (`STARTER_TEXTS`): the example of a task's requirement. */
const EXAMPLE = '"_Requirements: 1.1_"'

interface StartNote {
  from: number
  to: number
  /** A task is there. A pending one counts: the note goes with it and comes back with it. */
  isDone: boolean
}

/** The note of a plan, else null: before its tasks. */
export function startNoteOf(doc: ProseMirrorNode): StartNote | null {
  let note: Omit<StartNote, 'isDone'> | null = null
  let hasTask = false
  doc.descendants((node, pos) => {
    if (hasTask) return false
    if (node.type.name === 'specTaskItem') hasTask = true
    else if (!note && node.type.name === 'rawBlock' && isComment(node.textContent) && node.textContent.includes(EXAMPLE)) note = { from: pos, to: pos + node.nodeSize }
    return !hasTask
  })
  return note && { ...(note as Omit<StartNote, 'isDone'>), isDone: hasTask }
}

/** The first task of the plan, with the caret in it. An empty line at the end of the page makes room for it. */
export function beginPlan(view: Pick<EditorView, 'state' | 'dispatch' | 'focus' | 'editable'>): void {
  if (!view.editable) return
  const { tr } = view.state
  const last = tr.doc.lastChild
  if (last?.type.name === 'paragraph' && last.content.size === 0) tr.delete(tr.doc.content.size - last.nodeSize, tr.doc.content.size)
  const id = insertTask(tr, { title: '' })
  const task = readSpecTasks(tr.doc).find((one) => one.id === id)
  if (!task) return
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, task.pos + 1)).scrollIntoView())
  view.focus()
}

const inWords = (t: Translate) => (view: EditorView): HTMLElement => {
  const doc = view.dom.ownerDocument
  const box = doc.createElement('div')
  box.className = 'spec-start-note'
  box.contentEditable = 'false'
  const line = (key: string, className: string) => {
    const p = doc.createElement('p')
    p.className = className
    p.textContent = t(key)
    return p
  }
  const button = doc.createElement('button')
  button.type = 'button'
  button.textContent = t('specs.editor.startNote.write')
  button.setAttribute('data-start-plan', '')
  button.addEventListener('click', () => beginPlan(view))
  box.append(line('specs.editor.startNote.none', 'spec-start-note-none'), line('specs.editor.startNote.how', 'spec-start-note-how'), button)
  return box
}

const HIDDEN = { class: 'spec-start-note-hidden' }

function decorationsOf(doc: ProseMirrorNode, note: StartNote | null, { from, to }: Pick<Selection, 'from' | 'to'>, words: (view: EditorView) => HTMLElement): DecorationSet {
  if (!note) return DecorationSet.empty
  const hidden = Decoration.node(note.from, note.to, HIDDEN)
  if (note.isDone) return DecorationSet.create(doc, [hidden])
  if (to > note.from && from < note.to) return DecorationSet.empty
  return DecorationSet.create(doc, [Decoration.widget(note.from, words, { key: 'start-note', side: -1, ignoreSelection: true, stopEvent: () => true }), hidden])
}

interface Shown {
  note: StartNote | null
  set: DecorationSet
}

export const startNoteKey = new PluginKey<Shown>('specStartNote')

export function startNotePlugin(t: Translate): Plugin<Shown> {
  const words = inWords(t)
  const shown = (doc: ProseMirrorNode, note: StartNote | null, selection: Pick<Selection, 'from' | 'to'>): Shown => ({ note, set: decorationsOf(doc, note, selection, words) })
  return new Plugin<Shown>({
    key: startNoteKey,
    state: {
      init: (_config, state) => shown(state.doc, startNoteOf(state.doc), state.selection),
      apply: (tr, old) => (tr.docChanged ? shown(tr.doc, startNoteOf(tr.doc), tr.selection) : tr.selectionSet && old.note && !old.note.isDone ? shown(tr.doc, old.note, tr.selection) : old),
    },
    props: { decorations: state => startNoteKey.getState(state)?.set },
  })
}
