/**
 * For browser tests: how long the page takes until the screen answers a key or a press, on a computer that is four times slower than this one.
 * Each field, each list to choose from, each tick and each thing that opens and closes on the page is used once, as a person does it: with the
 * mouse and the keyboard of Playwright. The browser itself says how long it took from there until something was painted (Event Timing, as in
 * "Interaction to Next Paint"). Up to 200 ms nobody notices it.
 *
 * Of many that look the same, such as the ticks of 1,000 rows, two are used: the first and the last. Chromium only.
 */

/** What is needed of Playwright's `Page`, which this package does not depend on. */
interface Page {
  evaluate<Result>(run: () => Result): Promise<Result>
  evaluate<Result, Given>(run: (given: Given) => Result, given: Given): Promise<Result>
  keyboard: { press(key: string): Promise<void>; type(text: string, options?: { delay?: number }): Promise<void> }
  mouse: { click(x: number, y: number): Promise<void> }
  waitForTimeout(ms: number): Promise<void>
  context(): { newCDPSession(page: never): Promise<{ send(method: 'Emulation.setCPUThrottlingRate', params: { rate: number }): Promise<unknown>; detach(): Promise<void> }> }
}

type Kind = 'letters' | 'choice' | 'press'
interface Spot {
  kind: Kind
  /** What somebody would type there. */
  text: string
  name: string
  x: number
  y: number
}
interface Measured extends Window {
  slowKeys?: { spots: HTMLElement[]; took: number[] }
}

/** Runs in the page: finds what can be used, and begins to listen. */
function begin(): number {
  const shown = [...document.querySelectorAll<HTMLElement>('dialog[open], [role="dialog"]')].at(-1) ?? document.querySelector('main') ?? document.body
  const all = [...shown.querySelectorAll<HTMLElement>('input:not([type="hidden"], [type="file"], [type="password"], [type="range"], [type="color"]), textarea, select, summary, [contenteditable="true"], button[aria-expanded], [role="tab"], [aria-sort] button')]
  const alike = Map.groupBy(all.filter((one) => one.checkVisibility() && !(one as HTMLInputElement).disabled && !(one as HTMLInputElement).readOnly), (one) => `${one.tagName} ${one.getAttribute('type')} ${one.getAttribute('role')} ${one.className}`)
  const spots = [...alike.values()].flatMap((same) => (same.length < 3 ? same : [same[0]!, same.at(-1)!])).slice(0, 40)
  const took: number[] = []
  new PerformanceObserver((list) => {
    for (const { duration, interactionId } of list.getEntries() as Array<PerformanceEntry & { interactionId?: number }>) if (interactionId) took.push(duration)
  }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit)
  ;(window as Measured).slowKeys = { spots, took }
  return spots.length
}

/** Runs in the page: where the next one is now. Null: it is gone, or something lies over it. */
function spotAt(index: number): Spot | null {
  const { spots, took } = (window as Measured).slowKeys ?? { spots: [], took: [] }
  const one = spots[index]
  if (!one?.isConnected || !one.checkVisibility()) return null
  one.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  const { x, y, width, height } = one.getBoundingClientRect()
  const at = { x: x + Math.min(width / 2, 200), y: y + height / 2 }
  const top = document.elementFromPoint(at.x, at.y)
  if (!top || !(one.contains(top) || top.contains(one) || (one as HTMLInputElement).labels?.[0]?.contains(top))) return null
  took.length = 0
  const type = one.getAttribute('type') ?? 'text'
  const isText = one.isContentEditable || one.tagName === 'TEXTAREA' || (one.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'date', 'time', 'datetime-local'].includes(type))
  const words = one.getAttribute('aria-label') ?? (one as HTMLInputElement).labels?.[0]?.textContent ?? one.textContent ?? ''
  return { ...at, text: type === 'number' || one.inputMode === 'numeric' ? '120' : 'era', kind: isText ? 'letters' : one.tagName === 'SELECT' ? 'choice' : 'press', name: `${one.tagName.toLowerCase()} "${words.replace(/\s+/g, ' ').trim().slice(0, 60)}"` }
}

const longest = (): number => Math.max(0, ...((window as Measured).slowKeys?.took ?? []))

export interface SlowKey {
  what: string
  ms: number
}

/** Each thing that was used, and the longest that the screen let the person wait with it. */
export async function slowKeysOf(page: Page, rate = 4): Promise<SlowKey[]> {
  const line = await page.context().newCDPSession(page as never)
  const found: SlowKey[] = []
  try {
    const count = await page.evaluate(begin)
    await line.send('Emulation.setCPUThrottlingRate', { rate })
    const measured = async (what: string, act: () => Promise<void>): Promise<void> => {
      await page.evaluate(() => void ((window as Measured).slowKeys!.took.length = 0))
      await act()
      await page.waitForTimeout(400)
      found.push({ what, ms: await page.evaluate(longest) })
    }
    for (let index = 0; index < count; index++) {
      const spot = await page.evaluate(spotAt, index)
      if (!spot) continue
      const { kind, name, text, x, y } = spot
      if (kind === 'choice') {
        // a press would open the list of the browser, which is no part of the page
        await page.evaluate((at) => (window as Measured).slowKeys!.spots[at]!.focus(), index)
        await measured(`another choice in ${name}`, () => page.keyboard.press('ArrowDown'))
        continue
      }
      await measured(`a press on ${name}`, () => page.mouse.click(x, y))
      if (kind === 'press') {
        const again = await page.evaluate(spotAt, index)
        if (again) await measured(`a second press on ${name}`, () => page.mouse.click(again.x, again.y))
        continue
      }
      await measured(`letters in ${name}`, () => page.keyboard.type(text, { delay: 90 }))
      await measured(`letters taken out of ${name}`, async () => {
        for (let n = 0; n < 3; n++) await page.keyboard.press('Backspace')
      })
    }
  } finally {
    await line.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {})
    await line.detach().catch(() => {})
  }
  return found
}
