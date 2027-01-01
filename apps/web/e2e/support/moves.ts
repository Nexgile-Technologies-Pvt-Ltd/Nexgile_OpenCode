/** What moves on a page by itself while its answers come one after the other, as over a slow line (`packages/ui/src/lib/from-above.ts`). Chromium measures it. */
import { expect, type Page } from '@playwright/test'
import { type Jump, noteJumps } from '@nexgile/ui/jumps'

const MARK = '[moved] '

/** Each answer comes this much later: the same for one address in each run, and another one with another `order`. */
const late = (address: string, order: number): number =>
  150 + [...address.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '#')].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 9973, order) % 900

/** What moved up, down or, within `asideIn`, to the side on a page that the person of `page` opened, until nothing comes any more. */
export async function moves(page: Page, path: string, order: number, asideIn?: string): Promise<string[]> {
  const moved: Jump[] = []
  const open = new Set<unknown>()
  let last = Date.now()
  const other = await page.context().newPage()
  const size = page.viewportSize()
  try {
    if (size) await other.setViewportSize(size)
    await other.addInitScript(noteJumps, asideIn ? { mark: MARK, asideIn } : MARK)
    other.on('console', (message) => { if (message.text().startsWith(MARK)) moved.push(JSON.parse(message.text().slice(MARK.length)) as Jump) })
    await other.route((url) => url.pathname.includes('/api/'), async (route) => {
      open.add(route)
      await new Promise((done) => setTimeout(done, late(new URL(route.request().url()).pathname, order)))
      // the page is closed while the last ones are on their way
      await route.continue().catch(() => undefined)
      open.delete(route)
      last = Date.now()
    })
    await other.goto(path)
    await expect(other.locator('main h1').first()).toBeVisible()
    await expect(other.locator('main [data-answer-waits]')).toHaveCount(0)
    await expect.poll(() => open.size === 0 && Date.now() - last > 700, { message: `what ${path} still waits for`, timeout: 30_000 }).toBe(true)
  } finally {
    await other.close()
  }
  return moved.map(({ what, from, to, aside, came }) => `${path}: ${what} ${aside ? 'to the side ' : ''}from ${from} to ${to ?? 'outside'}, after ${came}`)
}
