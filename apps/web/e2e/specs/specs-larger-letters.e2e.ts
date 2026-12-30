/**
 * QAL (#1865): somebody who has set larger letters in the browser (Chrome: Settings, Appearance, Font size; Firefox: Settings, General, Fonts).
 *
 * The style's widths are in `rem`, so with letters half as large again a window of 1440 pixels has the layout of one of 960. What the pages
 * measure themselves has to say the same (`src/specs/components/text-scale.ts`):
 *
 * - The agent stands open from the start only where there is room for it beside the page, and opens beside it only there.
 * - The edge of the agent and the edge of a column stay under the pointer that drags them.
 * - An item opens as wide as the letters need, and as the whole page where the window is too small for both.
 * - The boxes of the map of connections hold their words, and no box lies on another.
 * - The names of the roadmap and the fields of the lists have the room that they have with letters of 16 pixels.
 *
 * Safari has no such setting: there the whole page is zoomed.
 */
import { chromium, firefox, type Browser, type Page } from '@playwright/test'
import { FIREFOX_LAUNCH_OPTIONS } from '../support/firefox.ts'
import { sideways } from '../support/sideways.ts'
import { buildBigProject, type BigProject } from './support/big-project.ts'
import { liesOver } from './support/lies-over.ts'
import { openStill } from './support/measure.ts'
import { expect, specsPaths, test } from './support/specs-fixtures.ts'

const LETTERS = 24
const SCALE = LETTERS / 16

const withLetters = (name: string, px: number): Promise<Browser> =>
  name === 'firefox'
    ? firefox.launch({ ...FIREFOX_LAUNCH_OPTIONS, firefoxUserPrefs: { ...FIREFOX_LAUNCH_OPTIONS.firefoxUserPrefs, 'font.size.variable.x-western': px, 'font.size.variable.x-unicode': px } })
    : chromium.launch({ args: [`--blink-settings=defaultFontSize=${px},defaultFixedFontSize=${px}`] })

const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const sheet = (page: Page) => page.locator('[data-side-sheet]')
const widthOf = async (one: ReturnType<Page['locator']>) => (await one.boundingBox())!.width
/** Drags with the mouse by `by` pixels to the side, in steps. */
async function drag(page: Page, edge: ReturnType<Page['locator']>, by: number): Promise<void> {
  const box = (await edge.boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + Math.min(box.height, 400) / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + by / 2, y, { steps: 4 })
  await page.mouse.move(x + by, y, { steps: 4 })
  await page.mouse.up()
}

test('with letters half as large again every page has the layout of a window that is smaller by as much', async ({ browser, browserName, specsTeam }) => {
  test.skip(browserName === 'webkit', 'Safari has no setting for the size of the letters')
  test.setTimeout(240_000)
  const shop: BigProject = await buildBigProject(browser, specsTeam)
  const base = specsPaths.project(shop.team.orgSlug, shop.project.key)
  const storageState = await shop.team.owner.page.context().storageState()
  const large = await withLetters(browserName, LETTERS)
  const inWindow = async (width: number, work: (page: Page) => Promise<void>) => {
    // a new person each time: nobody has opened or closed the agent yet
    const context = await large.newContext({ storageState: { cookies: storageState.cookies, origins: [] }, viewport: { width, height: 900 } })
    try {
      const page = await context.newPage()
      await work(page)
    } finally {
      await context.close()
    }
  }
  const isWhole = async (page: Page, what: string) => {
    expect(await sideways(page), `${what}: goes beyond the window`).toEqual([])
    expect(await liesOver(page), `${what}: lies over something`).toEqual([])
  }
  try {
    await test.step('the agent leaves the page free from the start, and stands beside it where there is room', async () => {
      await inWindow(1440, async (page) => {
        await openStill(page, `${base}/s/${shop.specs[0]!.slug}/requirements`)
        expect(await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))).toBe(LETTERS)
        await expect(drawer(page)).toHaveCount(0)
        await isWhole(page, 'a document')
        await openStill(page, `${base}/contents`)
        await expect(drawer(page)).toHaveCount(0)
        await isWhole(page, 'the contents')
      })
      // 1440 pixels for letters of 16
      await inWindow(1440 * SCALE, async (page) => {
        await openStill(page, `${base}/contents`)
        await expect(drawer(page)).toBeVisible()
        await isWhole(page, 'the contents with the agent beside them')
      })
    })

    await test.step('its edge stays under the pointer, and it is as wide as its words need', async () => {
      await inWindow(1280 * SCALE, async (page) => {
        await openStill(page, `${base}/items`)
        await page.locator('[data-agent-drawer-toggle]').click()
        await expect(drawer(page)).toBeVisible()
        await isWhole(page, 'the list with the agent beside it')
        const before = await widthOf(drawer(page))
        await drag(page, page.locator('[data-agent-drawer-resize]'), -90)
        await expect.poll(async () => Math.abs((await widthOf(drawer(page))) - before - 90)).toBeLessThanOrEqual(2)
        await isWhole(page, 'the list beside a wider agent')
      })
    })

    await test.step('an item opens as wide as its words need', async () => {
      await inWindow(1440, async (page) => {
        await openStill(page, `${base}/items`)
        await page.locator(`[data-work-item-row="${shop.items[0]!}"] a`).first().click()
        await expect(sheet(page)).toBeVisible()
        await expect(sheet(page).getByRole('heading').first()).toBeVisible()
        await isWhole(page, 'the list with an item')
      })
    })

    await test.step('the edge of a column stays under the pointer', async () => {
      await inWindow(1440, async (page) => {
        await openStill(page, `${base}/items`)
        await page.locator('[data-view-look="table"]').click()
        const column = page.locator('[data-table-region] [role="columnheader"][data-column="title"]')
        const before = await widthOf(column)
        await drag(page, page.locator('[data-resize-column="title"]'), 60)
        await expect.poll(async () => Math.abs((await widthOf(column)) - before - 60)).toBeLessThanOrEqual(2)
      })
    })

    await test.step('the boxes of the map hold their words, and the roadmap its names', async () => {
      await inWindow(1700, async (page) => {
        await openStill(page, `${base}/s/${shop.specs[0]!.slug}/requirements`)
        await page.locator('[data-connections-button]').click()
        await expect(page.locator('[data-connections]')).not.toHaveAttribute('data-connections-reading', '')
        await page.locator('[data-connections-view="map"]').click()
        const map = page.locator('[data-connections-map]')
        await expect(map).toBeVisible()
        const wrong = await map.evaluate((element) => {
          const boxes = [...element.querySelectorAll<HTMLElement>('[data-map-box]')].map((one) => ({ one, name: one.dataset.mapBox!, r: one.getBoundingClientRect() }))
          const over = boxes.flatMap((a, i) => boxes.slice(i + 1).flatMap((b) => (a.r.left < b.r.right && b.r.left < a.r.right && a.r.top < b.r.bottom && b.r.top < a.r.bottom ? [`${a.name} on ${b.name}`] : [])))
          const outside = boxes.flatMap(({ one, name, r }) => [...one.querySelectorAll<HTMLElement>('*')].filter((word) => word.children.length === 0 && word.textContent!.trim() !== '').map((word) => word.getBoundingClientRect())
            .some((w) => w.width > 1 && (w.top < r.top - 1 || w.bottom > r.bottom + 1 || w.left < r.left - 1 || w.right > r.right + 1)) ? [`${name} does not hold its words`] : [])
          return [...over, ...outside, ...(boxes.length < 3 ? [`only ${boxes.length} boxes`] : [])]
        })
        expect(wrong).toEqual([])
      })
      await inWindow(1700, async (page) => {
        await openStill(page, `${base}/items/roadmap`)
        await expect(page.locator('[data-roadmap-lane]').first()).toBeVisible()
        await isWhole(page, 'the roadmap')
      })
    })
  } finally {
    await large.close()
  }
})
