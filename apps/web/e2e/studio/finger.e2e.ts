/**
 * Studio on a tablet and on a phone, with the finger alone (#1351): what the keys and the mouse do has to be there for a hand without them.
 * Pulling a step with a finger is in `pull.e2e.ts`.
 */
import type { Browser, Page } from '@playwright/test'
import { copyElsewhere } from '../support/clipboard.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { codePath, filesOf, REFUND, saved, text } from './support/code.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { closeStudio, expectNoSidewaysScroll, openStudio } from './support/studio.ts'
import { active, APPROVERS, approvers, cells, editor, ROWS, tablesPath } from './support/tables.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => closeStudio(page.request, org))

const TABLET = { width: 820, height: 1100 }
const PHONE = { width: 390, height: 700 }

/** The person of `page` takes a device without a mouse. Firefox has no such mode in Playwright, but it takes taps. */
async function handOf(page: Page, browser: Browser, viewport: { width: number; height: number }): Promise<Page> {
  const isMobile = browser.browserType().name() === 'firefox' ? undefined : true
  const context = await browser.newContext({ storageState: await page.context().storageState(), viewport, hasTouch: true, isMobile, baseURL: test.info().project.use.baseURL })
  return context.newPage()
}

test('two fingers change the size of the picture and take it along, and the page stays as it is', async ({ page, org, browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium takes two fingers from a test')
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const hand = await handOf(page, browser, TABLET)
  await hand.goto(projectPath(org, project, { workflow: 'refund' }))
  const picture = hand.locator('[data-canvas-picture]')
  const card = hand.locator('[data-step="invoice"]')
  await expect(card).toBeVisible()
  const zoom = async () => Number(await picture.getAttribute('data-zoom'))
  const boxOf = (step: string) => hand.locator(`[data-step="${step}"]`).evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect()
    return { x: left + width / 2, y: top + height / 2, width }
  })
  const touch = await hand.context().newCDPSession(hand)
  type At = { x: number; y: number }
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...touchPoints: At[]) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: touchPoints.map((at, id) => ({ ...at, id })) })
  const move = async (from: [At, At], to: [At, At]) => {
    for (let part = 1; part <= 10; part++) await send('touchMove', ...from.map((at, index) => ({ x: at.x + ((to[index]!.x - at.x) * part) / 10, y: at.y + ((to[index]!.y - at.y) * part) / 10 })))
  }
  const apart = ({ x, y }: At, by: number): [At, At] => [{ x: x - by, y }, { x: x + by, y }]

  // Apart: larger, around what is between the fingers. The first finger rests on a card longer than a press that holds a step.
  const first = await zoom()
  const middle = await boxOf('invoice')
  await send('touchStart', apart(middle, 60)[0])
  await send('touchStart', ...apart(middle, 60))
  await hand.waitForFunction((from) => performance.now() > from + 600, await hand.evaluate(() => performance.now()))
  await expect(hand.locator('[data-held-step]')).toHaveCount(0)
  await move(apart(middle, 60), apart(middle, 90))
  await expect.poll(zoom).toBeCloseTo(first * 1.5, 1)
  const larger = await boxOf('invoice')
  expect(Math.abs(larger.x - middle.x)).toBeLessThan(6)
  expect(Math.abs(larger.y - middle.y)).toBeLessThan(6)
  expect(larger.width / middle.width).toBeCloseTo(1.5, 1)
  // Beside each other they take the picture along
  await move(apart(middle, 90), apart({ x: middle.x - 60, y: middle.y - 80 }, 90))
  await expect.poll(async () => Math.abs((await boxOf('invoice')).x - (larger.x - 60))).toBeLessThan(6)
  expect(Math.abs((await boxOf('invoice')).y - (larger.y - 80))).toBeLessThan(6)
  await send('touchEnd')
  expect(await hand.evaluate(() => window.visualViewport!.scale)).toBe(1)
  await expect(hand.locator('[data-step-form]')).toHaveCount(0)

  // Together: smaller, down to the smallest size and no further
  const at = await boxOf('invoice')
  await send('touchStart', ...apart(at, 200))
  await move(apart(at, 200), apart(at, 10))
  await send('touchEnd')
  await expect(hand.locator('[data-zoom-out]')).toBeDisabled()
  const smallest = await zoom()
  await hand.locator('[data-zoom-in]').tap()
  await expect.poll(zoom).toBeGreaterThan(smallest)

  // One finger scrolls as before
  await hand.locator('[data-zoom-full]').tap()
  await expect.poll(zoom).toBe(1)
  const start = await boxOf('invoice')
  await send('touchStart', start)
  for (let by = 10; by <= 100; by += 10) await send('touchMove', { x: start.x, y: start.y - by })
  await send('touchEnd')
  await expect.poll(async () => (await boxOf('invoice')).y).toBeLessThan(start.y - 40)
  await hand.context().close()
})

test('a step that cannot go up says why when it is pressed, and goes down', async ({ page, org, browser }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const hand = await handOf(page, browser, PHONE)
  await hand.goto(projectPath(org, project, { workflow: 'refund' }))
  await hand.locator('[data-step="read-letter"]').tap()
  const why = hand.locator('[data-step-why-not]')
  await expect(hand.locator('[data-step-do="up"]')).toBeVisible()
  await expect(why).toBeEmpty()
  // It counts as disabled, and Playwright would wait for the end of that
  await expect(hand.locator('[data-step-do="up"]')).toBeDisabled()
  await hand.locator('[data-step-do="up"]').tap({ force: true })
  await expect(why).toHaveText(en('studio.edit.step.upNot'))
  await expect(why).toBeInViewport()
  await expectNoSidewaysScroll(hand, 'a step that cannot go up')
  await hand.locator('[data-step-do="down"]').tap()
  await expect(why).toBeEmpty()
  await expect.poll(() => hand.locator('[data-step]').evaluateAll((all) => all.slice(0, 2).map((one) => one.getAttribute('data-step')))).toEqual(['invoice', 'read-letter'])
  await hand.context().close()
})

test('in the text: what a word means, what fits, and undo, each with a tap', async ({ page, org, browser }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const hand = await handOf(page, browser, PHONE)
  await hand.goto(codePath(org, project, REFUND))
  const tool = (name: string) => hand.locator(`[data-code-tool="${name}"]`)
  const line = (words: string) => text(hand, REFUND).locator('.cm-line', { hasText: words }).first()
  const about = hand.locator('.cm-tooltip:not(.cm-tooltip-autocomplete):has(.cm-about, .cm-about-title)')
  await expect(line('time_zone')).toBeVisible()
  await expect(tool('undo')).toBeDisabled()
  await expect(tool('redo')).toBeDisabled()
  // The keys are of no use here, and are said to whoever has them connected
  if (browser.browserType().name() !== 'firefox') await expect(hand.getByText(en('studio.code.hints.keys'))).toBeHidden()

  await line('time_zone').tap({ position: { x: 30, y: 8 } })
  await tool('about').tap()
  await expect(about).toContainText('time_zone')
  await expect(text(hand, REFUND)).toBeFocused()
  await expectNoSidewaysScroll(hand, 'the meaning of a word')
  // A place without a meaning says so, and does not look like a broken button
  await line('# Two letters').tap({ position: { x: 60, y: 8 } })
  await expect(about).toHaveCount(0)
  await tool('about').tap()
  await expect(about).toHaveText(en('studio.code.hints.unknown'))
  await tool('fits').tap()
  await expect(about).toHaveText(en('studio.code.hints.none'))

  await line('time_zone').tap({ position: { x: 300, y: 8 } })
  await hand.keyboard.type('X')
  await expect(line('time_zone')).toHaveText('time_zone: Europe/BerlinX')
  await tool('undo').tap()
  await expect(line('time_zone')).toHaveText('time_zone: Europe/Berlin')
  await tool('redo').tap()
  await expect(line('time_zone')).toHaveText('time_zone: Europe/BerlinX')
  await tool('undo').tap()
  await expect(tool('undo')).toBeDisabled()

  await hand.keyboard.press('Enter')
  await tool('fits').tap()
  const list = hand.getByRole('listbox', { name: en('studio.code.hints.list') })
  await expect(list).toBeVisible()
  await list.getByRole('option', { name: /^description/ }).tap()
  await expect(line('description')).toBeVisible()
  await hand.keyboard.type('Money back')
  await hand.locator('[data-save-code]').tap()
  await saved(hand, 2)
  expect((await filesOf(page, org, project)).files.get(REFUND)).toContain('time_zone: Europe/Berlin\ndescription: Money back\n')
  await hand.context().close()
})

test('a table takes cells of a spreadsheet with a tap, and says when the browser does not let it', async ({ page, org, browser, browserName }) => {
  const project = await makeProject(page.request, org, 'Refunds', [...example('refund').filter(({ path }) => path !== APPROVERS), approvers(ROWS)])
  const hand = await handOf(page, browser, PHONE)
  await hand.goto(tablesPath(org, project, { rule: 'who-approves' }))
  await expect(editor(hand)).toBeVisible()
  const told = hand.locator('[data-table-told]')
  await hand.locator('[data-table-row="small"] [data-cell]').nth(1).tap()
  if (browserName === 'chromium') {
    await hand.locator('[data-table-tool="paste"]').tap()
    await expect(told).toHaveText(en('studio.tables.told.notPasted'))
    await hand.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await copyElsewhere(hand, '< 2000\tnew\n2000 .. 4000\tknown\n')
    await hand.locator('[data-table-tool="paste"]').tap()
    await expect(told).toContainText('2')
    await expect.poll(async () => (await cells(hand, 'small')).slice(1, 3)).not.toEqual(['', ''])
  }
  // The first tap chooses a cell, and the second one opens it for the letters
  const cell = hand.locator('[data-table-row="middle"] [data-cell]').last()
  await cell.scrollIntoViewIfNeeded()
  await cell.tap()
  await expect(active(hand)).toHaveAttribute('data-mode', 'ready')
  await active(hand).tap()
  await expect(active(hand)).toHaveAttribute('data-mode', 'editing')
  await hand.keyboard.type('by hand')
  await hand.locator('[data-table-row="large"] [data-cell]').last().tap()
  await expect.poll(async () => (await cells(hand, 'middle')).at(-1)).toBe('by hand')
  await expectNoSidewaysScroll(hand, 'a table on a phone')
  await hand.context().close()
})

test('on the map a finger beside the tick box ticks it, and does not open the entry', async ({ page, org, browser }) => {
  const project = await makeProject(page.request, org, 'Everything', example('everything'))
  const hand = await handOf(page, browser, PHONE)
  await hand.goto(`${projectPath(org, project)}/map`)
  const row = hand.locator('[data-map-row]').filter({ has: hand.getByRole('checkbox') }).first()
  await row.scrollIntoViewIfNeeded()
  const { width, height } = (await row.locator('label').boundingBox())!
  expect(width).toBeGreaterThanOrEqual(32)
  expect(height).toBeGreaterThanOrEqual(44)
  const before = hand.url()
  await row.tap({ position: { x: 6, y: height - 8 } })
  await expect(row.getByRole('checkbox')).toBeChecked()
  expect(hand.url()).toBe(before)
  await hand.context().close()
})
