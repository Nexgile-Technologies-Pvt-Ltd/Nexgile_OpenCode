/**
 * A decision table with variants for a country (STP-2) on the local stack:
 *
 * - A plain table gets its first variant and a second one in less than two minutes: chosen, changed, tried, compared, saved. The file says only what is different.
 * - The basis reaches every variant that says nothing else. Where one does, the page lists it: looked at, kept, taken. Rows that are left out, and rows that go.
 * - Two people at once: the basis and a variant, and the same cell of one variant.
 * - A viewer, the switch, a phone (320 px), axe in both themes, names in Arabic and Chinese.
 * - 200 variants with 200 rows open in less than a second, and one of them is found by its name.
 */
import type { Page } from '@playwright/test'
import { FILE, PATH, RULE } from '../../src/studio/tables/variants/__tests__/made-up.ts'
import { setFlag } from '../support/admin.ts'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { colleagueSaves, filesOf } from './support/code.ts'
import { makeProject, type TextFile } from './support/projects.ts'
import { closeStudio, expectNoSidewaysScroll, openStudio } from './support/studio.ts'
import { active, checked, grid, tablesPath, tableWith } from './support/tables.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setFlag('studio.gaps.flw', '--allow-org', org.slug)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setFlag('studio.gaps.flw', '--remove-allow-org', org.slug)
  await closeStudio(page.request, org)
})

const REFUNDS: TextFile = { path: PATH, content: FILE }
/** The same table before anybody thought of a country. */
const PLAIN: TextFile = { path: PATH, content: FILE.replace(/ {2}variants:\n[\s\S]*?(?=state: approved\nsource)/, '') }
const at = (variant?: string, row?: string) => ({ rule: RULE, ...(variant && { variant }), ...(row && { row }) })
/** What a row says itself, without what stands beside it of the basis. */
const said = (page: Page, row: string): Promise<string[]> =>
  page.locator(`[data-table-row="${row}"] [role="gridcell"]`).evaluateAll((all) => all.map((one) => one.querySelector('textarea')?.value ?? one.querySelector('span[dir="auto"]')?.textContent?.trim() ?? ''))
const rows = (page: Page): Promise<(string | null)[]> => page.locator('[data-table-row]').evaluateAll((all) => all.map((one) => one.getAttribute('data-table-row')).filter((one) => one !== 'new' && one !== 'otherwise'))
const goTo = async (page: Page, part: string): Promise<void> => {
  await page.locator(`[data-variant="${part}"]`).click()
  await expect(page.locator(`[data-part-head="${part === 'basis' ? '' : part}"]`)).toBeVisible()
}
/** Writes into the cell in which the column has this place, and goes on with Enter. */
const write = async (page: Page, row: string, column: number, text: string): Promise<void> => {
  await page.locator(`[data-table-row="${row}"] [data-cell$=":${column}"]`).click()
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}
const saves = async (page: Page, version: number): Promise<void> => {
  await page.locator('[data-save-table]').click()
  await expect(page.locator(`[data-table-saved="${version}"]`)).toBeVisible()
}
const ruleOf = async (page: Page, org: TestOrg, project: { id: string }): Promise<string> => (await filesOf(page, org, project)).files.get(PATH)!
const [AMOUNT, RESULT] = [1, 3]

test('a plain table gets a variant for a country in less than two minutes, and the file says only what is different', async ({ page, org }) => {
  // a table of amounts alone has no field to choose by, and the dialog leads to one
  const amounts = tableWith('amounts', 'amount: { type: string, format: decimal }', ['amount'], 'by: { type: string }', ['{ id: all, when: { amount: any }, then: { by: team } }'])
  const project = await makeProject(page.request, org, 'Refunds', [PLAIN, amounts])
  await page.goto(tablesPath(org, project, { rule: 'amounts' }))
  await checked(page)
  await page.locator('[data-add-variant]').click()
  await expect(page.locator('[data-no-field-to-choose]')).toBeVisible()
  await page.locator('[data-add-field]').click()
  await expect(page.getByRole('dialog')).toContainText(en('studio.tables.columns.kinds.input'))
  await page.keyboard.press('Escape')

  await page.goto(tablesPath(org, project, at()))
  await checked(page)
  await expect(page.locator('[data-variants]')).toHaveCount(0)

  const began = Date.now()
  await page.locator('[data-add-variant]').click()
  await page.locator('[data-variant-say]').click()
  // nothing was said yet: each missing thing is named, and the dialog stays
  await expect(page.getByText(en('studio.tables.variants.by.missing'))).toBeVisible()
  await expect(page.getByText(en('studio.tables.variants.dialog.noName'))).toBeVisible()
  await page.locator('[data-choose-by]').selectOption('customer.region')
  await page.locator('[data-variant-value="AT"]').check()
  await page.locator('[data-variant-title]').fill('Austria')
  await page.locator('[data-variant-owner]').fill('Head of Austria')
  await page.locator('[data-variant-say]').click()
  await expect(page).toHaveURL(/variant=austria/)
  await expect(page.locator('[data-variant="austria"]')).toContainText(en('studio.tables.variants.same'))
  await write(page, 'small', AMOUNT, '<= 300')
  await write(page, 'large', AMOUNT, '> 300')
  await checked(page)
  await expect(page.locator('[data-variant="austria"]')).toContainText('2 cells differ')
  await expect(page.locator('[data-part-checked="right"]')).toHaveText(en('studio.tables.variants.wholeRight'))
  await expect(page.locator('[data-table-row="large"] [data-basis-cell]')).toHaveText('basis: > 500.00')
  await expect(page.locator('[data-part-owner]')).toHaveAttribute('data-part-owner', 'role:head-of-austria')
  await saves(page, 2)
  const took = Date.now() - began
  console.log(`a country is in after ${took} ms`)
  expect(took).toBeLessThan(120_000)

  const file = await ruleOf(page, org, project)
  expect(file.slice(0, file.indexOf('  variants:'))).toBe(PLAIN.content.slice(0, PLAIN.content.indexOf('state: approved')))
  expect(file).toMatch(/by: customer\.region\s+of:\s+- id: austria/)
  expect(file).not.toContain('switzerland')
  // which variants there are is for whoever approves the basis
  expect(file).toContain('\nstate: draft')

  // the case that Austria decides in another way, and the same one without a country
  await expect(page.locator('[data-table-try] select').first()).toHaveValue('AT')
  await page.locator('[data-try-field="amount"], [data-table-try] input').first().fill('420.00')
  await page.locator('[data-table-try] select').nth(1).selectOption({ label: en('studio.tests.value.yes') })
  await expect(page.locator('[data-try-variant="austria"]')).toContainText('Row 2 (large) decides')
  await expect(page.locator('[data-try-in-basis="other"]')).toContainText('Row 1 (small) decides')
  await expect(page.locator('[data-table-row="large"][data-decides]')).toBeVisible()
  await goTo(page, 'basis')
  await expect(page.locator('[data-try-variant="basis"]')).toContainText('Row 1 (small) decides')
  await expect(page.locator('[data-table-row="small"][data-decides]')).toBeVisible()

  // one that begins as Austria is, and the two beside each other
  await page.locator('[data-add-variant]').click()
  await expect(page.locator('[data-variant-value="AT"]')).toBeDisabled()
  await page.locator('[data-variant-value="CH"]').check()
  await page.locator('[data-variant-title]').fill('Switzerland')
  await page.locator('[data-variant-like]').selectOption('austria')
  await page.locator('[data-variant-say]').click()
  await expect(page.locator('[data-part-head="switzerland"]')).toBeVisible()
  await write(page, 'small', AMOUNT, '<= 700')
  await write(page, 'large', AMOUNT, '> 500')
  // what is the same as in the basis is nothing of its own any more
  await expect(page.locator('[data-variant="switzerland"]')).toContainText('1 cell differs')
  await page.locator('[data-compare-variants]').click()
  await page.locator('[data-compare="other"]').selectOption('austria')
  await expect(page.locator('[data-compared="2"]')).toBeVisible()
  await expect(page.locator('[data-compared-row="small"]')).toContainText(/<= 700.*<= 300/)
  await page.locator('[data-compared-row="large"] a').first().click()
  await expect(active(page)).toBeFocused()
  await expect(active(page)).toHaveAttribute('data-active-cell', /^1:/)
  // rows 1 and 2 of Switzerland overlap now, and Austria is right all the same
  await checked(page)
  await expect(page.locator('[data-part-checked="things"]')).toBeVisible()
  await expect(page.locator('[data-variant="switzerland"] [data-variant-things]')).toBeVisible()
  await expect(page.locator('[data-variant="austria"] [data-variant-things]')).toHaveCount(0)

  // away and back: the browser goes through the parts that somebody looked at
  await goTo(page, 'austria')
  await page.goBack()
  await expect(page.locator('[data-part-head="switzerland"]')).toBeVisible()
  await expect(page.locator('[data-save-table]')).toBeVisible()
})

test('the basis reaches every variant that says nothing else, and where one does, it is listed until somebody has looked', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', [REFUNDS])
  await page.goto(tablesPath(org, project, at('austria')))
  await checked(page)
  await expect(page.locator('[data-variants="3"]')).toBeVisible()
  await expect(page.locator('[data-held-values="1"]')).toContainText('the basis changed from “<= 400.00” to “<= 500.00”. Austria still has its own value, “<= 300.00”.')
  await page.locator('[data-held-look]').click()
  await expect(active(page)).toBeFocused()
  await expect(active(page)).toHaveAttribute('data-active-cell', `0:${AMOUNT}`)
  await expect(page.locator('[data-row-of="austria"][data-row-own]')).toContainText('<= 300.00')
  await expect(page.locator('[data-row-in-all="small"]')).toHaveAttribute('data-row-differs', '1')
  await page.locator('[data-held-keep]').click()
  await expect(page.locator('[data-held-values]')).toHaveCount(0)
  expect(await said(page, 'small')).toEqual(['any', '<= 300.00', 'yes', 'pay', '', ''])

  // the basis says something else for a result: Austria and Switzerland have it at once, and France does not have the row
  await goTo(page, 'basis')
  await write(page, 'whole', RESULT, 'ask')
  await write(page, 'small', AMOUNT, '<= 600')
  await write(page, 'large', AMOUNT, '> 600')
  // Austria holds against two cells now, and the list of the basis names it
  await expect(page.locator('[data-held-values="2"]')).toContainText('Austria')
  await expect(page.locator('[data-variant="austria"] [data-variant-held="2"]')).toBeVisible()
  await goTo(page, 'austria')
  expect(await said(page, 'whole')).toEqual(['any', 'any', 'no', 'ask', '', ''])
  await page.locator('[data-held-take]').first().click()
  await expect.poll(() => said(page, 'small')).toEqual(['any', '<= 600', 'yes', 'pay', '', ''])
  await expect(page.locator('[data-held-values="1"]')).toBeVisible()
  await expect(page.locator('[data-variant="austria"]')).toContainText('1 cell differs')

  // France leaves a row out, and takes it back in. Austria leaves another one out, and the basis still has it
  await goTo(page, 'france')
  expect(await rows(page)).toEqual(['small', 'large'])
  await page.locator('[data-take-back="whole"]').click()
  expect(await rows(page)).toEqual(['small', 'large', 'whole'])
  await expect(page.locator('[data-left-out]')).toHaveCount(0)
  await goTo(page, 'austria')
  await page.locator('[data-table-row="whole"] [data-cell$=":2"]').click()
  await page.locator('[data-table-tool="delete-rows"]').click()
  await expect(page.locator('[data-table-told]')).toContainText('This variant leaves one row of the basis out.')
  expect(await rows(page)).toEqual(['small', 'large'])

  // a row that goes out of the basis stays where a variant says something about it, until it goes there too
  await goTo(page, 'basis')
  expect(await rows(page)).toEqual(['small', 'large', 'whole'])
  await page.locator('[data-table-row="large"] [data-cell$=":2"]').click()
  await page.locator('[data-table-tool="delete-rows"]').click()
  await expect(page.locator('[data-kept-rows="1"]')).toContainText('Austria')
  await goTo(page, 'austria')
  expect(await rows(page)).toEqual(['small', 'large'])
  await page.locator('[data-kept-out]').click()
  await expect.poll(() => rows(page)).toEqual(['small'])
  // and everything back again, step by step
  await page.locator('[data-table-tool="undo"]').click()
  await page.locator('[data-table-tool="undo"]').click()
  await goTo(page, 'basis')
  expect(await rows(page)).toEqual(['small', 'large', 'whole'])

  // the columns and the way of deciding are those of the basis
  await goTo(page, 'france')
  await expect(page.locator('[data-table-tool="add-column"]')).toHaveCount(0)
  await expect(page.locator('[data-table-fits]')).toBeDisabled()

  // a mistake in one variant keeps the whole table from being saved, and from every part there is a way to it
  await write(page, 'small', AMOUNT, 'cheap')
  await goTo(page, 'basis')
  await expect(page.locator('[data-wrong-elsewhere="1"]')).toContainText('France')
  await page.locator('[data-save-table]').click()
  await expect(page.locator('[data-save-words]')).toContainText('one cell needs a repair')
  await page.locator('[data-wrong-elsewhere] a').click()
  await expect(page.locator('[data-part-head="france"]')).toBeVisible()
  await write(page, 'small', AMOUNT, '<= 50')
  await saves(page, 2)
  const file = await ruleOf(page, org, project)
  expect(file).toContain('# Agreed with Vienna')
  // the basis is another one now, and so is Austria
  expect(file.match(/state: approved/g)).toBeNull()

  // what a variant is: its name, its values and its end
  await page.locator('[data-edit-variant]').click()
  await expect(page.locator('[data-variant-value="FR"]')).toBeChecked()
  await page.locator('[data-variant-value="FR"]').uncheck()
  await page.locator('[data-variant-value="MC"]').uncheck()
  await page.locator('[data-variant-title]').fill('France and Monaco')
  await page.locator('[data-variant-say]').click()
  await expect(page.getByText(en('studio.tables.variants.wrongValues.empty'))).toBeVisible()
  await page.locator('[data-variant-value="FR"]').check()
  await page.locator('[data-variant-say]').click()
  await expect(page.locator('[data-part-title]')).toHaveText('France and Monaco')
  await expect(page.locator('[data-part-values]')).toContainText('Holds for FR.')
  await page.locator('[data-edit-variant]').click()
  await page.locator('[data-variant-remove]').click()
  await expect(page.locator('[data-variants="2"]')).toBeVisible()
  await expect(page.locator('[data-part-head=""]')).toBeVisible()

  // who decides when no variant fits
  await page.locator('[data-change-when-none]').click()
  await page.locator('[data-when-none-is="refuse"]').check()
  await page.locator('[data-choice-say]').click()
  await expect(page.locator('[data-when-none="refuse"]')).toBeVisible()
  await page.locator('[data-table-try] input').first().fill('10.00')
  await page.locator('[data-table-try] select').nth(1).selectOption({ label: en('studio.tests.value.yes') })
  await expect(page.locator('[data-try-refused="no_variant"]')).toBeVisible()
})

test('two people work on the basis and on one variant, and on the same cell of a variant', async ({ page, org, consoleGuard }) => {
  // the service says that somebody saved in between, and the page puts both together
  consoleGuard.allow(/status of 409/)
  const project = await makeProject(page.request, org, 'Refunds', [REFUNDS])
  await page.goto(tablesPath(org, project, at('austria')))
  await checked(page)
  await write(page, 'small', AMOUNT, '<= 250')
  // meanwhile somebody changes the basis, and the values of France
  await colleagueSaves(page, org, project, 1, [{ path: PATH, content: FILE.replace('then: { result: refuse }', 'then: { result: ask }').replace('values: [FR, MC]', 'values: [FR]') }])
  await page.locator('[data-save-table]').click()
  await expect(page.locator('[data-table-saved="3"]')).toBeVisible()
  let file = await ruleOf(page, org, project)
  expect(file).toMatch(/at_most: "250(?:\.00)?"/)
  expect(file).toContain('then: { result: ask }')
  expect(file).toContain('values: [FR]')

  // and now the same cell of Austria
  await write(page, 'small', AMOUNT, '<= 200')
  await colleagueSaves(page, org, project, 3, [{ path: PATH, content: file.replace(/at_most: "250(?:\.00)?"/, 'at_most: "225.00"') }])
  await page.locator('[data-save-table]').click()
  await expect(page.locator('[data-both-changed="1"]')).toContainText(/Austria.*you wrote “<= 200”, and somebody else wrote “<= 225\.00”/)
  await page.locator('[data-take-theirs]').click()
  await expect.poll(async () => (await said(page, 'small'))[AMOUNT]).toBe('<= 225.00')
  await write(page, 'large', AMOUNT, '> 225')
  await saves(page, 5)
  file = await ruleOf(page, org, project)
  expect(file).toContain('225.00')
  expect(file).not.toContain('"200')
})

test('a save that is slow, fails or comes twice, a sign-in that ends and a tab that closes: what was typed into a variant is there', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource/)
  const project = await makeProject(page.request, org, 'Refunds', [REFUNDS])
  await page.goto(tablesPath(org, project, at('austria')))
  await checked(page)
  await write(page, 'small', AMOUNT, '<= 250')
  const own = async () => (await said(page, 'small'))[AMOUNT]
  const answers = (status: number) => page.route('**/versions', (route) => (route.request().method() === 'POST' ? route.fulfill({ status, body: '{}' }) : route.continue()))
  const goOn = async () => {
    await page.locator('[data-kept-draft]').getByRole('button', { name: en('studio.code.kept.goOn') }).click()
    await goTo(page, 'austria')
    await expect.poll(own).toBe('<= 250')
  }
  await answers(500)
  await page.locator('[data-save-table]').click()
  await expect(page.locator('[data-table-editor] [data-studio-problem]')).toBeVisible()
  expect(await own()).toBe('<= 250')
  await page.unroute('**/versions')
  // the sign-in is over: the page of the sign-in says so, and behind it the variant is there
  await answers(401)
  await page.locator('[data-save-table]').click()
  await expect(page.getByText(en('web.signIn.ended'))).toBeVisible()
  await page.unroute('**/versions')
  await signInAs(page, org.owner.email, tablesPath(org, project, at('austria')))
  await goOn()
  // the tab closes, and the variant is offered again with the table
  page.once('dialog', (dialog) => void dialog.accept())
  await page.reload()
  await goOn()
  // a slow answer: the button waits, and a second press saves nothing twice
  await page.route('**/versions', async (route) => { if (route.request().method() === 'POST') await new Promise((done) => setTimeout(done, 2000)); await route.continue() })
  await page.locator('[data-save-table]').dblclick()
  await expect(page.locator('[data-save-table]')).toBeDisabled()
  await expect(page.locator('[data-table-saved="2"]')).toBeVisible()
  expect((await filesOf(page, org, project)).version).toBe(2)
  expect(await ruleOf(page, org, project)).toMatch(/at_most: "250(?:\.00)?"/)
})

test('who may only read, the switch, a phone, both themes, and names in Arabic and Chinese', async ({ page, org, addMember }) => {
  const named = FILE.replace('title: Switzerland', 'title: سويسرا').replace('title: France', `title: ${'法国与摩纳哥'.repeat(8)}`)
  const project = await makeProject(page.request, org, 'Refunds', [{ path: PATH, content: named }])
  await addMember(org, 'viewer@acme.test', 'viewer')
  await page.goto(tablesPath(org, project))
  await expect(page.locator('[data-table-variants="3"]')).toBeVisible()
  await page.locator(`[data-table="${RULE}"] a`).first().click()
  await checked(page)
  for (const part of ['basis', 'austria', 'switzerland']) {
    await goTo(page, part)
    await checked(page)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
  }
  for (const [button, dialog] of [['[data-add-variant]', 'variant'], ['[data-compare-variants]', 'compare-variants'], ['[data-chosen-by]', 'variant-choice']] as const) {
    await page.locator(button).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog'), dialog).toHaveCount(0)
    await expect(page.locator(button)).toBeFocused()
  }
  await page.setViewportSize({ width: 320, height: 720 })
  await expectNoSidewaysScroll(page, 'the table with its variants')
  await page.screenshot({ path: test.info().outputPath('phone.png'), fullPage: true })
  for (const button of ['[data-add-variant]', '[data-compare-variants]']) {
    await page.locator(button).click()
    await expectNoSidewaysScroll(page, button)
    await page.keyboard.press('Escape')
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // without the switch nobody makes a variant, and those that are there stay in sight
  await setFlag('studio.gaps.flw', '--remove-allow-org', org.slug)
  await expect(async () => {
    await page.reload()
    await checked(page)
    await expect(page.locator('[data-add-variant]')).toHaveCount(0, { timeout: 1000 })
  }).toPass({ timeout: 40_000 })
  await expect(page.locator('[data-variants="3"]')).toBeVisible()
  await setFlag('studio.gaps.flw', '--allow-org', org.slug)

  await signInAs(page, 'viewer@acme.test', tablesPath(org, project, at('austria')))
  await checked(page)
  await expect(page.locator('[data-held-look]')).toBeVisible()
  for (const button of ['[data-add-variant]', '[data-edit-variant]', '[data-held-keep]', '[data-held-take]', '[data-change-when-none]', 'button[data-chosen-by]']) await expect(page.locator(button)).toHaveCount(0)
  await expect(grid(page)).toHaveAttribute('aria-readonly', 'true')
  await page.locator('[data-compare-variants]').click()
  await expect(page.locator('[data-compared]')).toBeVisible()
  await page.keyboard.press('Escape')
  await goTo(page, 'france')
  await expect(page.locator('[data-left-out]')).toBeVisible()
  await expect(page.locator('[data-take-back]')).toHaveCount(0)
})

test('@speed 200 variants with 200 rows open in less than a second, and one of them is found by its name', async ({ page, org }) => {
  const lines = Array.from({ length: 200 }, (_, index) => `{ id: r${index}, when: { amount: { at_least: "${index * 10}.00", less: "${index * 10 + 10}.00" } }, then: { result: pay } }`)
  const variants = Array.from({ length: 200 }, (_, index) => `      - { id: v${index}, title: "Country ${index}", values: [C${index}], cells: { ${Array.from({ length: 5 }, (_, at) => `r${(index * 7 + at * 31) % 200}: { then: { result: ask }, basis: { then: { result: pay } } }`).join(', ')} }, state: draft }`)
  const project = await makeProject(page.request, org, 'Refunds', [
    tableWith('big', 'region: { type: string }, amount: { type: string, format: decimal, minimum: "0.00" }', ['region', 'amount'], 'result: { type: string, enum: [pay, ask] }', lines, `  variants:\n    by: region\n    of:\n${variants.join('\n')}\n`),
  ])
  await page.goto(tablesPath(org, project))
  await expect(page.locator('[data-table="big"]')).toBeVisible()
  const { value: took } = await alone(async () => {
    const times: number[] = []
    for (let turn = 0; turn < 3; turn++) {
      await page.goto(tablesPath(org, project))
      const link = page.locator('[data-table="big"] a').first()
      await link.waitFor()
      const began = Date.now()
      await link.click()
      await page.locator('[data-variants="200"]').waitFor()
      await page.locator('[data-table-row="r0"]').waitFor()
      times.push(Date.now() - began)
    }
    return times
  })
  console.log(`200 variants with 200 rows are there after ${took.join(', ')} ms`)
  if (await budgetCounts(page)) expect(Math.min(...took)).toBeLessThan(1000)
  await page.locator('[data-find-variant]').fill('country 137')
  await expect(page.locator('[data-variant]')).toHaveCount(1)
  const began = Date.now()
  await page.locator('[data-variant="v137"]').click()
  await expect(page.locator('[data-part-title]')).toHaveText('Country 137')
  console.log(`another variant is there after ${Date.now() - began} ms`)
  await expect(page.locator('[data-part-checked]')).toBeVisible({ timeout: 10_000 })
})
