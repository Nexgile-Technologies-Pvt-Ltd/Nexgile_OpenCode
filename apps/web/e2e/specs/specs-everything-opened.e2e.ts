/**
 * #2497: what opens on a page of a project, such as a menu, a window, a tab or a form. `specs-every-page.e2e.ts` looks at each page as it comes. This one
 * presses everything on the pages that hold the most (`support/opened.ts`), also inside of what opened, and looks each time:
 *
 * - On a computer and on a phone, light and dark: what has no words can be seen (WCAG 1.4.11, `@nexgile/ui/pale-parts`). On a computer also where the
 *   keyboard stands, after each of some presses of Tab, or of the arrow keys in a menu or a list.
 * - On a phone: what is in a window answers a thumb on 44 by 44 pixels (`support/thumb.ts`), and neither the page nor a window is wider than the screen.
 *
 * It fails with the whole list. `NEXGILE_PAGES='/design, /skills'` takes these addresses instead.
 */
import type { Page } from '@playwright/test'
import { palePartsOf } from '@nexgile/ui/pale-parts'
import { sideways } from '../support/sideways.ts'
import { buildBigProject, type BigProject } from './support/big-project.ts'
import { Opened, WINDOWS } from './support/opened.ts'
import { expect, specsPaths, test } from './support/specs-fixtures.ts'
import { missedByThumb } from './support/thumb.ts'

/** So many pages at a time. */
const LANES = 2
/** So many presses of Tab or of an arrow key in what opened. */
const STOPS = 12

const pagesOf = (shop: BigProject): string[] => {
  const asked = (process.env.NEXGILE_PAGES ?? '').split(',').map((one) => one.trim()).filter(Boolean)
  return asked.length > 0 ? asked : ['/features/saved-basket', `/items/${shop.items[9]}`, '/items', '/settings/feedback-form', '/new']
}

/** The windows and menus that reach past the edge of the screen. What scrolls in a box of its own may be longer. */
const pastTheEdge = (page: Page): Promise<string[]> =>
  page.evaluate((windows) =>
    [...document.querySelectorAll<HTMLElement>(windows)].flatMap((one) => {
      let scrolls = one.parentElement
      while (scrolls && !/auto|scroll/.test(getComputedStyle(scrolls).overflowY)) scrolls = scrolls.parentElement
      const { left, right, top, bottom } = one.getBoundingClientRect()
      const isPast = left < -1 || right > innerWidth + 1 || (!scrolls && (top < -1 || bottom > innerHeight + 1)) || (one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).overflowX !== 'hidden')
      return one.checkVisibility() && isPast ? [`"${(one.getAttribute('aria-label') ?? one.innerText).replace(/\s+/g, ' ').slice(0, 50)}" from ${Math.round(left)}, ${Math.round(top)} to ${Math.round(right)}, ${Math.round(bottom)}`] : []
    }), WINDOWS)

const LOOKS = {
  'on a computer': { viewport: { width: 1440, height: 900 } },
  'on a phone': { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
}

test.describe.configure({ mode: 'parallel' })
for (const [where, windows] of Object.entries(LOOKS)) {
  test(`what opens on the fullest pages of a project can be seen and pressed ${where}`, async ({ browser, specsTeam }) => {
    test.setTimeout(900_000)
    const shop = await buildBigProject(browser, specsTeam)
    const { page: owner } = shop.team.owner
    const base = new URL(owner.url()).origin + specsPaths.project(shop.team.orgSlug, shop.project.key)
    const storageState = { cookies: (await owner.context().storageState()).cookies, origins: [] }
    const isPhone = 'isMobile' in windows
    const left = pagesOf(shop)
    /** What is wrong, and where it was seen first. */
    const wrong = new Map<string, string>()
    let times = 0
    const look = (path: string) => async (page: Page, pressed: readonly string[]) => {
      const say = (what: string, all: readonly string[]) => {
        for (const one of all) if (!wrong.has(`${what}: ${one}`)) wrong.set(`${what}: ${one}`, [path, ...pressed].join(' › '))
      }
      if (isPhone) {
        say('wider than the screen', [...await sideways(page), ...await pastTheEdge(page)])
        // what lies under the window is not for a thumb now
        const isOver = await page.locator(WINDOWS).filter({ visible: true }).count() > 0
        say('too small for a thumb', (await missedByThumb(page, isOver ? `:is(${WINDOWS}) >> visible=true` : '#main')).filter((one) => !one.includes('not middle')))
      }
      // first as it opened: a press of Tab may close a menu
      for (const stops of isPhone ? [0] : [0, STOPS]) {
        for (const colorScheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme })
          say(colorScheme, await palePartsOf(page, { stops }))
        }
      }
      await page.emulateMedia({ colorScheme: 'light' })
    }
    await Promise.all(Array.from({ length: LANES }, async () => {
      const context = await browser.newContext({ ...windows, storageState })
      const opened = await Opened.on(context)
      for (let path = left.shift(); path !== undefined; path = left.shift()) times += await opened.all(base + path, look(path))
      await context.close()
    }))
    console.log(`[everything opened] ${where}: ${times} times something opened`)
    expect([...wrong].map(([what, at]) => `${at}: ${what}`)).toEqual([])
    expect(times).toBeGreaterThan(process.env.NEXGILE_PAGES ? 0 : 60)
  })
}
