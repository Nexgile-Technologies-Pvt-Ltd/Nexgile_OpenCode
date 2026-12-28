/**
 * SHL-6 (#1883): every page of a project on the new screens, at every width, in one project that is well filled (`buildBigProject`).
 *
 * The pages are those that the project's own menu, **All tools** and its settings lead to, so that a new tool is looked at without a line
 * here, and one page of each kind of thing: a spec, a document, an item, a test, a run.
 *
 * - From 320 to 2560 pixels no page scrolls sideways.
 * - On a phone (390 and 320 pixels, with a finger) everything that can be pressed is 44 pixels high and wide, but for a link in a text.
 * - Light and dark, on a phone and on a computer, axe finds nothing serious or critical.
 *
 * It prints what it found page by page, and fails with the whole list. `NEXGILE_PAGES='requirements, tools'` looks only at the pages whose
 * address has one of these words.
 */
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { failingViolations, scanAccessibility } from '../support/axe.ts'
import { loadUntilShown } from '../support/load.ts'
import { sideways } from '../support/sideways.ts'
import { buildBigProject, type BigProject } from './support/big-project.ts'
import { openStill } from './support/measure.ts'
import { expect, setNewScreens, specsPaths, test } from './support/specs-fixtures.ts'
import { missedByThumb } from './support/thumb.ts'

/** So many pages at a time: a person may have five live connections to a project. */
const LANES = 4
const PHONE = [390, 320] as const
const COMPUTER = [1280, 768, 1024, 1440, 2560] as const

/** The heading of a page. The screen that says that a page fell over, or could not be loaded, has one too. */
const SHOWN = '#main :is(h1, h2):not([role="alert"] *)'

/** One page of each thing that a list leads to. */
export const thingsOf = (shop: BigProject): string[] => [
  ...['requirements', 'design', 'tasks', 'impact', 'plan'].map((tab) => `/s/${shop.specs[0]!.slug}/${tab}`),
  '/features/saved-basket',
  '/design/checkout-service',
  '/design?view=list',
  '/design?view=text',
  '/product/who-buys-here',
  `/knowledge/${shop.files[0]}`,
  '/new',
  '/items/board',
  '/items/roadmap',
  `/items/${shop.items[9]}`,
  '/tests/cases/1',
  `/tests/runs/${shop.testRunId}`,
  `/feedback/themes/${shop.themes[0]}`,
  `/feedback/${shop.feedback[0]}`,
  `/automations/${shop.automationId}`,
  `/automations/runs/${shop.automationRunId}`,
]

/** Where the project's menu, All tools and its settings lead, without what is behind the "?". */
export async function placesOf(page: Page, base: string): Promise<string[]> {
  const found = new Set<string>()
  for (const [from, shown] of [['/tools', '[data-project-menu] a[href]'], ['/settings/general', '[data-project-settings]']] as const) {
    await loadUntilShown(page, () => openStill(page, base + from), page.locator(shown).first())
    for (const path of await page.locator('a[href]').evaluateAll((all) => all.map((one) => (one as HTMLAnchorElement).pathname))) if (path.startsWith(`${base}/`)) found.add(path.slice(base.length))
  }
  return ['', ...found]
}

async function lookAt(context: BrowserContext, base: string, left: string[], widths: readonly number[], isPhone: boolean, problems: string[]): Promise<void> {
  const page = await context.newPage()
  const errors: string[] = []
  page.on('console', (one) => { if (one.type() === 'error') errors.push(one.text().slice(0, 600)) })
  page.on('pageerror', (one) => errors.push(String(one.stack ?? one).slice(0, 600)))
  let isOpen = false
  for (let path = left.shift(); path !== undefined; path = left.shift()) {
    const at = path || '/'
    const say = (width: number, what: string, all: readonly string[]) => {
      for (const one of all) problems.push(`${at} at ${width}: ${what}: ${one}`)
    }
    await page.emulateMedia({ colorScheme: 'light' })
    await page.setViewportSize({ width: widths[0]!, height: isPhone ? 844 : 900 })
    try {
      await loadUntilShown(page, () => openStill(page, base + path, { inApp: isOpen }), page.locator(SHOWN).filter({ visible: true }).first(), { timeout: 30_000 })
      isOpen = true
      for (const width of widths) {
        await page.setViewportSize({ width, height: isPhone ? 844 : 900 })
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        say(width, 'wider than the window', await sideways(page))
        if (isPhone) say(width, 'too small for a thumb', await missedByThumb(page))
      }
      await page.setViewportSize({ width: widths[0]!, height: isPhone ? 844 : 900 })
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        const serious = failingViolations(await scanAccessibility(page))
        say(widths[0]!, `axe, ${colorScheme}`, serious.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`))
      }
    } catch (error) {
      say(widths[0]!, 'does not open', [String(error).split('\n')[0]!, ...errors.splice(0)])
      isOpen = false
    }
  }
  await page.close()
}

async function lookAtAll(browser: Browser, shop: BigProject, of: Page): Promise<string[]> {
  const base = specsPaths.project(shop.team.orgSlug, shop.project.key)
  const asked = (process.env.NEXGILE_PAGES ?? '').split(',').map((one) => one.trim()).filter(Boolean)
  const pages = [...new Set([...(await placesOf(of, base)), ...thingsOf(shop)])].filter((path) => asked.length === 0 || asked.some((one) => path.includes(one)))
  const storageState = { cookies: (await of.context().storageState()).cookies, origins: [] }
  const problems: string[] = []
  for (const [widths, options] of [[PHONE, { hasTouch: true, isMobile: true }], [COMPUTER, {}]] as const) {
    const left = [...pages]
    await Promise.all(Array.from({ length: LANES }, async () => {
      const context = await browser.newContext({ storageState, viewport: { width: widths[0], height: 844 }, ...options })
      try {
        await lookAt(context, base, left, widths, widths === PHONE, problems)
      } finally {
        await context.close()
      }
    }))
  }
  console.log(`[every page] ${pages.length} pages, ${problems.length} problems\n${problems.join('\n')}`)
  return problems
}

test('every page of a project fits every window, is made for a thumb on a phone, and is sound for axe in light and dark', async ({ browser, specsTeam }) => {
  test.setTimeout(900_000)
  const shop = await buildBigProject(browser, specsTeam)
  await setNewScreens(shop.team, true)
  expect(await lookAtAll(browser, shop, shop.team.owner.page)).toEqual([])
})
