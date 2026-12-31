/**
 * BIG-2 (#2266): reading and taking over pages on every screen, by keyboard, in every size of list, and from a long run; on the local stack with
 * the switch `specs.full_depth` (a fresh organisation per test; no model is needed).
 *
 * - **The screens**: 1440, 1280, 640 (a zoom of 200 %), 390 and 320 pixels, light and dark: nothing scrolls sideways, a thumb reaches every
 *   button, and the button that accepts the page stays in sight while the text scrolls.
 * - **By keyboard alone**, with less motion: from the list into a page, a word changed, a requirement left out, the page taken over, the next one.
 * - **Sizes**: a chat without a page, with one page, with 1,000 pages; names with 200 characters, umlauts, emoji, right-to-left text and `<b>`; a
 *   page of 100 KB.
 * - **A long run**: its pages from the run and from the dialog that creates an area.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { watchMotion } from './support/less-motion.ts'
import { storedMarkdown } from './support/spec-editor.ts'
import { clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { missedByThumb } from './support/thumb.ts'
import { chatWithPages, openPoint, runOfPages, shopPages, small, writeAfter, type Written } from './support/written-pages.ts'

const KEY = 'SHOP'
const OWNER = 'owner@acme.test'
const row = (page: Page, title: string) => page.locator('[data-page-to-take]').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
const reader = (page: Page) => page.locator('[data-written-page]')
const heading = (page: Page) => page.locator('[data-page-open] > header h2')
const accept = (page: Page) => page.locator('[data-page-accept]')

async function aProject(team: SpecsTeam) {
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const project = await createProject(team, { name: 'Alpine Outfitters', key: KEY })
  return { project, home: specsPaths.project(team.orgSlug, KEY) }
}
async function shop(team: SpecsTeam) {
  const { project, home } = await aProject(team)
  const against = await openPoint(team, project.id, 1, 'contradiction', 'The handbook lets a customer cancel until the order is shipped, the code refuses once it is paid')
  const unclear = await openPoint(team, project.id, 2, 'assumption', 'A basket is kept for 30 days')
  const chat = await chatWithPages(team, project.id, OWNER, [shopPages(against, unclear)])
  const list = `${home}/take-over?chat=${chat.chatId}`
  return { project, home, chat, list, page: (id: string) => `${list}&page=${chat.messageIds[0]}.${id}` }
}
const count = async (team: SpecsTeam, projectId: string) => (await clientOf(team).call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId }, query: { kind: 'feature' } })).items

test('nothing scrolls sideways from 1440 to 320 pixels, light and dark; a thumb reaches every button, and Accept stays in sight', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const { list, page: pageOf } = await shop(team)
  for (const [address, ready] of [[list, page.locator('[data-take-over-list="8"]')], [pageOf('p2'), reader(page)]] as const) {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(address)
    await expect(ready).toBeVisible()
    for (const width of [1440, 1280, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await expect(ready).toBeVisible()
      expect(await sideways(page), `${address} at ${width}`).toEqual([])
      if (width === 1280 || width === 390) for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        await expectNoSeriousViolations(page)
      }
      await page.emulateMedia({ colorScheme: 'light' })
      if (address !== list) {
        // in reach at the top of the text, and at its end
        await expect(accept(page)).toBeInViewport()
        await page.getByText('Returns of single items.').scrollIntoViewIfNeeded()
        await expect(accept(page)).toBeInViewport()
        await heading(page).scrollIntoViewIfNeeded()
      }
    }
  }
})

test('on a phone with a finger every button is large enough, and a page is read, changed and taken over', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { project, list } = await shop(team)
  const context = await browser.newContext({ storageState: await team.owner.page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const phone = await context.newPage()
  await phone.goto(list)
  await expect(phone.locator('[data-take-over-list="8"]')).toBeVisible()
  expect(await missedByThumb(phone)).toEqual([])
  await row(phone, 'Cancel an order').locator('[data-page-read]').tap()
  await expect(reader(phone)).toBeVisible()
  expect(await missedByThumb(phone)).toEqual([])
  await phone.locator('[data-page-choice="REQ-CAN-002"]').tap()
  await expect(phone.locator('[data-page-own]')).toBeVisible()
  expect(await missedByThumb(phone)).toEqual([])
  await accept(phone).tap()
  await expect(heading(phone)).toHaveText('Grace period')
  await expect(phone.locator('[data-take-over-said="taken"]')).toBeVisible()
  await expect(phone.locator('[data-take-over-said="taken"]')).toBeInViewport()
  expect(await missedByThumb(phone)).toEqual([])
  expect((await count(team, project.id)).map((d) => d.name)).toEqual(['cancel-an-order'])
  await context.close()
})

test('by keyboard alone, with less motion: into a page, a word changed, a requirement left out, taken over, and the next one is open', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { project, list } = await shop(team)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(list)
  await expect(page.locator('[data-take-over-list="8"]')).toBeVisible()
  const moved = await watchMotion(page)
  const press = async (key: string, until: () => Promise<boolean>, most = 60) => {
    for (let i = 0; i < most; i++) {
      if (await until()) return
      await page.keyboard.press(key)
    }
    throw new Error(`${key} did not reach it in ${most} presses`)
  }
  const isOn = (selector: string) => () => page.evaluate((s) => document.activeElement?.matches(s) === true, selector)
  await press('Tab', isOn('[data-page-read]'))
  await page.keyboard.press('Enter')
  await expect(heading(page)).toHaveText('Cancel an order')
  await expect(heading(page)).toBeFocused()
  await press('Tab', isOn('[data-written-page]'))
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  await page.keyboard.type(' Nobody has to call us.')
  await expect(page.locator('[data-page-own]')).toBeVisible()
  await press('Tab', isOn('[data-page-choice="REQ-CAN-002"]'))
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-page-choice="REQ-CAN-002"]')).toBeFocused()
  await press('Tab', isOn('[data-page-accept]'))
  await page.keyboard.press('Enter')
  await expect(heading(page)).toHaveText('Grace period')
  await expect(heading(page)).toBeFocused()
  const [made] = await count(team, project.id)
  const text = await storedMarkdown(team, made!.id)
  expect(text).toContain('Nobody has to call us.')
  expect(text).not.toContain('REQ-CAN-002')
  expect(await moved()).toEqual([])
})

test('no page, one page, and names with 200 characters, umlauts, emoji, right-to-left text and <b>', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { project, home } = await aProject(team)
  const none = await chatWithPages(team, project.id, OWNER, [[]], { title: 'Only talk' })
  await page.goto(`${home}/take-over?chat=${none.chatId}`)
  await expect(page.locator('[data-take-over-none]')).toBeVisible()
  await expectNoSeriousViolations(page)

  const one = await chatWithPages(team, project.id, OWNER, [[{ title: 'Order something', markdown: small('ORD', 'Order something') }]], { title: 'One page' })
  await page.goto(`${home}/take-over?chat=${one.chatId}`)
  await expect(page.locator('[data-take-over-title]')).toHaveText(en('specs.takeOver.written_one', { n: '1' }))
  await row(page, 'Order something').locator('[data-page-read]').click()
  await expect(page.locator('[data-page-step]')).toHaveCount(0)
  await accept(page).click()
  await expect(page.locator('[data-take-over-said="taken"]')).toBeVisible()

  const long = `Storno ${'überlanger Name '.repeat(20)}`.slice(0, 199).trim()
  const names = [long, 'Größe & Maß 📦', 'إلغاء الطلب', '<b>bold</b> <script>window.__ran = 1</script>', 'W'.repeat(180)]
  const chat = await chatWithPages(team, project.id, OWNER, [names.map((title, i): Written => ({ title, name: `odd-${i}`, summary: title, markdown: small(`OD${'ABCDE'[i]}`, title) }))], { title: `<b>${'x'.repeat(150)}</b>` })
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto(`${home}/take-over?chat=${chat.chatId}`)
    for (const title of names) await expect(row(page, title)).toBeVisible()
    expect(await sideways(page), `the list at ${width}`).toEqual([])
    await expectNoSeriousViolations(page)
    for (const i of names.keys()) {
      await page.goto(`${home}/take-over?chat=${chat.chatId}&page=${chat.messageIds[0]}.p${i + 1}`)
      await expect(heading(page)).toHaveText(names[i]!)
      await expect(reader(page)).toBeVisible()
      expect(await sideways(page), `${names[i]} at ${width}`).toEqual([])
    }
  }
  await accept(page).click()
  await expect(page.locator('[data-take-over-said="taken"]')).toBeVisible()
  expect(await page.evaluate(() => (window as { __ran?: number }).__ran)).toBeUndefined()
  expect((await count(team, project.id)).map((d) => d.title).sort()).toEqual(['Order something', 'W'.repeat(180)].sort())
})

test('1,000 pages are listed a hundred at a time, and a page of 100 KB is read, changed and taken over', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const { project, home } = await aProject(team)
  const many = Array.from({ length: 50 }, (_, a) => Array.from({ length: 20 }, (_, i): Written => ({ title: `Page ${a * 20 + i + 1}`, name: `page-${a * 20 + i + 1}`, markdown: small('PGE', `Do thing ${a * 20 + i + 1}`) })))
  const chat = await chatWithPages(team, project.id, OWNER, many, { title: 'A thousand pages' })
  const from = Date.now()
  await page.goto(`${home}/take-over?chat=${chat.chatId}`)
  await expect(page.locator('[data-take-over-list="1000"]')).toBeVisible()
  console.log(`1,000 pages stand there after ${Date.now() - from} ms`)
  await expect(page.locator('[data-page-to-take]')).toHaveCount(100)
  const more = page.locator('[data-take-over-more]')
  await more.click()
  await expect(page.locator('[data-page-to-take]')).toHaveCount(200)
  // the focus goes on where the new ones begin
  expect(await page.evaluate(() => document.activeElement?.closest('[data-page-to-take]') !== null)).toBe(true)
  await row(page, 'Page 150').locator('[data-page-take]').click()
  await expect(page.locator('[data-page-taken]')).toHaveCount(1)
  await expect(page.locator('[data-take-over-said="taken"]')).toBeInViewport()

  const long = `## Overview\n\nThe long page.\n\n## Requirements\n\n${Array.from({ length: 200 }, (_, i) => `### REQ-LNG-${String(i + 1).padStart(3, '0')}: Rule ${i + 1}\n\nAs a customer I want thing ${i + 1} so that ${'it is easy '.repeat(20)}.\n\n#### Acceptance Criteria\n\n${Array.from({ length: 5 }, (_, c) => `${c + 1}. WHEN a customer asks for thing ${i + 1} a ${c + 1}. time THE SYSTEM SHALL answer in ${c + 1} seconds.\n`).join('')}\n`).join('')}`
  expect(long.length).toBeGreaterThan(100_000)
  const big = await chatWithPages(team, project.id, OWNER, [[{ title: 'The long page', markdown: long }]], { title: 'A long page' })
  await page.goto(`${home}/take-over?chat=${big.chatId}&page=${big.messageIds[0]}.p1`)
  await expect(reader(page)).toBeVisible()
  await expect(page.locator('[data-page-choice]')).toHaveCount(200)
  const typed = Date.now()
  await writeAfter(page, 'The long page.', ' It is read by many.')
  console.log(`a letter in 100 KB takes ${Math.round((Date.now() - typed) / 20)} ms`)
  await page.locator('[data-page-choice="REQ-LNG-003"]').click()
  const pressed = Date.now()
  await accept(page).click()
  await expect(page.locator('[data-take-over-said="taken"]')).toBeVisible()
  console.log(`100 KB are taken over in ${Date.now() - pressed} ms`)
  const made = (await count(team, project.id)).find((d) => d.name === 'the-long-page')!
  const text = await storedMarkdown(team, made.id)
  expect(text).toContain('It is read by many.')
  expect(text).toContain('REQ-LNG-200')
  expect(text).not.toContain('REQ-LNG-003')
})

test('the pages of a long run: from the run and from the dialog that creates an area, and back', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { project, home, chat } = await shop(team)
  const { runId } = await runOfPages(team, project.id, chat, ['Ordering', 'Cancel an order', 'Pay for an order'])
  await page.goto(`${home}/recovery?run=${runId}`)
  await page.locator('[data-work-read-ready]').click()
  await expect(page.locator('[data-take-over-list="3"]')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/take-over\\?run=${runId}$`))
  await expectNoSeriousViolations(page)
  await row(page, 'Ordering').locator('[data-page-take]').click()
  await expect(page.locator('[data-page-taken]')).toHaveCount(1)
  await page.goBack()

  await page.locator('[data-work-rest] > summary').click()
  await page.locator('[data-recovery-area-press="create"]').click()
  await expect(page.locator('[data-recovery-made]')).toHaveCount(1)
  await expect(page.locator('dialog[open]')).toContainText(en('specs.recovery.create.textWhole'))
  await expectNoSeriousViolations(page)
  await page.locator('[data-recovery-read="pay-for-an-order"]').click()
  await expect(heading(page)).toHaveText('Pay for an order')
  await accept(page).click()
  await expect(heading(page)).toHaveText('Cancel an order')
  const docs = await count(team, project.id)
  expect(docs.map((d) => d.name).sort()).toEqual(['ordering', 'pay-for-an-order'])
  expect(await storedMarkdown(team, docs.find((d) => d.name === 'pay-for-an-order')!.id)).toContain('Pay for an order by card or on account')
})
