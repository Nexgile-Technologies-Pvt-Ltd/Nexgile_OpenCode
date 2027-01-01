/**
 * What a press led to is never written outside the window. Why something was not done stands below its form, or above its list: whoever pressed
 * a button at the edge of the window would see that nothing happens, and press again. A screen reader reads the sentence out, and nobody else
 * is told that it is there.
 *
 * So a box with `role="alert"` that comes or changes after a press is brought into the window, by no more than it takes. Nothing moves as soon
 * as the person has gone on: with a key, the wheel or a finger, or to another page. What the press has opened is read from its beginning: a
 * sentence in it, such as the one of a picture that cannot be shown, moves nothing. `data-not-yet` stands on a sentence that answers no press.
 *
 * When the page gives the keyboard back to the button, such as after a question to sign in again, the browser brings that one into the window,
 * and the sentence above a long form leaves it. Then the sentence is brought back: the button is pressed again once it has been read.
 */

/** No answer takes longer: after it, a sentence that comes is about something else. */
const LONGEST_MS = 100_000
/** So many more characters than the sentence, and it is part of something that has opened. */
const MUCH = 300
const NEAREST: ScrollIntoViewOptions = { block: 'nearest', behavior: 'instant' }

const alerts = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="alert"]:not([data-not-yet])')]

export function installAnswerInSight(): () => void {
  const over = new AbortController()
  const { signal } = over
  /** What stood in the boxes at the press. */
  let before = new Map<Element, string | null>()
  /** Everything that has come since. */
  let added = new WeakSet<Node>()
  /** The sentences among it, the first one first. */
  let told: HTMLElement[] = []
  let press: { on: Element; at: number; page: string } | null = null

  const isOfOpened = (box: Element): boolean => {
    for (let one = box.parentElement; one; one = one.parentElement) if (added.has(one) && one.textContent!.length - box.textContent!.length > MUCH) return true
    return false
  }
  const show = (): void => {
    told = told.filter((box) => box.isConnected && box.offsetHeight > 1)
    // the first one is the last to move the page, so it is seen if there is no room for all
    for (const box of [...told].reverse()) box.scrollIntoView(NEAREST)
  }
  const look = (changes: MutationRecord[]): void => {
    if (!press || press.page !== location.pathname || performance.now() - press.at > LONGEST_MS) return goneOn()
    for (const { addedNodes } of changes) for (const one of addedNodes) added.add(one)
    const news = alerts().filter((box) => {
      const words = box.textContent
      if (before.get(box) === words) return false
      before.set(box, words)
      // empty, only for a screen reader, or in a part that is closed
      return words !== '' && box.offsetHeight > 1 && !isOfOpened(box)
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
  const pressed = (on: EventTarget | null): void => {
    goneOn()
    // a link leads to another page, which begins at its top
    if (!(on instanceof Element) || on.closest('a[href]')) return
    press = { on: on.closest('button') ?? on, at: performance.now(), page: location.pathname }
    before = new Map(alerts().map((box) => [box, box.textContent]))
    watcher.observe(document.body, { childList: true, characterData: true, subtree: true })
  }

  // the browser moves the page only after it has told of the focus
  document.addEventListener('focusin', ({ target }) => { if (target === press?.on) queueMicrotask(() => { if (press) show() }) }, { capture: true, signal })
  for (const sign of ['pointerdown', 'wheel', 'touchmove'] as const) document.addEventListener(sign, goneOn, { capture: true, passive: true, signal })
  // Enter in a field sends too, and not every form has a button that is pressed with it
  document.addEventListener('keydown', ({ key, target }) => (key === 'Enter' ? pressed(target) : goneOn()), { capture: true, signal })
  for (const sign of ['click', 'drop'] as const) document.addEventListener(sign, ({ target }) => pressed(target), { capture: true, signal })
  signal.addEventListener('abort', goneOn, { once: true })
  return () => over.abort()
}
