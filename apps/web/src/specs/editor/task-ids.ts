/**
 * Task lines as people edit them (SPC-03 step 5), on SPC-15's schema and its task reader:
 *
 * - `- [ ]` and a space at the start of a top-level line makes it a task line with the next free top-level id
 *   (`startTaskAt`; the line may already be a one-item bullet list, as typing `- ` makes it), so the first task of an
 *   empty `tasks.md` can be typed.
 * - What a `tasks.md` has besides the title may be typed too: `- [ ]` and the line's own number at the start of a task
 *   line go (`dropTypedTaskStart`), and `_Requirements: 1.1_` on the next line belongs to the task above
 *   (`addTypedDetail`).
 * - Enter in a task line opens a sibling with the next free id at that level (`insertTask`); the text after the
 *   cursor moves into it. No other task is renumbered.
 * - Enter in a list line between tasks and meta lines (a step, a quality target) opens the next line of that list
 *   (`enterInListLine`); in an empty last one it ends the list.
 * - Tab makes a task the last sub-task of the task before it, Shift+Tab makes the last sub-task of a task its next
 *   sibling; either gives it the next free id at its new level and moves the lines it owns (meta and detail lines)
 *   with it. The `_Depends:` lines that name the task get its new id, and a sub-task waits for its own parent no more
 *   (the parent is done when its sub-tasks are). A task with sub-tasks, or one that is not the last sub-task, keeps its
 *   place (nothing would be renumbered silently).
 * - Backspace or Delete in an emptied task line takes the line away together with its meta lines, and a selection that ends
 *   in another task's line is deleted so that each task keeps its own (`deleteInTasks`): left where they are, the work item
 *   and the requirements of the line that goes would belong to the task above.
 * - The box cycles pending → in progress → done → pending; queued (`[~]`, written by the Conductor) is shown as
 *   "Queued" and is never offered: a click on it starts it (in progress).
 * - Two people pressing Enter at the end of the same task at once each write the same next id; after sync the later
 *   occurrence in document order is a duplicate (`duplicateTasks`), shown with a chip and fixed by **Use next free
 *   id** (`useNextFreeId`, one change). Nothing is renumbered without a person choosing it.
 *
 * Pure functions on ProseMirror state, so they are tested without a browser.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { deleteAcrossTasks, N, insertTask, leaveList, readSpecTasks, removeTask, removeTaskLine, setTaskMeta, setTaskState, splitListLine, type SpecTaskNode, type TaskStateChar } from '@nexgile/spec-editor'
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

/**
 * Enter in a list line of a task list: the next line of the same list with the text that was after the cursor, never a
 * task. An empty last line becomes a paragraph after the list, as in any other list. False outside such a line.
 */
export function enterInListLine(state: EditorState, dispatch: Dispatch): boolean {
  const { $from, $to, from, empty } = state.selection
  if ($from.parent.type.name !== N.specListLine || $from.node(-1).type.name !== N.specTaskList || $from.parent !== $to.parent) return false
  if (!dispatch) return true
  const tr = state.tr
  if (!empty) tr.deleteSelection()
  const pos = $from.before()
  const isLast = $from.index(-1) === $from.node(-1).childCount - 1
  const place = isLast && tr.doc.nodeAt(pos)!.content.size === 0 ? leaveList(tr, pos) : splitListLine(tr, pos, from - pos - 1)
  if (place === null) return false
  tr.setSelection(TextSelection.create(tr.doc, place + 1))
  dispatch(tr.scrollIntoView())
  return true
}

/**
 * Backspace (`direction` -1) and Delete (1) where a task line goes: an empty one, or one that a selection across lines of
 * the plan ends in. Everything else stays with the editor's own keys. A cut is the same with a selection.
 */
export function deleteInTasks(state: EditorState, dispatch: Dispatch, direction: 1 | -1): boolean {
  const { from, to, empty } = state.selection
  const tr = state.tr
  if (empty) {
    const line = taskLineAtSelection(state)
    if (!line || line.node.content.size > 0 || !removeTaskLine(tr, line.pos)) return false
    const near = tr.doc.resolve(Math.min(line.pos, tr.doc.content.size))
    tr.setSelection(Selection.findFrom(near, direction, true) ?? Selection.near(near, direction))
  } else {
    if (!(state.selection instanceof TextSelection)) return false
    const cursor = deleteAcrossTasks(tr, from, to)
    if (cursor === null) return false
    tr.setSelection(TextSelection.create(tr.doc, cursor))
  }
  dispatch?.(tr.scrollIntoView())
  return true
}

/** What starts a task: `- [ ]` (or `*`, `+`) as the whole text before the cursor of a paragraph, then a space. */
const TASK_START = /^[-*+] \[ \]$/
/** The same in a bullet list's item: typing `- ` first made the line a bullet list (the editor's list input rule). */
const TASK_START_IN_BULLET = /^\[ \]$/

/**
 * A space typed right after `- [ ]` at the start of a top-level line of a tasks document (in Editing): the line becomes
 * a pending task line with the next free top-level id, its text after the cursor the title, in the task list just before
 * it when there is one, else in a new list. The line is a top-level paragraph, or, since typing `- ` turns a line into a
 * bullet list first, a bullet list of that one item whose text starts with `[ ]`. This is how the first task of an empty
 * `tasks.md` is typed; Enter then opens the next ones. False otherwise (the space is typed as usual).
 */
export function startTaskAt(state: EditorState, dispatch: Dispatch, from: number, to: number, text: string): boolean {
  if (text !== ' ' || from !== to) return false
  const listType = state.schema.nodes[N.specTaskList]
  const itemType = state.schema.nodes[N.specTaskItem]
  if (!listType || !itemType) return false
  const $from = state.doc.resolve(from)
  const paragraph = $from.parent
  if (paragraph.type.name !== N.paragraph) return false
  // the line: a top-level paragraph, or a top-level bullet list whose one item holds only this paragraph
  const inBullet = $from.depth === 3
    && $from.node(1).type.name === N.bulletList && $from.node(1).childCount === 1
    && $from.node(2).type.name === N.listItem && $from.node(2).childCount === 1
  if ($from.depth !== 1 && !inBullet) return false
  const before = paragraph.cut(0, $from.parentOffset)
  // a marked or linked `- [ ]` is the person's text
  if (!isPlain(before) || !(inBullet ? TASK_START_IN_BULLET : TASK_START).test(before.textContent)) return false
  if (!dispatch) return true
  const id = nextFreeTaskId(readSpecTasks(state.doc), null)
  const item = itemType.create({ state: ' ', id }, paragraph.content.cut($from.parentOffset))
  const start = $from.before(1)
  const end = $from.after(1)
  const index = $from.index(0)
  const previous = index > 0 ? state.doc.child(index - 1) : null
  const tr = state.tr
  let caret: number
  if (previous?.type === listType) {
    // the end of the list just before it: its closing token is at `start - 1`
    tr.delete(start, end)
    tr.insert(start - 1, item)
    caret = start
  } else {
    tr.replaceWith(start, end, listType.create(null, item))
    caret = start + 2
  }
  tr.setSelection(TextSelection.create(tr.doc, caret))
  dispatch(tr.scrollIntoView())
  return true
}

/** Whether a line holds plain text only: what is marked, linked or a chip is the person's text. */
function isPlain(line: ProseMirrorNode): boolean {
  let plain = true
  line.forEach(child => { if (!child.isText || child.marks.length > 0) plain = false })
  return plain
}

/**
 * A space typed after what starts a task in Markdown, where the line is a task already: `- [ ]`, and the number that the
 * line has (`1.`, `2.1`). It goes, so that who types the lines as a `tasks.md` writes them gets the same tasks. False
 * otherwise (the space is typed as usual).
 */
export function dropTypedTaskStart(state: EditorState, dispatch: Dispatch, from: number, to: number, text: string): boolean {
  const line = text === ' ' && from === to ? taskLineAtSelection(state) : null
  if (!line || !isPlain(line.node.cut(0, from - line.pos - 1))) return false
  const typed = line.node.textBetween(0, from - line.pos - 1)
  const id = String(line.node.attrs.id ?? '')
  const isNumber = id !== '' && (typed === `${id}.` || (id.includes('.') && typed === id))
  if (!TASK_START.test(typed) && !isNumber) return false
  dispatch?.(state.tr.delete(line.pos + 1, from).scrollIntoView())
  return true
}

/** `_Requirements: 1.1_` without its last character, for the keys that the readers of a `tasks.md` know. */
const TYPED_DETAIL = /^(?:[-*+] )?_(requirements?|depends(?: on)?|files?|verify|mode|branch)[ \t]*:[ \t]*(\S.*)$/i
/** `Requirement` and `Requirements`, `Depends` and `Depends on` are one key. */
const detailStem = (key: string) => key.toLowerCase().replace(/s?(?: on)?$/, '')

/**
 * The `_` that ends `_Requirements: 1.1_` typed as the title of a new task: the words become a line of the task above, as
 * the instruction in a new `tasks.md` writes it, and no task. The cursor goes to the end of that task's title, where
 * Enter opens the next task. False otherwise, also when the task above has such a line already: its chip is edited.
 */
export function addTypedDetail(state: EditorState, dispatch: Dispatch, from: number, to: number, text: string): boolean {
  const line = text === '_' && from === to ? taskLineAtSelection(state) : null
  if (!line || from !== line.pos + line.node.nodeSize - 1 || !isPlain(line.node)) return false
  const [, key, value] = TYPED_DETAIL.exec(line.node.textContent) ?? []
  if (!key || !value) return false
  const { tasks, task } = taskAt(state.doc, line.pos)
  const above = task ? tasks[tasks.indexOf(task) - 1] : undefined
  if (!task || !above || task.children.length > 0 || ownedLines(state.doc, task).length > 0) return false
  if (Object.keys(above.meta).some(there => detailStem(there) === detailStem(key))) return false
  if (!dispatch) return true
  const tr = state.tr
  removeTask(tr, task.id)
  setTaskMeta(tr, above.id, `${key[0]!.toUpperCase()}${key.slice(1).toLowerCase()}`, value)
  const pos = tr.mapping.map(above.pos)
  tr.setSelection(TextSelection.create(tr.doc, pos + tr.doc.nodeAt(pos)!.nodeSize - 1))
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

/** Writes `next` for the task `id` (nothing for null) in a `_Depends:` line, and leaves the other tasks it names. */
function dependsWith(value: string, id: string, next: string | null): string {
  const named = new RegExp(`(?<![\\d.])${id.replaceAll('.', '\\.')}(?!\\d|\\.\\d)`, 'g')
  if (next !== null) return value.replace(named, next)
  return value.split(',').filter(part => part.trim().replace(named, '').trim() !== '').join(',').trim()
}

/** The lines that say what waits for the task go on naming it: it has the id `next` now, under `parent`. */
function keepDependencies(tr: Transaction, tasks: readonly SpecTaskNode[], task: SpecTaskNode, next: string, parent: SpecTaskNode | null): void {
  const old = task.writtenId
  // of two tasks with one id nobody knows which one a line means
  if (old === null || tasks.some(entry => entry !== task && entry.writtenId === old)) return
  const own = new Set(ownedLines(tr.doc, { ...task, end: tr.mapping.map(task.end) }).map(line => line.pos))
  const emptied: string[] = []
  tr.doc.descendants((node, pos) => {
    if (node.type.name !== N.specMetaLine || detailStem(String(node.attrs.key)) !== 'depend') return
    const value = String(node.attrs.value)
    const isOwn = own.has(pos)
    const kept = isOwn ? (parent?.writtenId ? dependsWith(value, parent.writtenId, null) : value) : dependsWith(value, old, next)
    if (kept === value) return
    if (kept === '') emptied.push(String(node.attrs.key))
    else tr.setNodeAttribute(pos, 'value', kept)
  })
  for (const key of emptied) setTaskMeta(tr, task.id, key, null)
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
    keepDependencies(tr, tasks, task, id, newParent)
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
  keepDependencies(tr, tasks, task, id, grandparent)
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
