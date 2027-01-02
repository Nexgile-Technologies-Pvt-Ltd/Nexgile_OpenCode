/**
 * A field that is refused gets the keyboard. Somebody presses "Create", and the name is taken, or the service does not take the date: the words come
 * under that field, above the button and often outside the window, a moment after the press. Whoever looks at the button sees that nothing
 * happens. A screen reader says nothing at all: the words of a field are read when the keyboard comes to it, and it stands on the button.
 *
 * So the first field that is marked as wrong (`aria-invalid="true"`) after a press gets the keyboard, and its words come into view with it. That holds for
 * what the page finds itself and for what the service answers later, in a dialog and on a page. Who pressed Enter in the field that is wrong is there
 * already: then its words are read out.
 *
 * Nothing moves when the page has led somewhere else itself, such as to a group of choices, which carries no mark; nor as soon as the person has gone
 * on with a key, a press or the wheel. A field that only comes with the press, such as one of a new line, is not refused.
 */
import { bringClear } from './focus-clear'
import { isFocusLost } from './focus-soon'

const WRONG = '[aria-invalid="true"]'
/** What can have the keyboard, also in a group that is marked as a whole. */
const TAKES_KEYS = 'input:not([type="hidden"]), select, textarea, button, [contenteditable="true"], [tabindex]'
const WINDOW = 'dialog, [role="dialog"], [role="alertdialog"]'
/** No answer takes longer: what is marked after it has to do with something else. */
const LONGEST_MS = 100_000
/** So long a field may stay locked after its answer is drawn. */
const LOCKED_MS = 5_000
/** So long the words stand in the place that is read out: whoever reads the page line by line finds them once, under their field. */
const SAID_MS = 1_000
/** What names the words of a fault under a field, beside its hint. */
export const FAULT_ID = /-(?:error|problem|fault|wrong|refused|missing|invalid|trouble)$/

/** Safari before 17.4 does not know `checkVisibility`. */
const isSeen = (one: HTMLElement): boolean => one.checkVisibility?.({ visibilityProperty: true }) ?? one.getClientRects().length > 0

const GROUP = 'fieldset, [role="group"], [role="radiogroup"]'
/** What describes the field. Of one in a group, such as a box to tick or one of two amounts, the words stand under the group. */
const describedBy = (field: Element): string[] =>
  (field.getAttribute('aria-describedby') ?? field.closest(`:is(${GROUP})[aria-describedby]`)?.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id !== '')

/** The words of its fault. In many forms its hint turns into them: then it is what describes the field last. */
function wordsOf(field: Element): HTMLElement[] {
  const ids = describedBy(field)
  const ofFault = ids.filter((id) => FAULT_ID.test(id))
  return (ofFault.length > 0 ? ofFault : ids.slice(-1)).flatMap((id) => document.getElementById(id) ?? [])
}

/**
 * Chromium and Firefox scroll further than to the field where a page asks for room below it (`scroll-margin`); Safari scrolls to the field alone,
 * and nobody saw there what was wrong with it.
 */
function showWords(field: Element): void {
  const words = wordsOf(field)[0]
  if (!words) return
  const now = document.activeElement
  // the words under a long group may be further away than the window is high: then the place of the keyboard counts more
  for (const one of field.contains(now) ? [words, now!] : [words]) {
    one.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    // the bar with Save at the foot of a long form stays in the window, and lies over them
    bringClear(one)
  }
}

/** What can have the keyboard: the field itself, or the first one of a group. */
export const controlOf = (field: HTMLElement | null | undefined): HTMLElement | null =>
  field?.matches(TAKES_KEYS) ? field : (field?.querySelector<HTMLElement>(TAKES_KEYS) ?? null)

/** Puts the keyboard into a field that is wrong, or into the first one of a group, and brings its words into view. */
export function focusFault(field: HTMLElement | null | undefined): void {
  controlOf(field)?.focus()
  if (field) showWords(field)
}

/** The words of a fault that no place of their own reads out. */
function faultOf(field: Element): string {
  return wordsOf(field).flatMap((one) => (one.closest('[role="alert"], [role="status"], [aria-live]') ? [] : [one.textContent ?? ''])).join(' ').trim()
}

/** The place that is read out. What is open over the page silences everything behind it, so each window has one of its own. */
function voiceFor(field: Element): HTMLElement {
  const around = field.closest(WINDOW) ?? document.body
  const there = around.querySelector<HTMLElement>(':scope > [data-fault-said]')
  if (there) return there
  const voice = document.createElement('p')
  voice.setAttribute('aria-live', 'polite')
  voice.dataset.faultSaid = ''
  voice.className = 'sr-only'
  around.append(voice)
  return voice
}

function say(voice: HTMLElement, words: string): void {
  if (words === '') return
  voice.textContent = words
  setTimeout(() => {
    if (voice.textContent === words) voice.textContent = ''
  }, SAID_MS)
}

interface Press {
  /** Where the keyboard stood: on the button, or in the field in which somebody pressed Enter. */
  before: Element | null
  /** Only what stands in the same form, or in the same window, is refused by it. */
  around: Element
  voice: HTMLElement
  at: number
  page: string
}

/** Something that opens, or that is switched on: a field that is wrong from then on was not refused. */
const OPENS = '[aria-expanded], [aria-haspopup], [aria-pressed], [role]:not([role="button"])'
/** Enter writes a new line there. */
const isLong = (on: Element): boolean => on.matches('textarea, [contenteditable]:not([contenteditable="false"])')
/** The form is being sent: what is still marked in it belongs to the press before. */
const isAtWork = (form: Element, button: Element | null): boolean => form.matches('[aria-busy="true"]') || (button?.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]') ?? false)

export function installRefusedField(): () => void {
  const over = new AbortController()
  const { signal } = over
  let press: Press | null = null
  let frame = 0

  const watcher = new MutationObserver((changes) => {
    const wrong = new Set(changes.flatMap(({ target }) => (target instanceof HTMLElement && target.matches(WRONG) ? [target] : [])))
    if (wrong.size > 0) soon((one) => wrong.has(one))
  })
  const goneOn = (): void => {
    press = null
    watcher.disconnect()
    cancelAnimationFrame(frame)
  }
  /** Once the answer is drawn, and the page has led to where it wants itself. */
  const soon = (isMeant: (one: HTMLElement) => boolean, since = performance.now()): void => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => lead(isMeant, since))
  }
  const lead = (isMeant: (one: HTMLElement) => boolean, since: number): void => {
    if (!press) return
    const { before, around, voice, at, page } = press
    if (!around.isConnected || page !== location.pathname || performance.now() - at > LONGEST_MS) return goneOn()
    const wrong = [...around.querySelectorAll<HTMLElement>(WRONG)].filter((one) => isMeant(one) && isSeen(one))
    const first = wrong.find((one) => one.closest(WINDOW) === around.closest(WINDOW))
    if (!first) return
    const now = document.activeElement
    const standsIn = now?.closest(WRONG)
    if (standsIn && around.contains(standsIn)) {
      showWords(standsIn)
      if (now === before) say(voice, faultOf(standsIn))
      return
    }
    if (now !== before && !isFocusLost()) return
    // it is unlocked with the answer, or in the drawing after it
    if (first.matches(':disabled')) return performance.now() - since < LOCKED_MS ? soon(isMeant, since) : undefined
    focusFault(first)
  }
  const pressed = (on: Element, around: Element): void => {
    goneOn()
    press = { before: document.activeElement, around, voice: voiceFor(on), at: performance.now(), page: location.pathname }
    watcher.observe(document, { subtree: true, attributeFilter: ['aria-invalid'] })
  }
  const aroundOf = (on: Element): Element => on.closest('form') ?? on.closest(WINDOW) ?? document.body

  // the submit of the form comes after its click or its Enter, and before the page deals with it
  window.addEventListener('submit', ({ target, submitter }) => {
    if (!(target instanceof HTMLFormElement)) return
    pressed(submitter ?? target, target)
    // pressed once more with nothing changed: the marks are there already, and nothing new is drawn
    frame = requestAnimationFrame(() => { if (!isAtWork(target, submitter)) lead(() => true, performance.now()) })
  }, { capture: true, signal })
  window.addEventListener('click', ({ target }) => {
    const button = target instanceof Element ? target.closest('button, [role="button"], input[type="button"]') : null
    if (button && !button.matches(OPENS)) pressed(button, aroundOf(button))
  }, { capture: true, signal })
  window.addEventListener('keydown', ({ key, target, ctrlKey, metaKey, isComposing }) => {
    goneOn()
    if (key !== 'Enter' || isComposing || !(target instanceof Element) || !target.matches('input, select, textarea, [contenteditable]')) return
    if (!isLong(target) || ctrlKey || metaKey) pressed(target, aroundOf(target))
  }, { capture: true, signal })
  // what is dictated, or filled in by a tool, comes without a key
  for (const sign of ['pointerdown', 'wheel', 'touchmove', 'input'] as const) window.addEventListener(sign, goneOn, { capture: true, passive: true, signal })
  signal.addEventListener('abort', goneOn, { once: true })
  return () => over.abort()
}
