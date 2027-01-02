/**
 * A page that changes by itself under the hand of the person. A draft comes in above and the list moves down, a colleague takes a line away, **Pause** becomes
 * **Go on**: nobody can hold their hand back in the last third of a second before a press. So a press means what stood at that place a moment ago, and when that
 * was something else, it does nothing. Whoever presses again has seen what stands there now.
 *
 * - A button that stands where it stood is pressed as always, and so is one that was drawn anew with the same name. Another number in its words makes no other
 *   button of it: **Stop (12 s)**, a bell that counts. Neither does a move of less than half of its size.
 * - Where nothing to press was before, nobody meant anything else.
 * - What comes after a press or a key of the person, such as a menu, a dialog or the next step, they have called themselves, and so are the buttons that a line
 *   shows when the pointer comes to it. The second click of a double click has rules of its own (`second-click.ts`).
 * - Enter and the space bar press what has the focus. They do nothing when that has become another button a moment ago, or when it stands in a dialog that has come
 *   and taken the focus by itself.
 * - After somebody has scrolled, everything stands elsewhere, and what moved by itself is not known for a moment.
 *
 * A program has no such moment: it presses what it has just found. In a browser that says that a program drives it (`navigator.webdriver`) all this is off.
 */
import { isWrittenIn, type Press, PRESSED, pressOf } from './second-click'

/** To see that something has changed takes a quarter of a second, and to hold back a hand that is on its way takes a little longer. */
const MOMENT_MS = 350
/** What comes this soon after a press or a key is its answer. */
const ANSWER_MS = 1_500
/** So often the page is looked at, at most, while it changes all the time. Where a look takes long, as in a list of thousands, it takes no more than this part of the time. */
const LOOK_MS = 80
const PART = 1 / 20
const MOVING_KEYS = new Set(['Tab', 'Enter', 'Escape', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'])
const TYPES = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click'] as const

interface Thing extends Press { box: DOMRect }
/** What there was to press in the window, and from when on. */
interface Look { at: number; things: Thing[] }

const isIn = ({ left, right, top, bottom }: DOMRect, x: number, y: number): boolean => x >= left && x < right && y >= top && y < bottom
const withoutNumbers = (words: string): string => words.replace(/[\d\s()+]+/g, '')
/** A number that changes, comes or goes makes no other button of it, nor do the words that go with it: **Stop (12 s)**, and **Comments** that becomes **Comments 1 open comment**. */
function isSameWords(one: string, other: string): boolean {
  const [short, long] = one.length < other.length ? [one, other] : [other, one]
  return withoutNumbers(one) === withoutNumbers(other) || (long.startsWith(short) && /^[\s(]*\d/.test(long.slice(short.length)))
}
/** It has moved by less than half of its size, or only looks pressed. */
const isSamePlace = (was: DOMRect, now: DOMRect): boolean => Math.abs(now.left - was.left) < now.width / 2 && Math.abs(now.top - was.top) < now.height / 2

function thingsOf({ document, innerWidth, innerHeight }: Window): Thing[] {
  const things: Thing[] = []
  for (const element of document.querySelectorAll(PRESSED)) {
    const box = element.getBoundingClientRect()
    if (box.width === 0 || box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) continue
    things.push({ ...pressOf(element)!, box })
  }
  return things
}

/** What a press at this place meant: what lies in a dialog lies above everything else, and what comes later in the page above what comes before it. */
function thingAt(things: readonly Thing[], x: number, y: number): Thing | undefined {
  const there = things.filter(({ box }) => isIn(box, x, y))
  return there.findLast(({ dialog }) => dialog !== null) ?? there.at(-1)
}

/** Whether it still says the same. A button that has only a picture is known by its name alone, and the person's own press may change that: an arrow that says how far it goes. */
const saysTheSame = (was: Press, now: Press, isCalled: boolean): boolean =>
  isSameWords(was.words, now.words) && (isCalled || now.words !== '' || isSameWords(was.name, now.name))
/** A field takes the caret, and a list of choices opens: nothing is done with that. */
const isHarmless = (on: Element): boolean => isWrittenIn(on) || on.matches('select')

/** Whether something else stood at this place. `isCalled`: the person has just done something that can have brought it. */
function isAnother(before: readonly Thing[], now: Press, x: number, y: number, isCalled: boolean): boolean {
  const was = before.find(({ on }) => on === now.on)
  const there = thingAt(before, x, y)
  if (was) {
    if (isSamePlace(was.box, now.on.getBoundingClientRect())) {
      // a dialog that lay above it has gone by itself
      return !saysTheSame(was, now, isCalled) || (!isCalled && there !== undefined && there.dialog !== null && was.dialog === null)
    }
    return there !== undefined
  }
  if (!there || isCalled || (!there.on.isConnected && isSameWords(there.name, now.name))) return false
  // what lies over a thing that has stayed was called by the pointer: the buttons of a line, or the next part of a menu. Only a dialog comes by itself
  return now.dialog !== null || !there.on.isConnected || !isIn(there.on.getBoundingClientRect(), x, y)
}

/** From now on such a press does nothing. Gives back what ends it. */
export function watchMovedUnder(where: Window & typeof globalThis = window): () => void {
  if (where.navigator.webdriver) return () => {}
  const { document, performance } = where
  let looks: Look[] = []
  let calledAt = -Infinity
  let focus: { at: number; isCalled: boolean } = { at: -Infinity, isCalled: true }
  let isDropped = false
  let timer: number | undefined
  let frame: number | undefined
  let pause = LOOK_MS
  /** Since when something is different that nobody has looked at. */
  let changedAt: number | null = null
  /** What held when the person could still hold back. Nobody knows it when the page has changed before that, and was not looked at since. */
  const before = (at: number): readonly Thing[] | undefined =>
    changedAt !== null && changedAt <= at - MOMENT_MS ? undefined : looks.findLast((look) => look.at <= at - MOMENT_MS)?.things
  /** Whether the last look still holds. A style that begins with the pointer, or letters that come late, move a page without a word: then nobody knows when that was. */
  const isKnown = ({ on }: Press): boolean => {
    if (changedAt !== null) return true
    const last = looks.at(-1)?.things.find((one) => one.on === on)
    return last !== undefined && isSamePlace(last.box, on.getBoundingClientRect())
  }

  const look = () => {
    frame = undefined
    const began = performance.now()
    const at = changedAt ?? began
    changedAt = null
    while (looks.length > 1 && looks[1]!.at <= at - MOMENT_MS) looks.shift()
    looks.push({ at, things: thingsOf(where) })
    pause = Math.max(LOOK_MS, (performance.now() - began) / PART)
  }
  const lookIn = (ms: number) => {
    if (timer !== undefined || frame !== undefined) return
    timer = where.setTimeout(() => {
      timer = undefined
      frame = where.requestAnimationFrame(look)
    }, ms)
  }
  const lookSoon = () => {
    const at = performance.now()
    changedAt ??= at
    lookIn(Math.max(0, (looks.at(-1)?.at ?? -Infinity) + pause - at))
  }
  const forget = () => {
    looks = []
    where.clearTimeout(timer)
    timer = undefined
    lookIn(LOOK_MS)
  }

  const drop = (event: Event) => {
    event.stopImmediatePropagation()
    // a finger that goes down can also be the beginning of a scroll
    if (!event.type.startsWith('pointer')) event.preventDefault()
  }
  const hear = (event: MouseEvent) => {
    if (event.type === 'pointerdown') {
      const at = performance.now()
      const now = pressOf(event.target)
      const isOld = now !== null && !isKnown(now)
      const things = isOld ? undefined : before(at)
      if (isOld) lookSoon()
      isDropped = things !== undefined && now !== null && now.on.matches(PRESSED) && !isHarmless(now.on) && isAnother(things, now, event.clientX, event.clientY, at - calledAt < ANSWER_MS)
      calledAt = at
    }
    // a press of the keyboard comes as a click too, with no count
    if (isDropped && (event.type !== 'click' || event.detail > 0)) drop(event)
  }
  const hearKey = (event: KeyboardEvent) => {
    const at = performance.now()
    const now = pressOf(event.target)
    const isWriting = now !== null && isWrittenIn(now.on)
    if ((event.key === 'Enter' || event.key === ' ') && !event.isComposing && !event.repeat && now?.on.matches(PRESSED) && !isHarmless(now.on)) {
      const things = isKnown(now) ? before(at) : undefined
      const was = things?.find(({ on }) => on === now.on)
      // a program that reads the page out moves the focus too: only what was not there is meant
      const hasComeByItself = things !== undefined && !was && now.dialog !== null && !focus.isCalled && at - focus.at < MOMENT_MS
      if (hasComeByItself || (was && !saysTheSame(was, now, at - calledAt < ANSWER_MS))) drop(event)
    }
    if (isWriting ? event.key === 'Tab' || event.key === 'Enter' || event.key === 'Escape' : MOVING_KEYS.has(event.key) || event.ctrlKey || event.metaKey || event.altKey) calledAt = at
  }
  const hearFocus = () => {
    const at = performance.now()
    focus = { at, isCalled: at - calledAt < ANSWER_MS }
  }

  const changes = new where.MutationObserver(lookSoon)
  changes.observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
  const others = [['scroll', forget], ['resize', forget], ['transitionend', lookSoon], ['animationend', lookSoon], ['load', lookSoon]] as const
  for (const type of TYPES) where.addEventListener(type, hear as EventListener, true)
  for (const [type, listener] of others) where.addEventListener(type, listener, { capture: true, passive: true })
  where.addEventListener('keydown', hearKey, true)
  where.addEventListener('focusin', hearFocus, true)
  lookSoon()
  return () => {
    changes.disconnect()
    where.clearTimeout(timer)
    if (frame !== undefined) where.cancelAnimationFrame(frame)
    for (const type of TYPES) where.removeEventListener(type, hear as EventListener, true)
    for (const [type, listener] of others) where.removeEventListener(type, listener, true)
    where.removeEventListener('keydown', hearKey, true)
    where.removeEventListener('focusin', hearFocus, true)
  }
}
