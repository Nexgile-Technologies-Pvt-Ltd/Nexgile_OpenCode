/**
 * What a dialog of the app writes into the open document as a whole: for whom a rule is, quality targets, a section with
 * AI behaviour, headings of a design. Who may write in the document gets the change into the shared document at once,
 * and a suggestion's record is registered. In a document that nobody can write in, such as an approved one, a suggestion
 * goes to the server as the steps of the change (`specs.suggestions.write`), and its marks come back through the shared
 * document like those of a typed one (`suggest-remote.ts`).
 */
import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import { suggestionsIn } from '@nexgile/spec-editor'
import { suggestionSteps } from '@nexgile/spec-editor/suggestion-steps'
import { codeOf, reasonOf } from '../../shell/errors'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { suggestionErrorKey } from './errors'
import { quoteOf } from './suggest-plugin'
import { suggestRemoteKey } from './suggest-remote'

type WrittenEditor = Pick<Editor, 'state' | 'view' | 'isDestroyed' | 'isEditable' | 'on' | 'off'>

/** Whether what this person suggests goes to the server. One dialog's change is one suggestion then: the server takes one at a time. */
export const suggestsOnServer = (editor: Pick<Editor, 'state'>): boolean => suggestRemoteKey.getState(editor.state) !== undefined

/** How long to wait for the marks of a suggestion that the server took: the dialog closes when they are there to see. */
export const MARKS_WAIT_MS = 5000

export function marksOf(editor: WrittenEditor, id: string, ms: number = MARKS_WAIT_MS): Promise<void> {
  const isThere = () => editor.isDestroyed || suggestionsIn(editor.state.doc, id).has(id)
  return new Promise((resolve) => {
    if (isThere()) return resolve()
    const done = () => {
      clearTimeout(timer)
      editor.off('transaction', look)
      resolve()
    }
    const look = () => {
      if (isThere()) done()
    }
    const timer = setTimeout(done, ms)
    editor.on('transaction', look)
  })
}

export interface WrittenPlace {
  orgId: string
  documentId: string
}

/** Why nothing was written: `readOnly`, the document takes no change now; else the sentence (an i18n key). */
export type NotWritten = 'readOnly' | (string & {})

/**
 * Writes `tr`, made on the editor's state now. `suggestionIds`: the suggestions it makes; none for a direct change.
 * Null when it is in the document.
 */
export async function writeInDocument(editor: WrittenEditor | null, place: WrittenPlace, tr: Transaction, suggestionIds: readonly string[], client: Pick<SpecsClient, 'call'>): Promise<NotWritten | null> {
  if (!editor || editor.isDestroyed || !editor.isEditable) return 'readOnly'
  const params = { orgId: place.orgId, documentId: place.documentId }
  const ids = [...new Set(suggestionIds)]
  if (ids.length > 0 && suggestsOnServer(editor)) {
    try {
      await client.call('specs.suggestions.write', { params, body: { id: ids[0]!, ...suggestionSteps(tr) } as never })
    } catch (error) {
      return codeOf(error) === 'conflict' && reasonOf(error) === 'document_changed' ? 'specs.suggestions.errors.changed' : suggestionErrorKey(error)
    }
    await marksOf(editor, ids[0]!)
    return null
  }
  const before = editor.state.doc
  editor.view.dispatch(tr)
  // an editor that may not write (its access changed meanwhile) drops the change without a word
  if (editor.state.doc.eq(before)) return 'readOnly'
  const made = suggestionsIn(editor.state.doc)
  for (const id of ids) {
    const s = made.get(id)
    // the marks are in the document: the row is found again if this fails
    if (s) void client.call('specs.suggestions.register', { params, body: { id, kind: s.kind, anchor: { quote: quoteOf(editor.state.doc, s) } } }).catch(() => undefined)
  }
  return null
}
