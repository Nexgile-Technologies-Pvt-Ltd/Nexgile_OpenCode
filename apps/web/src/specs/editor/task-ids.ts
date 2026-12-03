/**
 * Task lines as people edit them (SPC-03 step 5), on SPC-15's schema and its task reader:
 *
 * - Enter in a task line opens a sibling with the next free id at that level (`insertTask`); the text after the
 *   cursor moves into it. No other task is renumbered.
 * - Tab makes a task the last sub-task of the task before it, Shift+Tab makes the last sub-task of a task its next
 *   sibling; either gives it the next free id at its new level and moves the lines it owns (meta and detail lines)
 *   with it. A task with sub-tasks, or one that is not the last sub-task, keeps its place (nothing would be
 *   renumbered silently).
 * - The box cycles pending → in progress → done → pending; queued (`[~]`, written by the Conductor) is shown as
 *   "Queued" and is never offered: a click on it starts it (in progress).
 * - Two people pressing Enter at the end of the same task at once each write the same next id; after sync the later
 *   occurrence in document order is a duplicate (`duplicateTasks`), shown with a chip and fixed by **Use next free
 *   id** (`useNextFreeId`, one change). Nothing is renumbered without a person choosing it.
 *
 * Pure functions on ProseMirror state, so they are tested without a browser.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { N, insertTask, readSpecTasks, setTaskState, type SpecTaskNode, type TaskStateChar } from '@nexgile/spec-editor'
import { taskLineIndent } from '@nexgile/spec-editor/serialize'

type Dispatch = ((tr: Transaction) => void) | undefined

/** The next state of a task's box on a click. */
export function nextTaskState(state: string): TaskStateChar {
  switch (state) {
    case ' ': return '-'
    case '-': return 'x'
    case '~': return '-'
    default: return ' '
  }
}

/** The task line the selection is in, with its position (null outside a task line or with a range across lines). */
export function taskLineAtSelection(state: EditorState): { node: ProseMirrorNode; pos: number } | null {
  const { $from, $to } = state.selection
  if ($from.parent !== $to.parent || $from.parent.type.name !== N.specTaskItem) return null
  return { node: $from.parent, pos: $from.before() }
}

function taskAt(doc: ProseMirrorNode, pos: number): { tasks: SpecTaskNode[]; task: SpecTaskNode | undefined } {
  const tasks = readSpecTasks(doc)
  return { tasks, task: tasks.find(task => task.pos === pos) }
}

const NUMBERED = /^\d+(?:\.\d+)*$/

/** The next free id under `parent` (written id) or at the top level: one more than the siblings' largest, skipping ids taken anywhere. */
export function nextFreeTaskId(tasks: readonly SpecTaskNode[], parent: SpecTaskNode | null, except?: SpecTaskNode): string | null {
  if (parent && (parent.writtenId === null || !NUMBERED.test(parent.writtenId))) return null
  const siblings = tasks.filter(task => task !== except && (parent ? task.parentId === parent.id : task.parentId === null))
  if (siblings.length > 0 && siblings.every(task => task.writtenId === null)) return null
  const prefix = parent ? `${parent.writtenId}.` : ''
  let next = 1
  for (const sibling of siblings) {
    const id = sibling.writtenId
    if (id === null || !id.startsWith(prefix)) continue
    const rest = id.slice(prefix.length)
    if (/^\d+$/.test(rest)) next = Math.max(next, Number(rest) + 1)
  }
  const taken = new Set(tasks.filter(task => task !== except).map(task => task.writtenId))
  while (taken.has(prefix + next)) next++
  return prefix + next
}

/**
 * Enter in a task line: a new sibling after it (after its sub-tasks) with the next free id, holding the text that
 * was after the cursor; the cursor goes to the start of its title. False outside a task line.
 */
export function enterInTask(state: EditorState, dispatch: Dispatch): boolean {
  const line = taskLineAtSelection(state)
  if (!line || !state.selection.empty) return false
  const { task } = taskAt(state.doc, line.pos)
  if (!task) return false
  if (!dispatch) return true
  const tr = state.tr
  const cursor = state.selection.from
  const lineEnd = line.pos + line.node.nodeSize - 1
  const moved = tr.doc.slice(cursor, lineEnd).content
  if (cursor < lineEnd) tr.delete(cursor, lineEnd)
  const id = insertTask(tr, { title: '', afterId: task.id })
  if (id === null) return false
  const inserted = readSpecTasks(tr.doc).find(entry => entry.id === id)
  if (!inserted) return false
  const start = inserted.pos + 1
  if (moved.size > 0) tr.insert(start, moved)
  tr.setSelection(TextSelection.create(tr.doc, start))
  dispatch(tr.scrollIntoView())
  return true
}

/** The lines a task owns in its list after its own line (meta, detail and code lines; not sub-tasks). */
function ownedLines(doc: ProseMirrorNode, task: SpecTaskNode): Array<{ node: ProseMirrorNode; pos: number }> {
  const lines: Array<{ node: ProseMirrorNode; pos: number }> = []
  let pos = task.pos + doc.nodeAt(task.pos)!.nodeSize
  while (pos < task.end) {
    const node = doc.nodeAt(pos)
    if (!node || node.type.name === N.specTaskItem) break
    lines.push({ node, pos })
    pos += node.nodeSize
  }
  return lines
}

function indentOfLine(node: ProseMirrorNode): string {
  return taskLineIndent(node.type.name, node.attrs)
}

function reindent(tr: Transaction, doc: ProseMirrorNode, task: SpecTaskNode, id: string, indent: string): void {
  const line = doc.nodeAt(task.pos)!
  const before = indentOfLine(line)
  const lines = ownedLines(doc, task)
  tr.setNodeMarkup(task.pos, undefined, { ...line.attrs, id, idDot: null, indent })
  for (const owned of lines) {
    const current = indentOfLine(owned.node)
    const next = indent.length > before.length
      ? indent.slice(0, indent.length - before.length) + current
      : current.startsWith(before.slice(indent.length)) ? current.slice(before.length - indent.length) : current
    tr.setNodeMarkup(owned.pos, undefined, { ...owned.node.attrs, indent: next })
  }
}

/**
 * Tab (`direction` 1) or Shift+Tab (-1) on a task line. True when the key was taken (also when nothing could change,
 * so focus stays in the editor); false outside a task line.
 */
export function indentTask(state: EditorState, dispatch: Dispatch, direction: 1 | -1): boolean {
  const line = taskLineAtSelection(state)
  if (!line) return false
  const { tasks, task } = taskAt(state.doc, line.pos)
  if (!task) return false
  if (task.children.length > 0) return true
  const parent = task.parentId === null ? null : tasks.find(entry => entry.id === task.parentId) ?? null

  if (direction === 1) {
    const siblings = tasks.filter(entry => entry.parentId === task.parentId)
    const index = siblings.indexOf(task)
    const newParent = index > 0 ? siblings[index - 1]! : null
    if (!newParent) return true
    const id = nextFreeTaskId(tasks, newParent, task)
    if (id === null) return true
    const firstChild = tasks.find(entry => entry.id === newParent.children[0])
    const indent = firstChild ? indentOfLine(state.doc.nodeAt(firstChild.pos)!) : `${indentOfLine(state.doc.nodeAt(newParent.pos)!)}  `
    if (!dispatch) return true
    const tr = state.tr
    reindent(tr, state.doc, task, id, indent)
    dispatch(tr)
    return true
  }

  if (!parent) return true
  if (parent.children[parent.children.length - 1] !== task.id) return true
  const grandparent = parent.parentId === null ? null : tasks.find(entry => entry.id === parent.parentId) ?? null
  const id = nextFreeTaskId(tasks.filter(entry => entry !== task), grandparent)
  if (id === null) return true
  if (!dispatch) return true
  const tr = state.tr
  reindent(tr, state.doc, task, id, indentOfLine(state.doc.nodeAt(parent.pos)!))
  dispatch(tr)
  return true
}

/** A click on a task's box: its next state (one changed character in the stored Markdown). */
export function cycleTaskState(tr: Transaction, pos: number): boolean {
  const { task } = taskAt(tr.doc, pos)
  if (!task) return false
  return setTaskState(tr, task.id, nextTaskState(task.state))
}

export interface DuplicateTask {
  pos: number
  /** The id as written (the one an earlier task already has). */
  writtenId: string
}

/** Tasks whose written id an earlier task already has, in document order (the reader names them `<id>@<line>`). */
export function duplicateTasks(doc: ProseMirrorNode): DuplicateTask[] {
  return readSpecTasks(doc)
    .filter(task => task.writtenId !== null && task.id !== task.writtenId && task.id.startsWith(`${task.writtenId}@`))
    .map(task => ({ pos: task.pos, writtenId: task.writtenId! }))
}

/** **Use next free id** on a duplicate: the next free id at its level, written in one change. */
export function useNextFreeId(tr: Transaction, pos: number): string | null {
  const tasks = readSpecTasks(tr.doc)
  const task = tasks.find(entry => entry.pos === pos)
  if (!task || task.writtenId === null) return null
  const parent = task.parentId === null ? null : tasks.find(entry => entry.id === task.parentId) ?? null
  const id = nextFreeTaskId(tasks, parent, task)
  if (id === null) return null
  const node = tr.doc.nodeAt(pos)!
  tr.setNodeMarkup(pos, undefined, { ...node.attrs, id, idDot: null })
  return id
}
