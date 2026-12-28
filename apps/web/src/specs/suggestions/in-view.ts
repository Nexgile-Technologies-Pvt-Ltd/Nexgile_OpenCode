/**
 * SGN-6, RUL-4: a link that names a suggestion (`suggestionHref`) opens the document with that suggestion in view. The
 * text comes over the document's own connection after the page, so the page waits for it.
 */
import { useEffect } from 'react'
import type { Editor } from '@tiptap/core'
import { showSpecSidePanel } from '../editor/registries'
import { suggestionOf } from '../paths'
import { askForSuggestion } from './asked'
import { showSuggestion } from './SuggestionsPanel'

/** How long the page waits for the text of a suggestion. */
export const TEXT_WAIT_MS = 10_000

/** Runs `show` with each change of the document until it answers true, or for `TEXT_WAIT_MS`; returns what stops it. */
export function whenThere(editor: Pick<Editor, 'on' | 'off' | 'isDestroyed'>, show: () => boolean): () => void {
  const stop = () => {
    clearTimeout(timer)
    editor.off('update', look)
  }
  const look = () => {
    if (editor.isDestroyed || show()) stop()
  }
  const timer = setTimeout(stop, TEXT_WAIT_MS)
  editor.on('update', look)
  look()
  return stop
}

/** RVW-4: the Suggestions tab with this suggestion: in the text while it waits, in the list of the tab once it is decided. Returns what stops the search in the text. */
export function openSuggestion(editor: Editor | null, id: string): () => void {
  showSpecSidePanel('suggestions')
  askForSuggestion(id)
  return editor ? whenThere(editor, () => showSuggestion(editor, id)) : () => undefined
}

/** On the page of a document of any kind: the suggestion that the page's address names, with the Suggestions tab beside it. */
export function useSuggestionOfAddress(editor: Editor | null): void {
  useEffect(() => {
    const asked = editor ? suggestionOf(window.location.search) : null
    if (!editor || !asked) return
    return openSuggestion(editor, asked)
  }, [editor])
}
