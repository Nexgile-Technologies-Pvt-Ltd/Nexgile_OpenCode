/**
 * What a person typed in a dialog and did not send. Escape, a click beside the dialog and its ✕ closed it with everything
 * in it: the sentence of a goal, the text of a new skill, a description somebody thought about for minutes. The dialog
 * asks first then (`components/ui/dialog.tsx`), and so does the key that closes the window (`context/ModalContext.tsx`).
 * **Cancel** in the dialog drops the words at once: it says what it does.
 *
 * - Only words the person typed count, from `ASK_FROM_CHARS` on: a name and a number are typed again sooner than a
 *   question is read. Only while they stand in the field: a form that was sent is empty or gone.
 * - A search, a password and a list's filter hold nothing worth a question. What keeps its words itself says so with
 *   `data-keeps-itself`, as on the platform's pages (`apps/web/src/shell/kept-typing.ts`).
 */

/** From here on typed words are worth a question: as many as the platform's pages keep (`KEPT_FROM_CHARS`). */
export const ASK_FROM_CHARS = 20

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLElement

const OWN_WORDS = '[data-keeps-itself], [data-is-stored], [data-is-confirming]'
const NOT_TYPED = new Set(['search', 'password', 'checkbox', 'radio', 'range', 'color', 'file', 'button', 'submit'])

const isInput = (field: Field): field is HTMLInputElement | HTMLTextAreaElement => 'value' in field && 'readOnly' in field

/** The field that `target` belongs to, when what is typed there is worth keeping. */
export function typedField(target: EventTarget | null): Field | null {
  const element = target as HTMLElement | null
  if (!element || typeof element.closest !== 'function' || element.closest(OWN_WORDS)) return null
  const field = element.closest<HTMLElement>('input, textarea, [contenteditable="true"], [contenteditable=""]')
  if (!field || NOT_TYPED.has(field.getAttribute('type') ?? '')) return null
  const role = field.getAttribute('role')
  return role === 'combobox' || role === 'searchbox' ? null : field
}

const wordsOf = (field: Field): string => (isInput(field) ? field.value : field.textContent ?? '')

/** How much of `now` is not as it was: what stands between the same beginning and the same end, typed or taken out. */
export function changedChars(before: string, now: string): number {
  let start = 0
  while (start < before.length && start < now.length && before[start] === now[start]) start++
  let end = 0
  while (end < before.length - start && end < now.length - start && before[before.length - 1 - end] === now[now.length - 1 - end]) end++
  return Math.max(before.length, now.length) - start - end
}

/** The words typed in one dialog since it opened. */
export class TypedWords {
  private readonly before = new Map<Field, string>()

  /** Before the first change of a field: what stood there. */
  note = (event: Event): void => {
    const field = typedField(event.target)
    if (field && !this.before.has(field)) this.before.set(field, wordsOf(field))
  }

  /** Whether closing `inside` now loses words that the person would have to think of again. */
  wouldBeLost(inside: HTMLElement | null): boolean {
    if (!inside) return false
    let typed = 0
    for (const [field, before] of this.before) {
      // A field that is gone was sent or taken back; one that is switched off is being saved
      if (!inside.contains(field) || (isInput(field) && (field.disabled || field.readOnly))) continue
      typed += changedChars(before, wordsOf(field))
    }
    return typed >= ASK_FROM_CHARS
  }
}

interface Guard {
  wouldBeLost(): boolean
  /** Its question is on the screen already */
  isAsking(): boolean
  ask(): Promise<boolean>
}

/** The dialogs that are open, the last one on top. */
const open: Guard[] = []

/** A dialog that is open says what it would lose; the answer takes it off again. */
export function guardTypedWords(guard: Guard): () => void {
  open.push(guard)
  return () => {
    const at = open.indexOf(guard)
    if (at >= 0) open.splice(at, 1)
  }
}

/** Runs `close` for the dialog on top, after the question when it would lose typed words. */
export function closeWithTypedWords(close: () => void): void {
  if (open.some(guard => guard.isAsking())) return
  const top = open.at(-1)
  if (!top?.wouldBeLost()) {
    close()
    return
  }
  void top.ask().then(mayGo => { if (mayGo) close() })
}
