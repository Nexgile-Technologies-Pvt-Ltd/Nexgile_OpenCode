/**
 * Undo and Redo without Ctrl+Z: the browser's own menu, the gesture of a phone, and the entries of the document's menu for whoever has no
 * keys. The browser knows only the letters that it wrote and nothing of the shared document: its Undo left a part of the last text, and
 * then did nothing. So they ask the history of the document (EDT-5). The keys are in `steady-sync.ts`.
 */
import type { Editor } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'

export type HistoryStep = 'undo' | 'redo'

/** What the browser is about to do to the text; null for everything else, and for a field that stands in the text and has its own. */
export function historyAsked(event: Pick<InputEvent, 'inputType' | 'target'>): HistoryStep | null {
  if ((event.target as Partial<Element> | null)?.closest?.('input, textarea')) return null
  return event.inputType === 'historyUndo' ? 'undo' : event.inputType === 'historyRedo' ? 'redo' : null
}

/** The requests that found nothing to take back, or to make again. */
const idle = new WeakSet<Event>()

/** For the plugin that answers: `run` says whether there was something. */
export function answerHistory(event: InputEvent, run: (step: HistoryStep) => boolean): boolean {
  const step = historyAsked(event)
  if (!step) return false
  event.preventDefault()
  if (!run(step)) idle.add(event)
  return true
}

/** Asks as the browser does, so that whoever has the history of this text answers. False: there was nothing. */
export function askHistory(text: EventTarget, step: HistoryStep): boolean {
  const event = new InputEvent('beforeinput', { inputType: step === 'undo' ? 'historyUndo' : 'historyRedo', bubbles: true, cancelable: true })
  text.dispatchEvent(event)
  return event.defaultPrevented && !idle.has(event)
}

export const browserUndoPlugin = (editor: Pick<Editor, 'commands'>): Plugin =>
  new Plugin({
    key: new PluginKey('specBrowserUndo'),
    props: { handleDOMEvents: { beforeinput: (_view, event) => answerHistory(event, (step) => editor.commands[step]()) } },
  })
