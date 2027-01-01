/**
 * MAP-2 (#1936): the map of a system under **Designs**, on the local stack. The system is the made-up shop
 * of the plan's picture (`support/design-shop.ts`): a customer, three parts that run, a store, a system of others, one part with four pieces.
 *
 * - System, part, piece and back; the text, the code and the work of each one press away; the link of a place shows the same to somebody else, after
 *   a reload and in a second tab. Map and list say the same, and nothing lies on anything else.
 * - Moving with the mouse and the wheel, larger with Ctrl and the wheel and the buttons, by pinching; Fit.
 * - With the keys alone; what a box says to somebody who hears it; axe, light and dark; 1280 and 1440 px, twice as large, 900 px with the agent open.
 * - Who may only read has no forms, a commenter suggests, an editor writes; a guest of the project reads, a guest of a page does not get here.
 * - A new part, piece and arrow, other words; what is refused; somebody else renames a part while the map is open.
 * - One box, a name of 60 letters, a part without a line, Arabic names, signs that mean something in HTML.
 * - No design yet: from the code, from a drawing on paper, the first part. Answers of three seconds and answers that fail.
 * - On a phone the list comes first, nothing goes sideways, and every button is large enough.
 * - 12, 60 and 200 parts; one page on paper, and a picture as a file.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { budgetCounts } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { holds, steady } from '../support/waits.ts'
import { connectModel } from './support/connect-model.ts'
import { EDDIE, TEAM, VICTOR } from './support/connections-shop.ts'
import { box, drawn, expectSound, faults, list, map, named, outOfSight, query, row, sheet, show, view, way } from './support/design-map.ts'
import { designs, designShop } from './support/design-shop.ts'
import { storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, expect, openShown, reloadShown, testBefore as test } from './support/specs-fixtures.ts'
import { closeGuests, letIn, newAddress, newGuest, sharedPath, signedInNow } from './support/specs-guests.ts'
import { signInNew } from '../support/people.ts'

const m = (key: string, values?: Record<string, string | number>) => en(`specs.designMap.${key}`, values)
const MIA = 'member@acme.test'
const heading = (page: Page) => page.locator('[data-map-bar] h1')
const sheetHeader = (page: Page) => page.locator('[data-side-sheet]').filter({ has: sheet(page) }).locator(':scope > header')
const back = (page: Page) => page.locator('[data-map-back]')
const form = (page: Page, what: 'part' | 'piece' | 'words' | 'arrow') => page.locator(`[data-settings-dialog="design-map-${what}"]`)
const field = (page: Page, name: string) => page.locator(`[data-map-form-field="${name}"]`)
const send = (page: Page) => page.locator('[data-map-form-send]')
const said = (page: Page) => page.locator('[data-map-said]')
const tree = (page: Page, id: string) => page.locator(`[data-map-tree-box="${id}"]`)
const zoom = async (page: Page) => Number(await map(page).getAttribute('data-map-zoom'))
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const add = async (page: Page, what: 'part' | 'piece' | 'arrow') => {
  await page.locator('[data-map-add-button]').click()
  await page.locator(`[data-map-add="${what}"]`).click()
}
/** Where a box stands on the screen. */
const middleOf = async (page: Page, name: string) => {
  const r = (await named(page, name).locator('[data-map-outline]').first().boundingBox())!
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}
/** Two fingers beside `at`. Only Chromium lets a test touch a page; the others are told what their fingers would say. */
const fingers = async (page: Page, browserName: string, at: { x: number; y: number }) => {
  type Touch = 'touchStart' | 'touchMove' | 'touchEnd'
  if (browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page)
    return (type: Touch, apart: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: at.x - apart, y: at.y, id: 1 }, { x: at.x + apart, y: at.y, id: 2 }] })
  }
  return (type: Touch, apart: number) =>
    page.evaluate(({ type, apart, at }) => {
      const svg = document.querySelector<SVGSVGElement>('[data-design-map] > svg')!
      // a made-up finger cannot be held
      svg.setPointerCapture = () => {}
      const name = { touchStart: 'pointerdown', touchMove: 'pointermove', touchEnd: 'pointerup' }[type]
      for (const [i, x] of [at.x - apart, at.x + apart].entries()) svg.dispatchEvent(new PointerEvent(name, { pointerId: 101 + i, pointerType: 'touch', isPrimary: i === 0, button: type === 'touchMove' ? -1 : 0, clientX: x, clientY: at.y, bubbles: true, cancelable: true }))
    }, { type, apart, at })
}
/** An overview that names these parts, one block each. */
const overview = (...blocks: string[][]) => [{ title: 'Whole system', name: 'whole-system', scope: 'overview' as const, text: blocks.map((lines) => ['```component', ...lines, '```'].join('\n')).join('\n\n') }]
const parts = (count: number) => overview(...Array.from({ length: count }, (_, i) => [`name: Part${i + 1}`, `title: Part number ${i + 1}`, `kind: ${['service', 'application', 'store', 'job'][i % 4]}`, `responsibility: Does the work of step ${i + 1}`, ...(i > 0 ? [`depends_on: [Part${Math.floor((i + 1) / 2)}${i % 3 === 0 && i > 4 ? `, Part${i - 3}` : ''}]`] : [])]))

test.afterEach(closeGuests)

test.describe('the map of a system', () => {
  test('system, part, piece and back; text, code and work one press away; the link of a place; the list says the same', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, TEAM)
    const shop = await designShop(team, fakeGithub)
    await clientOf(team).call('specs.workItems.create', { params: shop.at, body: { title: 'Clear baskets of guests too', designDocumentIds: [shop.ids['checkout-service']!] } as never }).catch(() => null)
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, shop.url(), map(page))
    const checkout = shop.ids['checkout-service']!

    await test.step('the whole system, as in the target', async () => {
      await expect(heading(page)).toHaveText(m('whole'))
      const { boxes, arrows } = await drawn(page)
      expect(boxes.map(({ name, line, state }) => [name, line, state])).toEqual([
        ['Customer', 'Phone or laptop', ''],
        ['Web shop', 'Pages of the shop', m('state.matches')],
        ['Checkout service', 'Basket, prices and orders', m('state.differs_one', { count: 1 })],
        ['Baskets and orders', 'PostgreSQL', ''],
        ['Payment gateway', 'Takes the money', m('state.matches')],
        ['CardProvider', 'Outside our company', ''],
      ])
      expect(arrows).toHaveLength(6)
      await expect(map(page).locator('.map-word')).toHaveText(['takes the money'])
      await expect(named(page, 'Customer')).toHaveAttribute('data-shape', 'person')
      await expect(named(page, 'Baskets and orders')).toHaveAttribute('data-shape', 'store')
      await expect(named(page, 'CardProvider')).toHaveAttribute('data-shape', 'outside')
      await expectSound(page)
      // what stands at the left, in the order of the target
      await expect(page.locator('[data-map-tree] h3')).toHaveText([m('tree.runs'), m('tree.features'), m('tree.decisions')])
      await expect(page.locator('[data-map-tree] a')).toContainText([m('whole'), 'Web shop', 'Checkout service', 'Payment gateway', 'Saved basket', 'Failed payment retry', 'One basket per customer', m('tree.marks')])
    })

    await test.step('a press opens the part in place, with its pieces', async () => {
      await box(page, checkout).click()
      await expect(box(page, checkout)).toHaveAttribute('aria-expanded', 'true')
      await expect(heading(page)).toHaveText('Checkout service')
      await expect(map(page).locator('[data-map-box][data-inside] .map-name')).toHaveText(['Basket merge', 'Price check', 'Orders', 'Clearing job'])
      await expect(named(page, 'Clearing job')).toHaveAttribute('data-state', 'differs')
      await expect(tree(page, checkout)).toHaveAttribute('aria-current', 'true')
      await expectSound(page)
      expect(query(page, 'part')).toBe(checkout)
    })

    await test.step('its text, its code and its work, each with one press', async () => {
      await way(page, 'text').click()
      await expect(sheet(page)).toHaveAttribute('data-box-sheet', checkout)
      await expect(sheet(page).locator('[data-box-text]')).toContainText('Basket, prices and orders.')
      // in words, not as blocks
      await expect(sheet(page).locator('[data-box-text]')).toContainText('Orders: Makes the order once. Sends to Baskets and orders and CardProvider')
      await expect(sheet(page).locator('[data-box-text]')).not.toContainText(/inclusion|depends_on|responsibility/)
      await page.keyboard.press('Escape')
      await expect(sheet(page)).toHaveCount(0)
      await expect(way(page, 'text')).toBeFocused()
      await way(page, 'code').click()
      await expect(sheet(page).locator('[data-box-place="services/checkout"] [data-box-place-open]')).toHaveAttribute('href', /services\/checkout$/)
      await page.keyboard.press('Escape')
      await way(page, 'work').click()
      await expect(sheet(page)).toHaveAttribute('data-box-tab', 'work')
      await expect(sheet(page).locator('[data-box-work], [data-box-nothing]').first()).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(sheet(page)).toHaveCount(0)
    })

    await test.step('a piece: its page beside the map; from piece to piece the same of each', async () => {
      await named(page, 'Clearing job').click()
      await expect(sheet(page)).toHaveAttribute('data-box-sheet', shop.ids['clearing-job']!)
      await expect(map(page)).toBeVisible()
      await expect(sheet(page).locator('[data-box-text]')).toContainText('Removes old baskets every night.')
      await show(page, 'code').click()
      const place = sheet(page).locator('[data-box-place="services/checkout/src/clearing.ts"]')
      await expect(place).toContainText(m('box.notThere'))
      // a link to a file that is not there would lead nowhere
      await expect(place.locator('[data-box-place-open]')).toHaveCount(0)
      expect(await outOfSight(page)).toEqual([])
      await named(page, 'Payment gateway').click()
      await expect(sheet(page)).toHaveAttribute('data-box-sheet', shop.ids['payment-gateway']!)
      await expect(sheet(page)).toHaveAttribute('data-box-tab', 'code')
      await show(page, 'arrows').click()
      await expect(sheet(page).locator('[data-box-arrow-group="to"]')).toContainText('CardProvider')
      await expect(sheet(page).locator('[data-box-arrow-group="from"]')).toContainText('Checkout service')
      await expect(sheet(page).locator('[data-box-arrow-group="from"]')).toContainText('takes the money')
      // along the arrow, and back with the browser
      await sheet(page).locator(`[data-box-to="${checkout}"]`).click()
      await expect(sheet(page)).toHaveAttribute('data-box-sheet', checkout)
      await page.goBack()
      await expect(sheet(page)).toHaveAttribute('data-box-sheet', shop.ids['payment-gateway']!)
      await page.keyboard.press('Escape')
      await expect(sheet(page)).toHaveCount(0)
      await expect(named(page, 'Payment gateway')).toBeFocused()
    })

    await test.step('the link of a place, for somebody else, in a second tab and after a reload', async () => {
      await named(page, 'Orders').click()
      await page.locator('[data-map-zoom-in]').click()
      await expect.poll(() => query(page, 'at')).not.toBeNull()
      const link = page.url()
      const [at, is] = [query(page, 'at'), await drawn(page)]
      const second = await page.context().newPage()
      const other = team.people[EDDIE]!.page
      for (const one of [second, other]) {
        await one.setViewportSize({ width: 1440, height: 900 })
        await openShown(one, team, link, sheet(one))
        await expect(named(one, 'Orders')).toHaveAttribute('aria-current', 'true')
        expect(await drawn(one)).toEqual(is)
        expect(query(one, 'at')).toBe(at)
        expect(await zoom(one)).toBe(await zoom(page))
        // the map takes its place again when the page beside it has come, which is a frame later
        await expect.poll(async () => {
          const [a, b] = [await middleOf(one, 'Orders'), await middleOf(page, 'Orders')]
          return Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
        }).toBeLessThan(3)
      }
      await second.close()
      await reloadShown(page, team, sheet(page))
      expect(await drawn(page)).toEqual(is)
      expect(page.url()).toBe(link)
      await page.keyboard.press('Escape')
      await page.locator('[data-map-fit]').click()
      await expect.poll(() => query(page, 'at')).toBeNull()
    })

    await test.step('back: the path on top, a second press on the part, and the browser', async () => {
      await back(page).click()
      await expect(heading(page)).toHaveText(m('whole'))
      await expect(box(page, checkout)).toBeFocused()
      await expect(map(page).locator('[data-inside]')).toHaveCount(0)
      await page.goBack()
      await expect(heading(page)).toHaveText('Checkout service')
      await page.goForward()
      await expect(heading(page)).toHaveText(m('whole'))
      await box(page, checkout).click()
      await expect(heading(page)).toHaveText('Checkout service')
      await named(page, 'Checkout service').locator('.map-name').click()
      await expect(heading(page)).toHaveText(m('whole'))
    })

    await test.step('from the tree: a part opens, a piece shows its page, a document leads to its own', async () => {
      await tree(page, checkout).click()
      await expect(heading(page)).toHaveText('Checkout service')
      await expect(box(page, checkout)).toBeFocused()
      await tree(page, shop.ids['web-shop']!).click()
      await expect(sheet(page)).toHaveAttribute('data-box-sheet', shop.ids['web-shop']!)
      await page.keyboard.press('Escape')
      await page.locator('[data-map-tree-whole]').click()
      await expect(heading(page)).toHaveText(m('whole'))
      // the documents of the design, as they were listed before there was a map
      await view(page, 'text').click()
      await expect(page.locator('[data-design-doc]').first()).toBeVisible()
      await tree(page, checkout).click()
      await expect(map(page)).toBeVisible()
      await view(page, 'text').click()
      await expect(page.locator('[data-box-text]')).toContainText('Basket, prices and orders.')
      await page.locator('[data-box-document]').first().click()
      await expect(page).toHaveURL(/\/design\/checkout-service$/)
      await page.goBack()
      await expect(page.locator('[data-box-text]')).toBeVisible()
      await page.locator('[data-map-tree-marks]').click()
      await expect(page).not.toHaveURL(/\/design/)
    })

    await test.step('a part that is gone, and an address that says nothing', async () => {
      // the part is asked for beside the system, so that a link is drawn at once
      team.owner.consoleGuard.allow(/status of 404/)
      await openShown(page, team, shop.url('?part=name:nobody'), page.locator('[data-map-stale]'))
      await expect(map(page)).toBeVisible()
      await openShown(page, team, shop.url('?part=&more=group:x,;&at=a,b,c&view=none&sheet=box:none:'), map(page))
      await expect(page.locator('[data-map-stale], [data-side-sheet]')).toHaveCount(0)
      await openShown(page, team, shop.url('?sheet=box:code:name:nobody'), page.locator('[data-side-sheet][data-sheet-is="missing"]'))
      await expect(map(page)).toBeVisible()
    })
  })

  test('it moves with the mouse, the wheel and two fingers, is made larger and smaller, and fits again', async ({ page, browser, browserName, specsTeam, fakeGithub }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [])
    const shop = await designShop(team, fakeGithub, 'MOV')
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, shop.url(), map(page))
    const start = await middleOf(page, 'Checkout service')

    await test.step('dragged, also from a box: it moves and nothing opens', async () => {
      await page.mouse.move(start.x, start.y)
      await page.mouse.down()
      await page.mouse.move(start.x + 60, start.y + 20, { steps: 4 })
      await page.mouse.move(start.x + 120, start.y + 40, { steps: 4 })
      await page.mouse.up()
      const now = await middleOf(page, 'Checkout service')
      expect(Math.round(now.x - start.x)).toBe(120)
      expect(Math.round(now.y - start.y)).toBe(40)
      await holds(() => map(page).locator('[aria-expanded="true"]').count(), 0, 400, 'the open parts')
      await expect.poll(() => query(page, 'at')).not.toBeNull()
    })
    await test.step('the wheel moves it, with Shift sideways; with Ctrl it grows under the pointer; the page stays', async () => {
      let was = await middleOf(page, 'Checkout service')
      await page.mouse.move(was.x, was.y)
      await page.mouse.wheel(0, 90)
      await expect.poll(async () => Math.round((await middleOf(page, 'Checkout service')).y - was.y)).toBe(-90)
      await page.keyboard.down('Shift')
      await page.mouse.wheel(0, 50)
      await page.keyboard.up('Shift')
      await expect.poll(async () => Math.round((await middleOf(page, 'Checkout service')).x - was.x)).toBe(-50)
      was = await middleOf(page, 'Checkout service')
      await page.mouse.move(was.x, was.y)
      const before = await zoom(page)
      await page.keyboard.down('Control')
      await page.mouse.wheel(0, -60)
      await page.keyboard.up('Control')
      await expect.poll(() => zoom(page)).toBeGreaterThan(before)
      const now = await middleOf(page, 'Checkout service')
      expect(Math.abs(now.x - was.x) + Math.abs(now.y - was.y)).toBeLessThan(2)
      expect(await page.evaluate(() => [window.scrollX, window.scrollY, window.visualViewport!.scale])).toEqual([0, 0, 1])
    })
    await test.step('the buttons and their ends; Fit', async () => {
      const larger = page.locator('[data-map-zoom-in]')
      for (let i = 0; i < 12 && (await larger.isEnabled()); i++) await larger.click()
      expect(await zoom(page)).toBe(300)
      await expect(larger).toBeDisabled()
      const smaller = page.locator('[data-map-zoom-out]')
      for (let i = 0; i < 20 && (await smaller.isEnabled()); i++) await smaller.click()
      expect(await zoom(page)).toBe(10)
      await page.locator('[data-map-fit]').click()
      const now = await middleOf(page, 'Checkout service')
      expect(Math.abs(now.x - start.x) + Math.abs(now.y - start.y)).toBeLessThan(2)
      await expect.poll(() => query(page, 'at')).toBeNull()
      // a window of another size: it fits again
      await page.setViewportSize({ width: 1100, height: 700 })
      await expect.poll(() => outOfSight(page)).toEqual([])
      await page.setViewportSize({ width: 1440, height: 900 })
    })
    await test.step('the part that is pressed stays under the pointer when it was moved', async () => {
      await page.locator('[data-map-zoom-in]').click()
      const was = (await named(page, 'Web shop').locator('[data-map-outline]').boundingBox())!
      const top = (await named(page, 'Checkout service').locator('.map-name').boundingBox())!
      await named(page, 'Checkout service').click()
      await expect(map(page).locator('[data-inside]')).toHaveCount(4)
      const now = (await named(page, 'Checkout service').locator('.map-name').first().boundingBox())!
      expect(Math.abs(now.x - top.x)).toBeLessThan(3)
      expect(Math.abs(now.y - top.y)).toBeLessThan(6)
      expect(was.width).toBeGreaterThan(0)
    })
    await test.step('two fingers', async () => {
      const { x, y } = await middleOf(page, 'Orders')
      const before = await zoom(page)
      const touch = await fingers(page, browserName, { x, y })
      await touch('touchStart', 40)
      for (const apart of [44, 50, 56, 60]) await touch('touchMove', apart)
      await touch('touchEnd', 0)
      await expect.poll(() => zoom(page)).toBeGreaterThan(before * 1.3)
      expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1)
      await expect(sheet(page)).toHaveCount(0)
    })
  })

  test('with the keys alone, and in words; light and dark; 1280 and 1440 px, twice as large, and 900 px with the agent open', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, [])
    await connectModel(team)
    const shop = await designShop(team, fakeGithub, 'KEY')
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, shop.url(), map(page))
    const focused = () => page.evaluate(() => (document.activeElement?.matches('[data-map-box]') ? document.activeElement.querySelector('.map-name')!.textContent : document.activeElement?.outerHTML.slice(0, 80)))

    await test.step('what a box says', async () => {
      await expect(page.getByRole('button', { name: /^Payment gateway\. Takes the money\. Matches the code\. Looked up on [^.]*20\d\d\. Service\. Sends to CardProvider\. Used by Checkout service \(takes the money\)$/ })).toBeVisible()
      await expect(page.getByRole('button', { name: /^Checkout service\. Basket, prices and orders\. 1 difference\. Do not touch\. Looked up on [^.]*20\d\d\. Service\. Has 4 pieces\. Sends to Payment gateway \(takes the money\), Baskets and orders, and CardProvider\. Used by Web shop$/ })).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByRole('group', { name: m('picture', { name: m('whole') }), exact: true })).toHaveAccessibleDescription(m('keys'))
    })
    await test.step('Tab goes to the first box, then through them in the order in which they are read', async () => {
      await page.locator('[data-map-take-button]').focus()
      const seen: unknown[] = []
      // what scrolls in the frame of the page can be reached with the keys too, and stands before
      await page.keyboard.press('Tab')
      if (await page.evaluate(() => !document.activeElement?.matches('[data-frame-scroll]'))) await page.keyboard.press('Shift+Tab')
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Tab')
        seen.push(await focused())
      }
      expect(seen).toEqual(['Customer', 'Web shop', 'Checkout service', 'Baskets and orders', 'Payment gateway', 'CardProvider'])
      await page.keyboard.press('Home')
      expect(await focused()).toBe('Customer')
      const by: unknown[] = []
      for (const key of ['ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'End']) {
        await page.keyboard.press(key)
        by.push(await focused())
      }
      expect(by).toEqual(['Web shop', 'Checkout service', 'Payment gateway', 'CardProvider', 'CardProvider', 'Baskets and orders', 'Checkout service', 'CardProvider'])
    })
    await test.step('Enter opens the part and its piece, Escape goes back to the box', async () => {
      await page.keyboard.press('Home')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('Enter')
      await expect(heading(page)).toHaveText('Checkout service')
      expect(await focused()).toBe('Checkout service')
      await page.keyboard.press('ArrowDown')
      expect(await focused()).toBe('Basket merge')
      await page.keyboard.press(' ')
      await expect(sheet(page)).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(sheet(page)).toHaveCount(0)
      expect(await focused()).toBe('Basket merge')
    })
    await test.step('plus, minus and 0; a box that gets the focus comes into sight', async () => {
      // the picture is a little higher when no part is open any more, because fewer words are explained under it
      const before = await steady(() => zoom(page), 300)
      for (let i = 0; i < 4; i++) await page.keyboard.press('+')
      expect(await zoom(page) / before).toBeCloseTo(1.25 ** 4, 1)
      await page.keyboard.press('End')
      expect(await focused()).toBe('CardProvider')
      // the outline without its line: the browser counts more to that than it draws
      const room = await named(page, 'CardProvider').locator('[data-map-outline]').evaluate((element) => {
        const [own, by] = [(element as SVGPathElement).getBBox(), (element as SVGPathElement).getScreenCTM()!]
        const all = element.closest('[data-design-map]')!.getBoundingClientRect()
        const [left, top] = [by.e + own.x * by.a, by.f + own.y * by.d]
        return Math.min(left - all.left, top - all.top, all.right - left - own.width * by.a, all.bottom - top - own.height * by.d)
      })
      expect(room).toBeGreaterThanOrEqual(0)
      await page.keyboard.press('-')
      await page.keyboard.press('0')
      expect(await outOfSight(page)).toEqual([])
    })
    await test.step('axe, light and dark, for the picture, the page of a box, the list and a form', async () => {
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        await expectNoSeriousViolations(page)
        await named(page, 'Clearing job').click()
        await expect(sheet(page).locator('[data-box-text]')).toBeVisible()
        await expectNoSeriousViolations(page)
        await page.keyboard.press('Escape')
        await view(page, 'list').click()
        await expectNoSeriousViolations(page)
        await add(page, 'part')
        await expectNoSeriousViolations(page)
        await page.keyboard.press('Escape')
        await expect(form(page, 'part')).toHaveCount(0)
        await view(page, 'map').click()
      }
    })
    await test.step('nothing is cut and nothing overlaps in four sizes', async () => {
      for (const [width, height] of [[1280, 800], [1440, 900], [720, 450], [640, 400]] as const) {
        await page.setViewportSize({ width, height })
        // half a window is what a browser with text of twice the size has: the list comes first there
        await openShown(page, team, shop.url(`?part=${shop.ids['checkout-service']}`), width < 768 ? list(page) : map(page))
        if (width < 768) await view(page, 'map').click()
        await expect(map(page)).toBeVisible()
        expect(await faults(page), `${width}`).toEqual([])
        expect(await outOfSight(page), `${width}`).toEqual([])
        expect(await sideways(page), `${width}`).toBe(0)
      }
    })
    await test.step('900 px with the agent open', async () => {
      await page.setViewportSize({ width: 900, height: 800 })
      await openShown(page, team, shop.url(), map(page))
      await page.locator('[data-frame-open="panel"], [data-frame-open="agent"], [data-frame-open]').last().click()
      await page.locator('[data-frame-tab="agent"]').click()
      await expect(page.locator('[data-frame-agent]')).toBeVisible()
      expect(await sideways(page)).toBe(0)
      expect(await faults(page)).toEqual([])
      const texts = await page.locator('[data-map-bar] :is(button, h1)').evaluateAll((all) => all.filter((one) => one.checkVisibility()).map((one) => ({ name: one.getAttribute('aria-label') ?? one.textContent, isCut: one.tagName !== 'H1' && one.scrollWidth > one.clientWidth + 1 })))
      expect(texts.filter((one) => one.isCut)).toEqual([])
    })
  })

  test('who reads has no forms, a commenter suggests, an editor writes; a guest of the project reads, and one of a page does not get here', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, [...TEAM, { email: MIA, orgRole: 'editor' }])
    const shop = await designShop(team, fakeGithub, 'WHO')
    await addProjectMember(team, shop.project.id, EDDIE, 'editor')
    await addProjectMember(team, shop.project.id, MIA, 'commenter')
    await addProjectMember(team, shop.project.id, VICTOR, 'viewer')

    await test.step('a viewer: the same map, and nothing that writes', async () => {
      const viewer = team.people[VICTOR]!.page
      await openShown(viewer, team, shop.url(), map(viewer))
      expect((await drawn(viewer)).boxes).toHaveLength(6)
      await expect(viewer.locator('[data-map-add-button], [data-map-update]')).toHaveCount(0)
      await named(viewer, 'Web shop').click()
      await expect(sheet(viewer).locator('[data-box-text]')).toContainText('Pages of the shop.')
      await expect(sheetHeader(viewer).locator('[data-box-change-words], [data-box-new-arrow]')).toHaveCount(0)
      const refused = await viewer.request.post(`/api/v1/orgs/${team.orgId}/spec-projects/${shop.project.id}/design-map/changes`, { data: { what: 'words', box: shop.ids['web-shop'], line: 'Mine' }, failOnStatusCode: false })
      expect(refused.status()).toBeGreaterThanOrEqual(400)
    })
    await test.step('a commenter: the line waits as a suggestion, and the map stays', async () => {
      const commenter = team.people[MIA]!.page
      await commenter.setViewportSize({ width: 1440, height: 900 })
      await openShown(commenter, team, shop.url(`?sheet=box:text:${shop.ids['web-shop']}`), sheet(commenter))
      await expect(sheetHeader(commenter).locator('[data-box-change-words]')).toBeVisible()
      await sheetHeader(commenter).locator('[data-box-change-words]').click()
      await field(commenter, 'line').fill('Everything a customer sees')
      await send(commenter).dblclick()
      await expect(said(commenter)).toHaveAttribute('data-map-said', 'suggested')
      await expect(said(commenter)).toContainText(m('form.suggested'))
      expect(await storedMarkdown(team, shop.ids['web-shop']!)).toContain('Pages of the shop.')
      expect((await drawn(commenter)).boxes.find((b) => b.name === 'Web shop')!.line).toBe('Pages of the shop')
      await said(commenter).locator('[data-map-said-document]').click()
      await expect(commenter).toHaveURL(/\/design\/web-shop/)
      // the words of today and the suggested ones stand below each other with one name: that is no name given twice (WLK-6)
      await expect(commenter.locator('.spec-design-block').nth(1)).toBeVisible({ timeout: 30_000 })
      await expect(commenter.locator('.spec-design-block-warning:visible')).toHaveCount(0)
    })
    await test.step('an editor: another name and line are in the document and on the map', async () => {
      const editor = team.people[EDDIE]!.page
      await editor.setViewportSize({ width: 1440, height: 900 })
      await openShown(editor, team, shop.url(`?sheet=box:text:${shop.ids['payment-gateway']}`), sheet(editor))
      await sheetHeader(editor).locator('[data-box-change-words]').click()
      await field(editor, 'name').fill('Payments')
      await field(editor, 'line').fill('Takes and gives back money')
      await send(editor).dblclick()
      await expect(said(editor)).toHaveAttribute('data-map-said', 'changed')
      await expect(named(editor, 'Payments')).toBeVisible()
      expect((await drawn(editor)).boxes.find((b) => b.name === 'Payments')!.line).toBe('Takes and gives back money')
      await expect(sheet(editor)).toHaveAttribute('data-box-sheet', shop.ids['payment-gateway']!)
      await expect.poll(() => storedMarkdown(team, shop.ids['payment-gateway']!)).toContain('# Payments\n\nTakes and gives back money')
    })
    await test.step('a guest of the whole project reads the map; a guest of one page has no project', async () => {
      const email = newAddress('map-guest')
      const invited = await clientOf(team).call('specs.guests.invite', { params: { orgId: team.orgId, projectId: shop.project.id }, body: { email, wholeProject: true, role: 'viewer', endsOn: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10) } })
      if (invited.result !== 'invited') throw new Error('was a guest already')
      const guest = await newGuest(browser, email, { width: 1300 })
      await signInNew(guest.page, email, '/account')
      await guest.page.goto(invited.acceptUrl)
      signedInNow(guest)
      await guest.page.locator('[data-guest-open]').click()
      await guest.page.goto(shop.url())
      await expect(map(guest.page)).toBeVisible({ timeout: 30_000 })
      await expect(guest.page.locator('[data-map-add-button], [data-map-update]')).toHaveCount(0)
      await named(guest.page, 'Web shop').click()
      await expect(sheet(guest.page).locator('[data-box-text]')).toContainText('Pages of the shop.')
      await expect(show(guest.page, 'work')).toHaveCount(0)
      await steady(() => guest.refused.length, 500)
      expect(guest.refused).toEqual([])
      const reader = await letIn(browser, page, team.org, shop.project.id, shop.ids['web-shop']!, { role: 'viewer' })
      await expect(reader.page).toHaveURL(new RegExp(sharedPath(team.orgSlug)))
      reader.consoleGuard.allow(/status of (403|404)/)
      await reader.page.goto(shop.url())
      // back to what is shared with them: one page, and no way to the map
      await expect(reader.page).toHaveURL(new RegExp(`${sharedPath(team.orgSlug)}$`))
      await expect(reader.page.getByText('Web shop')).toBeVisible()
      await expect(map(reader.page)).toHaveCount(0)
      const refused = await reader.page.request.get(`/api/v1/orgs/${team.orgId}/spec-projects/${shop.project.id}/design-map`, { failOnStatusCode: false })
      expect([403, 404]).toContain(refused.status())
    })
  })

  test('a new part, a piece, an arrow and other words; what is refused; another person renames a part meanwhile', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, TEAM)
    const shop = await designShop(team, fakeGithub, 'NEW')
    await addProjectMember(team, shop.project.id, EDDIE, 'editor')
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, shop.url(), map(page))
    team.owner.consoleGuard.allow(/status of 409/)

    await test.step('a part: a name is needed; pressed twice it is there once', async () => {
      await add(page, 'part')
      await send(page).click()
      await expect(field(page, 'name')).toHaveAttribute('aria-invalid', 'true')
      await expect(form(page, 'part')).toContainText(m('form.nameRequired'))
      await field(page, 'name').fill('Mail service')
      await field(page, 'line').fill('Writes to the customers')
      await send(page).dblclick()
      await expect(said(page)).toHaveAttribute('data-map-said', 'changed')
      await expect(named(page, 'Mail service')).toHaveCount(1)
      await expect(named(page, 'Mail service')).toBeFocused()
      await expectSound(page)
    })
    await test.step('the same name again is said at the field, and what was written stays', async () => {
      await add(page, 'part')
      await field(page, 'name').fill('mail SERVICE')
      await send(page).click()
      await expect(form(page, 'part')).toContainText(m('form.thereAlready'))
      await expect(field(page, 'name')).toHaveValue('mail SERVICE')
      await expect(field(page, 'name')).toHaveAttribute('aria-invalid', 'true')
      await page.keyboard.press('Escape')
      await expect(form(page, 'part')).toHaveCount(0)
      await expect(page.locator('[data-map-add-button]')).toBeFocused()
    })
    await test.step('a piece of the open part, and an arrow from it', async () => {
      await named(page, 'Checkout service').click()
      await expect(heading(page)).toHaveText('Checkout service')
      await add(page, 'piece')
      await expect(field(page, 'partOf')).toHaveValue(shop.ids['checkout-service']!)
      await field(page, 'name').fill('Voucher check')
      await send(page).click()
      await expect(named(page, 'Voucher check')).toHaveAttribute('data-inside', '')
      await named(page, 'Voucher check').click()
      await sheetHeader(page).locator('[data-box-new-arrow]').click()
      await send(page).click()
      await expect(form(page, 'arrow')).toContainText(m('form.bothEnds'))
      await field(page, 'to').selectOption({ label: 'Mail service' })
      await field(page, 'word').fill('says it is used')
      await send(page).click()
      await expect(said(page)).toHaveAttribute('data-map-said', 'changed')
      await show(page, 'arrows').click()
      await expect(sheet(page).locator('[data-box-arrow-group="to"]')).toContainText('Mail service')
      await expect(sheet(page).locator('[data-box-arrow-group="to"]')).toContainText('says it is used')
      await page.keyboard.press('Escape')
      await expect(map(page).locator('.map-word').filter({ hasText: 'says it is used' })).toHaveCount(1)
      await expectSound(page)
    })
    await test.step('an arrow that is there, and one into its own part', async () => {
      await add(page, 'arrow')
      await field(page, 'from').selectOption({ label: 'Web shop' })
      await field(page, 'to').selectOption({ label: 'Checkout service' })
      await send(page).click()
      await expect(form(page, 'arrow')).toContainText(m('form.arrowThere'))
      await field(page, 'from').selectOption({ label: m('form.inPart', { name: 'Orders', part: 'Checkout service' }) })
      await send(page).click()
      await expect(form(page, 'arrow')).toContainText(m('form.inside'))
      await page.keyboard.press('Escape')
    })
    await test.step('words of a system of others are in its sheet', async () => {
      await named(page, 'CardProvider').click()
      await expect(sheet(page)).toBeVisible()
      await expect(sheetHeader(page).locator('[data-box-change-words]')).toHaveCount(0)
      await page.keyboard.press('Escape')
    })
    await test.step('somebody else renames a part while it is open: the map follows by itself, and stays where it is', async () => {
      await page.locator('[data-map-zoom-in]').click()
      await expect.poll(() => query(page, 'at')).not.toBeNull()
      const [at, address] = [await middleOf(page, 'Web shop'), page.url()]
      await clientOf(team, team.people[EDDIE]!).call('specs.designMap.change', { params: shop.at, body: { what: 'words', box: shop.ids['checkout-service']!, name: 'Basket service', line: 'Everything before the payment' } }, { idempotencyKey: randomUUID() })
      await expect(named(page, 'Basket service')).toBeVisible({ timeout: 30_000 })
      await expect(heading(page)).toHaveText('Basket service')
      await expect(tree(page, shop.ids['checkout-service']!)).toContainText('Basket service')
      await expect(map(page).locator('[data-inside]')).toHaveCount(5)
      const now = await middleOf(page, 'Web shop')
      expect(Math.abs(now.x - at.x) + Math.abs(now.y - at.y)).toBeLessThan(30)
      expect(page.url()).toBe(address)
      // the forms write under the new name too
      await named(page, 'Orders').click()
      await sheetHeader(page).locator('[data-box-change-words]').click()
      await field(page, 'name').fill('Order desk')
      await send(page).click()
      await expect(named(page, 'Order desk')).toBeVisible()
      // a piece without a document of its own is known by its name: its page stays open
      await expect(sheet(page)).toBeVisible()
      await expect(page.locator('[data-sheet-title]')).toHaveText('Order desk')
    })
  })

  test('one box, a name of 60 letters, a part without a line, Arabic names, signs of HTML', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [])
    await page.setViewportSize({ width: 1440, height: 900 })
    await test.step('one box: as large as it is, and nothing else', async () => {
      const one = await designs(team, overview(['name: Shop', 'kind: service']), { key: 'ONE', name: 'One box' })
      await openShown(page, team, one.url(), map(page))
      expect(await drawn(page)).toEqual({ boxes: [{ id: 'name:shop', name: 'Shop', line: m('kind.service'), state: m('state.notChecked'), mark: '' }], arrows: [] })
      expect(await zoom(page)).toBe(100)
      await expectSound(page)
      await named(page, 'Shop').click()
      await expect(sheet(page)).toBeVisible()
      await show(page, 'arrows').click()
      await expect(sheet(page)).toContainText(m('box.noArrows'))
      await show(page, 'code').click()
      await expect(sheet(page)).toContainText(m('box.noCode'))
    })
    await test.step('names and lines of every kind', async () => {
      const LONG = 'The service that keeps every basket of every customer in step'.slice(0, 60)
      const ONE_WORD = 'Donaudampfschifffahrtsgesellschaftskapitaenskajuetenschluess'
      const odd = await designs(team, overview(
        ['name: Long', `title: ${LONG}`, 'kind: service', `responsibility: ${'It remembers what is in it for as long as the customer wants. '.repeat(2).trim()}`, 'depends_on: [Word, Cart, Sign, Store]'],
        ['name: Word', `title: ${ONE_WORD}`, 'kind: application'],
        ['name: Cart', 'title: خدمة سلة التسوق', 'kind: service', 'responsibility: تحفظ السلة والأسعار والطلبات', 'depends_on: [Store]'],
        ['name: Sign', "title: '<b>A & B</b> \"x\"'", 'kind: job', "responsibility: '<img src=x onerror=alert(1)>'"],
        ['name: Store', 'title: قاعدة البيانات', 'kind: store', 'responsibility: PostgreSQL'],
      ), { key: 'ODD', name: 'Odd names' })
      await openShown(page, team, odd.url(), map(page))
      const { boxes } = await drawn(page)
      const texts = boxes.map((b) => b.name)
      expect(texts).toContain(LONG)
      expect(texts.map((one) => one.replaceAll(' ', ''))).toContain(ONE_WORD)
      expect(texts).toContain('خدمة سلة التسوق')
      expect(texts).toContain('<b>A & B</b> "x"')
      expect(await faults(page)).toEqual([])
      expect(await outOfSight(page)).toEqual([])
      // the Arabic name begins at the right of its box; the map can still move while both are looked at
      await expect.poll(async () => {
        // not "boundingBox", which takes a text of a drawing for elsewhere in Safari's engine
        const right = (part: string) => named(page, 'خدمة سلة التسوق').locator(part).evaluate((one) => one.getBoundingClientRect().right)
        return Math.abs(await right('[data-map-outline]') - await right('.map-name'))
      }).toBeLessThan(20)
      await named(page, 'خدمة سلة التسوق').click()
      await expect(sheet(page)).toContainText('تحفظ السلة والأسعار والطلبات')
    })
  })

  test('no design yet: from the code, from a drawing on paper, the first part; a reader is told', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, TEAM)
    await connectModel(team)
    const empty = await designs(team, [], { key: 'NIL', name: 'Nothing yet' })
    // a part that is suggested already is refused
    team.owner.consoleGuard.allow(/status of 409/)
    const start = (id: string) => page.locator(`[data-map-start="${id}"]`)
    let repositoryName = ''
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, empty.url(), page.locator('[data-map-empty]'))
    await expectNoSeriousViolations(page)
    await test.step('a reader', async () => {
      const viewer = team.people[VICTOR]!.page
      await openShown(viewer, team, empty.url(), viewer.locator('[data-map-empty]'))
      await expect(viewer.locator('[data-map-empty]')).toContainText(en('specs.help.empty.who'))
      await expect(viewer.locator('[data-map-start]')).toHaveCount(0)
    })
    await test.step('the code, without a repository: how to connect one', async () => {
      await start('code').dblclick()
      await expect(page.locator('[data-map-code-line="noRepository"]')).toBeVisible()
      await expect(page.locator('[data-map-connect]')).toHaveAttribute('href', /settings\/repositories/)
      await page.locator('[data-map-said-close]').click()
    })
    await test.step('a photo of a drawing goes to the agent with the request, and the person sends it', async () => {
      await expect(start('paper')).toBeVisible()
      const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
      const chooser = page.waitForEvent('filechooser')
      await start('paper').click()
      await (await chooser).setFiles({ name: 'drawing.png', mimeType: 'image/png', buffer: pixel })
      await expect(page.locator('[data-chat-file]')).toHaveCount(1)
      await expect(page.locator('[data-chat-file="ready"]')).toHaveCount(1, { timeout: 60_000 })
      await expect(page.locator('[data-chat-file]')).toContainText('drawing.png')
      await expect(page.getByRole('textbox', { name: en('specs.agent.chat.questionLabel') })).toHaveValue(m('empty.paperRequest'))
    })
    await test.step('from the code of a repository: suggested in the overview, not written', async () => {
      const [repository] = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories
      repositoryName = repository!.fullName
      await fakeGithub.pushCommit(repositoryName, { 'apps/shop/package.json': JSON.stringify({ name: 'shop', scripts: { start: 'node index.js' }, description: 'The pages of the shop' }), 'apps/shop/index.js': 'console.log(1)\n', 'apps/shop/Dockerfile': 'FROM node\nCMD ["node", "index.js"]\n' }, 'A shop')
      await clientOf(team).call('specs.repositories.connect', { params: empty.at, body: { gitRepositoryId: repository!.id } })
      await openShown(page, team, empty.url(), page.locator('[data-map-empty]'))
      await start('code').click()
      await expect(page.locator('[data-map-code-said]')).toBeVisible({ timeout: 60_000 })
      await expect(page.locator('[data-map-code-line="suggested"]')).toBeVisible()
      await expect(page.locator('[data-map-code-document]')).toHaveCount(1)
      await expectNoSeriousViolations(page)
      // twice is not twice as many
      await page.locator('[data-map-update]').click()
      await expect(page.locator('[data-map-code-line="waiting"]')).toBeVisible({ timeout: 60_000 })
      await expect(page.locator('[data-map-code-line]')).toHaveCount(1)
      await page.locator('[data-map-said-close]').click()
      await expect(page.locator('[data-map-code-said]')).toHaveCount(0)
      // whoever comes later finds the way to them, also with only the right to read
      const viewer = team.people[VICTOR]!.page
      for (const one of [page, viewer]) {
        await reloadShown(one, team, one.locator('[data-map-empty] [data-map-waiting]'))
        await expect(one.locator('[data-map-empty]')).toContainText(m('empty.waitingTitle'))
        await expect(one.locator('[data-map-waiting-in]')).toHaveAttribute('href', /suggestion=[0-9a-f-]{36}$/)
        await expectNoSeriousViolations(one, { include: 'main' })
      }
    })
    await test.step('the first part: one that is suggested already is not written twice', async () => {
      await start('part').click()
      await field(page, 'name').fill('Shop')
      await field(page, 'kind').selectOption('application')
      await send(page).click()
      await expect(page.locator('[data-map-form-fault="name"]')).toHaveText(m('form.waiting'))
      await field(page, 'name').fill('Till')
      await expect(page.locator('[data-map-form-fault]')).toHaveCount(0)
      await send(page).click()
      await expect(named(page, 'Till')).toBeVisible()
      await expect(page.locator('[data-map-empty]')).toHaveCount(0)
      await expect(named(page, 'Till')).toBeFocused()
      // the map says that there is more in its text
      await expect(page.locator('.map-notes [data-map-waiting="1"]')).toBeVisible()
      await expect(page.locator('.map-notes [data-map-waiting-in]')).toHaveCount(1)
    })
    await test.step('nine parts are suggested: the way to them opens the text at the one that it names', async () => {
      const parts = ['basket', 'catalog', 'delivery', 'invoices', 'newsletter', 'prices', 'returns', 'stock']
      const files = parts.flatMap((name) => [[`apps/${name}/package.json`, JSON.stringify({ name, scripts: { start: 'node index.js' }, description: `The ${name} of the shop` })], [`apps/${name}/index.js`, 'console.log(1)\n'], [`apps/${name}/Dockerfile`, 'FROM node\nCMD ["node", "index.js"]\n']])
      await fakeGithub.pushCommit(repositoryName, Object.fromEntries(files), 'The other parts of the shop')
      await page.locator('[data-map-update]').click()
      await expect(page.locator('[data-map-code-line="suggested"]')).toBeVisible({ timeout: 60_000 })
      await page.locator('[data-map-said-close]').click()
      await expect(page.locator('.map-notes [data-map-waiting="9"]')).toBeVisible()
      await page.locator('.map-notes [data-map-waiting-in]').click()
      await expect(page).toHaveURL(/suggestion=[0-9a-f-]{36}$/)
      const asked = page.locator(`[data-spec-editor-content] [data-suggestion-id="${new URL(page.url()).searchParams.get('suggestion')}"]`)
      await expect(page.locator('[data-review-dock]')).toContainText('9')
      await steady(() => asked.boundingBox(), 1_000)
      await expect(asked).toBeInViewport({ ratio: 1 })
    })
  })

  test('WLK-1: features have designs and no part is described yet: the designs are named, and the agent puts their parts together', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const team = await specsTeam(browser, TEAM)
    await connectModel(team)
    const system = await designs(team, [], { key: 'NEW', name: 'Invoice approval' })
    const make = (body: { kind: 'feature' | 'system_design'; name: string; title: string; scope?: 'feature'; featureId?: string }) => clientOf(team).call('specs.projectDocs.create', { params: system.at, body: body as never })
    for (const [name, title] of [['deputy', 'Naming a deputy'], ['limits', 'Approval limits']] as const) {
      const feature = await make({ kind: 'feature', name, title })
      await make({ kind: 'system_design', name: `${name}-inside`, title: `${title} design`, scope: 'feature', featureId: feature.id })
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, system.url(), page.locator('[data-map-empty]'))
    await expect(page.locator('[data-map-empty] h2')).toHaveText(m('empty.title'))
    await expect(page.locator('[data-map-start]').first()).toContainText(m('empty.designsHint_other', { count: 2 }))
    await expectNoSeriousViolations(page, { include: 'main' })
    await test.step('a reader finds the designs too, and nothing to begin', async () => {
      const viewer = team.people[VICTOR]!.page
      await openShown(viewer, team, system.url(), viewer.locator('[data-map-empty]'))
      await expect(viewer.locator('[data-map-empty]')).toContainText(m('empty.introReader'))
      await expect(viewer.locator('[data-map-start]')).toHaveCount(1)
      await viewer.locator('[data-map-start="text"]').click()
      await expect(viewer.locator('main').getByText('Naming a deputy design').first()).toBeVisible()
    })
    await page.locator('[data-map-start="designs"]').click()
    await expect(page.getByRole('textbox', { name: en('specs.agent.chat.questionLabel') })).toHaveValue(m('empty.designsRequest'))
  })

  test('a system on a mainframe, from its code: what each job is for, every file one press away, and a part without words says so', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, TEAM)
    const [repository] = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories
    const cobol = (id: string, words: string) => `       IDENTIFICATION DIVISION.\n       PROGRAM-ID. ${id}.\n${words}       PROCEDURE DIVISION.\n           EXEC SQL SELECT 1 END-EXEC.\n           STOP RUN.\n`
    await fakeGithub.pushCommit(repository!.fullName, {
      'jcl/CLMEOD01.jcl': "//CLMEOD01 JOB (ACME),'X',CLASS=A\n//S1 EXEC PGM=CLMB010\n",
      'cobol/CLMB010.cbl': cobol('CLMB010', '      * FUNCTION: PAYS THE CLAIMS OF THE DAY\n'),
      'cobol/CLMY900.cbl': cobol('CLMY900', '      * CLMY900 - CLOSES THE YEAR\n'),
    }, 'The jobs of the claims')
    const system = await designs(team, overview(['name: Letters', 'kind: job']), { key: 'MFR', name: 'Claims on the mainframe' })
    await clientOf(team).call('specs.repositories.connect', { params: system.at, body: { gitRepositoryId: repository!.id } })
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, system.url(), map(page))
    // the kind stands where nobody wrote a word yet, once
    await expect(named(page, 'Letters').locator('.map-line')).toHaveText([m('kind.job')])
    await named(page, 'Letters').click()
    await expect(sheet(page).locator('[data-box-no-line]')).toHaveText(m('box.noLine'))
    await expect(sheetHeader(page).locator('[data-box-change-words]')).toHaveText(m('box.sayLine'))
    await sheetHeader(page).locator('[data-box-change-words]').click()
    await field(page, 'line').fill('Prints the letters')
    await send(page).click()
    await expect(sheet(page).locator('[data-box-line]')).toHaveText('Prints the letters')
    await expect(sheet(page).locator('[data-box-no-line]')).toHaveCount(0)
    await page.keyboard.press('Escape')

    await page.locator('[data-map-update]').click()
    await expect(page.locator('[data-map-code-line="suggested"]')).toBeVisible({ timeout: 60_000 })
    const document = Object.values(system.ids)[0]!
    const { items } = await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: document }, query: { status: 'pending' } })
    for (const { id } of items) await clientOf(team).call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: id } })
    await reloadShown(page, team, named(page, 'CLMY900'))
    const lineOf = (name: string) => named(page, name).locator('.map-line').allTextContents().then((lines) => lines.join(' ').replace(/\s+/g, ' ').trim())
    await expect.poll(() => lineOf('CLMEOD01')).toBe('Runs CLMB010 (pays the claims of the day)')
    expect([await lineOf('CLMY900'), await lineOf('Db2')]).toEqual(['Closes the year. Nothing in the repository starts it', 'Database on the mainframe'])

    // a file that only a block of the overview names, with the mouse and from a page of a reader
    for (const one of [page, team.people[VICTOR]!.page]) {
      if (one !== page) await openShown(one, team, system.url(), named(one, 'CLMEOD01'))
      await named(one, 'CLMEOD01').click()
      await show(one, 'code').click()
      const files = sheet(one).locator('[data-box-place-open]')
      await expect(files).toHaveText(['jcl/CLMEOD01.jcl', 'cobol/CLMB010.cbl'])
      expect(await files.evaluateAll((links) => links.map((a) => new URL((a as HTMLAnchorElement).href).pathname))).toEqual(['jcl/CLMEOD01.jcl', 'cobol/CLMB010.cbl'].map((path) => `/${repository!.fullName}/blob/main/${path}`))
      await expect(files.first()).toHaveAttribute('target', '_blank')
      await expectNoSeriousViolations(one, { include: '[data-box-sheet]' })
    }
  })

  test('answers of three seconds: something is there meanwhile, and two presses do it once; answers that fail can be asked again', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [])
    const shop = await designShop(team, fakeGithub, 'SLO')
    await page.setViewportSize({ width: 1440, height: 900 })
    /** How the answers about the map come, and what was asked. */
    const answers = { afterMs: 3_000, isFailing: false }
    const asked: string[] = []
    await page.route(/\/spec-projects\/[^/]+\/design-map(\/|\?|$)/, async (route) => {
      asked.push(`${route.request().method()} ${new URL(route.request().url()).pathname.split('/design-map')[1]}`)
      if (answers.isFailing) return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'no' } } })
      await new Promise((resolve) => setTimeout(resolve, answers.afterMs))
      await route.continue()
    })
    const posted = () => asked.filter((one) => one.startsWith('POST'))
    await test.step('the map, and the pieces of a part', async () => {
      await page.goto(shop.url())
      await expect(page.locator('main [data-specs-skeleton]').first()).toBeVisible()
      await expect(map(page)).toBeVisible({ timeout: 20_000 })
      // it opens at once, with the pieces that the first answer named
      await named(page, 'Checkout service').dblclick()
      await expect(heading(page)).toHaveText('Checkout service', { timeout: 1_000 })
      await expect(map(page).locator('[data-inside]')).toHaveCount(4, { timeout: 1_000 })
      await holds(async () => [await heading(page).textContent(), await sheet(page).count()], ['Checkout service', 0], 500, 'the part that was pressed twice')
    })
    await test.step('Update from the code', async () => {
      await page.locator('[data-map-update]').dblclick()
      await expect(page.locator('[data-map-code-reading]')).toBeVisible()
      await expect(page.locator('[data-map-update]')).toHaveAttribute('aria-disabled', 'true')
      await expect(page.locator('[data-map-code-said]')).toBeVisible({ timeout: 30_000 })
      expect(posted()).toEqual(['POST /from-code'])
      await page.locator('[data-map-said-close]').click()
    })
    await test.step('a form', async () => {
      await add(page, 'part')
      await field(page, 'name').fill('Search')
      await send(page).dblclick()
      await expect(send(page)).toBeDisabled()
      await expect(said(page)).toBeVisible({ timeout: 20_000 })
      expect(posted()).toEqual(['POST /from-code', 'POST /changes'])
      await expect(named(page, 'Search')).toHaveCount(1, { timeout: 20_000 })
    })
    await test.step('it fails: Try again', async () => {
      team.owner.consoleGuard.allow(/status of 500/)
      answers.isFailing = true
      await page.goto(shop.url())
      const again = page.locator('main').getByRole('button', { name: en('specs.project.retry') }).first()
      await expect(again).toBeVisible()
      Object.assign(answers, { isFailing: false, afterMs: 0 })
      await again.click()
      await expect(map(page)).toBeVisible()
      // later: what is shown stays
      answers.isFailing = true
      const before = asked.length
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect.poll(() => asked.length).toBeGreaterThan(before)
      await holds(() => map(page).count(), 1, 800, 'the map')
    })
  })

  test('on a phone the list comes first; nothing goes sideways, and a thumb hits every button', async ({ browser, specsTeam, fakeGithub, page }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [])
    const shop = await designShop(team, fakeGithub, 'PHO')
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await page.context().storageState() })
    const phone = await context.newPage()
    const small = () => phone.locator('main, [data-side-sheet]').locator('button, a, select, input').evaluateAll((all) => all.flatMap((one) => {
      if (!one.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return []
      const r = one.getBoundingClientRect()
      // a link in a text is as high as its line, and what is for screen readers alone has no size
      if (r.width < 2 || r.bottom < 0 || r.top > window.innerHeight || getComputedStyle(one).display === 'inline') return []
      return r.height < 43.5 || r.width < 43.5 ? [`${one.getAttribute('aria-label') ?? one.textContent?.slice(0, 30)}: ${Math.round(r.width)} × ${Math.round(r.height)}`] : []
    }))
    for (const width of [390, 320])
      await test.step(`${width} px`, async () => {
        await phone.setViewportSize({ width, height: 844 })
        await phone.goto(shop.url())
        await expect(list(phone)).toBeVisible()
        expect(await sideways(phone)).toBe(0)
        expect(await small()).toEqual([])
        await row(phone, shop.ids['checkout-service']!).tap()
        await expect(list(phone).locator('ol [data-map-row]')).toHaveCount(4)
        expect(await sideways(phone)).toBe(0)
        expect(await small()).toEqual([])
        await expectNoSeriousViolations(phone)
        await way(phone, 'code').tap()
        await expect(sheet(phone).locator('[data-box-place]')).toBeVisible()
        expect(await sideways(phone)).toBe(0)
        expect(await small()).toEqual([])
        await phone.goBack()
        await expect(sheet(phone)).toHaveCount(0)
        // the name of the page has its room: the switch is in the menu
        expect(await phone.locator('[data-map-bar] h1').evaluate((h1) => h1.clientWidth >= (window.innerWidth > 350 ? h1.scrollWidth : 64))).toBe(true)
        await phone.locator('[data-map-take-button]').tap()
        await expect(view(phone, 'list')).toHaveAttribute('aria-checked', 'true')
        expect(await view(phone, 'map').evaluate((one) => one.getBoundingClientRect().height)).toBeGreaterThanOrEqual(43.5)
        await view(phone, 'map').tap()
        await expect(map(phone)).toBeVisible()
        expect(await faults(phone)).toEqual([])
        expect(await outOfSight(phone)).toEqual([])
        expect(await sideways(phone)).toBe(0)
        expect(await small()).toEqual([])
        // a tap on a box works there too
        await named(phone, 'Web shop').tap()
        await expect(sheet(phone)).toBeVisible()
      })
    await context.close()
  })

  test('@speed 12, 60 and 200 parts: at most twelve boxes until the rest is asked for, nothing on anything else, and it moves without a stop', async ({ page, browser, specsTeam }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, [])
    await page.setViewportSize({ width: 1440, height: 900 })
    for (const count of [12, 60, 200])
      await test.step(`${count} parts`, async () => {
        const big = await designs(team, parts(count), { key: `N${count}`, name: `${count} parts` })
        await openShown(page, team, big.url(), map(page))
        const { boxes } = await drawn(page)
        expect(boxes.length).toBeLessThanOrEqual(12)
        const groups = boxes.filter((b) => b.id.startsWith('group:'))
        const joined = groups.reduce((sum, b) => sum + Number(/^\d+/.exec(b.name)![0]), 0)
        expect(joined + boxes.length - groups.length).toBe(count)
        await expectSound(page)
        // all of them: each group opens in its place, which is in the address
        for (const { id } of groups) {
          await box(page, id).focus()
          await page.keyboard.press('Enter')
          await expect(box(page, id)).toHaveAttribute('aria-expanded', 'true')
        }
        await page.locator('[data-map-fit]').click()
        expect((await drawn(page)).boxes.filter((b) => !b.id.startsWith('group:'))).toHaveLength(count)
        expect(await faults(page)).toEqual([])
        await expectSound(page)
        if (groups.length > 0) {
          await reloadShown(page, team, map(page))
          expect((await drawn(page)).boxes.filter((b) => !b.id.startsWith('group:'))).toHaveLength(count)
        }
        if (count !== 60) return
        const all = (await map(page).boundingBox())!
        /** Pictures a second while it is dragged and made larger and smaller, as the browser drew them. */
        const measured = async (move: () => Promise<void>) => {
          await page.evaluate(() => {
            const seen: number[] = []
            const each = (now: number) => {
              seen.push(now)
              if ((window as { stopFrames?: boolean }).stopFrames !== true) requestAnimationFrame(each)
            }
            Object.assign(window, { stopFrames: false, frames: seen })
            requestAnimationFrame(each)
          })
          await move()
          return page.evaluate(() => {
            const w = window as unknown as { stopFrames: boolean; frames: number[] }
            w.stopFrames = true
            return ((w.frames.length - 1) * 1000) / (w.frames.at(-1)! - w.frames[0]!)
          })
        }
        const [x, y] = [all.x + 30, all.y + all.height / 2]
        const dragged = await measured(async () => {
          await page.mouse.move(x, y)
          await page.mouse.down()
          for (let i = 1; i <= 90; i++) await page.mouse.move(x + 3 * i, y + Math.sin(i / 8) * 60)
          await page.mouse.up()
        })
        const zoomed = await measured(async () => {
          await page.mouse.move(all.x + all.width / 2, all.y + all.height / 2)
          await page.keyboard.down('Control')
          for (let i = 0; i < 60; i++) await page.mouse.wheel(0, i < 30 ? -20 : 20)
          await page.keyboard.up('Control')
        })
        console.log(`[map-2] pictures a second with 60 boxes: ${dragged.toFixed(1)} dragged, ${zoomed.toFixed(1)} made larger and smaller`)
        if (await budgetCounts(page)) expect(Math.min(dragged, zoomed)).toBeGreaterThanOrEqual(50)
      })
  })

  test('on paper it is one page with the map alone, and it is saved as a picture', async ({ page, browser, browserName, specsTeam, fakeGithub }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [])
    const shop = await designShop(team, fakeGithub, 'PAP')
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, shop.url(`?part=${shop.ids['checkout-service']}`), map(page))
    await expect(map(page).locator('[data-inside]')).toHaveCount(4)
    await test.step('one page, light, also from a dark screen', async () => {
      await page.emulateMedia({ colorScheme: 'dark' })
      // only Chromium writes a PDF for a test
      if (browserName === 'chromium') {
        const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1')
        expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1)
        expect(/\/MediaBox\s*\[\s*0\s+0\s+841\.\d+\s+59[45]/.test(pdf)).toBe(true)
      }
      await page.emulateMedia({ colorScheme: 'dark', media: 'print' })
      await expect(page.locator('[data-print-sheet="design-map"]')).toContainText('Storefront checkout: Checkout service')
      await expect(page.locator('[data-map-paper]')).toBeVisible()
      await expect(map(page)).toBeHidden()
      expect(await page.locator('[data-map-paper] .map-outline').nth(1).evaluate((one) => getComputedStyle(one).fill)).toBe('rgb(255, 255, 255)')
      await page.emulateMedia({ media: null, colorScheme: 'light' })
    })
    await test.step('the browser is asked to print, and a file is saved', async () => {
      await page.evaluate(() => { window.print = () => { document.documentElement.dataset.printed = 'yes' } })
      await page.locator('[data-map-take-button]').click()
      await page.locator('[data-map-take="print"]').click()
      await expect(page.locator('html')).toHaveAttribute('data-printed', 'yes')
      const saved = page.waitForEvent('download')
      await page.locator('[data-map-take-button]').click()
      await page.locator('[data-map-take="picture"]').click()
      const file = await saved
      expect(file.suggestedFilename()).toMatch(/^PAP-.*\.png$/)
      const bytes = readFileSync(await savedAt(file))
      expect(bytes.subarray(1, 4).toString()).toBe('PNG')
      expect(bytes.readUInt32BE(16)).toBeGreaterThan(1200)
    })
  })
})
