/**
 * QAL (#1865): a notice comes while somebody works. Three real notices ("assigned to you") arrive on a phone, over chosen rows and
 * while somebody types. Everything that stays in its place still answers where it stands, and no letter is lost. The places themselves are tested
 * in `notifications/__tests__/free-place.browser.test.ts`.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { buildBigProject, type BigProject } from './support/big-project.ts'
import { clientOf, expect, openShown, specsPaths, test, userIdOf } from './support/specs-fixtures.ts'

const notices = (page: Page) => page.locator('[data-sonner-toast]')

/** Eddie gives the Owner three new items: three notices come. */
async function threeCome({ team, project, editor }: BigProject, page: Page): Promise<void> {
  const params = { orgId: team.orgId, projectId: project.id }
  const client = clientOf(team, editor)
  const assigneeId = userIdOf(team, 'owner@acme.test')
  for (let n = 1; n <= 3; n++) await client.call('specs.workItems.create', { params, body: { title: `Look at basket ${n}`, assigneeId } }, { idempotencyKey: randomUUID() })
  // more than three where another test of the same person runs beside this one
  await expect.poll(() => notices(page).count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(3)
  // they stay as long as somebody reads one of them; they slide in
  await expect.poll(() => notices(page).evaluateAll((all) => all.every((one) => one.getBoundingClientRect().bottom <= innerHeight))).toBe(true)
}

/** What a press in the middle of each of them would meet: itself, or a notice. */
const covered = async (all: Locator): Promise<string[]> => {
  await expect(all.filter({ visible: true }).first()).toBeVisible()
  return all.evaluateAll((every) =>
    every.filter((one) => one.checkVisibility()).flatMap((one) => {
      const { left, right, top, bottom } = one.getBoundingClientRect()
      const points = [[(left + right) / 2, (top + bottom) / 2], [left + 6, (top + bottom) / 2], [right - 6, (top + bottom) / 2]] as const
      return points.some(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-sonner-toaster]')) ? [(one.getAttribute('aria-label') ?? one.textContent ?? '').trim()] : []
    }))
}
/** The three stand there, or go there within a moment, and nothing of these is under them. */
const staysFree = (page: Page, all: Locator, what: string) =>
  expect(async () => expect({ under: await covered(all), areThere: await notices(page).count() >= 3 }, what).toEqual({ under: [], areThere: true })).toPass({ timeout: 2_500, intervals: [50] })
const gone = async (page: Page) => {
  await page.mouse.move(1, 200)
  await expect(notices(page)).toHaveCount(0, { timeout: 20_000 })
}
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })
}

test('on a phone the ways at the foot, the answers to a change and the bar for chosen rows stay free', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { team, project } = shop
  const base = specsPaths.project(team.orgSlug, project.key)
  const context = await browser.newContext({ storageState: await team.owner.page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: process.env.SHOTS ? 2 : 1 })
  // one tab of the browser shows the notices, the one that listens
  await team.owner.page.goto('about:blank')
  const page = await context.newPage()
  try {
    for (const [width, height] of [[390, 844], [320, 640]] as const) {
      await page.setViewportSize({ width, height })
      await openShown(page, team, base, page.getByRole('heading', { level: 1 }).first())
      const ways = page.locator('[data-product-nav] a')
      await threeCome(shop, page)
      await shot(page, `1-home-${width}`)
      await staysFree(page, ways, `the ways at the foot, ${width}`)
      await gone(page)
    }
    await page.setViewportSize({ width: 390, height: 844 })

    await openShown(page, team, `${base}/s/${shop.specs[0]!.slug}/requirements`, page.locator('.review-dock-button').first())
    await threeCome(shop, page)
    await shot(page, '2-change')
    const answers = page.locator('.review-dock-button, [data-change-card] button')
    await staysFree(page, answers, 'the answers to a change')
    // the person reads on to the change, which comes to where the notices stand
    const card = page.locator('[data-change-card]')
    const readOn = () => card.evaluate((one) => {
      let text = one.parentElement!
      while (!(text.scrollHeight > text.clientHeight && /auto|scroll/.test(getComputedStyle(text).overflowY))) text = text.parentElement!
      text.scrollBy({ top: one.getBoundingClientRect().top - 480, behavior: 'smooth' })
    })
    await readOn()
    // Safari does not hold the place when a line above it gets its real height on the way: where it stands still too early, the rest is scrolled
    let before = Number.NaN
    await expect.poll(async () => {
      const top = await card.evaluate((one) => Math.round(one.getBoundingClientRect().top))
      const left = Math.abs(top - 480)
      if (left > 1 && top === before) await readOn()
      before = top
      return left
    }, { message: 'the change stands at 480, to the pixel that its half one is drawn on' }).toBeLessThanOrEqual(1)
    await staysFree(page, answers, 'the answers to the change that was scrolled there')
    await shot(page, '2-change-read')
    await gone(page)

    await openShown(page, team, `${base}/items`, page.locator('[data-select-row]').first())
    await page.locator('[data-select-row]').first().click()
    await expect(page.locator('[data-bulk-bar]')).toBeVisible()
    await threeCome(shop, page)
    await shot(page, '3-chosen-rows')
    await staysFree(page, page.locator('[data-bulk-bar] button'), 'the bar for chosen rows')
    await page.locator('[data-bulk-open]').click()
    await staysFree(page, page.locator('[data-bulk-bar] :is(button, select)'), 'the bar, opened under the notices')
    await gone(page)
  } finally {
    await context.close()
  }
})

test('on a computer the bar for chosen rows stays free, and what is typed meanwhile is whole', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { team, project } = shop
  const base = specsPaths.project(team.orgSlug, project.key)
  const page = team.owner.page
  await page.setViewportSize({ width: 1280, height: 800 })
  await openShown(page, team, `${base}/items`, page.locator('[data-select-row]').first())
  await page.locator('[data-work-item-row]').first().hover()
  await page.locator('[data-select-row]').first().click()
  await threeCome(shop, page)
  await shot(page, '4-chosen-rows-computer')
  await staysFree(page, page.locator('[data-bulk-bar] :is(button, select)'), 'the bar for chosen rows')
  await gone(page)

  await openShown(page, team, `${base}/items/${shop.items[9]}`, page.locator('[data-item-comment-input]'))
  const box = page.locator('[data-item-comment-input]')
  await box.click()
  const words = 'The price is asked for once more when somebody pays, and the basket keeps what was in it.'
  await Promise.all([
    page.keyboard.type(words, { delay: 150 }),
    threeCome(shop, page).then(async () => {
      await shot(page, '5-typing')
      await staysFree(page, box, 'the field that somebody writes in')
    }),
  ])
  await expect(box).toBeFocused()
  await expect(box).toHaveValue(words)
})
