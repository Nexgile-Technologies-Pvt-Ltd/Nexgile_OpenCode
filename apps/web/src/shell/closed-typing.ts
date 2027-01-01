/**
 * What somebody typed in a form that closes without them (WLK-6): a colleague answered the question first, ended the sample, or took away what
 * the form was about. The form goes with the next answer of the server, in the middle of a sentence. `KeptTyping.tsx` gives the words back on its card.
 *
 * - Only what closes without the person. Whoever presses a button, a key such as Enter or Escape, or Back closes the form themselves: it was
 *   sent, or it was let go. What the last thing was that they did is all that is needed to tell the two apart: `typed`, or `pressed`.
 * - Nor what closes because they left it: a title in its place is stored when its field is left, with Tab, with the keyboard of a phone or for
 *   another window, and closes then (`left`). A form that still stands a moment later (`LEFT_MS`) was only left.
 * - A press that the server refused counts for nothing (`refused`): "Somebody was faster" is said, and the form is gone for the same reason.
 * - What is typed after the press, until its answer closes the form, was not sent with it. The card then says that the words from before are stored
 *   (`saved`), and a second press of a button that waits for the first one is none.
 * - A form that is drawn anew with the same words lost nothing, nor one whose words stand on the page now, as in a card that says itself
 *   what was not sent, so the page has a moment (`SETTLED_MS`) to show them. A page that is gone and a side sheet of something that is gone
 *   show the words themselves (`wasTold`).
 */
import { dialogOf, heldBefore, isForKeeping, KEPT_FROM_CHARS, labelOf, PAGES, queryOf, readKeptTyping, storage, typedFields, typedGone, wasTold, writeKeptTyping, type KeptField, type KeptTyping, type StorageLike } from './kept-typing'
import { answerListeners } from './refused-request'

export const SETTLED_MS = 500
export const LEFT_MS = 100

type Field = HTMLInputElement | HTMLTextAreaElement
let last: 'typed' | 'pressed' | 'refused' | 'left' = 'pressed'
/** What stood in the fields of a form when its button was pressed, or Enter in it. They are stored once the server took it. */
let sent = new Map<Field, string>()
let isStored = false

const OFF = 'button:disabled, [aria-disabled="true"]'
function onSend(from: Element): void {
  const form = from.closest('form, dialog, [role="dialog"], [role="alertdialog"], section')
  sent = new Map(typedFields().filter((field) => form?.contains(field)).map((field) => [field, field.value]))
  isStored = false
}

function onAnswer(status: number): void {
  isStored ||= status < 400
  if (status >= 400 && status < 500 && status !== 401) last = last === 'pressed' ? 'refused' : last
  // the page tried again by itself, and it went well
  else if (status < 400 && last === 'refused') last = 'pressed'
}

const isFieldOf = (target: EventTarget | null): boolean => target instanceof Element && target.closest('input, textarea, label') !== null
const inOneLine = (text: string | null): string => (text ?? '').replace(/\s+/g, ' ').trim()
const standsSomewhere = (text: string): boolean =>
  [...document.querySelectorAll<Field>('textarea, input')].some((field) => field.value === text) || inOneLine(document.body.textContent).includes(inOneLine(text))

type Gone = (page: string, fields: KeptField[]) => void
/** Who shows the words now. */
let show: Gone | null = null

/** A form that was sent and refused after its person had gone on to another page: nothing else shows its words any more. */
export function giveBack(page: string, fields: KeptField[]): void {
  const worth = fields.filter(({ text }) => text.trim().length >= KEPT_FROM_CHARS && !standsSomewhere(text))
  if (worth.length > 0) show?.(page, worth)
}

/** `onGone`: the words, and the page that they were typed on. Returns the way out. */
export function watchClosed(onGone: Gone, where: Document = document): () => void {
  const view = where.defaultView!
  /** The name of a field, read while it stands on the page. */
  const names = new WeakMap<Field, Pick<KeptField, 'dialog' | 'label'> & { path: string }>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const onInput = (event: Event) => {
    last = 'typed'
    const field = event.target as Field
    if (isFieldOf(field) && !names.has(field)) names.set(field, { dialog: dialogOf(field), label: labelOf(field), path: view.location.pathname })
  }
  const onPress = ({ target }: Event) => {
    if (isFieldOf(target) || (target instanceof Element && target.closest(OFF))) return
    last = 'pressed'
    if (target instanceof Element && target.closest('button')) onSend(target)
  }
  const onLeave = () => {
    if (last !== 'typed') return
    last = 'left'
    const timer = setTimeout(() => {
      timers.delete(timer)
      if (last === 'left') last = 'typed'
    }, LEFT_MS)
    timers.add(timer)
  }
  /**
   * Left without a key: for another window or tab, or with the "Done" of a phone's keyboard, after which nothing has the focus. A browser also says so of
   * a field that is taken away, which is gone a moment later.
   */
  const onFocusOut = ({ target, relatedTarget }: FocusEvent) => {
    if (!isFieldOf(target)) return
    if (!where.hasFocus()) onLeave()
    else if (relatedTarget === null && view.matchMedia('(pointer: coarse)').matches) queueMicrotask(() => (target as Element).isConnected && onLeave())
  }
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Tab') onLeave()
    else if (event.key === 'Enter' || event.key === 'Escape' || event.ctrlKey || event.metaKey || event.altKey || !isFieldOf(event.target)) {
      last = 'pressed'
      const isNewLine = event.target instanceof HTMLTextAreaElement && !event.ctrlKey && !event.metaKey
      if (event.key === 'Enter' && event.target instanceof Element && !isNewLine && !event.target.closest(OFF)) onSend(event.target)
    }
  }
  const onBack = () => { last = 'pressed' }
  const look = new MutationObserver(() => {
    // Asked every time: what the person closed themselves is not found later, when they type in something else
    const closed = typedGone()
    if (last === 'pressed' || last === 'left') return
    // What is locked is on its way: it was sent. After a refusal it only waited for the page
    const gone = closed.filter((field) => names.has(field) && !wasTold(field) && (last === 'refused' || (!field.readOnly && !field.disabled)) && isForKeeping(field, true) && field.value.trim() !== '' && field.value !== heldBefore(field))
    if (!gone.some((field) => field.value.trim().length >= KEPT_FROM_CHARS)) return
    const savedOf = (field: Field) => (isStored && last === 'typed' && sent.get(field)?.trim() ? { saved: sent.get(field)! } : {})
    const found = gone.map((field) => ({ page: `${names.get(field)!.path}${queryOf(field)}`, dialog: names.get(field)!.dialog, label: names.get(field)!.label, text: field.value, ...savedOf(field) }))
    const timer = setTimeout(() => {
      timers.delete(timer)
      const fields = found.filter(({ page, text }) => PAGES.test(page) && !standsSomewhere(text))
      if (fields.length > 0) onGone(fields[0]!.page, fields.map(({ page: _, ...field }) => field))
    }, SETTLED_MS)
    timers.add(timer)
  })
  // Before the page hears of them, as `watchTyping` does
  where.addEventListener('input', onInput, true)
  where.addEventListener('pointerdown', onPress, true)
  where.addEventListener('click', onPress, true)
  where.addEventListener('keydown', onKey, true)
  where.addEventListener('focusout', onFocusOut, true)
  view.addEventListener('popstate', onBack, true)
  answerListeners.add(onAnswer)
  look.observe(where.body, { childList: true, subtree: true })
  show = onGone
  return () => {
    if (show === onGone) show = null
    answerListeners.delete(onAnswer)
    look.disconnect()
    for (const timer of timers) clearTimeout(timer)
    where.removeEventListener('input', onInput, true)
    where.removeEventListener('pointerdown', onPress, true)
    where.removeEventListener('click', onPress, true)
    where.removeEventListener('keydown', onKey, true)
    where.removeEventListener('focusout', onFocusOut, true)
    view.removeEventListener('popstate', onBack, true)
    last = 'pressed'
  }
}

/** The words of a form that closed without its person. What waits already stays, with its page. */
export function keepClosed(userId: string, page: string, fields: KeptField[], store: StorageLike | null = storage()): KeptTyping {
  const before = readKeptTyping(userId, store)
  const kept = before ? { ...before, fields: [...before.fields, ...fields] } : { page, fields, isClosed: true }
  writeKeptTyping(userId, kept, store)
  return kept
}
