/** What moves on a page by itself while its answers come one after the other, as over a slow line (`packages/ui/src/lib/from-above.ts`). Chromium measures it. */
import { expect, type Page } from '@playwright/test'
import { type Jump, noteJumps } from '@nexgile/ui/jumps'

const MARK = '[moved] '

/** Each answer comes this much later: the same for one address in each run, and another one with another `order`. */
const late = (address: string, order: number): number =>
  150 + [...address.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '#')].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 9973, order) % 900

export interface MovesOptions {
  /** What moves to the side counts within this part. */
  asideIn?: string
  /** Answers by the end of their address, for a part of the page that has something to say only now and then. */
  madeUp?: Readonly<Record<string, object>>
  /** It is there in the end. */
  part?: string
  /** The page is there at once, and the answers to this press are late: of a button that opens a dialog. */
  press?: (page: Page) => Promise<void>
}

/** Chromium takes what moves in the half second after a press for the answer to it. */
const AFTER_PRESS_MS = 500

/** What moved up, down or to the side on a page that the person of `page` opened, or after a press on it, until nothing comes any more. */
export async function moves(page: Page, path: string, order: number, { asideIn, madeUp = {}, part, press }: MovesOptions = {}): Promise<string[]> {
  const moved: Jump[] = []
  const open = new Set<unknown>()
  let last = Date.now()
  let isLate = !press
  const other = await page.context().newPage()
  const size = page.viewportSize()
  try {
    if (size) await other.setViewportSize(size)
    await other.addInitScript(noteJumps, asideIn ? { mark: MARK, asideIn } : MARK)
    // nobody waits longer than `MOST_MS` for what is above (`packages/ui/src/lib/__tests__/from-above.browser.test.ts`): here the speed of the machine would decide
    await other.addInitScript(() => {
      const { setTimeout: soon } = window
      window.setTimeout = ((act: TimerHandler, after?: number, ...given: unknown[]) => soon(act, given[0] instanceof Element ? 60_000 : after, ...given)) as typeof setTimeout
    })
    other.on('console', (message) => { if (message.text().startsWith(MARK)) moved.push(JSON.parse(message.text().slice(MARK.length)) as Jump) })
    // what is told over a stream never ends
    await other.route((url) => url.pathname.includes('/api/') && !/\/(events|stream)\b/.test(url.pathname), async (route) => {
      open.add(route)
      const { pathname } = new URL(route.request().url())
      if (isLate) await new Promise((done) => setTimeout(done, late(pathname, order) + (press ? AFTER_PRESS_MS : 0)))
      const json = Object.entries(madeUp).find(([end]) => pathname.endsWith(end))?.[1]
      // the page is closed while the last ones are on their way
      await (json ? route.fulfill({ json }) : route.continue()).catch(() => undefined)
      open.delete(route)
      last = Date.now()
    })
    await other.goto(path)
    await expect(other.locator('main :is(h1, h2):visible').first()).toBeVisible()
    await expect(other.locator('main [data-answer-waits]')).toHaveCount(0, { timeout: 15_000 })
    const allThere = () => expect.poll(() => open.size === 0 && Date.now() - last > 700, { message: `what ${path} still waits for`, timeout: 30_000 }).toBe(true)
    await allThere()
    if (press) {
      moved.length = 0
      isLate = true
      last = Date.now()
      await press(other)
      await allThere()
    }
    if (part) await expect(other.locator(part), `${part} on ${path}`).toBeVisible()
    await expect(other.locator('[data-comes-below]'), `what nobody sees on ${path} with every answer there`).toHaveCount(0)
  } finally {
    await other.close()
  }
  return moved.map(({ what, from, to, aside, came }) => `${path}: ${what} ${aside ? 'to the side ' : ''}from ${from} to ${to ?? 'outside'}, after ${came}`)
}
