/**
 * What somebody typed and did not send, when they leave the page by a link or by Back (QAL): a link of the menu that was pressed by
 * mistake, or a look at another page in the middle of a sentence. The words stand in their fields again when the person comes back to the
 * page in this tab; those of a dialog that was closed with Escape, when it is opened again.
 *
 * - A form that was sent goes on by itself, without a link, so nothing of it is kept.
 * - The words go only into the field of the same name that still holds what it held before they were typed: never over what somebody stored
 *   meanwhile, and never over what is being typed now. The address must be the same with its query, which names what a side sheet shows.
 * - In a dialog only what is worth it (`KEPT_FROM_CHARS`), and only when the same button opens the dialog again with the same words around
 *   its fields (`noteOpened`): two rows of a list open a dialog of the same name, and the reason for one is not the reason for the other.
 * - A field that keeps its words itself, a password, a key, a code, a search and a name typed to confirm are left out (`isForKeeping`), and so
 *   is an editor of formatted text: a document keeps its text itself.
 * - Also after a reload and a page of another site, on the pages where people write to each other (`PAGES`): the tab keeps them for this
 *   person meanwhile. A sign-out takes them away. When the sign-in ends by itself, `kept-typing.ts` keeps the page that is open.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { KEPT_TYPING_PREFIX } from '../security/clear-browser-data'
import { dialogAround, dialogOf, heldBefore, isFillable, KEPT_FROM_CHARS, labelOf, nameOf, PAGES, putBack, queryOf, sameNamed, storage, typedFields, wasTyped, wordsOf, type StorageLike } from './kept-typing'
import { isLeavingOnPurpose } from '@nexgile/app-ui/shared/page-leave'
import { asksFirst, currentPath, onLeavingPage, useShellPath } from './router'

interface LeftField {
  /** The query of the address when it was typed: the sheet of another row has fields of the same names. */
  query: string
  dialog: string
  label: string
  /** What opened the dialog, as far as it can be named; empty on the page itself, and when the page has two buttons of that name. */
  from: string
  /** The number among the fields of this name. */
  at: number
  /** What the field held before the person typed. */
  was: string
  text: string
  /** What opened the dialog, while the page stands. */
  by?: Opened
}

/** The pages with words that are kept, the last ones. */
const PAGES_MAX = 20
/** A form comes a moment after its page, and an open dialog has no address. */
const LOOK_MS = 300

const left = new Map<string, LeftField[]>()

interface Opened {
  button: Element
  name: string
  /** Everything that the dialog said when it opened. */
  says: string
}
const opened = new WeakMap<Element, Opened>()
/** The button that was pressed last; none after another key, because nobody knows then for what a shortcut opens its dialog. */
let pressed: Element | null = null
const BUTTONS = 'button, a[href], summary, [role="button"]'

/** The button of a press; for an entry of a menu the button that the menu belongs to. */
function buttonOf(target: EventTarget | null): Element | null {
  let button = target instanceof Element ? target.closest(`${BUTTONS}, [role^="menuitem"]`) : null
  for (let menu = button?.closest('[role="menu"]'); menu; menu = button?.closest('[role="menu"]')) button = document.getElementById(menu.getAttribute('aria-labelledby') ?? '')
  return button
}

export function watchPresses(where: Document = document): () => void {
  const onPress = (event: Event) => { pressed = buttonOf(event.target) }
  // Enter and Space on a button say `click` right after
  const onKey = () => { pressed = null }
  where.addEventListener('click', onPress, true)
  where.addEventListener('keydown', onKey, true)
  return () => {
    where.removeEventListener('click', onPress, true)
    where.removeEventListener('keydown', onKey, true)
    pressed = null
  }
}

/** A dialog opens. */
export function noteOpened(dialog: Element): void {
  if (!pressed) return
  const name = nameOf(pressed)
  const isOnly = name !== '' && [...document.querySelectorAll(BUTTONS)].filter((other) => nameOf(other) === name).length === 1
  opened.set(dialog, { button: pressed, name: isOnly ? name : '', says: wordsOf(dialog).slice(0, 1000) })
}
const signOf = ({ name, says }: Opened) => (name === '' ? '' : `${name}\n${says}`)

/** Whether these words belong to the dialog that is open now. */
function isFor(one: LeftField, dialog: Element | null): boolean {
  const now = dialog && opened.get(dialog)
  if (!now) return false
  // The page is drawn anew when somebody comes back to it, so its button is another one then, with the same name
  return (one.by?.button === now.button && one.by.says === now.says) || (one.from !== '' && one.from === signOf(now))
}

/** The person leaves `page`, which is still drawn; `inside`: only this part of it goes. */
export function noteLeft(page: string, inside?: Element): void {
  const now: LeftField[] = typedFields().filter((field) => (!inside || inside.contains(field)) && isFillable(field) && field.value.trim() !== '' && field.value !== heldBefore(field)).map((field) => {
    const [dialog, label, holder] = [dialogOf(field), labelOf(field), dialogAround(field)]
    const by = holder ? opened.get(holder) : undefined
    return { query: queryOf(field), dialog, label, from: by ? signOf(by) : '', at: sameNamed({ dialog, label }).indexOf(field), was: heldBefore(field), text: field.value, ...(by ? { by } : {}) }
  }).filter(({ dialog, label, at, by }) => label !== '' && at >= 0 && (dialog === '' || by))
  const worth = now.filter(({ dialog }) => dialog === '' || now.some((other) => other.dialog === dialog && other.text.trim().length >= KEPT_FROM_CHARS))
  // What waits since an earlier visit, and had no place in this one
  const waits = (left.get(page) ?? []).filter((one) => !worth.some((other) => isSame(one, other)))
  left.delete(page)
  if (waits.length + worth.length > 0) left.set(page, [...waits, ...worth])
  if (left.size > PAGES_MAX) left.delete(left.keys().next().value!)
}
/** A dialog is closed with Escape: its words stand in their fields again when it is opened again on this page. */
export function noteClosed(dialog: Element): void {
  noteLeft(currentPath(), dialog)
  closed += 1
  for (const listener of [...listeners]) listener()
}
/** How many dialogs were closed so: the page looks again for what waits. */
let closed = 0
const listeners = new Set<() => void>()
const onClosed = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const isSame = (a: LeftField, b: LeftField) => a.query === b.query && a.dialog === b.dialog && a.label === b.label && a.at === b.at && a.from === b.from && a.by?.button === b.by?.button

/** Puts back what has a place on the page now. False when nothing waits any more. */
export function bringBack(page: string): boolean {
  const waits = (left.get(page) ?? []).filter((one) => {
    if (one.query !== window.location.search) return true
    const field = sameNamed(one)[one.at]
    if (!field || (one.dialog !== '' && !isFor(one, dialogAround(field)))) return true
    // stored meanwhile, or it keeps its words itself
    if (field.value === one.text) return false
    if (!isFillable(field) || wasTyped(field) || field.value !== one.was) return true
    putBack(field, one.text)
    return false
  })
  if (waits.length > 0) left.set(page, waits)
  else left.delete(page)
  return waits.length > 0
}

const entryOf = (userId: string) => `${KEPT_TYPING_PREFIX}${userId}.left`

const isLeft = (one: unknown): one is LeftField => {
  const { query, dialog, label, from, at, was, text } = (one ?? {}) as Partial<LeftField>
  return [query, dialog, label, from, was, text].every((words) => typeof words === 'string') && Number.isInteger(at)
}

/** The page itself goes: the tab keeps what waits, for this person. */
export function saveLeft(userId: string, store: StorageLike | null = storage()): void {
  // Without what opened a dialog: the page of that button is gone
  const pages = [...left].filter(([page]) => PAGES.test(page)).map(([page, fields]) => [page, fields.map(({ by: _by, ...field }) => field).filter(({ dialog, from }) => dialog === '' || from !== '')] as const).filter(([, fields]) => fields.length > 0)
  try {
    if (pages.length > 0) store?.setItem(entryOf(userId), JSON.stringify(pages))
    else store?.removeItem(entryOf(userId))
  } catch {
    // Storage refused or full: the words go with the page, as they did before
  }
}

/** Another person, or the first one of this page: only what the tab kept for them waits now. */
export function readLeft(userId: string | null, store: StorageLike | null = storage()): void {
  left.clear()
  if (!userId) return
  try {
    const kept: unknown = JSON.parse(store?.getItem(entryOf(userId)) ?? '[]')
    store?.removeItem(entryOf(userId))
    if (!Array.isArray(kept)) return
    for (const [page, fields] of kept as [unknown, unknown][]) if (typeof page === 'string' && PAGES.test(page) && Array.isArray(fields) && fields.every(isLeft)) left.set(page, fields)
  } catch {
    left.clear()
  }
}

export function useLeftTyping(userId: string | null): void {
  const path = useShellPath()
  const dialogs = useSyncExternalStore(onClosed, () => closed, () => 0)
  useEffect(() => onLeavingPage((page) => noteLeft(page)), [])
  useEffect(() => watchPresses(), [])
  useEffect(() => {
    readLeft(userId)
    if (!userId) return
    const onHide = () => {
      if (isLeavingOnPurpose()) return
      // Who was asked by the browser has let go of the words of this page
      if (!asksFirst()) noteLeft(currentPath())
      saveLeft(userId)
    }
    window.addEventListener('pagehide', onHide)
    return () => window.removeEventListener('pagehide', onHide)
  }, [userId])
  useEffect(() => {
    if (!left.has(path)) return
    const timer = setInterval(() => {
      if (!bringBack(path)) clearInterval(timer)
    }, LOOK_MS)
    return () => clearInterval(timer)
  }, [path, dialogs, userId])
}
