/**
 * EAS-1: the page of the features with `specs.full_depth` on for the team's organisation (without it, `specs-features.e2e.ts` walks the page as it was).
 *
 * - 26 features stand on a laptop's screen, without paths and without tiles; each says what it is about, how much there is, how far the work is, what is
 *   flagged and how complete it is. The sentence at the top, the button beside it and the menu are filters; the address keeps them, and the way back.
 * - Nothing is lost: each address that was a tile, and each thing that could be done on the page before, is reached in two presses at most.
 * - Details: everything that left the list, moving, renaming and deleting there, with the mouse and with the keyboard alone.
 * - Roles: a Viewer changes nothing; somebody with one part of the project counts and finds that part alone; a guest who was given one feature reads that
 *   page and no list; another organisation is told nothing.
 * - Two people rename the same feature at the same moment: the second one is told what it is called now, and says which name holds.
 * - When the numbers cannot be read or come late the list is there without them. Another person's feature appears while one looks.
 * - Corner cases: no feature, one, a tree of five levels with filters, names of 200 letters, from right to left and with `<b>`; 1,000 features under a second.
 * - 390 and 320 px, light and dark, axe.
 * - The page of one feature begins with its text; what stood above it is beside it.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { budgetCounts } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { manyFeatures, putFeatures, SHOP } from './support/feature-rows.ts'
import { openStill, overflow, pressesToEach, rowsShown } from './support/measure.ts'
import { savedText, savedWord } from './support/document-files.ts'
import { hasTool, pressTool } from './support/own-bar.ts'
import { showTab } from './support/side-panel.ts'
import { p95 } from './support/spec-editor.ts'
import { closeGuests, letIn } from './support/specs-guests.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type GuardedTeam, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const SUPPLIER = 'member@acme.test'
const OUTSIDER = 'owner@globex.test'

const words = (key: string, values?: Record<string, string | number>) => en(`specs.features.depth.${key}`, values as Record<string, string>)
const row = (page: Page, name: string) => page.locator(`[data-feature-row="${name}"]`)
const rows = (page: Page) => page.locator('[data-feature-row]')
const part = (page: Page, id: 'all' | 'complete' | 'flags') => page.locator(`[data-features-part="${id}"]`)
const details = (page: Page) => page.locator('[data-feature-about]')
const depth = (page: Page, name: string) => row(page, name).locator('[data-depth]')
const names = (page: Page) => rows(page).evaluateAll((all) => all.map((one) => one.getAttribute('data-feature-row')))
const focused = (page: Page) => page.evaluate(() => document.activeElement?.closest('[data-feature-row]')?.getAttribute('data-feature-row') ?? document.activeElement?.tagName)
const featuresOf = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/features`

const turn = (team: SpecsTeam, isOn: boolean) => setFlag('specs.full_depth', '--enabled', 'true', ...(isOn ? ['--allow-org', team.orgSlug] : ['--deny-org', team.orgSlug]))
const open = (page: Page, team: SpecsTeam & GuardedTeam, key: string, query = '') => openShown(page, team, `${featuresOf(team, key)}${query}`, page.locator('[data-depth]').first())
async function check(page: Page, menu: 'filter' | 'show', ...ids: string[]): Promise<void> {
  await page.locator(`[data-checks="${menu}"]`).click()
  for (const id of ids) await page.locator(`[data-check="${id}"]`).click()
  await page.keyboard.press('Escape')
  await expect(page.locator(`[data-checks-menu="${menu}"]`)).toHaveCount(0)
}

test('26 features on a laptop: what there is and what is open; the filters, the way there and back, and a project without a feature', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  await turn(team, true)
  const project = await createProject(team, { name: 'Alpine Outfitters shop', key: 'SHOP' })
  await page.setViewportSize({ width: 1440, height: 900 })

  // nothing there yet: what to do first
  await openShown(page, team, featuresOf(team, 'SHOP'), page.locator('[data-features-empty]'))
  await expect(page.locator('[data-features-empty] [data-new-feature]')).toBeVisible()
  await expect(page.locator('[data-features-sentence], [data-feature-tree-controls]')).toHaveCount(0)

  await putFeatures(team, project, SHOP)
  await open(page, team, 'SHOP')
  expect(await rowsShown(page, '[data-feature-row]')).toBe(26)
  await expect(page.locator('[data-feature-links]')).toHaveCount(0)
  await expect(page.locator('[data-features-list]')).not.toContainText('.nexgile/')
  await expect(page.locator('[data-features-list]')).not.toContainText('apps/shop')
  await expect(page.locator('[data-features-sentence]')).toHaveText('26 features, 20 complete, 7 flags to decide')
  await expect(page.locator('.specs-project-header')).toContainText('180 requirements, 1,380 criteria')

  // one line for each: letters, name, sentence, how much, how far, flags, how complete
  await expect(row(page, 'basket')).toContainText('BAS')
  await expect(row(page, 'basket')).toContainText('Keeps what a customer wants to buy, also on another device.')
  await expect(row(page, 'basket').locator('.in-depth-counts')).toHaveText('9 requirements, 61 criteria')
  await expect(row(page, 'basket').locator('.in-depth-work')).toHaveText(words('work.built'))
  await expect(row(page, 'basket').locator('[data-feature-flags]')).toHaveText('1 flag')
  await expect(depth(page, 'basket')).toHaveText('1 open')
  await expect(depth(page, 'returns')).toHaveText(words('state.complete'))
  // a feature with others below it stands for all of them
  await expect(depth(page, 'basket-and-checkout')).toHaveText('9 open')
  await expect(row(page, 'basket-and-checkout').locator('.in-depth-counts')).toHaveText('55 requirements, 500 criteria')
  // and each of the columns is read out in words
  await expect(row(page, 'basket').locator('.sr-only').first()).toHaveText('(BAS, 9 requirements, 61 criteria, built, 1 flag, 1 open, last changed 5 minutes ago)')
  await expectNoSeriousViolations(page)

  // each part of the sentence is a filter; a feature that only stands above a hit stays, grey
  await part(page, 'flags').click()
  await expect(page).toHaveURL(/\?only=flags$/)
  expect(await names(page)).toEqual(['basket-and-checkout', 'basket', 'pay-for-an-order', 'failed-payment-retry', 'orders', 'cancel-an-order'])
  await expect(row(page, 'orders')).toHaveAttribute('data-feature-above', '')
  await expect(row(page, 'basket')).not.toHaveAttribute('data-feature-above')
  await expect(part(page, 'flags')).toHaveAttribute('aria-pressed', 'true')
  await part(page, 'flags').click()
  await expect(rows(page)).toHaveCount(26)
  await part(page, 'complete').click()
  // the complete ones, and Basket and checkout and Orders above some of them
  await expect(rows(page)).toHaveCount(22)
  await part(page, 'all').click()
  await expect(rows(page)).toHaveCount(26)
  await expect(page).toHaveURL(/\/features$/)

  // what is open: found, opened, and back to the list as it was
  await page.locator('[data-feature-only-open]').click()
  await expect(page.locator('[data-feature-only-open]')).toHaveText(words('onlyOpen', { number: '4' }))
  await check(page, 'filter', 'flags')
  await page.locator('[data-feature-view="open"]').check({ force: true })
  await expect(page).toHaveURL(/\?only=open,flags&view=open$|\?view=open&only=open,flags$/)
  expect((await names(page)).slice(0, 2)).toEqual(['basket-and-checkout', 'pay-for-an-order'])
  await row(page, 'failed-payment-retry').getByRole('link').first().click()
  await expect(page.locator('[data-project-doc="failed-payment-retry"]')).toBeVisible({ timeout: 30_000 })
  await page.goBack()
  await expect(rows(page)).toHaveCount(6)
  await expect(page.locator('[data-feature-view="open"]')).toBeChecked()
  expect(await focused(page)).toBe('failed-payment-retry')
  await reloadShown(page, team, page.locator('[data-depth]').first())
  await expect(rows(page)).toHaveCount(6)

  // no feature is like that: one press shows them all again
  await page.locator('[data-feature-filter]').fill('basket & <b>')
  await expect(page.locator('[data-features-no-match]')).toBeVisible()
  await page.locator('[data-features-no-match]').getByRole('button').click()
  await expect(rows(page)).toHaveCount(26)
  // its letters find it too
  await page.locator('[data-feature-filter]').fill('REQ-CAN')
  await expect(rows(page)).toHaveCount(2)
  await page.locator('[data-feature-filter]').fill('')

  // Show: kept for the person, in every project
  await check(page, 'show', 'code', 'changed')
  await expect(row(page, 'basket').locator('[data-feature-code]')).toHaveText('…/basket/part-1.ts +2')
  await expect(row(page, 'basket').locator('time')).toHaveCount(0)
  await reloadShown(page, team, page.locator('[data-depth]').first())
  await expect(row(page, 'basket').locator('[data-feature-code]')).toBeVisible()
  await check(page, 'show', 'code', 'changed')
  await expect(row(page, 'basket').locator('[data-feature-code]')).toHaveCount(0)

  // in the dark
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectNoSeriousViolations(page)
})

test('nothing is lost: with the switch off the page is as it was; with it on each of its ways takes two presses at most, and the tools of the last month stay near', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  await turn(team, false)
  const project = await createProject(team, { name: 'Alpine Outfitters shop', key: 'SHOP' })
  await putFeatures(team, project, SHOP.slice(0, 7))
  const tiles = page.locator('[data-feature-links] a')
  await openShown(page, team, featuresOf(team, 'SHOP'), tiles.first())
  await expect(page.locator('[data-features-in-depth], [data-features-sentence], [data-feature-details], [data-checks], [data-features-near]')).toHaveCount(0)
  await expect(row(page, 'basket')).toContainText('.nexgile/features/basket.md')
  await expect(page.locator('[data-feature-actions]')).toBeVisible()
  expect(await page.locator('[data-feature-view]').evaluateAll((all) => all.map((one) => one.getAttribute('data-feature-view')))).toEqual(['tree', 'az', 'recent'])
  const addresses = await tiles.evaluateAll((all) => all.map((link) => link.getAttribute('href')!))
  expect(addresses).toHaveLength(13)
  await openStill(page, `${specsPaths.project(team.orgSlug, 'SHOP')}/tools`)
  await expect(page.locator('[data-tool]').first()).toBeVisible() // the page stands still a moment before it draws them, too
  const toolsBefore = await page.locator('[data-tool]').count()

  await turn(team, true)
  await open(page, team, 'SHOP')
  await expect(tiles).toHaveCount(0)
  const presses = await pressesToEach(page, featuresOf(team, 'SHOP'), addresses)
  console.log(`[eas-1] presses: ${JSON.stringify(Object.fromEntries([...presses].map(([to, count]) => [new URL(to, stack.web).pathname.split('/').slice(4).join('/'), count])))}`)
  expect([...presses].filter(([, count]) => count === null || count > 2)).toEqual([])
  await openStill(page, `${specsPaths.project(team.orgSlug, 'SHOP')}/tools`)
  // old and new compared was a tool before; why the rules are as they are (SOU-5) and the writing of the whole product (WHL-6) are new with the switch
  await expect(page.locator('[data-tool]')).toHaveCount(toolsBefore + 14)
  await expectNoSeriousViolations(page)

  // what somebody opened stays near, the last one first, three at most
  for (const address of addresses.filter((to) => !to.includes('compare')).slice(0, 4)) await openStill(page, address)
  await open(page, team, 'SHOP')
  const near = page.locator('[data-features-near="top"] [data-near-tool]')
  await expect(near).toHaveCount(3)
  expect(await near.evaluateAll((all) => all.map((link) => link.getAttribute('href')))).toEqual(addresses.filter((to) => !to.includes('compare')).slice(1, 4).reverse())
  await near.first().click()
  await expect(page).toHaveURL((url) => url.pathname === new URL(addresses.filter((to) => !to.includes('compare'))[3]!, stack.web).pathname)
})

test('Details: everything that left the list; the next and the one before, moving, another name and a delete, with the keyboard alone', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  await turn(team, true)
  const project = await createProject(team, { name: 'Alpine Outfitters shop', key: 'SHOP' })
  await putFeatures(team, project, SHOP)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, team, 'SHOP')

  // the mouse: a button in each row
  await row(page, 'basket').locator('[data-feature-details]').click()
  await expect(details(page)).toHaveAttribute('data-feature-about', 'basket')
  await expect(page).toHaveURL(/[?&]sheet=about:/)
  await expect(details(page).locator('[data-about="depth"]')).toContainText('9 requirements, 61 criteria')
  await expect(details(page).locator('[data-about-code]')).toHaveText(['apps/shop/src/basket/part-1.ts', 'apps/shop/src/basket/part-2.ts', 'apps/shop/src/basket/part-3.ts'])
  await expect(details(page).locator('[data-about="file"]')).toContainText('.nexgile/features/basket.md')
  await expect(details(page).locator('[data-about="work"]')).toContainText(words('about.untested'))
  await expect(details(page).locator('[data-about-flags]')).toHaveAttribute('href', /\/features\/basket\?walk=1$/)
  await expectNoSeriousViolations(page)
  // a filter leaves them open, a reload too
  await part(page, 'flags').click()
  await expect(rows(page)).toHaveCount(6)
  await expect(details(page)).toBeVisible()
  await reloadShown(page, team, details(page))
  await expect(page).toHaveURL(/only=flags/)
  await expect(rows(page)).toHaveCount(6)
  // the next and the one before are those that the list shows
  await page.keyboard.press('j')
  await expect(details(page)).toHaveAttribute('data-feature-about', 'pay-for-an-order')
  await expect(details(page).locator('[data-about="own"]')).toContainText('12 requirements, 108 criteria')
  await page.keyboard.press('Escape')
  await expect(details(page)).toHaveCount(0)
  expect(await focused(page)).toBe('pay-for-an-order')
  await part(page, 'all').click()

  // the keyboard alone: Space opens, and what is done there is said there
  await row(page, 'vouchers').focus()
  await page.keyboard.press(' ')
  await expect(details(page)).toHaveAttribute('data-feature-about', 'vouchers')
  await details(page).locator('[data-feature-move="ArrowUp"]').focus()
  await page.keyboard.press('Enter')
  await expect(details(page).locator('[data-about-said="moved"]')).toContainText('Vouchers')
  await expect.poll(async () => { const all = await names(page); return all.indexOf('vouchers') < all.indexOf('pay-for-an-order') }).toBe(true)
  await details(page).locator('[data-feature-move="ArrowLeft"]').press('Enter')
  await expect(row(page, 'vouchers')).toHaveAttribute('data-level', '1')
  await details(page).locator('[data-feature-move="ArrowLeft"]').press('Enter')
  await expect(details(page).locator('[data-about-said="refused"]')).toHaveText(en('specs.features.tree.refused.top', { title: 'Vouchers' }))
  await expect(page.locator('[data-feature-tree-announcement]')).toBeEmpty()
  await details(page).locator('[data-feature-rename]').press('Enter')
  await page.getByRole('dialog').getByRole('textbox').first().fill('Gift cards')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-side-sheet]').getByRole('heading', { name: 'Gift cards' })).toBeVisible()
  // the new name can arrive before the answer that closes the dialog, and behind an open dialog no button takes a key
  await expect(page.getByRole('dialog', { name: en('specs.features.rename.dialogTitle') })).toHaveCount(0)
  await details(page).locator('[data-feature-delete]').press('Enter')
  await expect(details(page).locator('[data-about-said]')).toBeEmpty()
  await page.getByRole('dialog', { name: en('specs.features.delete.dialogTitle') }).getByRole('button', { name: en('specs.features.delete.confirm') }).click()
  await expect(details(page)).toHaveCount(0)
  await expect(rows(page)).toHaveCount(25)
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[role="tree"]') !== null)).toBe(true)

  // moved in the tree itself: what is said about it stands below the rows and in sight, and no row moves away from the pointer
  const top = () => row(page, 'catalogue').evaluate((one) => Math.round(one.getBoundingClientRect().top))
  await row(page, 'browse-and-filter').focus()
  const before = await top()
  await page.keyboard.press('Alt+ArrowDown')
  const sentence = page.locator('[data-feature-tree-announcement="moved"]')
  await expect(sentence).toHaveText(en('specs.features.tree.movedUnder', { title: 'Browse and filter', parent: 'Catalogue', level: 2, position: 2, count: 4 }))
  await expect(sentence).toBeInViewport({ ratio: 1 })
  expect(await top()).toBe(before)
  expect(await sentence.evaluate((one) => { const { left, top, height } = one.getBoundingClientRect(); return [document.elementFromPoint(left + 20, top + height / 2) === one, Number.parseFloat(getComputedStyle(one).paddingLeft)] })).toEqual([true, 16])

  // an address of a feature that is not there says so, and the list stands
  await open(page, team, 'SHOP')
  await openShown(page, team, `${featuresOf(team, 'SHOP')}?sheet=about:01900000-0000-7000-8000-00000000dead`, page.locator('[data-side-sheet]'))
  await expect(page.locator('[data-side-sheet]')).toContainText(en('specs.sheet.missing'))
  await expect(rows(page).first()).toBeVisible()
})

test('a Viewer reads all of it and changes nothing; another organisation is told nothing; a feature that somebody else adds appears', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }, { email: EDITOR, orgRole: 'editor' }])
  await turn(team, true)
  const project = await createProject(team, { name: 'Alpine Outfitters shop', key: 'SHOP' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await putFeatures(team, project, SHOP)
  const victor = team.people[VIEWER]!
  await open(victor.page, team, 'SHOP')
  await expect(part(victor.page, 'flags')).toHaveText('7 flags to decide')
  await expect(victor.page.locator('[data-new-feature]')).toHaveCount(0)
  await row(victor.page, 'basket').locator('[data-feature-details]').click()
  await expect(details(victor.page)).toBeVisible()
  await expect(victor.page.locator('[data-about-actions], [data-feature-rename], [data-feature-delete], [data-feature-move]')).toHaveCount(0)
  await expect(details(victor.page).locator('[data-about-flags]')).toHaveAttribute('href', /\/features\/basket$/)

  const before = await rows(victor.page).count()
  await clientOf(team, team.people[EDITOR]).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', title: 'Gift cards', name: 'gift-cards' } })
  await expect(rows(victor.page)).toHaveCount(before + 1, { timeout: 20_000 })
  await expect(depth(victor.page, 'gift-cards')).toHaveText(words('state.empty'), { timeout: 20_000 })
  // what was open stays open
  await expect(details(victor.page)).toHaveAttribute('data-feature-about', 'basket')
  await expect(part(victor.page, 'all')).toHaveText('27 features')
})

test('WLK-1: a new product has no change yet, and its whole specification comes as a Word file or as one file, for a Viewer too', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  await turn(team, true)
  const project = await createProject(team, { name: 'Alpine Outfitters shop', key: 'SHOP' })
  const { page } = team.people[VIEWER]!
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  // nothing to take along yet
  await openShown(page, team, featuresOf(team, 'SHOP'), page.locator('[data-features-empty]'))
  expect(await hasTool(page, '[data-document-file-button]')).toBe(false)

  await putFeatures(team, project, SHOP.slice(0, 5))
  await open(page, team, 'SHOP')
  await pressTool(page, '[data-document-file-button="page"]')
  await expect(page.locator('[data-settings-dialog="document-file"]')).toBeVisible()
  const { text } = await savedWord(page, () => page.locator('[data-document-file-start]').click())
  for (const feature of SHOP.slice(0, 5)) expect(text).toContain(feature.title)
  expect(text).toContain('REQ-BRO-001')
  await page.locator('[data-document-file-close]').click()
  const one = await savedText(page, () => pressTool(page, '[data-combined-download="complete"]'))
  expect(new TextDecoder().decode(one.bytes)).toContain('REQ-BRO-001')
})

test('somebody with one part of the project counts and finds that part alone; its ways lead nowhere that is closed to them', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: SUPPLIER, orgRole: 'editor' }])
  await turn(team, true)
  const project = await createProject(team, { name: 'Alpine Outfitters shop', key: 'SHOP' })
  const ids = await putFeatures(team, project, SHOP)
  const supplier = team.people[SUPPLIER]!
  await clientOf(team).call('specs.areas.put', { params: { orgId: team.orgId, projectId: project.id, userId: supplier.userId }, body: { role: 'viewer', documentIds: [ids.basket!], expectedUpdatedAt: null } })
  const { page } = supplier
  await open(page, team, 'SHOP')
  expect(await names(page)).toEqual(['basket'])
  await expect(page.locator('[data-features-sentence]')).toHaveText('1 feature, 0 complete, 1 flag to decide')
  await expect(page.getByRole('main')).toContainText('9 requirements, 61 criteria')
  await expect(page.getByRole('main')).not.toContainText(/Orders|Vouchers|180/)
  await expect(page.locator('[data-features-tools], [data-near-tool]')).toHaveCount(0)
  await row(page, 'basket').locator('[data-feature-details]').click()
  await expect(details(page).locator('[data-about="depth"]')).toContainText('9 requirements, 61 criteria')
  await expect(page.locator('[data-about-actions]')).toHaveCount(0)
  // the address of the details of another one says no more than one that never was
  await openShown(page, team, `${featuresOf(team, 'SHOP')}?sheet=about:${ids.vouchers!}`, page.locator('[data-side-sheet]'))
  await expect(page.locator('[data-side-sheet]')).toContainText(en('specs.sheet.missing'))
})

test('the numbers cannot be read, or come late: the features are there without them, with one sentence and Try again', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  await turn(team, true)
  const project = await createProject(team, { name: 'Alpine Outfitters shop', key: 'SHOP' })
  await putFeatures(team, project, SHOP)
  await open(page, team, 'SHOP')
  const NUMBERS = '**/features/numbers'
  let answer: 'wait' | 'fail' | 'go' = 'wait'
  let letGo = () => {}
  const waited = new Promise<void>((resolve) => { letGo = resolve })
  await page.route(NUMBERS, async (route) => {
    if (answer === 'wait') await waited
    if (answer === 'fail') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x' } }) })
    return route.continue()
  })
  team.owner.consoleGuard.allow(/500/)
  await page.reload()
  await expect(rows(page)).toHaveCount(26, { timeout: 30_000 })
  // the names are there to be opened, the numbers are on their way
  await expect(page.locator('[data-numbers="loading"]')).toHaveCount(26)
  await expect(page.locator('[data-depth]')).toHaveCount(0)
  await expect(page.locator('[data-features-sentence]')).toHaveText('26 features')
  answer = 'fail'
  letGo()
  await expect(page.locator('[data-numbers-failed]')).toContainText(words('failed'))
  await expect(rows(page)).toHaveCount(26)
  await page.locator('[data-feature-filter]').fill('basket')
  await expect(rows(page)).toHaveCount(2)
  await row(page, 'basket').locator('[data-feature-details]').click()
  await expect(details(page).locator('[data-about="file"]')).toBeVisible()
  await page.keyboard.press('Escape')
  answer = 'go'
  await page.locator('[data-numbers-failed]').getByRole('button').click()
  await expect(depth(page, 'basket')).toHaveText('1 open')
  await expect(page.locator('[data-numbers-failed]')).toHaveCount(0)
  // what was typed is still there
  await expect(page.locator('[data-feature-filter]')).toHaveValue('basket')
})

test('a tree of five levels, one feature alone, and names that are odd', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  await turn(team, true)
  const alone = await createProject(team, { name: 'One feature', key: 'ONE' })
  await putFeatures(team, alone, [{ title: 'Alone', letters: 'ALO', requirements: 1, criteria: 1, sentence: 'The only one.' }])
  await open(page, team, 'ONE')
  await expect(page.locator('[data-features-sentence]')).toHaveText('1 feature, 1 complete, 0 flags to decide')
  // a part that finds nothing is no button
  await expect(page.locator('button[data-features-part="flags"], [data-feature-only-open]')).toHaveCount(0)
  await expect(row(page, 'alone').locator('.in-depth-counts')).toHaveText('1 requirement, 1 criterion')

  const LONG = 'Ein Name '.repeat(22).trim()
  const ODD = ['<b>bold</b> & "quoted"', 'סל קניות לשיתוף', 'Größe 💳 チェックアウト', LONG]
  const odd = await createProject(team, { name: 'Odd names', key: 'ODD' })
  await putFeatures(team, odd, [
    { title: 'One', sentence: 'At the top.' }, { title: 'Two', under: 'One' }, { title: 'Three', under: 'Two', letters: 'THR', requirements: 1, criteria: 2 }, { title: 'Four', under: 'Three' },
    { title: 'Five', under: 'Four', letters: 'FIV', requirements: 2, criteria: 4, open: 1, flags: 1 },
    ...ODD.map((title, i) => ({ title, name: `odd-${i}`, letters: `OD${i}`, sentence: `${title}.`.slice(0, 200), requirements: 1, criteria: 1, unchecked: 2 })),
  ])
  await open(page, team, 'ODD')
  for (const [i, title] of ODD.entries()) {
    await expect(row(page, `odd-${i}`).getByRole('link').first()).toContainText(title.slice(0, 60))
    await expect(depth(page, `odd-${i}`)).toHaveText(words('state.unchecked'))
  }
  // a parent that has no hit stays, grey; folded it stays folded
  await part(page, 'flags').click()
  expect(await names(page)).toEqual(['one', 'two', 'three', 'four', 'five'])
  await expect(page.locator('[data-feature-above]')).toHaveCount(4)
  await row(page, 'two').focus()
  await page.keyboard.press('ArrowLeft')
  expect(await names(page)).toEqual(['one', 'two'])
  await part(page, 'all').click()
  // something is missing below: it is not complete
  await expect(depth(page, 'one')).toHaveText('1 open')
  for (const width of [1280, 720]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await overflow(page)).toEqual([])
  }
  await row(page, 'odd-3').locator('[data-feature-details]').click()
  await expect(details(page)).toBeVisible()
  expect(await overflow(page)).toEqual([])
})

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

  test('name, how complete and flags; the rest after a press; 390 and 320 px, light and dark', async ({ page, browser, specsTeam }) => {
    test.setTimeout(150_000)
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
    await turn(team, true)
    const project = await createProject(team, { name: 'Alpine Outfitters shop', key: 'SHOP' })
    await putFeatures(team, project, SHOP)
    await open(page, team, 'SHOP')
    await expect(row(page, 'basket').getByRole('link').first()).toBeVisible()
    await expect(depth(page, 'basket')).toBeVisible()
    await expect(row(page, 'basket').locator('[data-feature-flags]')).toBeVisible()
    for (const hidden of ['.in-depth-counts', '.in-depth-work', '.in-depth-changed', '.in-depth-sentence', '.in-depth-letters']) await expect(row(page, 'basket').locator(hidden)).toBeHidden()
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      expect(await overflow(page)).toEqual([])
      const small = await page.locator('[data-feature-tree-controls] button, [data-feature-tree-controls] label, [data-feature-details], [data-features-tools]').evaluateAll((all) =>
        all.filter((one) => one.checkVisibility()).map((one) => [one.getAttribute('data-features-part') ? 44 : one.getBoundingClientRect().height, one.textContent] as const).filter(([height]) => height < 43.5))
      expect(small).toEqual([])
    }
    await page.setViewportSize({ width: 390, height: 844 })
    // a comment that nobody read leaves a name of one word whole
    const lines = () => row(page, 'catalogue').locator('.in-depth-name').evaluate((one) => {
      const words = document.createTreeWalker(one, NodeFilter.SHOW_TEXT)
      while (words.nextNode() && words.currentNode.textContent !== 'Catalogue');
      const range = document.createRange()
      range.selectNodeContents(words.currentNode)
      return [words.currentNode.textContent, new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size]
    })
    expect(await lines()).toEqual(['Catalogue', 1])
    await addProjectMember(team, project.id, EDITOR, 'editor')
    const catalogue = (await clientOf(team).call('specs.features.tree', { params: { orgId: team.orgId, projectId: project.id } })).items.find((one) => one.name === 'catalogue')!
    await clientOf(team, team.people[EDITOR]!).call('specs.comments.createThread', { params: { orgId: team.orgId, documentId: catalogue.id }, body: { anchor: { type: 'document' }, body: 'Does this hold for companies too?' } })
    await reloadShown(page, team, row(page, 'catalogue').locator('[data-unread-mark="1"]'))
    expect(await lines()).toEqual(['Catalogue', 1])
    // nor does any phone break a word of a name: the depth and the flags stand below it
    const broken = () => page.locator('.in-depth-row .in-depth-name').evaluateAll((names) => names.flatMap((one) => {
      const [texts, cut] = [document.createTreeWalker(one, NodeFilter.SHOW_TEXT), [] as string[]]
      while (texts.nextNode()) {
        for (const word of (texts.currentNode.textContent ?? '').matchAll(/\S+/g)) {
          const range = document.createRange()
          range.setStart(texts.currentNode, word.index)
          range.setEnd(texts.currentNode, word.index + word[0].length)
          if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) cut.push(word[0])
        }
      }
      return cut
    }))
    for (const width of [430, 390, 360, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await expect.poll(lines).toEqual(['Catalogue', 1])
      expect([width, await broken()]).toEqual([width, []])
      const [name, below] = [(await row(page, 'catalogue').locator('.in-depth-name').boundingBox())!, (await depth(page, 'catalogue').boundingBox())!]
      expect(below.y).toBeGreaterThanOrEqual(name.y + name.height - 1)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await expectNoSeriousViolations(page)
    await row(page, 'basket').locator('[data-feature-details]').tap()
    await expect(details(page)).toContainText('9 requirements, 61 criteria')
    await expect(details(page)).toContainText('Keeps what a customer wants to buy, also on another device.')
    await page.setViewportSize({ width: 320, height: 844 })
    expect(await overflow(page)).toEqual([])
    await page.emulateMedia({ colorScheme: 'dark' })
    await expectNoSeriousViolations(page)
    await page.goBack()
    await expect(details(page)).toHaveCount(0)
    await expectNoSeriousViolations(page)
    // the numbers come later than the features: no row goes away from under the thumb (#2500)
    await page.setViewportSize({ width: 390, height: 844 })
    let letGo = () => {}
    const waited = new Promise<void>((resolve) => { letGo = resolve })
    await page.route('**/features/numbers', async (route) => {
      await waited
      await route.continue()
    })
    await page.reload()
    await expect(page.locator('[data-numbers="loading"]')).toHaveCount(26, { timeout: 30_000 })
    const tops = () => page.locator('.in-depth-row').evaluateAll((all) => all.map((one) => [one.querySelector('a')?.textContent, one.getBoundingClientRect().top] as const))
    const before = await tops()
    letGo()
    await expect(page.locator('[data-numbers="loading"]')).toHaveCount(0)
    await expect(depth(page, 'basket')).toBeVisible()
    expect((await tops()).filter(([, top], i) => Math.abs(top - before[i]![1]) > 2)).toEqual([])
  })
})

test('@speed 1,000 features: the list with its numbers under a second, and a filter over all of them', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  await turn(team, true)
  const project = await createProject(team, { name: 'A large product', key: 'BIG' })
  await putFeatures(team, project, manyFeatures(1_000))
  await open(page, team, 'BIG')
  await expect(page.locator('[data-features-sentence]')).toHaveText('1,000 features, 800 complete, 0 flags to decide')
  const took: number[] = []
  for (let i = 0; i < 12; i++) {
    await openStill(page, `${specsPaths.project(team.orgSlug, 'BIG')}/tools`, { inApp: true })
    took.push(await page.evaluate(async (to) => {
      const from = performance.now()
      window.history.pushState(null, '', to)
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
      while (!document.querySelector('[data-feature-row] [data-depth]')) await new Promise(requestAnimationFrame)
      return performance.now() - from
    }, featuresOf(team, 'BIG')))
  }
  console.log(`[eas-1] 1,000 features: p50 ${took.toSorted((a, b) => a - b)[6]!.toFixed(0)} ms, p95 ${p95(took).toFixed(0)} ms`)
  if (await budgetCounts(page)) expect(p95(took)).toBeLessThan(1_000)
  await part(page, 'complete').click()
  await expect(part(page, 'complete')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('[data-feature-filter]').fill('Feature 77')
  await expect(row(page, 'feature-77')).toBeVisible()
  await expectNoSeriousViolations(page)
})

test('the page of a feature begins with its text; what stood above it is beside it', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  await turn(team, true)
  const project = await createProject(team, { name: 'Alpine Outfitters shop', key: 'SHOP' })
  await putFeatures(team, project, SHOP.slice(0, 7))
  await openShown(page, team, `${featuresOf(team, 'SHOP')}/basket`, page.locator('[data-spec-editor-content] h2').first())
  await expect(page.locator('[data-facts-line]')).toHaveCount(0)
  await showTab(page, 'connections')
  const beside = page.locator('[data-facts-beside]')
  await expect(beside).toBeVisible()
  await expect(beside.getByRole('heading')).toHaveText(words('facts'))
  await expect(beside.locator('[data-fact-details]').first()).toBeVisible()
  await expectNoSeriousViolations(page)
  // off, it is the line under the name, as before
  await turn(team, false)
  await openShown(page, team, `${featuresOf(team, 'SHOP')}/basket`, page.locator('[data-facts-line="closed"]'))
  await expect(beside).toHaveCount(0)
})

test('Grace of another organisation gets the same answer as for a project that does not exist', async ({ browser, specsTeam, signInAs }) => {
  const team = await specsTeam(browser, [])
  await turn(team, true)
  const project = await createProject(team, { name: 'Alpine Outfitters shop', key: 'SHOP' })
  await putFeatures(team, project, SHOP.slice(0, 7))
  const grace = await browser.newContext()
  try {
    const hers = await grace.newPage()
    await signInAs(hers, OUTSIDER)
    const numbers = (projectId: string) => hers.request.get(`${stack.web}/api/v1/orgs/${team.orgId}/spec-projects/${projectId}/features/numbers`)
    const [answer, none] = [await numbers(project.id), await numbers('01900000-0000-7000-8000-00000000dead')]
    expect([answer.status(), none.status()]).toEqual([404, 404])
    expect(await answer.text()).not.toContain('Basket')
  } finally {
    await grace.close()
  }
})

test('a guest who was given one feature reads its page, and is told nothing of the list, its numbers or another feature', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  await turn(team, true)
  const project = await createProject(team, { name: 'Alpine Outfitters shop', key: 'SHOP' })
  const ids = await putFeatures(team, project, SHOP.slice(0, 7))
  try {
    const { page } = await letIn(browser, team.owner.page, { id: team.orgId, slug: team.orgSlug }, project.id, ids.basket!, { role: 'viewer' })
    await expect(page.locator('[data-spec-editor-content]')).toContainText('Basket')
    const answer = await page.request.get(`${stack.web}/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/features/numbers`)
    expect(answer.status()).toBe(404)
    await page.goto(`${stack.web}${featuresOf(team, 'SHOP')}`)
    await expect(page.locator('[data-shell-ready], main, h1').first()).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('[data-features-list], [data-feature-row]')).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText(/Vouchers|180/)
  } finally {
    await closeGuests()
  }
})

test('two people rename one feature at the same moment: the second one is told, and nothing is overwritten in silence', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  await turn(team, true)
  const project = await createProject(team, { name: 'Alpine Outfitters shop', key: 'SHOP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await putFeatures(team, project, SHOP.slice(0, 7))
  const pages = [team.owner.page, team.people[EDITOR]!.page]
  team.people[EDITOR]!.consoleGuard.allow(/status of 409/)
  const title = (of: Page) => of.locator('[data-feature-title-input="rename"]')
  for (const [i, page] of pages.entries()) {
    await open(page, team, 'SHOP')
    await row(page, 'basket').locator('[data-feature-details]').click()
    await details(page).locator('[data-feature-rename]').click()
    await title(page).fill(`Basket ${i + 1}`)
  }
  const [first, second] = pages as [Page, Page]
  const save = (of: Page) => of.locator('[data-rename-feature-save]').click()
  await save(first)
  await expect(row(first, 'basket')).toContainText('Basket 1')
  await save(second)
  await expect(second.getByRole('dialog')).toContainText(en('specs.features.rename.changed', { title: 'Basket 1' }))
  await expect(title(second)).toHaveValue('Basket 2')
  await expect(row(first, 'basket')).toContainText('Basket 1')
  await save(second)
  for (const page of pages) await expect(row(page, 'basket')).toContainText('Basket 2')
})
