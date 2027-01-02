/**
 * SGN-6, RUL-4: a link that names a suggestion (`suggestionHref`) opens the document with that suggestion in view. The
 * text comes over the document's own connection after the page, so the page waits for it.
 */
import { useEffect } from 'react'
import type { Editor } from '@tiptap/core'
import { suggestionsIn } from '@nexgile/spec-editor'
import { onLinkWithin } from '../../shell/router'
import { showSpecSidePanel } from '../editor/registries'
import { keepInSight } from '../editor/reveal'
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

/**
 * Keeps a suggestion in sight while the page is still being opened. What comes above the text later moves it away, and in Safari the
 * editor puts the text back where it was when that happens, which ends the slide to the suggestion on its way (see `change-view.ts`).
 */
function holdSuggestion(editor: Editor, id: string): void {
  let [doc, at]: [Editor['state']['doc'] | null, number | null] = [null, null]
  const placeOf = () => {
    if (editor.state.doc !== doc) [doc, at] = [editor.state.doc, suggestionsIn(editor.state.doc, id).get(id)?.from ?? null]
    return at
  }
  keepInSight(editor, undefined, { placeOf, isSliding: true })
}

/** How long the text may take before the list comes over it on a small page: a document without a word has nothing to tell. */
export const LIST_AFTER_MS = 3_000

/**
 * RVW-4: the Suggestions tab with this suggestion: in the text while it waits, in the list of the tab once it is decided. On a small page
 * the list lies over the text, so it opens there only for one that the text does not have. Returns what stops the search in the text.
 */
export function openSuggestion(editor: Editor | null, id: string): () => void {
  askForSuggestion(id)
  if (!editor) {
    showSpecSidePanel('suggestions')
    return () => undefined
  }
  showSpecSidePanel('suggestions', { isBeside: true })
  let isListShown = false
  const showList = () => {
    if (isListShown) return
    isListShown = true
    showSpecSidePanel('suggestions')
  }
  const timer = setTimeout(showList, LIST_AFTER_MS)
  const stop = whenThere(editor, () => {
    if (showSuggestion(editor, id)) {
      clearTimeout(timer)
      holdSuggestion(editor, id)
      if (isListShown) showSpecSidePanel('suggestions', { isBeside: true })
      return true
    }
    if (editor.state.doc.textContent !== '') showList()
    return false
  })
  return () => {
    clearTimeout(timer)
    stop()
  }
}

/** On the page of a document of any kind: the suggestion that the page's address names, with the Suggestions tab beside it. */
export function useSuggestionOfAddress(editor: Editor | null): void {
  useEffect(() => {
    if (!editor) return
    let stop = () => {}
    const look = () => {
      const asked = suggestionOf(window.location.search)
      if (!asked) return
      stop()
      stop = openSuggestion(editor, asked)
    }
    look()
    // also one that a notice leads to while the document is open
    const off = onLinkWithin(look)
    return () => {
      off()
      stop()
    }
  }, [editor])
}
