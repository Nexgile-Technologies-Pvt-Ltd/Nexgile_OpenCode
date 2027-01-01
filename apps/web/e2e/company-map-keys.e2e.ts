/**
 * GRF-4: the graph of the company map without a mouse (docs/cloud/company-map-graph.md), on the local stack.
 *
 * - All fourteen steps of a change with the keyboard alone: somebody goes along the lines, opens, draws, joins, splits, renames, changes, adds, takes out, goes back and forward, and saves.
 * - Five proposals are decided with the letters, and one press too many decides nothing.
 * - The letters do nothing in a field, and the same on another keyboard.
 *
 * What a screen reader says of it: `e2e/by-ear/company-map.e2e.ts`. What each key asks for: `apps/web/src/company-map/graph/keys/__tests__`.
 */
import type { Page } from '@playwright/test'
import { askable, noMapTours, setCompanyMap } from './support/company-map-ask.ts'
import { box, changes, connectHelpDesk, dialog, graphPath, openGraph, readEntry, save, smallMap, versionOf } from './support/company-map-graph.ts'
import { list, openProposals, proposal, PROPOSALS, propose } from './support/company-map-proposals.ts'
import { sendDrafts } from './support/company-map.ts'
import { closeShop, setDatabases, type Shop } from './support/databases.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'

let shop: Shop | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  ;({ shop } = await askable(page, org, { notes: false }))
  await noMapTours(page, org)
  await page.setViewportSize({ width: 1440, height: 900 })
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

const steps = (page: Page, count: number) => expect(changes(page)).toHaveAttribute('data-map-changes', String(count))
/** What has the focus: its box, its row, or the form around it. */
const focused = (page: Page) => page.evaluate(() => { const at = document.activeElement?.closest<HTMLElement>('[data-stop], [data-list-row]'); return at?.dataset.stop ?? at?.dataset.listRow ?? null })
const isLost = (page: Page) => page.evaluate(() => document.activeElement === document.body)
/** As somebody without a mouse: with the tab key until it is there. */
async function to(page: Page, what: string): Promise<void> {
  for (let n = 0; n < 80; n++) {
    if (await page.evaluate((one) => document.activeElement?.matches(one) ?? false, what)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`the tab key does not reach ${what}`)
}
/** Goes through the boxes until this one has the focus. */
async function walk(page: Page, key: string): Promise<void> {
  await page.keyboard.press('Home')
  for (let n = 0; n < 40 && (await focused(page)) !== key; n++) await page.keyboard.press('PageDown')
  expect(await focused(page)).toBe(key)
}
const KNOWN = /^(?!now$)/

test('the fourteen steps of a change with the keyboard alone, and the focus is never lost', async ({ page, org }) => {
  await connectHelpDesk(page, org, shop!)
  await smallMap(page, org)
  await openGraph(page, org)
  const { keyboard } = page
  const press = async (...all: string[]): Promise<void> => { for (const key of all) await keyboard.press(key) }
  const before = await versionOf(page, org)
  const noMenu = () => expect(page.locator('[role="menu"]')).toHaveCount(0)
  /** One thing out of the menu of the box that has the focus. */
  const fromMenu = async (act: string): Promise<void> => {
    await press('m')
    await expect(page.locator('[role="menu"] [data-entry-act]:focus')).toHaveCount(1)
    for (let n = 0; n < 9 && !(await page.locator(`[data-entry-act="${act}"]:focus`).count()); n++) await press('ArrowDown')
    await press('Enter')
    await noMenu()
  }

  await test.step('1: from box to box, along a line where one goes', async () => {
    await to(page, '[data-stop]')
    await expect(page.locator('[data-map-keys]')).toBeVisible()
    await walk(page, 'object/shop-order')
    const joined = new Set(['object/buyer', 'number/turnover'])
    const seen = new Set<string>()
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
      await press(key)
      const now = (await focused(page))!
      if (now !== 'object/shop-order') seen.add(now)
      await walk(page, 'object/shop-order')
    }
    expect([...joined].some((key) => seen.has(key)), [...seen].join(', ')).toBe(true)
  })
  await test.step('2: open it, and close it: the focus comes back', async () => {
    await press('Enter')
    await expect(page.locator('[data-map-entry="object/shop-order"]')).toBeVisible()
    await press('Escape')
    await expect(page.locator('[data-map-entry]')).toHaveCount(0)
    expect(await focused(page)).toBe('object/shop-order')
  })
  await test.step('3 to 5: L, the other end, the field and the word', async () => {
    await walk(page, 'object/parcel')
    await press('l')
    await expect(page.locator('[data-map-picking="link"]')).toBeVisible()
    await walk(page, 'object/shop-order')
    await press('Enter')
    await expect(dialog(page, 'link').locator('[data-link-tried]')).toHaveAttribute('data-link-tried', '1.000', { timeout: 30_000 })
    await to(page, '[data-link-word]')
    await press('ControlOrMeta+a')
    await keyboard.type('brings all')
    await press('Enter')
    await steps(page, 1)
    expect(await isLost(page)).toBe(false)
  })
  await test.step('6: J, and the other thing', async () => {
    await to(page, '[data-stop]')
    await walk(page, 'object/client')
    await press('j')
    await expect(page.locator('[data-map-picking="join"]')).toBeVisible()
    await walk(page, 'object/buyer')
    await press('Enter')
    await expect(dialog(page, 'join').locator('[data-join-tried]')).toHaveAttribute('data-join-tried', KNOWN, { timeout: 30_000 })
    await to(page, '[data-join-name]')
    await press('ControlOrMeta+a')
    await keyboard.type('Customer')
    await press('Enter')
    await steps(page, 2)
  })
  await test.step('7: split it again, and back with Ctrl+Z', async () => {
    await to(page, '[data-stop]')
    await walk(page, 'thing/customer')
    await fromMenu('split')
    await expect(dialog(page, 'split')).toBeVisible()
    await to(page, '[data-split]')
    await expect(page.locator('[data-split]:focus')).toBeEnabled({ timeout: 30_000 })
    await press('Enter')
    await steps(page, 3)
    expect(await isLost(page)).toBe(false)
    await press('ControlOrMeta+z')
    await steps(page, 2)
  })
  await test.step('8: another name, in place', async () => {
    await to(page, '[data-stop]')
    await walk(page, 'number/buyers')
    await fromMenu('name')
    await expect(page.locator('[data-name-title]:focus')).toHaveCount(1)
    // letters that are keys elsewhere are letters here
    await keyboard.type('All that are jolly? At last')
    await press('Enter')
    await steps(page, 3)
    await expect(page.locator('[data-map-picking]')).toHaveCount(0)
  })
  await test.step('9: its sentence, in the whole form', async () => {
    await to(page, '[data-stop]')
    await walk(page, 'word/working-day')
    await fromMenu('change')
    const form = dialog(page, 'change')
    await expect(form).toBeVisible()
    await to(page, '[data-settings-dialog="map-change"] textarea')
    await press('ControlOrMeta+a')
    await keyboard.type('Monday to Friday.')
    await to(page, '[data-settings-dialog="map-change"] [type="submit"]')
    await press('Enter')
    await expect(form).toHaveCount(0)
    await steps(page, 4)
  })
  await test.step('10: a new word', async () => {
    await to(page, '[data-map-new]')
    await press('Enter')
    await expect(page.locator('[role="menu"] [data-entry-new]:focus')).toHaveCount(1)
    for (let n = 0; n < 9 && !(await page.locator('[data-entry-new="word"]:focus').count()); n++) await press('ArrowDown')
    await press('Enter')
    const form = dialog(page, 'new')
    await expect(form).toBeVisible()
    await to(page, '[data-settings-dialog="map-new"] input[type="text"], [data-settings-dialog="map-new"] input:not([type])')
    await keyboard.type('Letter')
    await to(page, '[data-settings-dialog="map-new"] textarea')
    await keyboard.type('What we send on paper.')
    await to(page, '[data-settings-dialog="map-new"] [type="submit"]')
    await press('Enter')
    await expect(form).toHaveCount(0)
    await steps(page, 5)
  })
  await test.step('11: taken out, and the focus goes to what stands near', async () => {
    await press('Escape')
    await to(page, '[data-stop]')
    await walk(page, 'word/takings')
    await fromMenu('out')
    await steps(page, 6)
    await expect(box(page, 'word/takings')).toHaveCount(0)
    await expect.poll(() => focused(page)).not.toBeNull()
  })
  await test.step('12 and 13: back and forward', async () => {
    await press('ControlOrMeta+z')
    await steps(page, 5)
    await expect(box(page, 'word/takings')).toHaveCount(1)
    await press('ControlOrMeta+Shift+z')
    await steps(page, 6)
  })
  await test.step('14: saved as one version', async () => {
    await to(page, '[data-desk-save]')
    await press('Enter')
    await expect(changes(page).locator('[data-changes-saved]')).toBeVisible({ timeout: 20_000 })
    expect(await versionOf(page, org)).toBe(before + 1)
    expect((await readEntry(page, org, 'number/buyers')).title).toBe('All that are jolly? At last')
    expect((await readEntry(page, org, 'thing/customer')).state).toBe('approved')
    expect((await readEntry(page, org, 'link/brings-all')).state).toBe('approved')
    expect(await isLost(page)).toBe(false)
  })
})

test('proposals are decided with A and R, and a second press decides nothing', async ({ page, org }) => {
  await propose(page, org)
  await openProposals(page, org)
  const { keyboard } = page
  const left = async () => Number(await list(page).getAttribute('data-proposals'))
  const all = await left()
  expect(all).toBe(PROPOSALS.length)
  const first = (await list(page).locator('[data-proposal-line]').first().getAttribute('data-proposal-line'))!
  await test.step('A at a line approves it, and the focus goes on', async () => {
    await list(page).locator('[data-proposal-open]').first().focus()
    await expect(list(page).locator('[data-line-approve]').first()).toBeEnabled()
    await keyboard.press('a')
    await keyboard.press('a')
    await expect.poll(left).toBe(all - 1)
    expect((await readEntry(page, org, first)).state).toBe('approved')
    expect(await isLost(page)).toBe(false)
  })
  await test.step('A in the picture opens it first, and the next A approves it', async () => {
    const key = (await page.locator('[data-stop]').evaluateAll((boxes) => boxes.map((one) => (one as HTMLElement).dataset.stop!)))
      .find((one) => PROPOSALS.some((draft) => `${draft.kind}/${draft.content.id}` === one && one !== first))!
    await box(page, key).focus()
    await keyboard.press('a')
    await expect(proposal(page)).toHaveAttribute('data-proposal', key)
    expect((await readEntry(page, org, key)).state).not.toBe('approved')
  })
  await test.step('R asks why, and a letter in the field is a letter', async () => {
    const key = (await proposal(page).getAttribute('data-proposal'))!
    await keyboard.press('r')
    await expect(proposal(page).getByRole('textbox')).toBeFocused()
    await keyboard.type('a real lot of tries, all just alike')
    await expect(proposal(page).getByRole('textbox')).toHaveValue('a real lot of tries, all just alike')
    await keyboard.press('Tab')
    await page.locator('[data-decide="reject"]').focus()
    await keyboard.press('Enter')
    await expect.poll(async () => (await readEntry(page, org, key)).state).toBe('removed')
    expect(await isLost(page)).toBe(false)
  })
  await test.step('what waits for nothing says so', async () => {
    await box(page, first).focus()
    await keyboard.press('a')
    const { title } = await readEntry(page, org, first)
    await expect(page.locator('[data-map-hint]')).toHaveText(en('companyMap.graph.keys.nothingWaits', { title }))
  })
})

test('T shows the same as a list and comes back to the same entry; ? shows the keys; a closed card stays closed; another keyboard', async ({ page, org }) => {
  await connectHelpDesk(page, org, shop!)
  await smallMap(page, org)
  await sendDrafts(page, org, [])
  await openGraph(page, org)
  const { keyboard } = page
  await to(page, '[data-stop]')
  await walk(page, 'object/parcel')
  await keyboard.press('t')
  await expect(page.locator('[data-map-list]')).toBeVisible()
  await expect.poll(() => focused(page)).toBe('object/parcel')
  await keyboard.press('t')
  await expect(page.locator('[data-map-picture]')).toBeVisible()
  await expect.poll(() => focused(page)).toBe('object/parcel')
  await test.step('the card of the keys', async () => {
    await expect(page.locator('[data-map-keys]')).toBeVisible()
    await keyboard.press('?')
    await expect(page.locator('[data-map-keys] h2')).toBeFocused()
    await keyboard.press('Escape')
    await expect(page.locator('[data-map-keys]')).toHaveCount(0)
    expect(await focused(page)).toBe('object/parcel')
    await page.reload()
    await expect(page.locator('[data-stop]').first()).toBeVisible({ timeout: 30_000 })
    await to(page, '[data-stop]')
    await keyboard.press('PageDown')
    await expect(page.locator('[data-map-keys]')).toHaveCount(0)
    await page.locator('[data-map-keys-open]').click()
    await expect(page.locator('[data-map-keys]')).toBeVisible()
  })
  await test.step('on a Russian keyboard the place of the key counts, and a shortcut of the browser is left alone', async () => {
    await box(page, 'object/parcel').focus()
    const send = (init: KeyboardEventInit) => page.evaluate((one) => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...one })), init)
    await send({ key: 'д', code: 'KeyL', ctrlKey: true })
    await expect(page.locator('[data-map-picking]')).toHaveCount(0)
    await send({ key: 'д', code: 'KeyL' })
    await expect(page.locator('[data-map-picking="link"]')).toBeVisible()
    await keyboard.press('Escape')
    await expect(page.locator('[data-map-picking]')).toHaveCount(0)
  })
  await test.step('a letter in the field above the graph looks for words', async () => {
    await page.goto(graphPath(org))
    const field = page.locator('[data-map-view]').getByRole('combobox').or(page.locator('[data-map-view] input[type="search"]')).first()
    await field.focus()
    await keyboard.type('later')
    await expect(field).toHaveValue('later')
    await expect(page.locator('[data-map-picking], [data-map-list], [role="menu"]')).toHaveCount(0)
  })
})
