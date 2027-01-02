/**
 * A day that is typed half, or that does not exist, is never "no day". Somebody writes `31/02/2027` over the day of a release, or only day and month, and
 * presses "Save": the field shows what they wrote, and the browser hands it on as an empty text. The form takes that as "no date", so the day that was there
 * is gone, and nobody is told. The year is the other trap: `27` is the year 27, and whoever types on has 20271.
 *
 * So a form with such a field is not sent. The field is marked as wrong, its sentence stands below it, and `refused-field.ts` leads the keyboard there. An
 * emptied field is empty, and is sent as ever. Holds for every `<input>` for a day, a time or both in a `<form>`. A field without a form says it when it is
 * left, and what saves it asks `saysHalfDate` first.
 */
import { FAULT_ID } from './refused-field'

const DATES = ['date', 'time', 'datetime-local']

/** What the field asks for: a day, a time of the day, or both. */
export type HalfDate = 'day' | 'time' | 'both'

/** Null: it is whole, or empty. */
function halfDateOf(field: HTMLInputElement): HalfDate | null {
  if (!DATES.includes(field.type)) return null
  const isHalf = field.validity.badInput || (field.type !== 'time' && field.value !== '' && !/^[1-9]\d{3}-/.test(field.value))
  return !isHalf ? null : field.type === 'date' ? 'day' : field.type === 'time' ? 'time' : 'both'
}

/** For what looks for something by a day at once: half a day is none yet, and no empty field either. */
export const isHalfDate = (field: HTMLInputElement): boolean => halfDateOf(field) !== null

const CLOSED = 'details:not([open])'
const isSeen = (one: Element): boolean => one.checkVisibility?.({ visibilityProperty: true }) ?? one.getClientRects().length > 0
/** Somebody folded the part with the field away after typing. `mark` unfolds it. */
const isFolded = (one: Element): boolean => {
  const fold = one.closest(CLOSED)
  return fold !== null && isSeen(fold)
}
/** Whoever cannot write in a field, or does not see it, can do nothing about it. */
const counts = (one: Element): one is HTMLInputElement =>
  one instanceof HTMLInputElement && one.willValidate && halfDateOf(one) !== null && (isSeen(one) || isFolded(one))

const canSend = (form: HTMLFormElement | null): boolean =>
  form !== null && ![...form.elements].some((one) => one instanceof HTMLButtonElement && one.type === 'submit' && one.matches(':disabled, [aria-disabled="true"]'))

const describedBy = (field: Element): string[] => (field.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id !== '')

/** The sentence below a field, and what gives the field back as it was. */
const said = new WeakMap<HTMLInputElement, () => void>()
let wordsFor: (what: HalfDate) => string = () => ''
let look = { below: '', over: '' }
let last = 0
/** A cell of a table has no room below its field: the sentence lies over the rows there. */
const CELL = '[role="gridcell"], td'
const GAP = 6

function mark(field: HTMLInputElement): void {
  said.get(field)?.()
  const what = halfDateOf(field)
  const parent = field.parentElement
  if (what === null || !parent) return
  for (let fold = field.closest<HTMLDetailsElement>(CLOSED); fold; fold = field.closest<HTMLDetailsElement>(CLOSED)) fold.open = true
  const words = document.createElement('p')
  words.id = `half-date-${++last}-fault`
  words.dataset.halfDate = what
  const isOver = field.closest(CELL) !== null
  words.className = isOver ? look.over : look.below
  words.textContent = wordsFor(what)
  // it may stand in the name of the field (a `<label>` around it), which stays as it is: the sentence is its description
  words.setAttribute('aria-hidden', 'true')
  field.after(words)
  const place = (): void => {
    if (!field.isConnected) return end()
    const box = field.getBoundingClientRect()
    words.style.top = `${Math.min(box.bottom + GAP, window.innerHeight - words.offsetHeight - GAP)}px`
    words.style.left = `${Math.max(GAP, Math.min(box.left, window.innerWidth - words.offsetWidth - GAP))}px`
  }
  if (isOver) {
    words.popover = 'manual'
    Object.assign(words.style, { position: 'fixed', inset: 'auto' })
    words.showPopover?.()
    place()
    for (const sign of ['scroll', 'resize']) window.addEventListener(sign, place, { capture: true, passive: true })
  }

  let isOurs = field.getAttribute('aria-invalid') !== 'true'
  // The form has an empty text in its hands and says so below the field too: "Choose a day", or of a 31 February that it may not lie in the future. Only ours fits
  let theirs: string[] = []
  const silenced = new Set<HTMLElement>()
  const describe = (): void => {
    const ids = describedBy(field).filter((id) => id !== words.id)
    theirs = ids.filter((id) => FAULT_ID.test(id))
    for (const id of theirs) {
      const line = document.getElementById(id)
      if (!line) continue
      silenced.add(line)
      line.style.display = 'none'
    }
    field.setAttribute('aria-describedby', [...ids.filter((id) => !theirs.includes(id)), words.id].join(' '))
  }
  describe()
  field.setAttribute('aria-invalid', 'true')
  field.style.borderColor = 'var(--destructive)'
  const watcher = new MutationObserver((changes) => {
    // a choice above it took the field away
    if (!field.isConnected || field.parentElement !== words.parentElement) return end()
    for (const { attributeName } of changes) {
      // the form marks it by itself now: that mark is not ours to take away. Or it takes its own away, and the field is still wrong
      if (attributeName === 'aria-invalid') isOurs = field.getAttribute('aria-invalid') !== 'true'
    }
    if (field.getAttribute('aria-invalid') !== 'true') field.setAttribute('aria-invalid', 'true')
    if (!field.getAttribute('aria-describedby')?.includes(words.id)) describe()
    watcher.takeRecords()
  })
  const end = (): void => {
    watcher.disconnect()
    for (const sign of ['scroll', 'resize']) window.removeEventListener(sign, place, { capture: true })
    said.delete(field)
    words.remove()
    field.style.borderColor = ''
    if (isOurs) field.removeAttribute('aria-invalid')
    for (const line of silenced) line.style.display = ''
    const ids = [...describedBy(field).filter((id) => id !== words.id), ...theirs.filter((id) => document.getElementById(id))]
    if (ids.length > 0) field.setAttribute('aria-describedby', ids.join(' '))
    else field.removeAttribute('aria-describedby')
  }
  said.set(field, end)
  watcher.observe(parent, { childList: true })
  watcher.observe(field, { attributeFilter: ['aria-invalid', 'aria-describedby'] })
}

/** For what is saved without a form: true when a day in this place, or in this field, is half, and then the field says so. Nothing may be saved then. */
export function saysHalfDate(place: Element | null | undefined): boolean {
  const wrong = [...(place ? [place, ...place.querySelectorAll('input')] : [])].filter(counts)
  wrong.forEach(mark)
  return wrong.length > 0
}

/** Escape gives up what was begun. Where no day is stored, the page writes the same empty text as before, and the half one would stay in the field. */
export function dropHalfDate(field: HTMLInputElement): void {
  if (halfDateOf(field) === null) return
  field.value = ''
  said.get(field)?.()
}

/**
 * React writes the text of a field into its attribute `value` too, and Firefox draws the field anew then: whoever wanted to change 4 January to 28 February and
 * had typed `0231` by mistake, or had taken away the day only, stood in front of an empty field, and leaving it took the day away. So the attribute waits.
 */
const ATTRIBUTE = typeof HTMLInputElement === 'undefined' ? undefined : Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'defaultValue')
function keepWhatIsTyped(field: HTMLInputElement): void {
  if (!ATTRIBUTE || !DATES.includes(field.type) || Object.hasOwn(field, 'defaultValue')) return
  Object.defineProperty(field, 'defaultValue', {
    configurable: true,
    get: () => ATTRIBUTE.get!.call(field),
    set: (text: string) => field.validity.badInput || ATTRIBUTE.set!.call(field, text),
  })
}

/** `words`: the sentence, in the language of the moment; `classNames`: how it looks below a field, and over the rows of a table. */
export function installHalfDates(words: (what: HalfDate) => string, classNames = look): () => void {
  const over = new AbortController()
  const { signal } = over
  wordsFor = words
  look = classNames
  window.addEventListener('input', ({ target }) => {
    if (target instanceof HTMLInputElement) keepWhatIsTyped(target)
  }, { capture: true, signal })
  window.addEventListener('submit', (event) => {
    if (!(event.target instanceof HTMLFormElement)) return
    const wrong = [...event.target.elements].filter(counts)
    if (wrong.length === 0) return
    event.preventDefault()
    // the page does not hear of it; who listens at the window does, such as what leads the keyboard to the field
    event.stopPropagation()
    wrong.forEach(mark)
  }, { capture: true, signal })
  // A form that the browser looks at first (no `noValidate`) is held back before anybody hears "submit": in a small window, in the browser's words, gone after some seconds
  window.addEventListener('invalid', (event) => {
    if (!(event.target instanceof HTMLInputElement) || !counts(event.target)) return
    event.preventDefault()
    mark(event.target)
  }, { capture: true, signal })
  // the sentence goes once the day is whole or the field is empty. To empty it part by part is no `input` for the browser, but it is a key
  for (const sign of ['input', 'change', 'keyup', 'focusout'] as const) {
    window.addEventListener(sign, ({ target }) => {
      if (target instanceof HTMLInputElement && halfDateOf(target) === null) said.get(target)?.()
    }, { capture: true, signal })
  }
  // Where no form is sent, the field says it when it is left: a filter, or a form whose button stays off. Once the page has had its turn: it may put the day before back
  window.addEventListener('focusout', ({ target }) => {
    if (target instanceof HTMLInputElement && !canSend(target.form) && halfDateOf(target) !== null) setTimeout(() => saysHalfDate(target))
  }, { capture: true, signal })
  return () => over.abort()
}
