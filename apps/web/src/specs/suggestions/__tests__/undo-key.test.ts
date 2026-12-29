/** #1865: which key is Undo, and when the step was made that the editor would take back next. */
import { describe, expect, test } from 'bun:test'
import type { Editor } from '@tiptap/core'
import { yUndoPluginKey } from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import { isUndoKey, lastStepAt, timeSteps } from '../undo-key'

const key = (more: Partial<KeyboardEvent> = {}) => ({ key: 'z', code: 'KeyZ', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, ...more })

test('Ctrl+Z, and ⌘Z on a Mac; not Redo, not while characters are composed; on a keyboard of another script by the place of the key', () => {
  expect([isUndoKey(key({ ctrlKey: true }), false), isUndoKey(key({ metaKey: true }), true)]).toEqual([true, true])
  expect([isUndoKey(key({ metaKey: true }), false), isUndoKey(key({ ctrlKey: true }), true), isUndoKey(key(), false)]).toEqual([false, false, false])
  for (const more of [{ shiftKey: true }, { altKey: true }, { isComposing: true }, { key: 'y', code: 'KeyY' }]) expect(isUndoKey(key({ ctrlKey: true, ...more }), false)).toBe(false)
  // caps lock; Cyrillic; on a German keyboard "y" stands where "z" stands on an English one
  expect(isUndoKey(key({ ctrlKey: true, key: 'Z' }), false)).toBe(true)
  expect(isUndoKey(key({ ctrlKey: true, key: 'я' }), false)).toBe(true)
  expect(isUndoKey(key({ ctrlKey: true, key: 'y' }), false)).toBe(false)
  expect(isUndoKey(key({ ctrlKey: true, key: 'z', code: 'KeyY' }), false)).toBe(true)
})

describe('the steps of the editor', () => {
  const editorOf = (undoManager: Y.UndoManager | null) => ({ state: { [(yUndoPluginKey as unknown as { key: string }).key]: undoManager && { undoManager } } }) as unknown as Editor

  test('each has the time of its last word; what was taken back does not count, what was made again counts from then', () => {
    let now = 1000
    const doc = new Y.Doc()
    const text = doc.getText('t')
    const steps = new Y.UndoManager(text, { captureTimeout: 0 })
    const editor = editorOf(steps)
    const end = timeSteps(editor, () => now)
    expect(lastStepAt(editor)).toBe(0)
    text.insert(0, 'a')
    now = 2000
    text.insert(1, 'b')
    expect(lastStepAt(editor)).toBe(2000)
    now = 3000
    steps.undo()
    expect(lastStepAt(editor)).toBe(1000)
    steps.redo()
    expect(lastStepAt(editor)).toBe(3000)
    // a colleague's words are no step of the person
    now = 4000
    doc.transact(() => text.insert(0, 'x'), 'a colleague')
    expect(lastStepAt(editor)).toBe(3000)
    end()
    text.insert(0, 'c')
    expect(lastStepAt(editor)).toBe(0)
  })

  test('words typed without a pause are one step, and it counts from the last of them', () => {
    let now = 1000
    const doc = new Y.Doc()
    const text = doc.getText('t')
    const editor = editorOf(new Y.UndoManager(text, { captureTimeout: 10_000 }))
    timeSteps(editor, () => now)
    text.insert(0, 'a')
    now = 1500
    text.insert(1, 'b')
    expect(lastStepAt(editor)).toBe(1500)
  })

  test('an editor without steps of its own, as for somebody who may only comment, has none', () => {
    const editor = editorOf(null)
    expect(lastStepAt(editor)).toBe(0)
    expect(() => timeSteps(editor)()).not.toThrow()
  })
})
