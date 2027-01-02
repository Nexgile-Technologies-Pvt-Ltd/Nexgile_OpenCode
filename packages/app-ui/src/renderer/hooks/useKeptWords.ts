/**
 * What somebody types in a box that is no chat's own (the box of a thread before its chat begins, the answer to a thread's question), kept as a
 * chat's unsent words are: another thread, a reload or a closed tab loses nothing.
 */
import { useEffect, useRef, useState } from 'react'
import { useOptionalAppShellContext } from '@/context/AppShellContext'
import { DRAFTS_LOADED_EVENT } from '@/lib/drafts'
import { appendRestoredInput } from '@/lib/input-text'

export function useKeptWords(key: string): [words: string, setWords: (next: string | ((now: string) => string)) => void] {
  const app = useOptionalAppShellContext()
  const getDraft = app?.getDraft
  const keepDraft = app?.onInputChange
  const [words, showWords] = useState(() => getDraft?.(key) || '')
  const shown = useRef(words)
  useEffect(() => {
    // After a reload the drafts come a moment after the screen
    const loaded = () => {
      if (shown.current) return
      shown.current = getDraft?.(key) || ''
      showWords(shown.current)
    }
    window.addEventListener(DRAFTS_LOADED_EVENT, loaded)
    return () => window.removeEventListener(DRAFTS_LOADED_EVENT, loaded)
  }, [getDraft, key])
  return [words, next => {
    shown.current = typeof next === 'function' ? next(shown.current) : next
    showWords(shown.current)
    keepDraft?.(key, shown.current)
  }]
}

/** The words kept under `key` go on in the box of the chat that has come in its place, after what stands there. */
export function useWordsMovedToChat(key: string, chatId: string): void {
  const app = useOptionalAppShellContext()
  const getDraft = app?.getDraft
  const keepDraft = app?.onInputChange
  useEffect(() => {
    const move = () => {
      const words = getDraft?.(key)
      if (!words || !keepDraft) return
      const text = appendRestoredInput(getDraft?.(chatId), words)
      keepDraft(key, '')
      keepDraft(chatId, text)
      window.dispatchEvent(new CustomEvent('craft:restore-input', { detail: { sessionId: chatId, text } }))
    }
    move()
    window.addEventListener(DRAFTS_LOADED_EVENT, move)
    return () => window.removeEventListener(DRAFTS_LOADED_EVENT, move)
  }, [getDraft, keepDraft, key, chatId])
}
