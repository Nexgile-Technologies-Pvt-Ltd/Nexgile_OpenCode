/**
 * The explaining tips (UIK-3) and what a person did with each, in this browser: a tip that was closed stays closed after a
 * reload, in the next project and in the other tabs, until the small (i) opens it again; one that was opened stays open until
 * it is closed. A tip that nobody touched is open only where the page wants to be explained by itself (HLP-3: where the first
 * one is made). A browser that refuses storage keeps the choice until the page is left.
 */
import { useCallback, useId, useRef, useSyncExternalStore, type RefObject } from 'react'
import { useKnownSession } from '../../shell/session'

export const WORD_TIP_PREFIX = 'nexgile.specs.tip.'
export const wordTipKey = (userId: string, word: string) => `${WORD_TIP_PREFIX}${userId}.${word}`

type TipStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function tipStorage(): TipStorage | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser choices here (WEB-02); it has no preferences file
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** What the person did last; null: nothing yet. */
export type WordTipChoice = 'open' | 'closed' | null

/** What the browser refused to keep. */
const thisVisit = new Map<string, WordTipChoice>()
const listeners = new Set<() => void>()
const tell = () => listeners.forEach(listener => listener())

export function wordTipChoice(userId: string, word: string, storage: Pick<TipStorage, 'getItem'> | null = tipStorage()): WordTipChoice {
  const key = wordTipKey(userId, word)
  const here = thisVisit.get(key)
  if (here !== undefined) return here
  try {
    const kept = storage?.getItem(key)
    return kept === 'open' || kept === 'closed' ? kept : null
  } catch {
    return null
  }
}

export function setWordTipChoice(userId: string, word: string, choice: WordTipChoice, storage: TipStorage | null = tipStorage()): void {
  const key = wordTipKey(userId, word)
  try {
    if (!storage) throw new Error('no storage')
    if (choice) storage.setItem(key, choice)
    else storage.removeItem(key)
    thisVisit.delete(key)
  } catch {
    thisVisit.set(key, choice)
  }
  tell()
}

function onOtherTab(event: StorageEvent) {
  if (event.key === null || event.key.startsWith(WORD_TIP_PREFIX)) tell()
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('storage', onOtherTab)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) window.removeEventListener('storage', onOtherTab)
  }
}

/** A tip and its (i), which may stand at two places of a page: `WordTip` and `WordTipButton` both take it. */
export interface WordTipState {
  word: string
  isOpen: boolean
  cardId: string
  button: RefObject<HTMLButtonElement>
  open: () => void
  /** Closes it for good; the keyboard goes on at the (i). */
  close: () => void
}

/**
 * The tip about `word`, a short name that never changes (`requirement-page`). `byItself`: it is open before anybody touched it,
 * which is right where the thing is made for the first time.
 */
export function useWordTip(word: string, byItself = true): WordTipState {
  const userId = useKnownSession().session?.user.id ?? ''
  const choice = useSyncExternalStore(subscribe, () => wordTipChoice(userId, word), () => null)
  const cardId = useId()
  const button = useRef<HTMLButtonElement>(null)
  const open = useCallback(() => setWordTipChoice(userId, word, 'open'), [userId, word])
  const close = useCallback(() => {
    button.current?.focus()
    setWordTipChoice(userId, word, 'closed')
  }, [userId, word])
  return { word, isOpen: choice === null ? byItself : choice === 'open', cardId, button, open, close }
}
