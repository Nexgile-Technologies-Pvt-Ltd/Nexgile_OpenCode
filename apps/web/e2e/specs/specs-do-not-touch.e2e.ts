/**
 * MAP-5 (#1939): "Do not touch" on the new screens, with the made-up shop of the plan's picture (`support/design-shop.ts`) on the local stack.
 *
 * - On the map and in its list: the sign at the piece whose code it is in, at its part while that is closed, and the line under the map with why,
 *   who found it and the way to its page; several one after the other; a part shows its own; the page of a box. What is in no box is under the system.
 * - Light and dark, 1280 and 1440 px, twice as large, on a phone; with the keys; axe. Long names, and names written from the right.
 * - In the design document of the part or the piece at its top, in the card of a component, on the page of the component; with its places in the code.
 *   It comes and goes while the page is open, and with the switch off there is none.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { CreateOpenPointBody } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { closeMessages } from '../support/notices.ts'
import { en } from '../support/session-checks.ts'
import { TEAM, VICTOR } from './support/connections-shop.ts'
import { box, expectSound, first as line, map, named, outOfSight, row, sheet, showAs } from './support/design-map.ts'
import { designShop, type DesignShop } from './support/design-shop.ts'
import { seedDocuments, storedMarkdown } from './support/spec-editor.ts'
import { openFacts } from './support/facts.ts'
import { clientOf, expect, openShown, reloadShown, setNewScreens, test } from './support/specs-fixtures.ts'

const l = (key: string, values?: Record<string, string | number>) => en(`specs.designMap.line.${key}`, values)
const m = (key: string, values?: Record<string, string | number>) => en(`specs.doNotTouch.${key}`, values)
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const NIGHT = 'Clearing job runs at 03:10, not at midnight'
const CENTS = 'Prices are rounded down to whole cents'
const PORT = 'The scripts call the shop on port 8081'

const CLEARING = 'services/checkout/src/clearing.ts'
/** The shop, with the code of its clearing job. */
async function shopWithCode(team: Parameters<typeof designShop>[0], fakeGithub: Pick<FakeGithubHelpers, 'installApp' | 'pushCommit'>): Promise<DesignShop & { add(body: Omit<CreateOpenPointBody, 'kind'>): Promise<number> }> {
  const shop = await designShop(team, fakeGithub)
  const [repository] = (await clientOf(team).call('specs.repositories.list', { params: shop.at, query: {} })).items
  await fakeGithub.pushCommit(repository!.fullName, { [CLEARING]: "export const at = '03:10'\nexport const cents = Math.floor\n", 'scripts/shop.sh': 'curl localhost:8081\n' }, 'The clearing job')
  const add = async (body: Omit<CreateOpenPointBody, 'kind'>) => (await clientOf(team).call('specs.openPoints.create', { params: shop.at, body: { kind: 'oddity', evenIfThere: true, ...body } as CreateOpenPointBody }, { idempotencyKey: randomUUID() })).point.number
  return { ...shop, add }
}

test.describe('"do not touch" on the map', () => {
  test('the sign at the piece and its part, the line with why and who, one after the other, in the list too', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, TEAM)
    const shop = await shopWithCode(team, fakeGithub)
    const cents = await shop.add({ title: CENTS, note: 'Accounting does the same.', keep: { reason: 'Both have to agree.' }, code: [{ path: CLEARING, lineFrom: 2, lineTo: 2 }] })
    const port = await shop.add({ title: PORT, code: [{ path: 'scripts/shop.sh' }] })
    const checkout = shop.ids['checkout-service']!
    const clearing = shop.ids['clearing-job']!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, shop.url(), map(page))

    await test.step('the closed part counts what is in its pieces; the line under the map has all of the system', async () => {
      await expect(box(page, checkout).locator('.map-mark text')).toHaveText(m('sign_other', { count: 2 }))
      await expect(map(page).locator('[data-map-mark]')).toHaveCount(1)
      await expect(box(page, checkout)).toHaveAttribute('aria-label', new RegExp(`${m('sign_other', { count: 2 })}\\.`))
      // a place that is missing in the code comes first (MAP-3), then what must not be touched
      await expect(line(page)).toHaveAttribute('data-map-first-count', '4')
      await expect(line(page)).toHaveAttribute('data-map-first', 'missing')
      await line(page).locator('[data-map-first-step="next"]').click()
      await expect(line(page)).toHaveAttribute('data-map-first', 'mark')
      await expect(line(page)).toContainText(l('touch', { title: NIGHT }))
      await expect(line(page)).toContainText('At midnight the old price list is still loaded and baskets lose their prices.')
      await expect(line(page)).toContainText(m('undecided'))
      await expect(line(page)).toContainText(/Found by Olivia Owner, /)
      await expect(page.locator('[data-map-tree-marks]')).toHaveAttribute('data-map-tree-marks', '3')
      await expectSound(page)
      const [stage, under] = [(await map(page).boundingBox())!, (await line(page).boundingBox())!]
      expect(under.y).toBeGreaterThanOrEqual(stage.y + stage.height)
    })

    await test.step('one after the other, with the keys, and round', async () => {
      // it begins again after another view
      await line(page).locator('[data-map-first-step="next"]').focus()
      await page.keyboard.press('Enter')
      await expect(line(page)).toContainText(NIGHT)
      await page.keyboard.press('Enter')
      await expect(line(page)).toContainText(CENTS)
      // of one that was kept: the reason why
      await expect(line(page)).toContainText('Both have to agree.')
      await expect(line(page)).not.toContainText(m('undecided'))
      await page.keyboard.press('Enter')
      await expect(line(page)).toContainText(PORT)
      await expect(line(page)).toContainText(l('nth', { n: 4, count: 4 }))
      await page.keyboard.press('Enter')
      await expect(line(page)).toHaveAttribute('data-map-first', 'missing')
      await line(page).locator('[data-map-first-step="previous"]').click()
      await expect(line(page)).toContainText(PORT)
      await expectNoSeriousViolations(page)
    })

    await test.step('the open part: the sign at the piece, and only what is in this part on the line', async () => {
      await box(page, checkout).click()
      await expect(box(page, clearing).locator('.map-mark text')).toHaveText(m('sign_one'))
      await expect(box(page, checkout).locator('> g > .map-mark text')).toHaveText(m('sign_one'))
      await expect(line(page)).toHaveAttribute('data-map-first-count', '3')
      await expect(line(page)).not.toContainText(PORT)
      await expectSound(page)
      expect(await outOfSight(page)).toEqual([])
    })

    await test.step('the page of the piece says it too, and leads to why', async () => {
      await box(page, clearing).click()
      const block = sheet(page).locator('[data-marks-block]')
      await expect(block).toHaveAttribute('data-marks-block', '1')
      await expect(block).toContainText(CENTS)
      await expectNoSeriousViolations(page)
      await block.locator('[data-mark-why]').click()
      await expect(page).toHaveURL(new RegExp(`/open-points/OP-${cents}$`))
      await expect(page.locator(`[data-open-point="OP-${cents}"]`)).toContainText('Both have to agree.')
      await page.goBack()
      await expect(map(page)).toBeVisible()
    })

    await test.step('a part without one says nothing of it; the list has the same signs', async () => {
      const web = shop.ids['web-shop']!
      await openShown(page, team, shop.url(`?view=list&part=${checkout}`), row(page, clearing))
      await expect(row(page, clearing).locator('[data-map-mark]')).toHaveText(m('sign_one'))
      await expect(row(page, web).locator('[data-map-mark]')).toHaveCount(0)
      await expect(line(page)).toHaveAttribute('data-map-first-count', '3')
      await openShown(page, team, shop.url(`?view=map&sheet=${encodeURIComponent(`box:text:${web}`)}`), sheet(page))
      await expect(sheet(page).locator('[data-marks-block]')).toHaveCount(0)
    })

    await test.step('decided that it is to be fixed: the sign goes', async () => {
      const client = clientOf(team)
      const params = { ...shop.at, number: cents }
      let { updatedAt } = (await client.call('specs.openPoints.get', { params })).point
      for (const body of [{ outcome: 'reopened', reason: 'Accounting has changed.' }, { outcome: 'fix', right: 'Round to the nearest cent.', reason: 'Accounting has changed.' }] as const) updatedAt = (await client.call('specs.openPoints.decide', { params, body: { ...body, updatedAt } }, { idempotencyKey: randomUUID() })).point.updatedAt
      await openShown(page, team, shop.url(`?part=${checkout}`), map(page))
      await expect(box(page, clearing).locator('.map-mark')).toHaveCount(0)
      await expect(line(page)).toHaveAttribute('data-map-first-count', '2')
    })
  })

  test('light and dark, 1280 px, twice as large, on a phone; long words; a viewer', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, TEAM)
    const shop = await shopWithCode(team, fakeGithub)
    await shop.add({ title: `${'The clearing job keeps the baskets of business customers for ninety days although the rule says thirty '.repeat(2)}`.trim(), note: `${'Donaudampfschifffahrtsgesellschaft'.repeat(8)} ${'and more words about it '.repeat(30)}`.trim(), code: [{ path: CLEARING }] })
    // names that are written from the right
    await seedDocuments(team, [{ document: shop.ids['payment-gateway']!, markdown: '---\ninclusion: manual\n---\n\n# بوابة الدفع\n\nتأخذ المال.\n\n[Its code](/services/payments/)\n' }], { links: true })
    await shop.add({ title: 'يبقى الترتيب كما هو', note: 'المحاسبة تعتمد عليه.', code: [{ path: 'services/payments/index.ts', lineFrom: 1, lineTo: 1 }] })
    await closeMessages(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, shop.url('?view=map'), map(page))
    await expect(box(page, shop.ids['payment-gateway']!).locator('.map-mark')).toHaveCount(1)
    await expectSound(page)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      for (const [width, height] of [[1440, 900], [1280, 720], [720, 450], [640, 360]] as const) {
        await page.setViewportSize({ width, height })
        await openShown(page, team, shop.url('?view=map'), map(page))
        await line(page).locator('[data-map-first-step="next"]').click()
        expect(await sideways(page), `${width}`).toBeLessThanOrEqual(0)
        // the picture keeps its height, and the line can be read to its end
        expect((await map(page).boundingBox())!.height, `${width}`).toBeGreaterThanOrEqual(160)
        await line(page).locator('[data-map-first-why]').scrollIntoViewIfNeeded()
        await expect(line(page).locator('[data-map-first-why]')).toBeInViewport()
      }
      await expectNoSeriousViolations(page)
    }
    await page.emulateMedia({ colorScheme: 'light' })
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await openShown(page, team, shop.url(), row(page, shop.ids['checkout-service']!))
      expect(await sideways(page), `${width}`).toBeLessThanOrEqual(0)
      await line(page).scrollIntoViewIfNeeded()
      await expect(line(page)).toBeInViewport()
      await expectNoSeriousViolations(page)
      await showAs(page, 'map')
      await expect(map(page)).toBeVisible()
      await expect(line(page)).toBeInViewport()
      expect(await sideways(page), `${width} map`).toBeLessThanOrEqual(0)
    }
    // who may only read sees it too
    const victor = team.people[VICTOR]!.page
    await victor.setViewportSize({ width: 1440, height: 900 })
    await openShown(victor, team, shop.url(), map(victor))
    await expect(line(victor)).toHaveAttribute('data-map-first-count', '4')
    await expect(named(victor, 'Checkout service').locator('[data-map-mark]')).toHaveCount(1)
    await reloadShown(victor, team, line(victor))
  })
})

test.describe('"do not touch" in the designs', () => {
  test('at the top of the document of its piece, in the card of a component, on its page; it comes and goes; not with the switch off', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, TEAM)
    const shop = await shopWithCode(team, fakeGithub)
    const doc = (name: string) => `${shop.url()}/${name}`
    const text = (at: Page) => at.locator('.spec-editor .ProseMirror')
    const block = (at: Page) => at.locator('[data-marks-block]')
    // the line under the name says so before anything is pressed (PGE-5), and has all of it when it is
    const sign = (at: Page) => at.locator('[data-facts-line] [data-fact="marks"]')
    const openDocument = async (at: Page, name: string, marks = 1) => {
      await openShown(at, team, doc(name), text(at))
      await expect(sign(at)).toHaveCount(marks)
      if (marks > 0) await expect(sign(at)).toHaveText(m('sign_one'))
      await openFacts(at)
    }
    // the document of the checkout says where its price check is
    await seedDocuments(team, [{ document: shop.ids['checkout-service']!, markdown: '---\ninclusion: manual\n---\n\n# Checkout service\n\nBasket, prices and orders.\n\nIts code is in [the folder of the checkout](/services/checkout/) of the shop.\n\n```component\nname: PriceCheck\ntitle: Price check\ncode: services/checkout/src/prices/\n```\n\n```component\nname: Orders\n```\n' }], { links: true })
    const [repository] = (await clientOf(team).call('specs.repositories.list', { params: shop.at, query: {} })).items
    await fakeGithub.pushCommit(repository!.fullName, { 'services/checkout/src/prices/sum.ts': 'one\ntwo\nthree\n' }, 'The price check')
    await page.setViewportSize({ width: 1440, height: 900 })

    await test.step('what is in the code of the part is at the top, with its lines', async () => {
      await openDocument(page, 'checkout-service')
      await expect(block(page)).toHaveCount(1)
      await expect(block(page)).toContainText(NIGHT)
      await expect(block(page).locator('[data-mark-place="services/checkout/index.ts"]')).toContainText(en('specs.oddities.place.atLine', { path: 'services/checkout/index.ts', line: 1 }))
      await expect(text(page).locator('[data-marks-block]:not([data-facts] *)')).toHaveCount(0)
    })
    let price = 0
    await test.step('another person names one in the price check: it comes into the card of that component, in a page that is open', async () => {
      price = await shop.add({ title: CENTS, note: 'Accounting does the same.', code: [{ path: 'services/checkout/src/prices/sum.ts', lineFrom: 2, lineTo: 3 }] })
      const card = page.locator('[data-design-block]').filter({ has: page.getByText('Price check', { exact: true }) })
      await expect(card.locator('[data-marks-block]')).toContainText(CENTS)
      await expect(card.locator('[data-marks-block]')).toContainText(en('specs.oddities.place.atLines', { path: 'services/checkout/src/prices/sum.ts', from: 2, to: 3 }))
      await expect(block(page)).toHaveCount(2)
      // nothing of it is written into the text
      expect(await storedMarkdown(team, shop.ids['checkout-service']!)).not.toContain(CENTS)
      await expectNoSeriousViolations(page)
    })
    await test.step('writing in the document goes on around it', async () => {
      await text(page).locator(':scope > p').first().click()
      await page.keyboard.press('End')
      await page.keyboard.type(' And more.')
      await expect(text(page).locator(':scope > p').first()).toContainText('orders. And more.')
      await expect(block(page)).toHaveCount(2)
    })
    await test.step('the way to why, from the card', async () => {
      await page.locator(`[data-design-block] [data-mark="${price}"] [data-mark-why]`).click()
      await expect(page).toHaveURL(new RegExp(`/open-points/OP-${price}$`))
      await page.goBack()
      await openFacts(page)
      await expect(block(page)).toHaveCount(2)
    })
    await test.step('the page of the component has its own', async () => {
      await openShown(page, team, `${shop.url()}/components/PriceCheck`, page.locator('[data-component-page]'))
      await expect(block(page)).toContainText(CENTS)
      await expect(block(page)).not.toContainText(NIGHT)
      await expectNoSeriousViolations(page)
      await openShown(page, team, `${shop.url()}/components/Orders`, page.locator('[data-component-definition]'))
      await expect(block(page)).toHaveCount(0)
    })
    await test.step('dismissed: it is gone, also where the page is open; the other stays', async () => {
      await openDocument(page, 'checkout-service')
      await expect(block(page)).toHaveCount(2)
      const params = { ...shop.at, number: price }
      const { updatedAt } = (await clientOf(team).call('specs.openPoints.get', { params })).point
      await clientOf(team).call('specs.openPoints.decide', { params, body: { outcome: 'dismissed', reason: 'Nobody relies on it.', updatedAt } }, { idempotencyKey: randomUUID() })
      await expect(block(page)).toHaveCount(1)
      await expect(block(page)).toContainText(NIGHT)
    })
    await test.step('the documents of other pieces have none, and the one of the system what is in no box', async () => {
      await shop.add({ title: PORT, code: [{ path: 'scripts/shop.sh' }] })
      await openDocument(page, 'payment-gateway', 0)
      await expect(block(page)).toHaveCount(0)
      await openDocument(page, 'whole-system')
      await expect(block(page)).toContainText(PORT)
      await expect(block(page)).not.toContainText(NIGHT)
    })
    await test.step('who may only read has it too; with the switch off nobody', async () => {
      const victor = team.people[VICTOR]!.page
      await openDocument(victor, 'checkout-service')
      await expect(block(victor)).toContainText(NIGHT)
      await setNewScreens(team, false)
      await openShown(page, team, doc('checkout-service'), text(page))
      await expect(page.locator('[data-design-block]').first()).toBeVisible()
      await expect(block(page)).toHaveCount(0)
    })
  })
})
