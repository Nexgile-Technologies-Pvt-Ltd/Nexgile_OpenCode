/**
 * What a page says of a time when it was left open overnight. Somebody closes the lid in the evening and opens it the next day after lunch: "today" is
 * yesterday then, "2 hours ago" is a day ago, and what was due is late. The page that stood open must say what the same page says when it is opened anew at
 * that moment. The clock of both is set forward, and so is the time that each answer of the server names (`src/server-clock.ts`); the server itself goes on
 * in today, so nothing that it counts itself changes.
 */
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { steady } from './waits.ts'

/** Over one midnight in every time zone, and not at the same hour. */
const AHEAD_MS = 26 * 3_600_000
/** So long after the page is seen again nothing changes any more. A page that wakes up looks at its clock every two seconds. */
const STILL_MS = 3_000

/** Runs in the page before its own scripts: its clock, and that of the server as it hears of it, can be set forward (`__setForward`). */
function clockOf(ms: number): void {
  const Right = Date
  let ahead = ms
  const now = (): number => Right.now() + ahead
  const Own: DateConstructor = new Proxy(Right, {
    get: (of, name) => (name === 'now' ? now : Reflect.get(of, name)),
    construct: (of, given, made) => Reflect.construct(of, given.length === 0 ? [now()] : given, made === Own ? of : made),
    apply: () => new Right(now()).toString(),
  })
  Right.prototype.constructor = Own
  const { get } = Headers.prototype
  Headers.prototype.get = function (name) {
    const value = get.call(this, name)
    return value !== null && name.toLowerCase() === 'date' ? new Right(Right.parse(value) + ahead).toUTCString() : value
  }
  Object.assign(window, { Date: Own, __setForward: (by: number) => { ahead = by } })
}

/** The lines that can be read on the page; not what was only read aloud when it happened, nor what stands in its fields: that is the person's, as the days of a filter are. */
const lines = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const linesOf = (one: HTMLElement) => one.innerText.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean)
    const aloud = new Set([...document.querySelectorAll<HTMLElement>('.sr-only:is([aria-live], [role="status"])')].flatMap(linesOf))
    return linesOf(document.body).filter((line) => !aloud.has(line))
  })

/** Two tabs of one person: in the first a page is left open, in the second it is opened the next day. */
export async function overnight(browser: Browser, options: NonNullable<Parameters<Browser['newContext']>[0]>): Promise<{ evening: BrowserContext; staysTrue: (page: Page, open: (page: Page) => Promise<unknown>) => Promise<string[]>; close: () => Promise<void> }> {
  const evening = await browser.newContext(options), morning = await browser.newContext(options)
  await evening.addInitScript(clockOf, 0)
  await morning.addInitScript(clockOf, AHEAD_MS)
  const next = await morning.newPage()
  const still = (page: Page) => steady(async () => JSON.stringify(await lines(page)), STILL_MS).then((all) => JSON.parse(all) as string[])
  return {
    evening,
    close: async () => void (await Promise.all([evening.close(), morning.close()])),
    staysTrue: async (page, open) => {
      const before = await still(page)
      const look = async () => {
        // no browser says that the lid is open again: the page finds it out by its clock
        await page.evaluate((ms) => (window as unknown as { __setForward(by: number): void }).__setForward(ms), AHEAD_MS)
        const [after] = await Promise.all([still(page), open(next)])
        const anew = await still(next)
        const left = new Map<string, number>()
        for (const line of after) left.set(line, (left.get(line) ?? 0) + 1)
        // what the page opened anew says, and the one that stood open does not
        const missing = anew.filter((line) => { const n = left.get(line) ?? 0; left.set(line, n - 1); return n <= 0 })
        const stale = after.filter((line) => !anew.includes(line))
        return missing.length + stale.length === 0 ? [] : [`says ${JSON.stringify(stale.slice(0, 8))}, opened anew ${JSON.stringify(missing.slice(0, 8))}${before.join() === after.join() ? ' (nothing changed overnight)' : ''}`]
      }
      // something may have happened between the two looks, such as a page that is ready for approval once it was left alone for a while
      return (await look()).length === 0 ? [] : look()
    },
  }
}
