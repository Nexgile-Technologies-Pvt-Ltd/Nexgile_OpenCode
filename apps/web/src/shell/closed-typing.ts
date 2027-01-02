/**
 * What somebody typed in a form that closes without them (WLK-6): a colleague answered the question first, ended the sample, or took away what
 * the form was about. The form goes with the next answer of the server, in the middle of a sentence. `KeptTyping.tsx` gives the words back on its card.
 *
 * - Only what closes without the person. Whoever presses a button, a key such as Enter or Escape, or Back closes the form themselves: it was
 *   sent, or it was let go. What the last thing was that they did is all that is needed to tell the two apart: `typed`, or `pressed`.
 * - Nor what closes because they left it: a title in its place is stored when its field is left, with Tab, with the keyboard of a phone or for
 *   another window, and closes then (`left`). A form that still stands a moment later (`LEFT_MS`) was only left.
 * - A press that the server refused counts for nothing (`refused`): "Somebody was faster" is said, and the form is gone for the same reason.
 * - A form can go before the answer to its press is there, when the page hears first what the colleague did. Its words wait for the answer (`unanswered`).
 *   So it is when its person went on to another page. A field that keeps its words for the next visit (`data-keeps-itself="page"`, a comment) has them
 *   still, unless the answer is that what they were about is gone or not theirs (`NO_NEXT_VISIT`).
 * - A form that kept what its person had typed shows it when it opens again. That is theirs as well, though they typed nothing this time (`claim`).
 * - What is typed after the press, until its answer closes the form, was not sent with it. The card then says that the words from before are stored
 *   (`saved`), and a second press of a button that waits for the first one is none.
 * - A form that is drawn anew with the same words lost nothing, nor one whose words stand on the page now, as in a card that says itself
 *   what was not sent, so the page has a moment (`SETTLED_MS`) to show them. A page that is gone and a side sheet of something that is gone
 *   show the words themselves (`wasTold`).
 */
import { STUDIO_UNSENT_PREFIX } from '../security/clear-browser-data'
import { dialogOf, heldBefore, isForKeeping, isOwnFromBefore, KEPT_FROM_CHARS, labelOf, PAGES, queryOf, readKeptTyping, storage, typedFields, typedGone, wasTold, wasTyped, writeKeptTyping, type KeptField, type KeptTyping, type StorageLike } from './kept-typing'
import { answerListeners, underWay, type Asked } from './refused-request'

export const SETTLED_MS = 500
export const LEFT_MS = 100

type Field = HTMLInputElement | HTMLTextAreaElement
let last: 'typed' | 'pressed' | 'refused' | 'left' = 'pressed'
/** What stood in the fields of a form when its button was pressed, or Enter in it. They are stored once the server took it. */
let sent = new Map<Field, string>()
let isStored = false
let sentAt = 0
/** What was sent with a press whose answer is still to come, when its form went meanwhile. */
let unanswered: { asked: Set<Asked>; give(status: number): void } | null = null
const NO_NEXT_VISIT: ReadonlySet<number> = new Set([403, 404, 409, 410])

const OFF = 'button:disabled, [aria-disabled="true"]'
const FORM = 'form, dialog, [role="dialog"], [role="alertdialog"], section'
function onSend(from: Element): void {
  const form = from.closest(FORM)
  sent = new Map(typedFields().filter((field) => form?.contains(field)).map((field) => [field, field.value]))
  isStored = false
  sentAt = performance.now()
}

function onAnswer(status: number, asked: Asked | null): void {
  if (asked && unanswered?.asked.delete(asked)) {
    if (status >= 400 && status !== 401) unanswered.give(status)
    unanswered = null
  }
  isStored ||= status < 400
  if (status >= 400 && status < 500 && status !== 401) last = last === 'pressed' ? 'refused' : last
  // the page tried again by itself, and it went well
  else if (status < 400 && last === 'refused') last = 'pressed'
}

/** What a form keeps of a text or of several (`studio/unsent.ts`): those that are not as they were before the person typed. */
function ownOf(kept: unknown): string[] {
  if (typeof kept === 'string') return [kept]
  if (typeof kept !== 'object' || kept === null) return []
  const { was, is } = kept as { was?: unknown; is?: unknown }
  if (is === undefined) return Object.values(kept).flatMap(ownOf)
  if (typeof is !== 'object' || is === null) return is === was ? [] : ownOf(is)
  return Object.entries(is).flatMap(([name, text]) => (text === (was as Record<string, unknown> | undefined)?.[name] ? [] : ownOf(text)))
}
function unsentWords(userId: string, store: StorageLike | null): ReadonlySet<string> {
  const words = new Set<string>()
  try {
    for (let at = 0; at < (store?.length ?? 0); at++) {
      const key = store?.key(at)
      if (key?.startsWith(`${STUDIO_UNSENT_PREFIX}${userId}.`)) for (const text of ownOf(JSON.parse(store?.getItem(key) ?? 'null'))) words.add(text)
    }
  } catch {
    // Storage refused, or not what a form wrote: then only what is typed now counts
  }
  return words
}

const isFieldOf = (target: EventTarget | null): boolean => target instanceof Element && target.closest('input, textarea, label') !== null
const inOneLine = (text: string | null): string => (text ?? '').replace(/\s+/g, ' ').trim()
const standsSomewhere = (text: string): boolean =>
  [...document.querySelectorAll<Field>('textarea, input')].some((field) => field.value === text) || inOneLine(document.body.textContent).includes(inOneLine(text))

type Gone = (page: string, fields: KeptField[]) => void
/** Who shows the words now. */
let show: Gone | null = null

/** What a form gave back itself, and when: who removes it at once does not get it a second time. */
let itself: { at: number; texts: readonly string[] } = { at: 0, texts: [] }
/** A form that was sent and refused after its person had gone on to another page: nothing else shows its words any more. */
export function giveBack(page: string, fields: KeptField[]): void {
  const worth = fields.filter(({ text }) => text.trim().length >= KEPT_FROM_CHARS && !standsSomewhere(text))
  itself = { at: performance.now(), texts: worth.map(({ text }) => text) }
  if (worth.length > 0) show?.(page, worth)
}

/** `onGone`: the words, and the page that they were typed on. `userId`: whose unsent words the forms keep. Returns the way out. */
export function watchClosed(onGone: Gone, userId = '', where: Document = document): () => void {
  const view = where.defaultView!
  /** The name of a field, read while it stands on the page. */
  const names = new WeakMap<Field, Pick<KeptField, 'dialog' | 'label'> & { path: string }>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const know = (field: Field) => {
    if (!names.has(field)) names.set(field, { dialog: dialogOf(field), label: labelOf(field), path: view.location.pathname })
  }
  const onInput = (event: Event) => {
    last = 'typed'
    const field = event.target as Field
    if (isFieldOf(field)) know(field)
  }
  /** What the form of this element shows from before and its person did not send. Says whether there is some. */
  const claim = (from: EventTarget | null): boolean => {
    const form = from instanceof Element ? from.closest(FORM) : null
    const waiting = [...(form?.querySelectorAll<Field>('textarea, input') ?? [])].filter((field) => field.value.trim().length >= KEPT_FROM_CHARS && !wasTyped(field))
    if (waiting.length === 0) return false
    const own = unsentWords(userId, storage())
    const theirs = waiting.filter((field) => own.has(field.value))
    for (const field of theirs) {
      isOwnFromBefore(field)
      know(field)
    }
    return theirs.length > 0
  }
  const onFocus = ({ target }: FocusEvent) => {
    // the press that opened the form is over: who stands in their words again is in the middle of them
    if (isFieldOf(target) && claim(target)) last = 'typed'
  }
  const onPress = ({ target }: Event) => {
    if (isFieldOf(target) || (target instanceof Element && target.closest(OFF))) return
    last = 'pressed'
    if (target instanceof Element && target.closest('button')) {
      claim(target)
      onSend(target)
    }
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
      if (event.key === 'Enter' && event.target instanceof Element && !isNewLine && !event.target.closest(OFF)) {
        claim(event.target)
        onSend(event.target)
      }
    }
  }
  const onBack = () => { last = 'pressed' }
  const look = new MutationObserver(() => {
    // Asked every time: what the person closed themselves is not found later, when they type in something else
    const closed = typedGone()
    const asked = last === 'pressed' ? [...underWay].filter(({ at }) => at >= sentAt) : []
    if ((last === 'pressed' && asked.length === 0) || last === 'left') return
    // What is locked is on its way: it was sent. After a refusal it only waited for the page
    const gone = closed.filter((field) => names.has(field) && !wasTold(field) && (last === 'pressed' ? sent.has(field) : last === 'refused' || (!field.readOnly && !field.disabled)) && isForKeeping(field, true) && field.value.trim() !== '' && field.value !== heldBefore(field))
    if (!gone.some((field) => field.value.trim().length >= KEPT_FROM_CHARS)) return
    const savedOf = (field: Field) => (isStored && last === 'typed' && sent.get(field)?.trim() ? { saved: sent.get(field)! } : {})
    const found = gone.map((field) => ({ page: `${names.get(field)!.path}${queryOf(field)}`, dialog: names.get(field)!.dialog, label: names.get(field)!.label, text: field.value, ...savedOf(field), isKept: field.matches('[data-keeps-itself]') }))
    const give = (status: number | null) => {
      const since = performance.now()
      const isGiven = (text: string) => itself.at >= since && itself.texts.includes(text)
      const timer = setTimeout(() => {
        timers.delete(timer)
        const fields = found.filter(({ page, text, isKept }) => PAGES.test(page) && !(isKept && status !== null && !NO_NEXT_VISIT.has(status)) && !isGiven(text) && !standsSomewhere(text))
        if (fields.length > 0) onGone(fields[0]!.page, fields.map(({ page: _, isKept: __, ...field }) => field))
      }, SETTLED_MS)
      timers.add(timer)
    }
    if (asked.length > 0) unanswered = { asked: new Set(asked), give }
    else give(null)
  })
  // Before the page hears of them, as `watchTyping` does
  where.addEventListener('input', onInput, true)
  where.addEventListener('focusin', onFocus, true)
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
    where.removeEventListener('focusin', onFocus, true)
    where.removeEventListener('pointerdown', onPress, true)
    where.removeEventListener('click', onPress, true)
    where.removeEventListener('keydown', onKey, true)
    where.removeEventListener('focusout', onFocusOut, true)
    view.removeEventListener('popstate', onBack, true)
    last = 'pressed'
    unanswered = null
  }
}

/** The words of a form that closed without its person. What waits already stays, with its page. */
export function keepClosed(userId: string, page: string, fields: KeptField[], store: StorageLike | null = storage()): KeptTyping {
  const before = readKeptTyping(userId, store)
  const kept = before ? { ...before, fields: [...before.fields, ...fields] } : { page, fields, isClosed: true }
  writeKeptTyping(userId, kept, store)
  return kept
}
