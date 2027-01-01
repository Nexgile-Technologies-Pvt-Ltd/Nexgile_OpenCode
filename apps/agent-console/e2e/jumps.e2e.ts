/**
 * What somebody reads on a page stays where it is, also when the answers of the page come one after the other, as over a slow line (END-5, #2215). A part whose
 * answer comes late stands above what has its own, so what is below it is not seen before (`@nexgile/ui/from-above`). Chromium measures what moves.
 */
import type { Page } from '@playwright/test'
import { type Jump, noteJumps } from '@nexgile/ui/jumps'
import { expect, test } from './support/bench.ts'

const MARK = '[moved] '
const AREA = 'panorama'

/** Each answer comes this much later: the same for one address in each run, and another one with another `order`. */
const late = (address: string, order: number): number => 150 + [...address].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 9973, order) % 900

/** What moved on a page that somebody opened, until it has all of its answers. */
async function moves(page: Page, address: string, order: number): Promise<string[]> {
  const moved: Jump[] = []
  const open = new Set<unknown>()
  let last = Date.now()
  const other = await page.context().newPage()
  try {
    await other.addInitScript(noteJumps, MARK)
    other.on('console', (message) => {
      if (message.text().startsWith(MARK)) moved.push(JSON.parse(message.text().slice(MARK.length)) as Jump)
    })
    await other.route(/\/api\//, async (route) => {
      open.add(route)
      await new Promise((done) => setTimeout(done, late(new URL(route.request().url()).pathname, order)))
      // the page is closed while the last ones are on their way
      await route.continue().catch(() => undefined)
      open.delete(route)
      last = Date.now()
    })
    await other.goto(address)
    await expect(other.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(other.locator('[data-answer-waits]')).toHaveCount(0)
    await expect.poll(() => open.size === 0 && Date.now() - last > 700, { message: `what ${address} still waits for`, timeout: 30_000 }).toBe(true)
    await expect(other.locator('[data-comes-below]'), 'everything is seen at the end').toHaveCount(0)
  } finally {
    await other.close()
  }
  return moved.map(({ what, from, to, came }) => `${new URL(address).pathname}: ${what} from ${from} to ${to ?? 'outside'}, after ${came}`)
}

test('the button that somebody is about to press stays in its place while the answers of the page come one after the other', async ({ page, context, bench, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium measures what moves')
  test.slow()
  await bench.signInAs(context, 'Petra of the pages', { [AREA]: ['administrator', 'operator', 'auditor'] })
  for (const name of ['Nils of the pages', 'Mona of the pages', 'Omar of the pages']) await bench.signInAs(await page.context().browser()!.newContext(), name, { [AREA]: ['operator'] })
  await bench.signInAs(context, 'Petra of the pages', { [AREA]: ['administrator', 'operator', 'auditor'] })
  const found: string[] = []
  for (const path of ['access', 'channels?open=new', 'files', 'alerts', 'cost', 'overview', 'sealed-box', 'memory'])
    for (const order of [7, 8]) await test.step(`${path}, order ${order}`, async () => found.push(...(await moves(page, `${bench.address}/areas/${AREA}/${path}`, order))))
  expect(found).toEqual([])
})
