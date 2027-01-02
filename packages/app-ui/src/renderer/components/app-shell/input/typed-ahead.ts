/**
 * Words written while a new chat is being made.
 *
 * Alt+N (or a click on New chat) asks the workspace for a chat, which takes a moment, and the chat before stays on the
 * screen until it is there. A person writes at once. Those letters went nowhere, or into the chat before, as a draft
 * that nobody meant. So an unseen field takes the focus with the press: the browser writes into it as into any other
 * (a keyboard for Chinese, an accent, Backspace, a pasted picture), and the box of the new chat takes what it holds as
 * if it had been written there. Enter sends nothing: nobody has seen yet what it would send.
 */
import { copiedFiles } from '@nexgile/ui/copied-files'
import { isLongPaste } from '@/components/ui/long-paste'
import { openDialogHasFocus } from './focus-input-events'

/** What the new chat's box gets: the words, where the caret stands in them, and what was pasted and is no words. */
export interface TypedAhead {
  text: string
  caret: number
  files: File[]
  /** Pasted texts that are too long for the box: it makes files of them */
  longTexts: string[]
  /** Whether the person is still where they wrote: the box then takes the focus, otherwise only the words */
  focused: boolean
}

/** Whether the person pressed something that leads elsewhere, so that the focus is theirs and not a closing menu's. */
export interface Leaving {
  hasLeft: () => boolean
  stop: () => void
}

/** A press anywhere, and a key that does something else than write. */
export function watchLeaving(): Leaving {
  let hasLeft = false
  const onPress = () => { hasLeft = true }
  const onKey = (event: KeyboardEvent) => {
    const isShortcut = (event.ctrlKey || event.metaKey || event.altKey) && !event.getModifierState('AltGraph') && event.key.length === 1
    if (isShortcut || /^(Tab|Escape|F\d+)$/.test(event.key)) hasLeft = true
  }
  window.addEventListener('pointerdown', onPress, true)
  window.addEventListener('keydown', onKey, true)
  return {
    hasLeft: () => hasLeft,
    stop: () => {
      window.removeEventListener('pointerdown', onPress, true)
      window.removeEventListener('keydown', onKey, true)
    },
  }
}

/** On a touch screen the focus opens the keyboard over half of the chat. */
export const isTouchFirst = (): boolean => window.matchMedia('(pointer: coarse)').matches

interface Waiting {
  field: HTMLTextAreaElement
  /** Where the person was: the words go back there when no chat could be made */
  before: Element | null
  files: File[]
  longTexts: string[]
  /** Chats that were asked for and are not made yet: the words belong to the last one */
  asked: number
  sessionId: string | null
  /** Its box is there and waits for a word that is being composed, or for a menu that closes */
  isShown: boolean
  isComposing: boolean
  leaving: Leaving
  /** Until when the field asks for the focus again, and the next time it does */
  until: number
  again?: ReturnType<typeof setTimeout>
  /** Makes the words the draft of a chat that is made and does not come on the screen */
  keep?: (sessionId: string, text: string) => void
}

let waiting: Waiting | null = null

/** The menu or the dialog in which the chat was asked for gives the focus back as it closes, which takes a moment */
const CLOSED_WITHIN_MS = 600

/** How long a chat may take to be made, when nobody says that it failed */
const MADE_WITHIN_MS = 30_000

/** How long the box of a chat that is made may take to be on the screen; later than that it finds the words as its draft */
const SHOWN_WITHIN_MS = 1_500

/** Whether words are being kept for a chat that is not on the screen yet. */
export const isTypingAhead = (): boolean => waiting !== null

const isEmpty = ({ field, files, longTexts }: Waiting): boolean => !field.value && files.length === 0 && longTexts.length === 0

function letGo(field: HTMLTextAreaElement): void {
  if (waiting?.field === field) {
    waiting.leaving.stop()
    waiting = null
  }
  field.remove()
}

/** Gives the field the focus, and again when the page itself takes it away: never from a person who went elsewhere. */
function keepFocus(now: Waiting): void {
  if (waiting !== now || document.activeElement === now.field) return
  if (!now.leaving.hasLeft() && !openDialogHasFocus()) now.field.focus({ preventScroll: true })
  if (document.activeElement === now.field) return
  clearTimeout(now.again)
  if (!now.leaving.hasLeft() && performance.now() < now.until) now.again = setTimeout(keepFocus, 15, now)
  else if (isEmpty(now)) letGo(now.field)
}

function unseenField(label: string): HTMLTextAreaElement {
  const field = document.createElement('textarea')
  field.setAttribute('aria-label', label)
  field.setAttribute('autocomplete', 'off')
  field.setAttribute('autocapitalize', 'off')
  field.setAttribute('data-typed-ahead', '')
  field.spellcheck = false
  field.tabIndex = -1
  // In the window and not `display: none`, or it could not have the focus; 16 px, so that no browser zooms in
  Object.assign(field.style, { position: 'fixed', bottom: '0', left: '0', width: '1px', height: '1px', padding: '0', border: '0', opacity: '0', pointerEvents: 'none', fontSize: '16px' })
  return field
}

/**
 * Starts to keep what is written, for the chat that is being made: in the press that asks for it. `label` is what a
 * screen reader calls the field. Whoever calls this says with `chatIsMade` how it went. Not on a touch screen, where it
 * would open the keyboard.
 */
export function startTypingAhead(label: string, keep?: Waiting['keep']): void {
  if (waiting) {
    waiting.asked++
    waiting.sessionId = null
    waiting.leaving.stop()
    waiting.leaving = watchLeaving()
    waiting.until = performance.now() + CLOSED_WITHIN_MS
    keepFocus(waiting)
    return
  }
  if (isTouchFirst()) return
  const field = unseenField(label)
  const now: Waiting = {
    field, before: document.activeElement, files: [], longTexts: [], asked: 1, sessionId: null,
    isShown: false, isComposing: false, leaving: watchLeaving(), until: performance.now() + CLOSED_WITHIN_MS, keep,
  }
  waiting = now
  field.addEventListener('compositionstart', () => { now.isComposing = true })
  field.addEventListener('compositionend', () => { now.isComposing = false })
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) event.preventDefault()
  })
  field.addEventListener('paste', (event) => {
    const files = copiedFiles(event.clipboardData)
    const text = event.clipboardData?.getData('text/plain') ?? ''
    if (files.length === 0 && !isLongPaste(text)) return
    event.preventDefault()
    if (files.length > 0) now.files.push(...files)
    else now.longTexts.push(text)
  })
  // A window that goes to the back leaves the field what it was: the page's focused one
  field.addEventListener('blur', () => {
    clearTimeout(now.again)
    now.again = setTimeout(keepFocus, 0, now)
  })
  document.body.append(field)
  keepFocus(now)
  setTimeout(() => { if (waiting === now && !now.sessionId) stopTypingAhead() }, MADE_WITHIN_MS)
}

/** The chat that was asked for is made; `null` when it could not be. */
export function chatIsMade(sessionId: string | null): void {
  if (!waiting || --waiting.asked > 0) return
  if (!sessionId) return stopTypingAhead()
  waiting.sessionId = sessionId
  setTimeout((now: Waiting) => { if (waiting === now && now.sessionId === sessionId && !now.isShown) stopTypingAhead() }, SHOWN_WITHIN_MS, waiting)
}

/**
 * The box of `sessionId` is on the screen: gives it the words, if they are for this chat. Not in the middle of a word
 * that is being composed, and not while a menu still holds the focus that it gives back as it closes: the box would
 * lose it again. `isInBox` says that the person is in the box already. The answer calls that off, for a box that goes
 * away.
 */
export function takeTypedAhead(sessionId: string | null | undefined, isInBox: () => boolean, take: (words: TypedAhead) => void): () => void {
  const now = waiting
  if (!now || !sessionId || now.sessionId !== sessionId) return () => {}
  let timer: ReturnType<typeof setTimeout> | undefined
  now.isShown = true
  const look = () => {
    if (waiting !== now) return
    const { field, files, longTexts } = now
    const focused = document.activeElement === field
    if (now.isComposing || (!focused && !isInBox() && !now.leaving.hasLeft() && performance.now() < now.until)) {
      timer = setTimeout(look, 15)
      return
    }
    const words: TypedAhead = { text: field.value, caret: field.selectionEnd, files, longTexts, focused }
    // First: while somebody types in a field, nothing takes the focus from it (`installFocusWhileTyping`)
    letGo(field)
    take(words)
  }
  look()
  return () => {
    clearTimeout(timer)
    now.isShown = false
  }
}

/**
 * Nothing took the words. They become the draft of the chat they were written for, or go back to where the person was
 * when there is no such chat.
 */
function stopTypingAhead(): void {
  if (!waiting) return
  const { field, before, sessionId, keep } = waiting
  const text = field.value
  const hadFocus = document.activeElement === field
  letGo(field)
  if (sessionId) {
    if (text) keep?.(sessionId, text)
    return
  }
  if (!hadFocus || !(before instanceof HTMLElement) || !before.isConnected) return
  before.focus({ preventScroll: true })
  if (text && (before.isContentEditable || before.matches('input, textarea'))) document.execCommand('insertText', false, text)
}
