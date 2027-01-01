/**
 * Ctrl+Z (⌘Z on a Mac) in a field into which the page itself has written. A browser takes back what a person typed, and forgets all of it as soon as a
 * program writes into the same field: somebody has written thirty lines, presses "Take this wording", and Ctrl+Z does nothing any more. The same after a
 * field has made tidy what was typed (`after-composing.ts`). One look for every field of a page:
 *
 * - While nobody but the person writes in a field, its Ctrl+Z is the browser's, as ever. This only remembers what stood there.
 * - Once the page has written in it, its Ctrl+Z and Ctrl+Shift+Z (Ctrl+Y) are done here, over the words of the person and those of the page alike: what a
 *   press put in is one step, and what was typed goes word by word.
 * - Right after the press the keyboard is still on the button. Ctrl+Z takes back what that press wrote then, in every field that it wrote in.
 *
 * A page that has an undo of its own (a canvas, a table, an editor) takes the key for itself (`preventDefault`) and is never in the way of this, nor this in its.
 */
import { latinOf } from './letter-key'

type Field = HTMLInputElement | HTMLTextAreaElement

interface State { readonly text: string; readonly from: number | null; readonly to: number | null }
interface Step { before: State; after: State; readonly by: 'person' | 'page'; readonly kind: string; at: number; readonly press: number }
interface History {
  /** What stood there when it was last looked at. */
  known: State
  readonly done: Step[]
  readonly undone: Step[]
  /** The browser has forgotten what was typed here. */
  isOurs: boolean
  isTouched: boolean
  /** Something was just typed, and the page may still make it tidy. */
  isFresh: boolean
  path: string
}

const KINDS: ReadonlySet<string> = new Set(['text', 'search', 'url', 'tel', 'email', 'number'])
/** So long somebody may stop within a word. */
const PAUSE_MS = 1_500
/** So long after a press what the page writes is what was pressed for. */
const OF_PRESS_MS = 1_000
const MOST_STEPS = 200
const MOST_CHARACTERS = 4_000_000

/** What the page says about a step that it wrote itself; for tests, and for looking at a whole product. */
export type Told = (field: Field, before: string, after: string) => void

const fieldOf = (target: EventTarget | null): Field | null =>
  (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && KINDS.has(target.type)))
  // an editor has a hidden field for its keys
  && target.closest('.monaco-editor') === null ? target : null

/** A secret that was sent does not come back on the screen. The attribute itself: the property is empty for a field of several lines in Firefox. */
const isSecret = (field: Field): boolean => field.hasAttribute('data-is-secret') || /password|one-time-code/.test(field.getAttribute('autocomplete') ?? '')

const stateOf = (field: Field): State => ({ text: field.value, from: field.selectionStart, to: field.selectionEnd })

/** Writes so that React hears of it: past what it keeps of the field. */
function write(field: Field, { text, from, to }: State, inputType: string): void {
  Object.getOwnPropertyDescriptor(field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(field, text)
  if (from !== null && field === field.ownerDocument.activeElement) field.setSelectionRange(from, to)
  field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }))
}

export function installTakeBack(target: Window = window, told?: Told): () => void {
  const histories = new WeakMap<Field, History>()
  let press = 0
  let pressedAt = -Infinity
  let after: ReturnType<typeof setTimeout> | undefined
  let isWriting = false

  /** Notes what the page has written since the last look. */
  const look = (field: Field): History => {
    const now = stateOf(field)
    const path = target.location.pathname + target.location.search
    const history = histories.get(field)
    if (!history) {
      const begun: History = { known: now, done: [], undone: [], isOurs: false, isTouched: false, isFresh: false, path }
      histories.set(field, begun)
      return begun
    }
    const { known, done, undone } = history
    if (now.text !== known.text) {
      history.isOurs = true
      const last = done.at(-1)
      if (history.isFresh && last) {
        // the page made tidy what was typed: that is one step, or none when nothing is left of it
        last.after = now
        if (last.before.text === now.text) done.pop()
      } else if (history.path !== path) {
        // the same field for another entry: what stood there belongs to that one
        done.length = undone.length = 0
        history.isTouched = false
      } else if (history.isTouched || (known.text !== '' && field instanceof HTMLTextAreaElement && performance.now() - pressedAt < OF_PRESS_MS)) {
        // a text that the page brought itself is the person's as well once they press something that replaces it; not when a newer one comes from elsewhere
        add(field, history, { before: known, after: now, by: 'page', kind: '', at: Date.now(), press })
        told?.(field, known.text, now.text)
      } else done.length = undone.length = 0
    }
    history.known = now
    history.path = path
    history.isFresh = false
    return history
  }
  const add = (field: Field, { done, undone }: History, step: Step) => {
    if (isSecret(field)) return
    done.push(step)
    undone.length = 0
    let characters = 0
    const first = done.findLastIndex((one, at) => done.length - at > MOST_STEPS || (characters += one.before.text.length) > MOST_CHARACTERS)
    if (first >= 0) done.splice(0, first + 1)
  }

  const go = (field: Field, history: History, isRedo: boolean): void => {
    const step = (isRedo ? history.undone : history.done).pop()
    if (!step) return
    ;(isRedo ? history.done : history.undone).push(step)
    const state = isRedo ? step.after : step.before
    isWriting = true
    try {
      write(field, state, isRedo ? 'historyRedo' : 'historyUndo')
    } finally {
      isWriting = false
    }
    history.known = stateOf(field)
    // what the page makes of it right away is no step of its own
    setTimeout(() => { if (histories.get(field) === history) history.known = { ...history.known, text: field.value } })
  }

  const comes = (event: InputEvent) => {
    const field = fieldOf(event.target)
    if (!field) return
    const history = look(field)
    history.known = stateOf(field)
    // the browser's own menu: it would put back pieces of a text that is not there any more
    if (!/^history/.test(event.inputType) || !history.isOurs) return
    event.preventDefault()
    if (field === target.document.activeElement) go(field, history, event.inputType === 'historyRedo')
  }
  const typed = (event: Event) => {
    const field = isWriting ? null : fieldOf(event.target)
    if (!field) return
    const history = histories.get(field) ?? look(field)
    const now = stateOf(field)
    const { known, done } = history
    if (now.text === known.text) return
    const { inputType: kind = '', data = null, isComposing = false } = event as InputEvent
    const last = done.at(-1)
    const at = Date.now()
    const isSameWord = last?.by === 'person' && last.kind === kind && last.after.text === known.text && last.after.from === known.from && at - last.at < PAUSE_MS
      && (isComposing || kind === 'deleteContentBackward' || (kind === 'insertText' && !(/\s$/.test(known.text.slice(0, known.from ?? undefined)) && /\S/.test(data ?? ''))))
    if (isSameWord) {
      last.after = now
      last.at = at
      history.undone.length = 0
    } else add(field, history, { before: known, after: now, by: 'person', kind, at, press })
    history.known = now
    history.isTouched = history.isFresh = true
    setTimeout(() => { if (history.isFresh && histories.get(field) === history) look(field) })
  }

  const fields = (): Field[] => [...target.document.querySelectorAll('textarea, input')].map(fieldOf).filter((field) => field !== null)
  const entered = (event: Event) => { const field = fieldOf(event.target); if (field) look(field) }
  const pressed = (event: Event) => {
    // a space within a text presses nothing
    if (event instanceof KeyboardEvent && event.key !== 'Enter' && (event.key !== ' ' || fieldOf(event.target))) return
    for (const field of fields()) look(field)
    press++
    pressedAt = performance.now()
    clearTimeout(after)
    after = setTimeout(() => { for (const field of fields()) look(field) }, OF_PRESS_MS / 2)
  }
  const asked = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey === event.metaKey) return
    const letter = latinOf(event)
    const isRedo = (letter === 'z' && event.shiftKey) || (letter === 'y' && !event.shiftKey)
    if (!isRedo && letter !== 'z') return
    const own = fieldOf(event.target)
    if (own) {
      const history = look(own)
      if (!history.isOurs) return
      event.preventDefault()
      if (!own.readOnly && !own.disabled) go(own, history, isRedo)
      return
    }
    // somewhere else that one writes in has its own
    if (!(event.target instanceof HTMLElement) || event.target.isContentEditable || event.target.matches('input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"]), textarea, select, iframe, canvas') || event.target.closest('.monaco-editor')) return
    // the first one last, because there the keyboard stays
    for (const field of fields().reverse()) {
      const history = look(field)
      const step = (isRedo ? history.undone : history.done).at(-1)
      if (step?.by !== 'page' || step.press !== press || field.readOnly || field.disabled) continue
      event.preventDefault()
      // as the browser does it: the person sees where it was, and a field that is taken over when it is left is left later
      field.focus()
      go(field, history, isRedo)
    }
  }

  target.addEventListener('beforeinput', comes, { capture: true })
  target.addEventListener('input', typed, { capture: true })
  target.addEventListener('focusin', entered, { capture: true })
  target.addEventListener('pointerdown', pressed, { capture: true })
  target.addEventListener('keydown', pressed, { capture: true })
  target.addEventListener('keydown', asked)
  return () => {
    clearTimeout(after)
    target.removeEventListener('beforeinput', comes, { capture: true })
    target.removeEventListener('input', typed, { capture: true })
    target.removeEventListener('focusin', entered, { capture: true })
    target.removeEventListener('pointerdown', pressed, { capture: true })
    target.removeEventListener('keydown', pressed, { capture: true })
    target.removeEventListener('keydown', asked)
  }
}
