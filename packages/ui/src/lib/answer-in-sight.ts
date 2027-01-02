/**
 * What a press led to is never written outside the window. Why something was not done stands below its form, or above its list, and so does what
 * came out of a try or a test: whoever pressed a button at the edge of the window would see that nothing happens, and press again. A screen
 * reader reads the sentence out, and nobody else is told that it is there.
 *
 * So a box with `role="alert"`, or with `data-press-result` for what came out, is brought into the window when it comes or changes after a press,
 * by no more than it takes. What came out above the button is only brought when the button stays in the window with it: whoever goes down a long list
 * with a button in each entry keeps their place, although the sentence stands above the list. Why something was not done is always brought.
 *
 * Nothing moves as soon as the person has gone on: with a key, the wheel or a finger, into a field, or to another page. Who presses the same button
 * once more because it takes long has not gone on. What the press has opened is read from its beginning: a sentence in it, such as the one of a
 * picture that cannot be shown, or the "25 files" under a list in a dialog, moves nothing. `data-not-yet` stands on a sentence that answers no press.
 *
 * When the page gives the keyboard back to the button, such as after a question to sign in again, the browser brings that one into the window,
 * and the sentence above a long form leaves it. Then the sentence is brought back: the button is pressed again once it has been read.
 * While it is pressed the page holds still: a button that leaves from under the mouse gets no click.
 */

/** No answer takes longer: after it, a sentence that comes is about something else. */
const LONGEST_MS = 100_000
/** So many more characters than the sentence, and it is part of something that has opened. */
const MUCH = 300
const NEAREST: ScrollIntoViewOptions = { block: 'nearest', behavior: 'instant' }

const isWritten = (on: EventTarget | null): boolean => on instanceof Element && on.matches(':read-write') && !on.closest('button')
/** What is drawn of a box: one with `display: contents`, which takes no room while it is empty, is only its content. */
const drawn = (box: HTMLElement): HTMLElement => (box.offsetHeight === 0 && box.firstElementChild instanceof HTMLElement && getComputedStyle(box).display === 'contents' ? box.firstElementChild : box)
const answers = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="alert"]:not([data-not-yet]), [data-press-result]')]

export function installAnswerInSight(): () => void {
  const over = new AbortController()
  const { signal } = over
  /** What stood in the boxes at the press. */
  let before = new Map<Element, string | null>()
  /** Everything that has come since. */
  let added = new WeakSet<Node>()
  /** The sentences among it, the first one first. */
  let told: HTMLElement[] = []
  let press: { on: Element; was: DOMRect; at: number; page: string } | null = null
  /** A mouse or a finger is down, and not yet up again. */
  let isDown = false

  const isOfOpened = (box: Element): boolean => {
    for (let one = box.parentElement; one; one = one.parentElement) if (added.has(one) && one.textContent!.length - box.textContent!.length > MUCH) return true
    return false
  }
  /** It stands in a dialog that the press has opened: in a low window its first words would leave it, before anybody has read them. */
  const isInOpened = (box: Element): boolean => {
    for (let one = box.closest('dialog, [role="dialog"], [role="alertdialog"]'); one; one = one.parentElement) if (added.has(one)) return true
    return false
  }
  /** Above the button (or the place where it was), the window has room for both. Below it, where a person reads on, it is less than a window away. */
  const isNear = (box: HTMLElement): boolean => {
    const button = press!.on.isConnected ? press!.on.getBoundingClientRect() : press!.was
    const { top } = drawn(box).getBoundingClientRect()
    return top < button.top ? button.bottom - top <= innerHeight : top - button.bottom <= innerHeight
  }
  const show = (): void => {
    told = told.filter((box) => box.isConnected && drawn(box).offsetHeight > 1)
    // the first one is the last to move the page, so it is seen if there is no room for all
    for (const box of [...told].reverse()) drawn(box).scrollIntoView(NEAREST)
  }
  const look = (changes: MutationRecord[]): void => {
    if (!press || press.page !== location.pathname || performance.now() - press.at > LONGEST_MS) return goneOn()
    for (const { addedNodes } of changes) for (const one of addedNodes) added.add(one)
    const news = answers().filter((box) => {
      const words = box.textContent
      if (before.get(box) === words) return false
      before.set(box, words)
      // empty, only for a screen reader, or in a part that is closed
      return words !== '' && drawn(box).offsetHeight > 1 && (box.dataset.pressResult === undefined ? !isOfOpened(box) : isNear(box) && !isInOpened(box))
    })
    if (news.length === 0) return
    told = [...told.filter((box) => !news.includes(box)), ...news]
    show()
    // the form has led to the field that is wrong: that is where the person goes on
    const at = document.activeElement
    if (at && at !== document.body && at !== press.on && !told.some((box) => at.contains(box))) at.scrollIntoView(NEAREST)
  }
  const watcher = new MutationObserver(look)
  const goneOn = (): void => {
    press = null
    before = new Map()
    added = new WeakSet()
    told = []
    watcher.disconnect()
  }
  /** A button that is at work takes no click: then only the finger on it tells that the person still waits for it. */
  const isOnSame = ({ clientX: x, clientY: y }: PointerEvent): boolean => {
    if (!press) return false
    const { left, top, right, bottom } = press.on.getBoundingClientRect()
    return x >= left && x <= right && y >= top && y <= bottom
  }
  const pressed = (on: EventTarget | null): void => {
    goneOn()
    // a link leads to another page, which begins at its top
    if (!(on instanceof Element) || on.closest('a[href]')) return
    const button = on.closest('button') ?? on
    press = { on: button, was: button.getBoundingClientRect(), at: performance.now(), page: location.pathname }
    before = new Map(answers().map((box) => [box, box.textContent]))
    watcher.observe(document.body, { childList: true, characterData: true, subtree: true })
  }

  // the browser moves the page only after it has told of the focus
  document.addEventListener('focusin', ({ target }) => { if (target === press?.on && !isDown) queueMicrotask(() => { if (press) show() }) }, { capture: true, signal })
  document.addEventListener('pointerdown', (event) => {
    isDown = true
    if (!isOnSame(event)) goneOn()
  }, { capture: true, passive: true, signal })
  for (const end of ['pointerup', 'pointercancel'] as const) document.addEventListener(end, () => { isDown = false }, { capture: true, passive: true, signal })
  for (const sign of ['wheel', 'touchmove'] as const) document.addEventListener(sign, goneOn, { capture: true, passive: true, signal })
  // Enter in a field sends too, and not every form has a button that is pressed with it
  document.addEventListener('keydown', ({ key, target }) => {
    if (key === 'Enter') pressed(target)
    else if (key !== ' ' || target !== press?.on || isWritten(target)) goneOn()
  }, { capture: true, signal })
  // what is dictated, or filled in by a tool, comes without a key
  document.addEventListener('input', ({ target }) => { if (isWritten(target)) goneOn() }, { capture: true, signal })
  document.addEventListener('drop', ({ target }) => pressed(target), { capture: true, signal })
  // whoever clicks into a field goes on to write
  document.addEventListener('click', ({ target }) => (isWritten(target) ? goneOn() : pressed(target)), { capture: true, signal })
  signal.addEventListener('abort', goneOn, { once: true })
  return () => over.abort()
}
