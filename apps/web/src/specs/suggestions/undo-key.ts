/**
 * Ctrl+Z (⌘Z on a Mac) takes back what the person did last, whichever it was: words that they typed, or a change that they accepted or
 * rejected (#1865). What was typed is the editor's to take back, a decision the review bar's (`ReviewDock.tsx`), and each of the two knows
 * only its own; so the editor's steps say when they were made, and the later one goes first.
 */
import type { Editor } from '@tiptap/core'
import { yUndoPluginKey } from '@tiptap/y-tiptap'
import { ctrlKeyName } from '@nexgile/ui/shortcut-label'

type Key = Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing'>

export function isUndoKey(event: Key, mac: boolean): boolean {
  if (event.altKey || event.shiftKey || event.isComposing || (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey)) return false
  // on a keyboard of another script the place of the key counts, as in the editor
  return event.key.toLowerCase() === 'z' || (event.code === 'KeyZ' && !/^[a-z]$/i.test(event.key))
}
export const undoKeyLabel = (mac: boolean): string => (mac ? '⌘Z' : `${ctrlKeyName()}+Z`)
export const undoAriaKey = (mac: boolean): string => (mac ? 'Meta+Z' : 'Control+Z')

interface Step {
  meta: Map<unknown, unknown>
}
interface Steps {
  undoStack: readonly Step[]
  on(name: 'stack-item-added' | 'stack-item-updated', listener: (event: { stackItem: Step; type: 'undo' | 'redo' }) => void): void
  off(name: 'stack-item-added' | 'stack-item-updated', listener: (event: { stackItem: Step; type: 'undo' | 'redo' }) => void): void
}
const MADE_AT = 'nexgile.madeAt'
const stepsOf = (editor: Editor): Steps | null => (yUndoPluginKey.getState(editor.state) as { undoManager?: Steps } | undefined)?.undoManager ?? null

/** Notes from now on when each step of `editor` was made. The end of it is given back. */
export function timeSteps(editor: Editor, now: () => number = Date.now): () => void {
  const steps = stepsOf(editor)
  if (!steps) return () => {}
  const note = ({ stackItem }: { stackItem: Step }) => void stackItem.meta.set(MADE_AT, now())
  steps.on('stack-item-added', note)
  steps.on('stack-item-updated', note)
  return () => {
    steps.off('stack-item-added', note)
    steps.off('stack-item-updated', note)
  }
}

/** When the step was made that the editor would take back next; 0 when there is none. */
export function lastStepAt(editor: Editor): number {
  const made = stepsOf(editor)?.undoStack.at(-1)?.meta.get(MADE_AT)
  return typeof made === 'number' ? made : 0
}
