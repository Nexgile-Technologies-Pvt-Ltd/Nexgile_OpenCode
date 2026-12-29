/**
 * A task's meta line (`_Requirements: 1.1, 2.3_`) as a chip, "Requirements 1.1, 2.3" (SPC-03 step 5). Someone who may
 * edit clicks it (or selects it and presses Enter) to change its value as text: Enter or leaving the field keeps the
 * value (an empty one takes the line away), Escape puts it back. The key stays as written; only the value changes in the stored Markdown.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { NodeSelection } from '@tiptap/pm/state'
import type { EditorView, NodeView } from '@tiptap/pm/view'
import { taskLineIndent } from '@nexgile/spec-editor/serialize'
import { N, removeMetaLine } from '@nexgile/spec-editor'
import type { Translate } from './SpecTaskItemView'

export interface MetaChipParts {
  key: string
  value: string
  /** What the chip says. */
  text: string
  level: number
}

export function metaChipParts(attrs: Readonly<Record<string, unknown>>): MetaChipParts {
  const key = typeof attrs.key === 'string' ? attrs.key : ''
  const value = typeof attrs.value === 'string' ? attrs.value : ''
  const indent = taskLineIndent(N.specMetaLine, attrs)
  return { key, value, text: value ? `${key} ${value}` : key, level: Math.floor(indent.replace(/\t/g, '    ').length / 2) }
}

/** A value as it may be written back: one line, no closing underscore that would end the line's emphasis early. */
export function cleanMetaValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/_+$/, '').trim()
}

export function createMetaChipView(node: ProseMirrorNode, view: EditorView, getPos: () => number | undefined, t: Translate): NodeView {
  const doc = view.dom.ownerDocument
  const dom = doc.createElement('li')
  dom.setAttribute('data-type', 'spec-meta')
  dom.className = 'spec-meta'
  dom.contentEditable = 'false'

  const chip = doc.createElement('button')
  chip.type = 'button'
  chip.className = 'spec-meta-chip'
  chip.setAttribute('data-meta-chip', '')
  chip.tabIndex = -1
  const field = doc.createElement('input')
  field.type = 'text'
  field.className = 'spec-meta-input'
  field.enterKeyHint = 'done'
  field.hidden = true
  dom.append(chip, field)

  let current = node
  let editing = false

  const render = (n: ProseMirrorNode) => {
    const parts = metaChipParts(n.attrs)
    dom.setAttribute('data-meta-key', parts.key)
    dom.style.setProperty('--spec-task-level', String(parts.level))
    chip.textContent = parts.text
    chip.setAttribute('aria-label', t('specs.editor.meta.chipLabel', { key: parts.key, value: parts.value }))
    chip.setAttribute('aria-disabled', view.editable ? 'false' : 'true')
    field.setAttribute('aria-label', t('specs.editor.meta.inputLabel', { key: parts.key }))
  }
  render(node)

  const stop = (keep: boolean) => {
    if (!editing) return
    editing = false
    const pos = getPos()
    const value = cleanMetaValue(field.value)
    field.hidden = true
    chip.hidden = false
    if (keep && typeof pos === 'number' && view.editable && value !== current.attrs.value) {
      const { tr } = view.state
      if (value === '') {
        // `_Depends: _` says nothing, and a reader of the file takes it for text: an emptied line goes, as in the panel
        view.dispatch(removeMetaLine(tr, pos))
        view.focus()
        return
      }
      view.dispatch(tr.setNodeMarkup(pos, undefined, { ...current.attrs, value }))
    }
    view.focus()
    if (typeof pos === 'number' && pos < view.state.doc.content.size) {
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)))
    }
  }

  const start = () => {
    if (!view.editable || editing) return
    editing = true
    field.value = String(current.attrs.value ?? '')
    chip.hidden = true
    field.hidden = false
    field.focus()
    field.select()
  }

  chip.addEventListener('mousedown', event => event.preventDefault())
  chip.addEventListener('click', event => {
    event.preventDefault()
    start()
  })
  field.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault()
      stop(true)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      stop(false)
    }
  })
  field.addEventListener('blur', () => stop(true))

  return {
    dom,
    update(next) {
      if (next.type !== current.type) return false
      current = next
      if (!editing) render(next)
      return true
    },
    selectNode() {
      dom.classList.add('is-selected')
    },
    deselectNode() {
      dom.classList.remove('is-selected')
    },
    stopEvent: event => {
      // Enter on a selected chip edits it; the field's own keys stay in the field
      if (event.target === field) return true
      return event.target === chip && event.type !== 'keydown'
    },
    ignoreMutation: () => true,
    destroy() {
      editing = false
    },
  }
}

/** Enter on a selected meta line opens its field (keyboard users' click). */
export function startMetaEdit(view: EditorView): boolean {
  const { selection } = view.state
  if (!(selection instanceof NodeSelection) || selection.node.type.name !== N.specMetaLine || !view.editable) return false
  const dom = view.nodeDOM(selection.from) as HTMLElement | null
  const chip = dom?.querySelector<HTMLButtonElement>('[data-meta-chip]')
  if (!chip) return false
  chip.click()
  return true
}

/**
 * A task's detail line (`  - Create the folders`): its text, editable, indented to its level under its task, with a
 * bullet that is not part of the text.
 */
export function createListLineView(node: ProseMirrorNode, view: EditorView): NodeView {
  const doc = view.dom.ownerDocument
  const dom = doc.createElement('li')
  dom.setAttribute('data-type', 'spec-line')
  dom.className = 'spec-line'
  const bullet = doc.createElement('span')
  bullet.className = 'spec-line-bullet'
  bullet.contentEditable = 'false'
  bullet.setAttribute('aria-hidden', 'true')
  const contentDOM = doc.createElement('span')
  contentDOM.className = 'spec-line-text'
  dom.append(bullet, contentDOM)
  const render = (n: ProseMirrorNode) => {
    const indent = taskLineIndent(N.specListLine, n.attrs)
    dom.style.setProperty('--spec-task-level', String(Math.floor(indent.replace(/\t/g, '    ').length / 2)))
    const marker = typeof n.attrs.marker === 'string' ? n.attrs.marker : '-'
    bullet.textContent = /^\d/.test(marker) ? marker : '•'
  }
  render(node)
  let current = node
  return {
    dom,
    contentDOM,
    update(next) {
      if (next.type !== current.type) return false
      current = next
      render(next)
      return true
    },
    ignoreMutation: mutation => mutation.type !== 'selection' && bullet.contains(mutation.target as globalThis.Node),
  }
}
