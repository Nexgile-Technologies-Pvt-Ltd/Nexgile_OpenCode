/**
 * A task line of `tasks.md` as people see it (SPC-03 step 5): its state box, its id and optional marker as small
 * labels, a slot for SPC-10's work item chip, then its title (the editable part).
 *
 * - The box is a `role="checkbox"` button: pending is unchecked, in progress is mixed, done is checked. A click
 *   cycles pending → in progress → done → pending for someone who may edit (`view.editable`); queued (`[~]`, written
 *   by the Conductor) shows "Queued" and a click starts it. Each click changes one character of the stored Markdown.
 * - The labels and the box sit outside the editable title (`contenteditable="false"`), so typing never edits them.
 *
 * `taskItemParts` is what the view shows, as data (tested without a browser); `createTaskItemView` builds the DOM.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView, NodeView, ViewMutationRecord } from '@tiptap/pm/view'
import { taskLineIndent } from '@nexgile/spec-editor/serialize'
import { N } from '@nexgile/spec-editor'
import { cycleTaskState } from '../task-ids'

export type Translate = (key: string, values?: Record<string, unknown>) => string

export type TaskStateName = 'pending' | 'queued' | 'inProgress' | 'done'

export interface TaskItemParts {
  state: TaskStateName
  /** `aria-checked` of the box. */
  checked: 'false' | 'mixed' | 'true'
  /** The id as written (null for a line without one). */
  id: string | null
  optional: boolean
  /** Nesting level from the line's indentation (0 for a top-level task). */
  level: number
  /** The i18n key and values of the box's accessible name. */
  boxLabel: { key: string; values: Record<string, unknown> }
}

export function taskStateName(state: unknown): TaskStateName {
  switch (state) {
    case '~': return 'queued'
    case '-': return 'inProgress'
    case 'x':
    case 'X': return 'done'
    default: return 'pending'
  }
}

/** The name of each state, spelt out so the i18n coverage lint finds the keys. */
const TASK_STATE_KEYS: Readonly<Record<TaskStateName, string>> = {
  pending: 'specs.editor.task.state.pending',
  queued: 'specs.editor.task.state.queued',
  inProgress: 'specs.editor.task.state.inProgress',
  done: 'specs.editor.task.state.done',
}

/** What a task line shows for its attributes. */
export function taskItemParts(attrs: Readonly<Record<string, unknown>>): TaskItemParts {
  const state = taskStateName(attrs.state)
  const id = typeof attrs.id === 'string' && attrs.id !== '' ? attrs.id : null
  const indent = taskLineIndent(N.specTaskItem, attrs)
  return {
    state,
    checked: state === 'done' ? 'true' : state === 'inProgress' ? 'mixed' : 'false',
    id,
    optional: attrs.optional === true,
    level: Math.floor(indent.replace(/\t/g, '    ').length / 2),
    boxLabel: id
      ? { key: 'specs.editor.task.boxLabel', values: { id, state: TASK_STATE_KEYS[state] } }
      : { key: 'specs.editor.task.boxLabelNoId', values: { state: TASK_STATE_KEYS[state] } },
  }
}

function boxText(t: Translate, parts: TaskItemParts): string {
  return t(parts.boxLabel.key, { ...parts.boxLabel.values, state: t(String(parts.boxLabel.values.state)) })
}

/** The DOM of a task line, bound to the editor. */
export function createTaskItemView(node: ProseMirrorNode, view: EditorView, getPos: () => number | undefined, t: Translate): NodeView {
  const doc = view.dom.ownerDocument
  const dom = doc.createElement('li')
  dom.setAttribute('data-type', 'spec-task')
  dom.className = 'spec-task'

  const gutter = doc.createElement('span')
  gutter.className = 'spec-task-gutter'
  gutter.contentEditable = 'false'

  const box = doc.createElement('button')
  box.type = 'button'
  box.className = 'spec-task-box'
  box.setAttribute('role', 'checkbox')
  box.setAttribute('data-task-box', '')
  box.tabIndex = -1
  const boxMark = doc.createElement('span')
  boxMark.setAttribute('aria-hidden', 'true')
  box.append(boxMark)

  const queued = doc.createElement('span')
  queued.className = 'spec-task-queued'

  const idLabel = doc.createElement('span')
  idLabel.className = 'spec-task-id'

  const optional = doc.createElement('span')
  optional.className = 'spec-task-optional'

  // SPC-10 puts the work item chip here
  const slot = doc.createElement('span')
  slot.setAttribute('data-work-item-slot', '')

  gutter.append(box, queued, idLabel, optional, slot)

  const contentDOM = doc.createElement('span')
  contentDOM.className = 'spec-task-title'
  dom.append(gutter, contentDOM)

  let current = node
  const render = (n: ProseMirrorNode) => {
    const parts = taskItemParts(n.attrs)
    dom.setAttribute('data-task-state', String(n.attrs.state))
    dom.setAttribute('data-task-level', String(parts.level))
    if (parts.id) dom.setAttribute('data-task-id', parts.id)
    else dom.removeAttribute('data-task-id')
    dom.style.setProperty('--spec-task-level', String(parts.level))
    box.setAttribute('aria-checked', parts.checked)
    box.setAttribute('aria-label', boxText(t, parts))
    box.setAttribute('aria-disabled', view.editable ? 'false' : 'true')
    boxMark.textContent = parts.state === 'done' ? '✓' : parts.state === 'inProgress' ? '–' : parts.state === 'queued' ? '…' : ''
    queued.textContent = parts.state === 'queued' ? t(TASK_STATE_KEYS.queued) : ''
    queued.hidden = parts.state !== 'queued'
    idLabel.textContent = parts.id ?? ''
    idLabel.hidden = parts.id === null
    optional.textContent = parts.optional ? t('specs.editor.task.optional') : ''
    optional.hidden = !parts.optional
  }
  render(node)

  const cycle = (event: Event) => {
    event.preventDefault()
    if (!view.editable) return
    const pos = getPos()
    if (typeof pos !== 'number') return
    const tr = view.state.tr
    if (cycleTaskState(tr, pos)) view.dispatch(tr)
  }
  box.addEventListener('mousedown', event => event.preventDefault())
  box.addEventListener('click', cycle)
  box.addEventListener('keydown', event => {
    if (event.key === ' ' || event.key === 'Enter') cycle(event)
  })

  return {
    dom,
    contentDOM,
    update(next) {
      if (next.type !== current.type) return false
      current = next
      render(next)
      return true
    },
    stopEvent: event => gutter.contains(event.target as globalThis.Node),
    ignoreMutation: (mutation: ViewMutationRecord) => mutation.type !== 'selection' && gutter.contains(mutation.target as globalThis.Node),
  }
}
