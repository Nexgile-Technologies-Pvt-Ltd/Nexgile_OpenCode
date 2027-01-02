/**
 * For browser tests: the keyboard on the screen of an iPhone. It lies over the window, and only `visualViewport` says so. No browser without a telephone has one, so
 * the page gets a `visualViewport` here of which a test takes the lower part away (`layKeyboard`). On Android the window of a page that asks for it gets
 * lower instead: a test does that with `setViewportSize`. Both want a context with `hasTouch` and `isMobile`, or the page sees a mouse.
 */
interface Context { addInitScript(script: () => void): Promise<unknown> }
interface Page { evaluate<Given, Result>(run: (given: Given) => Result, given: Given): Promise<Awaited<Result>> }
interface Lays { layKeyboard?(height: number, top: number): void }

/** Before the page is opened. */
export async function withKeyboardOver(context: Context): Promise<void> {
  await context.addInitScript(() => {
    const real = window.visualViewport!
    let [lies, top] = [0, 0]
    const seen = new EventTarget()
    const say = (kind: string): void => void seen.dispatchEvent(new Event(kind))
    const now: Record<string, () => number> = {
      width: () => real.width, height: () => real.height - lies, scale: () => real.scale, offsetLeft: () => real.offsetLeft, offsetTop: () => real.offsetTop + top,
      pageLeft: () => real.pageLeft, pageTop: () => real.pageTop + top,
    }
    for (const [name, get] of Object.entries(now)) Object.defineProperty(seen, name, { get })
    for (const kind of ['resize', 'scroll']) real.addEventListener(kind, () => say(kind))
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: seen })
    ;(window as Lays).layKeyboard = (height, panned) => {
      ;[lies, top] = [height, panned]
      say('resize')
    }
  })
}

/** It takes `height` pixels; 0 closes it. `top`: so far Safari has moved what is seen down the page, to have the field in it. */
export const layKeyboard = (page: Page, height: number, top = 0): Promise<void> =>
  page.evaluate(({ height, top }) => (window as Lays).layKeyboard!(height, top), { height, top })

/** As high as that of an iPhone with its row of suggestions. */
const KEYBOARD = 336
/**
 * What somebody cannot see while they write on an iPhone: each field of what lies on top (a window, a menu, or else the page) is pressed once, and the keyboard opens. Returns
 * the fields that are not whole in the part that is left, or behind something, and the windows whose last button is not there. The focus is then where it was.
 */
export const behindKeyboard = (page: Page): Promise<string[]> =>
  page.evaluate(async (height) => {
    const lay = (top: number, lies = height): void => (window as Lays).layKeyboard!(lies, top)
    const wait = (): Promise<void> => new Promise((done) => setTimeout(() => requestAnimationFrame(() => done()), 60))
    const over = [...document.querySelectorAll<HTMLElement>('dialog:modal, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')].filter((one) => one.checkVisibility()).at(-1)
    const top = over ?? document.body
    const before = document.activeElement
    const isField = (one: HTMLElement): boolean => one.isContentEditable ? one.parentElement?.isContentEditable !== true : !/^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/.test((one as HTMLInputElement).type)
    const fields = [...top.querySelectorAll<HTMLElement>('input, textarea, [contenteditable]:not([contenteditable="false"])')]
      .filter((one) => one.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && isField(one) && !one.matches(':disabled, [readonly]') && one.getBoundingClientRect().width > 2)
    const wrong: string[] = []
    for (const field of fields.slice(0, 20)) {
      field.focus()
      lay(0)
      await wait()
      const line = (): DOMRect => field.getBoundingClientRect()
      // Safari moves what is seen until the field is in it
      const needed = Math.min(height, Math.max(0, Math.round(line().bottom + 12 - (innerHeight - height))))
      if (needed > 0) {
        lay(needed)
        await wait()
      }
      const [from, to] = [window.visualViewport!.offsetTop, window.visualViewport!.offsetTop + innerHeight - height]
      const [box, name] = [line(), (field.getAttribute('aria-label') ?? (field as HTMLInputElement).labels?.[0]?.textContent ?? field.id).trim().slice(0, 50)]
      const isHigh = box.height > (to - from) / 2
      if (!isHigh && (box.top < from - 1 || box.bottom > to + 1)) wrong.push(`${name}: ${Math.round(box.top)} to ${Math.round(box.bottom)}, seen is ${Math.round(from)} to ${Math.round(to)}`)
      else {
        const at = document.elementFromPoint(box.left + box.width / 2, Math.min(Math.max(box.top + box.height / 2, from + 8), to - 8))
        if (at && at !== field && !field.contains(at) && !at.contains(field) && !field.closest('label')?.contains(at)) wrong.push(`${name}: behind ${at.tagName.toLowerCase()} "${(at.textContent ?? '').trim().slice(0, 40)}"`)
      }
      if (!over || !over.matches('dialog, [role="dialog"], [role="alertdialog"]')) continue
      const button = [...over.querySelectorAll<HTMLElement>('button[type="submit"], [data-dialog-actions] button, button')].filter((one) => one.checkVisibility()).at(-1)
      const last = button?.getBoundingClientRect()
      const scrolls = (one: Element | null | undefined): boolean => one !== null && one !== undefined && one !== document.body && (/auto|scroll/.test(getComputedStyle(one).overflowY) && one.scrollHeight > one.clientHeight + 1 || scrolls(one.parentElement))
      if (button && last && (last.top < from - 1 || last.bottom > to + 1) && !scrolls(button.parentElement)) wrong.push(`${name}: the button "${(button.textContent || button.ariaLabel || '').trim().slice(0, 40)}" is at ${Math.round(last.top)} to ${Math.round(last.bottom)}, seen is ${Math.round(from)} to ${Math.round(to)}`)
    }
    lay(0, 0)
    if (before instanceof HTMLElement && before.isConnected) before.focus()
    await wait()
    return wrong
  }, KEYBOARD)
