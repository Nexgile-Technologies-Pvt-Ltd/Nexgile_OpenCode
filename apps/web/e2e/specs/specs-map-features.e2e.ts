/**
 * DGN-4 (#2259): the features on the map of a system, behind `specs.full_depth`, on the made-up shop of the plan's picture (`support/design-shop.ts`).
 *
 * - Each feature stands on the parts that its lines of code and its design name, without a press. A press on one leaves only its parts strong, with the way
 *   of a request; a press on a part shows what stands behind it, each kind one press away. The list and the text say the same, and so does the picture
 *   that is saved.
 * - A person says where a feature lives: carried with the mouse, or ticked in a list. It can be taken back, two people are told of each other, and who may
 *   only read has none of it.
 * - With the keys alone; what a mark says to somebody who hears it; axe, light and dark; on a phone.
 * - 500 features on 40 parts, and 90 on one.
 * - Somebody with a role on a part of the project sees where their features live, among grey boxes without a word.
 * - Nothing there yet, an answer that fails, and the switch off.
 */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { savedAt } from '../support/downloads.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { steady } from '../support/waits.ts'
import { EDDIE, TEAM, VICTOR } from './support/connections-shop.ts'
import { box, expectSound, faults, legend, list, map, named, query, sheet, showAs, shows, view } from './support/design-map.ts'
import { designs, designShop, type DesignShop } from './support/design-shop.ts'
import { openFacts } from './support/facts.ts'
import { putFeatures, type FeatureRow } from './support/feature-rows.ts'
import { openStill } from './support/measure.ts'
import { p95, seedDocuments } from './support/spec-editor.ts'
import { addProjectMember, clientOf, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const m = (key: string, values?: Record<string, string | number>) => en(`specs.designMap.${key}`, values)
const turn = (team: SpecsTeam, isOn = true) => setFlag('specs.full_depth', '--enabled', 'true', ...(isOn ? ['--allow-org', team.orgSlug] : ['--deny-org', team.orgSlug]))

/** The marks on the picture, box after box: `Checkout service: Place an order *, Pay`; `*` has something open. */
const marks = (page: Page) =>
  map(page).evaluate((element) => {
    const name = (id: string) => [...element.querySelectorAll(`[data-map-box="${CSS.escape(id)}"] .map-name`)].map((l) => l.textContent).join(' ')
    const on = new Map<string, string[]>()
    for (const one of element.querySelectorAll<SVGGElement>('[data-map-feature-of]')) {
      const id = one.dataset.mapFeatureOf!
      on.set(id, [...(on.get(id) ?? []), `${one.querySelector('.map-feature-words')!.textContent}${one.dataset.open === undefined ? '' : ' *'}`])
    }
    return Object.fromEntries([...on].map(([id, words]) => [name(id), words]))
  })
const mark = (page: Page, title: string, on: string) => map(page).locator(`[data-map-feature][aria-label^=${JSON.stringify(`${title}, on ${on}: `)}]`)
const card = (page: Page) => page.locator('[data-map-card]')
const tray = (page: Page) => page.locator('[data-map-tray]')
const inTray = (page: Page, title: string) => tray(page).locator('[data-map-tray-feature]').filter({ hasText: title })
const moved = (page: Page) => page.locator('[data-map-moved]')
const undo = (page: Page) => page.locator('[data-map-undo]')
const dialog = (page: Page) => page.locator('[data-settings-dialog="place-feature"]')
const tick = (page: Page, name: string) => dialog(page).getByRole('checkbox', { name: new RegExp(`^${name}`) })
/** The names of the boxes that stay strong, or of those that step back. */
const strong = (page: Page, is = true) => map(page).locator(`[data-map-box][data-strong="${is}"]`).evaluateAll((all) => all.map((one) => [...one.querySelectorAll('.map-name')].map((l) => l.textContent).join(' ')).sort())
const middle = async (page: Page, what: ReturnType<Page['locator']>) => {
  const r = (await what.first().boundingBox())!
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}
/** Takes hold of something and lets go of it over a box. */
async function carry(page: Page, what: ReturnType<Page['locator']>, to: string, { drop = true } = {}): Promise<void> {
  const from = await middle(page, what)
  const outline = (await named(page, to).locator('[data-map-outline]').first().boundingBox())!
  const at = { x: outline.x + outline.width / 2, y: outline.y + 12 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 12, from.y - 8, { steps: 3 })
  await page.mouse.move(at.x, at.y, { steps: 8 })
  await expect(page.locator('[data-map-carried]')).toBeVisible()
  await expect(named(page, to)).toHaveAttribute('data-map-drop', '')
  if (drop) await page.mouse.up()
}

const MIA = 'member@acme.test'
const WEB = 'apps/web/src/pages/index.ts'
const CHECKOUT = 'services/checkout/index.ts'
const PAYMENTS = 'services/payments/index.ts'
const FEATURES: readonly FeatureRow[] = [
  { title: 'Orders', sentence: 'From the basket to the parcel.' },
  { title: 'Place an order', letters: 'ORD', sentence: 'Address, way of delivery, and the last look.', under: 'Orders', requirements: 2, criteria: 4, flags: 1, code: [WEB, CHECKOUT] },
  { title: 'Cancel an order', letters: 'CAN', sentence: 'Until it has left the warehouse.', under: 'Orders', requirements: 1, criteria: 2, code: [CHECKOUT] },
  { title: 'Pay by card', letters: 'PAY', sentence: 'Asks for the money.', requirements: 1, criteria: 2, code: [PAYMENTS] },
  { title: 'Browse and filter', letters: 'BRO', sentence: 'See what there is.', requirements: 1, criteria: 2, code: [WEB] },
  { title: 'Gift cards', letters: 'GIF', sentence: 'Nobody made it yet.', requirements: 1, criteria: 2 },
]
/** The shop with its features, and the design of one of them, that says how a request goes. */
async function featureShop(team: SpecsTeam, fakeGithub: Parameters<typeof designShop>[1], key: string): Promise<DesignShop & { features: Record<string, string> }> {
  await turn(team)
  const shop = await designShop(team, fakeGithub, key)
  const features = await putFeatures(team, shop.project, FEATURES, shop.repository)
  const { id } = await clientOf(team).call('specs.projectDocs.create', { params: shop.at, body: { kind: 'system_design', name: 'placing-an-order', title: 'How an order is placed', scope: 'feature', featureId: features['place-an-order']! } })
  await seedDocuments(team, [{ document: id, markdown: '---\ninclusion: manual\n---\n\n# How an order is placed\n\n1. Web shop sends the basket to Checkout service.\n2. Checkout service asks Payment gateway for the money.\n3. The customer reads the number of the order.\n' }], { links: true })
  return { ...shop, features }
}

/** Where no mark stands: a press there is one on the part. */
const IN_THE_CORNER = { position: { x: 8, y: 14 } }

// a press that comes to nothing is said at once, not after five minutes
test.use({ actionTimeout: 20_000 })

test.describe('the features on the map', () => {
  test('stand on their parts; a mark, a part and what stands behind them; the list, the text and the picture say the same', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, TEAM)
    const shop = await featureShop(team, fakeGithub, 'FEA')
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, shop.url(), map(page))

    await test.step('without a press, as in the target', async () => {
      await expect(shows(page, 'features')).toHaveAttribute('aria-pressed', 'true')
      expect(await marks(page)).toEqual({ 'Web shop': ['Place an order *', 'Browse and filter'], 'Checkout service': ['Place an order *', 'Cancel an order'], 'Payment gateway': ['Pay by card'] })
      await expect(tray(page)).toHaveAttribute('data-map-tray', '1')
      await expect(inTray(page, 'Gift cards')).toBeVisible()
      await expect(page.locator('[data-map-made]')).toContainText(m('features.placed', { count: 5, all: 6 }))
      expect(Object.keys(await legend(page))).toEqual([m('legend.open'), m('legend.quiet'), m('legend.difference')])
      expect(query(page, 'show')).toBeNull()
      await expectSound(page)
    })

    await test.step('a press on a mark: its parts and their arrow stay strong, with the way of a request', async () => {
      await mark(page, 'Place an order', 'Checkout service').click()
      await expect(card(page)).toHaveAttribute('data-map-card', 'feature')
      await expect(card(page).locator('h2')).toContainText('Place an order')
      await expect(card(page).locator('[data-map-way-steps="3"] li')).toHaveCount(3)
      // the gateway takes part in the way, and nothing of the feature's code is there
      await expect.poll(() => strong(page)).toEqual(['Checkout service', 'Payment gateway', 'Web shop'])
      await expect.poll(() => strong(page, false)).toEqual(['Baskets and orders', 'CardProvider', 'Customer'])
      await expect(map(page).locator('[data-map-step]')).toHaveCount(3)
      await expect(map(page).locator('[data-map-arrow][data-strong="true"]')).toHaveCount(2)
      await expect(card(page).locator('[data-map-lives]')).toHaveText(new RegExp(`^${m('features.livesOn')} `))
      await expect(card(page).locator('[data-map-lives-on]')).toHaveCount(2)
      expect(query(page, 'feature')).toBe(shop.features['place-an-order']!)
      expect(await faults(page)).toEqual([])
      // the same in the link, for somebody else too
      await reloadShown(page, team, card(page))
      await expect.poll(() => strong(page)).toEqual(['Checkout service', 'Payment gateway', 'Web shop'])
    })

    await test.step('its flags, its work, its tests, its design and its lines, each with one press', async () => {
      const tabs = { flags: '[data-about-flag]', work: '[data-box-nothing]', tests: '[data-box-nothing]', design: '[data-about-design]', code: `[data-about-file="${CHECKOUT}"]` } as const
      for (const [tab, has] of Object.entries(tabs)) {
        await card(page).locator(`[data-map-way="${tab}"]`).click()
        await expect(page.locator('[data-side-sheet]').locator(has).first(), tab).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.locator('[data-side-sheet]')).toHaveCount(0)
        await expect(card(page).locator(`[data-map-way="${tab}"]`)).toBeFocused()
      }
      await card(page).locator('[data-map-card-page]').click()
      await expect(page).toHaveURL(/\/features\/place-an-order/)
      await page.goBack()
      await expect(card(page)).toBeVisible()
      await card(page).locator('[data-map-card-close]').click()
      await expect(card(page)).toHaveCount(0)
      await expect.poll(() => strong(page, false)).toEqual([])
      expect(query(page, 'feature')).toBeNull()
    })

    await test.step('a press on a part: what is behind it, with the same numbers as the pages', async () => {
      await named(page, 'Web shop').click(IN_THE_CORNER)
      await expect(card(page)).toHaveAttribute('data-map-card', 'part')
      await expect(card(page).locator('h2')).toContainText('Web shop')
      await expect(card(page).locator('[data-map-way="features"]')).toHaveText(m('features.count_other', { count: 2 }))
      await expect(card(page).locator('[data-map-way="flags"]')).toHaveText(m('box.withCount', { name: m('box.flags'), number: 1 }))
      await card(page).locator('[data-map-way="features"]').click()
      await expect(sheet(page)).toHaveAttribute('data-box-tab', 'features')
      await expect(sheet(page).locator('[data-about-feature]')).toHaveCount(2)
      // from the list of the part to the feature on the map
      await sheet(page).locator('[data-about-feature]').filter({ hasText: 'Browse and filter' }).click()
      await expect(card(page).locator('h2')).toContainText('Browse and filter')
      await expect.poll(() => strong(page)).toEqual(['Web shop'])
      await expect(mark(page, 'Pay by card', 'Payment gateway')).toHaveCSS('opacity', '0.5')
      await expect(mark(page, 'Place an order', 'Web shop')).toHaveCSS('opacity', '1')
      await page.keyboard.press('Escape')
      await expect(page.locator('[data-side-sheet]')).toHaveCount(0)
      await card(page).locator('[data-map-card-close]').click()
      // a part with pieces opens in place, and its card is there too
      await box(page, shop.ids['checkout-service']!).click()
      await expect(map(page).locator('[data-map-box][data-inside]')).toHaveCount(4)
      await expect(card(page).locator('h2')).toContainText('Checkout service')
      await card(page).locator('[data-map-way="text"]').click()
      await expect(sheet(page).locator('[data-box-text]')).toContainText('Basket, prices and orders.')
      await page.keyboard.press('Escape')
      expect(await faults(page)).toEqual([])
      await page.locator('[data-map-back]').click()
      await expect(map(page).locator('[data-inside]')).toHaveCount(0)
    })

    await test.step('the list and the text', async () => {
      await view(page, 'list').click()
      const chips = (name: string) => list(page).locator('li').filter({ has: page.locator('.map-row-name', { hasText: new RegExp(`^${name}$`) }) }).locator('[data-map-row-features] [data-map-feature]')
      await expect(chips('Web shop')).toHaveText([/^Place an order/, 'Browse and filter'])
      await expect(chips('Payment gateway')).toHaveText(['Pay by card'])
      await chips('Payment gateway').click()
      await expect(card(page).locator('h2')).toContainText('Pay by card')
      await expect(list(page).locator('li[data-strong="true"] > .map-row .map-row-name')).toHaveText(['Payment gateway'])
      await card(page).locator('[data-map-card-close]').click()
      await view(page, 'text').click()
      const text = page.locator('[data-map-features-text]')
      await expect(text.locator('[data-text-part] > dt')).toHaveText(['Checkout service', 'Payment gateway', 'Web shop', m('features.nowhere')])
      await expect(text.locator('[data-text-part]').first().locator('li')).toHaveText([/Place an order .*1 flag/, /Cancel an order/])
      await view(page, 'map').click()
    })

    await test.step('the state, as it was before; and the picture with the features', async () => {
      await shows(page, 'state').click()
      await expect(map(page).locator('[data-map-feature]')).toHaveCount(0)
      expect(query(page, 'show')).toBe('state')
      await expect(named(page, 'Checkout service')).toHaveAttribute('data-state', 'differs')
      await shows(page, 'features').click()
      await expect(map(page).locator('[data-map-feature]')).toHaveCount(5)
      await page.locator('[data-map-take-button]').click()
      const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-map-take="picture"]').click()])
      const picture = readFileSync(await savedAt(file))
      expect(picture.subarray(1, 4).toString()).toBe('PNG')
      // on paper there are the same marks
      await expect(page.locator('.map-paper .map-feature')).toHaveCount(5)
    })

    await test.step('somebody else reads the same map', async () => {
      const victor = team.people[VICTOR]!.page
      await victor.setViewportSize({ width: 1440, height: 900 })
      await openShown(victor, team, shop.url(), map(victor))
      expect(await marks(victor)).toEqual(await marks(page))
      await mark(victor, 'Cancel an order', 'Checkout service').click()
      await expect(card(victor)).toBeVisible()
      await expect(victor.locator('[data-map-place]')).toHaveCount(0)
      // a drag moves nothing for somebody who may not say it
      await expect(tray(victor)).not.toContainText(m('features.trayHint'))
    })
  })

  test('from the map to a design and back to its parts; the place of a design that nobody wrote; the overview beside the map', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, TEAM)
    const shop = await featureShop(team, fakeGithub, 'WAY')
    await clientOf(team).call('specs.projectDocs.create', { params: shop.at, body: { kind: 'system_design', name: 'whole-shop', title: 'The whole shop', scope: 'overview' } })
    await page.setViewportSize({ width: 1440, height: 900 })
    const tree = page.locator('[data-map-tree]')
    const overview = tree.locator('[data-map-tree-document]').filter({ hasText: 'The whole shop' })

    await openShown(page, team, shop.url(), map(page))
    // the map itself, then every page about all of it: the shop's own, and the one made above
    await expect(tree.locator('ul').first().locator('a')).toHaveText([m('whole'), 'Whole system', 'The whole shop'])
    await overview.click()
    await expect(page).toHaveURL(/\/design\/whole-shop$/)
    await page.goBack()

    // nobody wrote its design: the place of it is one press away
    await inTray(page, 'Gift cards').click()
    await card(page).locator('[data-map-way="design"]').click()
    await page.locator('[data-side-sheet] [data-about-design-place="gift-cards"]').click()
    await expect(page).toHaveURL(/\/design\/gift-cards$/)
    await expect(page.locator('[data-design-place]')).toBeVisible()
    await page.goBack()

    // a design that is written, and from its page to the parts of its feature
    await openShown(page, team, shop.url(), map(page))
    await mark(page, 'Place an order', 'Checkout service').click()
    await card(page).locator('[data-map-way="design"]').click()
    await page.locator('[data-side-sheet] [data-about-design]').click()
    await expect(page).toHaveURL(/\/design\/placing-an-order/)
    await openFacts(page)
    await page.locator('[data-feature-design-on-map]').click()
    await expect(card(page).locator('h2')).toContainText('Place an order')
    await expect.poll(() => strong(page)).toEqual(['Checkout service', 'Payment gateway', 'Web shop'])

    await turn(team, false)
    await openShown(page, team, shop.url(), map(page))
    await expect(tree.locator('[data-map-tree-whole]')).toBeVisible()
    await expect(overview).toHaveCount(0)
    await turn(team)
  })

  test('a person says where a feature lives: carried, ticked, taken back; two people at once; a word that stays', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, TEAM)
    const shop = await featureShop(team, fakeGithub, 'PLA')
    await addProjectMember(team, shop.project.id, EDDIE, 'editor')
    const gift = shop.features['gift-cards']!
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, shop.url(), map(page))

    await test.step('from the tray to a part, and taken back', async () => {
      await carry(page, inTray(page, 'Gift cards'), 'Payment gateway')
      await expect(moved(page)).toContainText(m('features.moved', { title: 'Gift cards', part: 'Payment gateway' }))
      await expect(mark(page, 'Gift cards', 'Payment gateway')).toBeVisible()
      await expect(tray(page)).toHaveCount(0)
      await expect(card(page)).toHaveCount(0)
      await undo(page).click()
      await expect(moved(page)).toContainText(m('features.undone', { title: 'Gift cards' }))
      await expect(inTray(page, 'Gift cards')).toBeVisible()
      await expect(mark(page, 'Gift cards', 'Payment gateway')).toHaveCount(0)
    })
    await test.step('from part to part; Escape and a place beside the boxes leave it where it is', async () => {
      await carry(page, mark(page, 'Cancel an order', 'Checkout service'), 'Web shop', { drop: false })
      await page.keyboard.press('Escape')
      await expect(page.locator('[data-map-carried]')).toHaveCount(0)
      await page.mouse.up()
      await expect(card(page)).toHaveCount(0)
      await expect(mark(page, 'Cancel an order', 'Checkout service')).toBeVisible()
      await carry(page, mark(page, 'Cancel an order', 'Checkout service'), 'Web shop')
      await expect(mark(page, 'Cancel an order', 'Web shop')).toBeVisible()
      await expect(mark(page, 'Cancel an order', 'Checkout service')).toHaveCount(0)
      await undo(page).click()
      await expect(mark(page, 'Cancel an order', 'Checkout service')).toBeVisible()
      await expect(mark(page, 'Cancel an order', 'Web shop')).toHaveCount(0)
    })
    await test.step('in a list: several parts, what the code says can be taken away, and it says who said it', async () => {
      await inTray(page, 'Gift cards').click()
      await expect(card(page).locator('[data-map-lives="none"]')).toHaveText(m('features.nowhere'))
      await card(page).locator('[data-map-place]').click()
      await expect(dialog(page)).toBeVisible()
      await dialog(page).locator('[data-place-save]').click()
      await expect(dialog(page).locator('[data-place-said="nothing"]')).toBeVisible()
      await dialog(page).locator('[data-place-find]').fill('basket')
      await expect(dialog(page).locator('[data-place-box]')).toContainText(['Baskets and orders', 'Checkout service', 'Basket merge'])
      await tick(page, 'Baskets and orders').check()
      await dialog(page).locator('[data-place-find]').fill('')
      await tick(page, 'Payment gateway').check()
      await dialog(page).locator('[data-place-save]').click()
      await expect(dialog(page)).toHaveCount(0)
      await expect(card(page).locator('[data-map-lives-on]')).toHaveCount(2)
      await expect(card(page).locator('[data-map-lives]')).toContainText('Olivia Owner')
      await expect.poll(() => strong(page)).toEqual(['Baskets and orders', 'Payment gateway'])
    })
    await test.step('it is there for everybody, after a reload, and after the map was written again', async () => {
      const eddie = team.people[EDDIE]!.page
      await eddie.setViewportSize({ width: 1440, height: 900 })
      await openShown(eddie, team, shop.url(`?feature=${gift}`), card(eddie))
      await expect.poll(() => strong(eddie)).toEqual(['Baskets and orders', 'Payment gateway'])
      // the two say something at once: the second is told, and sees what is there now
      await card(eddie).locator('[data-map-place]').click()
      await tick(eddie, 'Payment gateway').uncheck()
      // Eddie's page hears of it by itself too: here it does only after the press, else there is nothing to be told
      let pressed = () => {}
      const press = new Promise<void>((resolve) => { pressed = resolve })
      await eddie.route('**/design-map/features', async (route) => {
        await press
        await route.continue()
      })
      await card(page).locator('[data-map-place]').click()
      await tick(page, 'Web shop').check()
      await dialog(page).locator('[data-place-save]').click()
      await expect(dialog(page)).toHaveCount(0)
      team.people[EDDIE]!.consoleGuard.allow(/status of 409/)
      await dialog(eddie).locator('[data-place-save]').click()
      pressed()
      await expect(dialog(eddie).locator('[data-place-said="stale"]')).toBeVisible()
      await expect(tick(eddie, 'Web shop')).toBeChecked()
      await expect(tick(eddie, 'Payment gateway')).not.toBeChecked()
      await dialog(eddie).locator('[data-place-save]').click()
      await expect(dialog(eddie)).toHaveCount(0)
      await reloadShown(page, team, card(page))
      await expect.poll(() => strong(page)).toEqual(['Baskets and orders', 'Web shop'])
    })
    await test.step('who may only read cannot say it by the route either', async () => {
      const answer = await team.people[VICTOR]!.page.request.fetch(`/api/v1/orgs/${team.orgId}/documents/${gift}/map-places`, { method: 'PUT', data: { add: ['name:x'], remove: [], version: 0 } })
      expect(answer.status()).toBe(403)
    })
  })

  test('with the keys alone, and in words; light and dark; on a phone', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, [])
    const shop = await featureShop(team, fakeGithub, 'KEY')
    await page.setViewportSize({ width: 1280, height: 800 })
    await openShown(page, team, shop.url(), map(page))

    await test.step('to a mark, into its card, and back', async () => {
      const place = mark(page, 'Place an order', 'Web shop')
      await expect(place).toHaveAttribute('aria-label', m('features.mark', { title: 'Place an order', part: 'Web shop', state: '1 flag, built' }))
      await named(page, 'Web shop').focus()
      await expect(named(page, 'Web shop')).toHaveAttribute('aria-label', /2 features, 1 open/)
      await page.keyboard.press('Tab')
      await expect(place).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(place).toHaveAttribute('aria-pressed', 'true')
      await expect(card(page).locator('h2')).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(card(page).locator('[data-map-way="flags"]')).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(card(page)).toHaveCount(0)
      await expect(place).toBeFocused()
    })
    await test.step('say where it lives', async () => {
      await inTray(page, 'Gift cards').focus()
      await page.keyboard.press('Enter')
      await expect(card(page).locator('h2')).toBeFocused()
      await card(page).locator('[data-map-place]').focus()
      await page.keyboard.press('Enter')
      await expect(dialog(page)).toBeVisible()
      await tick(page, 'Checkout service').focus()
      await page.keyboard.press('Space')
      await page.keyboard.press('Enter')
      await expect(dialog(page)).toHaveCount(0)
      await expect(card(page).locator('[data-map-lives="1"]')).toBeVisible()
      await expect(card(page).locator('[data-map-place]')).toBeFocused()
    })
    for (const colorScheme of ['light', 'dark'] as const) {
      await test.step(`no fault of axe, ${colorScheme}`, async () => {
        await page.emulateMedia({ colorScheme })
        await expectNoSeriousViolations(page)
        await card(page).locator('[data-map-place]').click()
        await expect(dialog(page)).toBeVisible()
        await expectNoSeriousViolations(page)
        await page.keyboard.press('Escape')
        await showAs(page, 'list')
        await expectNoSeriousViolations(page)
        await showAs(page, 'text')
        await expect(page.locator('[data-map-features-text]')).toBeVisible()
        await expectNoSeriousViolations(page)
        await showAs(page, 'map')
      })
    }
    for (const [width, height] of [[390, 844], [320, 640]] as const) {
      await test.step(`${width} px: the list first, nothing sideways`, async () => {
        await page.setViewportSize({ width, height })
        await openShown(page, team, shop.url(), list(page))
        await expect(list(page).locator('[data-map-feature]').first()).toBeVisible()
        await list(page).locator('[data-map-feature]').filter({ hasText: 'Place an order' }).first().click()
        await expect(card(page)).toBeInViewport()
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
        await expectNoSeriousViolations(page)
        await card(page).locator('[data-map-way="code"]').click()
        await expect(page.locator(`[data-about-file="${CHECKOUT}"]`)).toBeVisible()
        await page.keyboard.press('Escape')
        await showAs(page, 'map')
        await expect(map(page).locator('[data-map-feature]').first()).toBeVisible()
        expect(await faults(page)).toEqual([])
      })
    }
  })

  test('500 features on 40 parts, and 90 on one: what is there within a second, what is folded, and moving it', async ({ page, browser, browserName, specsTeam, fakeGithub }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, [])
    await turn(team)
    const block = (i: number) => ['```component', `name: Part${i + 1}`, `title: Part number ${i + 1}`, `kind: ${['service', 'application', 'store', 'job'][i % 4]}`, `responsibility: Does the work of step ${i + 1}`, ...(i > 0 ? [`depends_on: [Part${Math.floor((i + 1) / 2)}]`] : []), '```', '', `[Its code](/src/part-${i + 1}/)`].join('\n')
    const shop = await designs(team, [{ title: 'Whole system', name: 'whole-system', scope: 'overview', text: 'Many parts.' }, ...Array.from({ length: 40 }, (_, i) => ({ title: `Part number ${i + 1}`, name: `part-${i + 1}`, scope: 'service' as const, text: block(i) }))], { key: 'BIG', name: 'A large system' })
    const [repository] = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories
    await clientOf(team).call('specs.repositories.connect', { params: shop.at, body: { gitRepositoryId: repository!.id } })
    await putFeatures(team, shop.project, Array.from({ length: 500 }, (_, i) => ({ title: `Feature number ${i + 1}`, letters: `F${i + 1}`, requirements: 1, criteria: 1, ...(i % 9 === 0 ? { flags: 1 } : {}), code: [`src/part-${i < 90 ? 1 : (i % 40) + 1}/index.ts`, `src/part-${((i * 7) % 40) + 1}/more.ts`] })), repository!)
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, shop.url(), map(page).locator('[data-map-feature]').first())

    await test.step('it is there within a second, from another page of the project', async () => {
      const took: number[] = []
      for (let i = 0; i < 20; i++) {
        await openStill(page, `${specsPaths.project(team.orgSlug, 'BIG')}/tools`, { inApp: true })
        took.push(await page.evaluate(async (to) => {
          const from = performance.now()
          window.history.pushState(null, '', to)
          window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
          while (!document.querySelector('[data-design-map] [data-map-feature]')) await new Promise(requestAnimationFrame)
          return performance.now() - from
        }, shop.url()))
      }
      // with everything that the browser loads for the first page of a visit
      const fresh: number[] = []
      for (let i = 0; i < 10; i++) {
        await page.goto('about:blank')
        await page.goto(shop.url(), { waitUntil: 'commit' })
        await map(page).locator('[data-map-feature]').first().waitFor()
        fresh.push(await page.evaluate(() => performance.now()))
      }
      const middleOf = (times: number[]) => Math.round(times.toSorted((a, b) => a - b)[times.length >> 1]!)
      console.log(`[dgn-4] ${browserName}: 500 features on 40 parts from another page: p50 ${middleOf(took)} ms, p95 ${Math.round(p95(took))} ms; as the first page of a visit: p50 ${middleOf(fresh)} ms, p95 ${Math.round(p95(fresh))} ms`)
      if (browserName === 'chromium') expect(p95(took)).toBeLessThan(1_000)
    })
    await test.step('it can be read: at most twelve boxes, nothing lies on anything', async () => {
      expect(await map(page).locator('[data-map-box]').count()).toBeLessThanOrEqual(12)
      expect(await faults(page)).toEqual([])
    })
    await test.step('of ninety a few are shown, and the rest is one press away', async () => {
      await openShown(page, team, shop.url('?more=group:service,group:application,group:store,group:job'), map(page).locator('[data-map-feature]').first())
      await expect(map(page).locator('[data-map-box][data-kind], [data-map-box]')).toHaveCount(40 + (await map(page).locator('[data-map-box^="group:"]').count()))
      expect(await faults(page)).toEqual([])
      const more = map(page).locator(`[data-map-feature="more"][data-map-feature-of="${shop.ids['part-1']!}"]`)
      await more.focus()
      await page.keyboard.press('Enter')
      await expect(sheet(page)).toHaveAttribute('data-box-tab', 'features')
      expect(Number(await sheet(page).locator('[data-about-list="features"]').getAttribute('data-about-count'))).toBeGreaterThanOrEqual(90)
      await page.keyboard.press('Escape')
      await expect(more).toBeFocused()
    })
    await test.step('it moves without a stop', async () => {
      const r = (await map(page).boundingBox())!
      const slow = page.evaluate(() => new Promise<number>((done) => {
        let [last, most] = [performance.now(), 0]
        const until = last + 1500
        const step = (now: number) => {
          most = Math.max(most, now - last)
          last = now
          if (now < until) requestAnimationFrame(step)
          else done(most)
        }
        requestAnimationFrame(step)
      }))
      await page.mouse.move(r.x + 30, r.y + r.height - 30)
      await page.mouse.down()
      for (let i = 0; i < 40; i++) await page.mouse.move(r.x + 30 + i * 8, r.y + r.height - 30 - i * 4)
      await page.mouse.up()
      const most = await slow
      console.log(`[dgn-4] the longest frame while the map is moved: ${Math.round(most)} ms`)
      expect(most).toBeLessThan(process.env.CI ? 500 : 200)
    })
  })

  test('nothing there yet, an answer that fails, and the switch off', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [])
    await turn(team)
    const shop = await designShop(team, fakeGithub, 'NON')
    await page.setViewportSize({ width: 1440, height: 900 })
    await test.step('a project without a feature shows the state, and says nothing of features', async () => {
      await openShown(page, team, shop.url(), map(page))
      await expect(named(page, 'Checkout service')).toHaveAttribute('data-state', 'differs')
      await expect(shows(page, 'state')).toHaveAttribute('aria-pressed', 'true')
      await expect(tray(page)).toHaveCount(0)
    })
    const features = await putFeatures(team, shop.project, FEATURES, shop.repository)
    await test.step('an answer that fails: the parts are there, and it can be asked for again', async () => {
      team.owner.consoleGuard.allow(/status of 503/)
      await page.route('**/design-map/features', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'x', requestId: 'x' } }) }))
      await openShown(page, team, shop.url(), page.locator('[data-map-features-failed]'))
      await expect(named(page, 'Checkout service')).toBeVisible()
      await page.unroute('**/design-map/features')
      await page.locator('[data-map-features-again]').click()
      await expect(mark(page, 'Pay by card', 'Payment gateway')).toBeVisible()
      await expect(page.locator('[data-map-features-failed]')).toHaveCount(0)
    })
    await test.step('features that take long: the map is there before them, and says that they are on their way', async () => {
      let answer = (): void => {}
      const held = new Promise<void>((done) => { answer = done })
      await page.route('**/design-map/features', async (route) => {
        await held
        await route.continue()
      })
      await openShown(page, team, shop.url(), named(page, 'Checkout service'))
      await expect(page.locator('[data-map-reading]')).toBeVisible()
      await expect(shows(page, 'features')).toHaveAttribute('aria-pressed', 'true')
      await expect(map(page).locator('[data-map-feature]')).toHaveCount(0)
      answer()
      await expect(mark(page, 'Pay by card', 'Payment gateway')).toBeVisible()
      await expect(page.locator('[data-map-reading]')).toHaveCount(0)
      await page.unroute('**/design-map/features')
    })
    await test.step('the text: the documents do not stand there before "What lives where", which would push them down; and they do not wait for ever', async () => {
      const title = page.locator('#design-documents-title')
      // where the title of the documents stood in each picture of the page
      await page.addInitScript(() => {
        const seen = ((window as unknown as { __tops: number[] }).__tops = [] as number[])
        const look = () => {
          const at = document.querySelector('#design-documents-title')?.getBoundingClientRect()
          if (at && at.height > 0) seen.push(Math.round(at.top))
          requestAnimationFrame(look)
        }
        requestAnimationFrame(look)
      })
      const moved = () => page.evaluate(() => { const all = (window as unknown as { __tops: number[] }).__tops; return Math.max(...all) - Math.min(...all) })
      await page.route('**/design-map/features', async (route) => {
        await new Promise((done) => setTimeout(done, 300))
        await route.continue()
      })
      await page.goto(shop.url('?view=text'))
      await expect(title).toBeVisible()
      await expect(page.locator('[data-map-features-text]')).toBeVisible()
      await steady(async () => Math.round((await title.boundingBox())!.y), 600)
      expect(await moved()).toBeLessThan(40)
      await page.unroute('**/design-map/features')

      let answer = (): void => {}
      const held = new Promise<void>((done) => { answer = done })
      await page.route('**/design-map/features', async (route) => {
        await held
        await route.continue()
      })
      await page.goto(shop.url('?view=text'))
      await expect(title).toBeVisible()
      await expect(page.locator('[data-map-features-text]')).toHaveCount(0)
      answer()
      await expect(page.locator('[data-map-features-text]')).toBeVisible()
      await page.unroute('**/design-map/features')
    })
    await test.step('an address with a feature that is not there, and one that says nothing', async () => {
      await openShown(page, team, shop.url('?feature=0198f000-0000-7000-8000-000000000001&on=name:nobody'), map(page))
      await expect(card(page)).toHaveCount(0)
      await expect.poll(() => strong(page, false)).toEqual([])
    })
    await test.step('with the switch off the map is as every customer has it', async () => {
      await turn(team, false)
      let asked = 0
      page.on('request', (request) => { if (request.url().includes('/design-map/features')) asked++ })
      await openShown(page, team, shop.url(`?feature=${features['pay-by-card']!}`), map(page))
      await steady(() => map(page).locator('[data-map-box]').count(), 500)
      await expect(shows(page, 'features')).toHaveCount(0)
      await expect(map(page).locator('[data-map-feature]')).toHaveCount(0)
      await named(page, 'Web shop').click(IN_THE_CORNER)
      await expect(sheet(page)).toHaveAttribute('data-box-tab', 'text')
      await expect(page.locator('[data-box-show]')).toHaveText([m('box.text'), m('box.code'), m('box.work'), m('box.arrows')])
      expect(asked).toBe(0)
      await turn(team)
    })
  })

  test('with a role on a part of the project: where their features live, among boxes without a word', async ({ browser, specsTeam, fakeGithub }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [...TEAM, { email: MIA, orgRole: 'editor' }])
    const shop = await featureShop(team, fakeGithub, 'PRT')
    // only whoever has a role in it sees the project
    await clientOf(team).call('specs.projects.update', { params: shop.at, body: { visibility: 'private' } })
    await clientOf(team).call('specs.areas.put', { params: { ...shop.at, userId: userIdOf(team, MIA) }, body: { role: 'editor', documentIds: [shop.features['cancel-an-order']!] } })
    const { page: mia, consoleGuard } = team.people[MIA]!
    consoleGuard.allow(/status of 40[34]/)
    await mia.setViewportSize({ width: 1440, height: 900 })
    const theirMap = mia.locator('[data-part-map="1"]')
    const said: string[] = []
    mia.on('response', (response) => { if (response.url().includes('/design-map')) void response.text().then((text) => said.push(text), () => {}) })
    const secrets = /Web shop|Payment gateway|Place an order|Pay by card|Gift cards|services\/|placing-an-order/

    await test.step('one part has a name, with their feature on it; the others are grey and say nothing', async () => {
      await openShown(mia, team, shop.url(), theirMap)
      await expect(named(mia, 'Checkout service')).toBeVisible()
      expect(await marks(mia)).toEqual({ 'Checkout service': ['Cancel an order'] })
      const grey = map(mia).locator('[data-map-box][data-state="hidden"], .map-box[data-state="hidden"]')
      expect(await grey.count()).toBeGreaterThan(2)
      expect(await grey.evaluateAll((all) => all.map((one) => [one.getAttribute('role'), one.getAttribute('tabindex'), one.textContent!.trim(), one.getAttribute('aria-label')].join('|')).filter((one, at, list) => list.indexOf(one) === at))).toEqual([`img|||${m('part.notYours')}`])
      await expect(mia.locator('main')).not.toContainText(secrets)
      await expect(theirMap).toContainText(m('part.says_one', { count: 1 }))
      await expectNoSeriousViolations(mia, { include: 'main' })
      await mia.emulateMedia({ colorScheme: 'dark' })
      await expectNoSeriousViolations(mia, { include: 'main' })
      await mia.emulateMedia({ colorScheme: 'light' })
    })
    await test.step('a press on the feature and on the part; no design, no code, nothing to place', async () => {
      await mark(mia, 'Cancel an order', 'Checkout service').click()
      await expect(card(mia)).toHaveAttribute('data-map-card', 'feature')
      await expect(card(mia)).toContainText('Cancel an order')
      await expect(mia.locator('[data-map-place]')).toHaveCount(0)
      await named(mia, 'Checkout service').click(IN_THE_CORNER)
      await expect(card(mia)).toHaveAttribute('data-map-card', 'part')
      await expect(card(mia)).toContainText('Checkout service')
      await expect(mia.locator('main')).not.toContainText(secrets)
    })
    await test.step('the list holds their part only', async () => {
      await mia.locator('[data-map-view="list"]').click()
      await expect(mia.locator('[data-part-map-others]')).toBeVisible()
      await expect(mia.locator('main')).toContainText('Cancel an order')
      await expect(mia.locator('main')).not.toContainText(secrets)
      await expectNoSeriousViolations(mia, { include: 'main' })
    })
    await test.step('an address with something that is not theirs opens nothing, and no answer names it', async () => {
      await openShown(mia, team, shop.url(`?feature=${shop.features['pay-by-card']!}&sheet=lives:code:${shop.features['pay-by-card']!}`), theirMap)
      await expect(card(mia)).toHaveCount(0)
      await expect(mia.locator('main')).not.toContainText(secrets)
      const base = `/api/v1/orgs/${team.orgId}/spec-projects/${shop.project.id}/design-map`
      const asked = await Promise.all([`${base}/about?feature=${shop.features['pay-by-card']!}`, base].map((path) => mia.request.get(path)))
      expect(asked.map((answer) => answer.status())).toEqual([404, 404])
      said.push(...(await Promise.all(asked.map((answer) => answer.text()))))
      expect(said.length).toBeGreaterThan(2)
      expect(said.filter((text) => secrets.test(text))).toEqual([])
    })
    await test.step('with the switch off there is no page of the design, as before', async () => {
      await turn(team, false)
      await mia.goto(shop.url())
      await expect(mia.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible()
      await expect(mia.locator('[data-part-map]')).toHaveCount(0)
      await turn(team)
    })
  })
})
