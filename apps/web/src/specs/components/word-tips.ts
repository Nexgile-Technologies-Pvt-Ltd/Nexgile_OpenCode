/**
 * Which explaining tips a person closed (UIK-3), in this browser: a tip that was closed stays closed after a reload, in the
 * next project and in the other tabs, until the small (i) opens it again. A browser that refuses storage keeps the choice
 * until the page is left.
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

/** What the browser refused to keep. */
const thisVisit = new Map<string, boolean>()
const listeners = new Set<() => void>()
const tell = () => listeners.forEach(listener => listener())

export function isWordTipClosed(userId: string, word: string, storage: Pick<TipStorage, 'getItem'> | null = tipStorage()): boolean {
  const key = wordTipKey(userId, word)
  const here = thisVisit.get(key)
  if (here !== undefined) return here
  try {
    return storage?.getItem(key) === 'closed'
  } catch {
    return false
  }
}

export function setWordTipClosed(userId: string, word: string, closed: boolean, storage: TipStorage | null = tipStorage()): void {
  const key = wordTipKey(userId, word)
  try {
    if (!storage) throw new Error('no storage')
    if (closed) storage.setItem(key, 'closed')
    else storage.removeItem(key)
    thisVisit.delete(key)
  } catch {
    thisVisit.set(key, closed)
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

/** The tip about `word`, a short name that never changes (`requirement-page`). Open until the person closes it. */
export function useWordTip(word: string): WordTipState {
  const userId = useKnownSession().session?.user.id ?? ''
  const closed = useSyncExternalStore(subscribe, () => isWordTipClosed(userId, word), () => false)
  const cardId = useId()
  const button = useRef<HTMLButtonElement>(null)
  const open = useCallback(() => setWordTipClosed(userId, word, false), [userId, word])
  const close = useCallback(() => {
    button.current?.focus()
    setWordTipClosed(userId, word, true)
  }, [userId, word])
  return { word, isOpen: !closed, cardId, button, open, close }
}
