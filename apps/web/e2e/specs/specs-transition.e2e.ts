/**
 * RPL-3 (#1039): the transition steps of a parity plan in the browser, on the local stack (a fresh organisation per test,
 * SPC-16's `specsTeam`): an old shop and a new one, whose plan was started through the API.
 *
 * - **The table by keyboard** (every browser the run has): from the parity page to the steps, two steps and a kind of
 *   record added, a cell reached with the arrow keys and set with Enter; what does not fit together is named and goes once
 *   it is corrected; a planned day moves the later step only after a yes; the copy rules become a spec that opens; another
 *   person's page follows, a Viewer reads and has no button; the change of another person is not saved over; the kill
 *   switch. axe on the table and the dialogs; 320 px.
 * - **On paper** (Chromium, which can write a PDF of a page): 60 features and eight steps on A3 in landscape, with every
 *   name, the steps on top of each sheet, and nothing of the page around the table.
 *
 * The checks, the dates and the rights in full are tested in platform-api (`transition.integration.ts`) and in
 * `packages/spec-model` (`transition.test.ts`), the agent's answers in `test/skill-harness/transition-questions.test.ts`.
 */
import type { Page } from '@playwright/test'
import { pdfFile } from '../../../platform-api/src/doc-files/__tests__/pdf-files.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const CAL = 'admin@acme.test'
const VIC = 'viewer@acme.test'
const OLD = 'ALT'
const NEW = 'NEU'

/** A plan between two projects, with these features on the old side; a name after "> " is below the one before it. */
async function aPlan(team: SpecsTeam, features: readonly string[]) {
  const client = clientOf(team)
  const old = await createProject(team, { name: 'Alter Laden', key: OLD, visibility: 'private' })
  const shop = await createProject(team, { name: 'Neuer Laden', key: NEW, visibility: 'private' })
  let parent = ''
  for (const [n, title] of features.entries()) {
    const below = title.startsWith('> ')
    const doc = await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: old.id }, body: { kind: 'feature', name: `f-${n}`, title: title.replace(/^> /, '') } })
    if (below) await client.call('specs.features.move', { params: { orgId: team.orgId, documentId: doc.id }, body: { parentId: parent } })
    else parent = doc.id
  }
  const plan = await client.call('specs.parity.create', { params: { orgId: team.orgId, projectId: shop.id }, body: { name: 'Alt nach neu', old: { projectId: old.id } } })
  const params = { orgId: team.orgId, projectId: shop.id, planId: plan.id }
  return { client, old, shop, params, url: `${specsPaths.project(team.orgSlug, NEW)}/parity?plan=${plan.id}&view=steps` }
}

const sheet = (page: Page) => page.locator('[data-transition]')
const row = (page: Page, name: string) => page.locator('[data-transition-feature], [data-transition-record]').filter({ has: page.locator('th', { hasText: name }) })
const cell = (page: Page, name: string, step: number) => row(page, name).locator('[data-cell]').nth(step - 1)
const dialog = (page: Page) => page.locator('dialog[open]')
const save = async (page: Page) => {
  await page.locator('[data-transition-save]').click()
  await expect(dialog(page)).toHaveCount(0)
}
const problems = (page: Page) => page.locator('[data-transition-problem]')
async function fits(page: Page, what: string): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits 320 px` }).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1280, height: 900 })
}

test('RPL-3: steps, records and cells by keyboard; the three mistakes; later days only after a yes; a spec from the copy rules; who may what; axe; 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: CAL, orgRole: 'admin' }, { email: VIC, orgRole: 'viewer' }])
  const { shop, client, params, url } = await aPlan(team, ['Kasse', '> Zahlung', '> Quittung', 'Konto', 'Lager'])
  await addProjectMember(team, shop.id, ANA, 'editor')
  await addProjectMember(team, shop.id, CAL, 'editor')
  await addProjectMember(team, shop.id, VIC, 'viewer')
  const [ana, cal, vic] = [ANA, CAL, VIC].map((who) => team.people[who]!.page) as [Page, Page, Page]

  // the way in, and nothing there yet
  await openShown(ana, team, `${specsPaths.project(team.orgSlug, NEW)}/parity`, ana.locator('[data-parity-plan]'))
  await ana.locator('[data-parity-view="steps"]').focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-transition-none]')).toBeVisible()
  await expect(ana).toHaveURL(/view=steps/)
  await expectNoSeriousViolations(ana, { include: 'main' })
  await openShown(vic, team, url, vic.locator('[data-transition-none]'))
  await expect(vic.locator('[data-transition-add-step]')).toHaveCount(0)

  // two steps; the first has no way back, and an empty name is said
  await ana.locator('[data-transition-add-step]').focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-transition-name]')).toBeFocused()
  await ana.keyboard.press('Enter')
  await expect(ana.getByText(en('specs.transition.step.nameMissing')).first()).toBeVisible()
  await ana.keyboard.type('Nur lesen')
  await ana.locator('[data-transition-planned]').fill('2027-03-01')
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await fits(ana, 'the form of a step')
  await ana.locator('[data-transition-name]').focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-transition-step]')).toHaveCount(1)
  await ana.locator('[data-transition-add-step]').click()
  await ana.locator('[data-transition-name]').fill('Kasse zieht um')
  await ana.locator('[data-transition-planned]').fill('2027-04-01')
  await ana.locator('[data-transition-text="wayBack"]').fill('Den Proxy zurückstellen.')
  await save(ana)
  await expect(ana.locator('[data-step-head]')).toHaveCount(2)
  // the other page follows without a reload
  await expect(vic.locator('[data-step-head]')).toHaveCount(2)

  // a kind of record with the feature that changes it
  await ana.locator('[data-transition-add-record]').click()
  await ana.locator('[data-transition-name]').fill('Adresse')
  await ana.getByLabel('Zahlung').check()
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await save(ana)

  // the table is one stop for Tab; the arrow keys go from cell to cell, over the end of the features to the records
  await expect(ana.locator('[data-cell][tabindex="0"]')).toHaveCount(1)
  await cell(ana, 'Kasse', 1).focus()
  await ana.keyboard.press('ArrowRight')
  await expect(cell(ana, 'Kasse', 2)).toBeFocused()
  await ana.keyboard.press('ArrowRight')
  await expect(cell(ana, 'Kasse', 2)).toBeFocused()
  await ana.keyboard.press('Control+End')
  await expect(cell(ana, 'Adresse', 2)).toBeFocused()
  await ana.keyboard.press('Control+Home')
  await expect(cell(ana, 'Kasse', 1)).toBeFocused()
  await ana.keyboard.press('ArrowDown')
  await ana.keyboard.press('End')
  await expect(cell(ana, 'Zahlung', 2)).toBeFocused()
  await ana.keyboard.press('ArrowUp')

  // Enter opens the cell: the new system from this step on, with the two features below it
  await ana.keyboard.press('Enter')
  await expect(dialog(ana)).toContainText('Kasse')
  await ana.locator('[data-transition-choice="new"]').focus()
  await ana.keyboard.press('Space')
  await ana.locator('[data-transition-below]').focus()
  await ana.keyboard.press('Space')
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await ana.keyboard.press('Enter')
  await expect(dialog(ana)).toHaveCount(0)
  await expect(cell(ana, 'Kasse', 2)).toBeFocused()
  for (const name of ['Kasse', 'Zahlung', 'Quittung']) await expect(cell(ana, name, 2)).toContainText(en('specs.transition.use.new'))
  await expect(cell(ana, 'Konto', 2)).toContainText(en('specs.transition.use.old'))

  // two owners in the first step; then the old system owns it, and nothing brings back what people change in the new one
  await cell(ana, 'Adresse', 1).click()
  await ana.locator('[data-transition-choice="both"]').check()
  await save(ana)
  await expect(problems(ana)).toHaveCount(2)
  await expect(ana.locator('[data-transition-problem="two_owners"]')).toContainText('Nur lesen')
  await expect(ana.locator('[data-transition-problem="no_way_back"]')).toContainText('Nur lesen')
  await cell(ana, 'Adresse', 1).click()
  await ana.locator('[data-transition-choice="old"]').check()
  await ana.locator('[data-transition-share]').selectOption('reads')
  await save(ana)
  await expect(ana.locator('[data-transition-problem="two_owners"]')).toHaveCount(0)
  await expect(ana.locator('[data-transition-problem="no_copy_back"]')).toContainText('Zahlung')
  await expect(ana.locator('[data-transition-problem="no_copy_back"]')).toContainText('Kasse zieht um')
  await expectNoSeriousViolations(ana, { include: 'main' })
  await fits(ana, 'the table')
  await cell(ana, 'Adresse', 2).click()
  await ana.locator('[data-transition-choice="new"]').check()
  await ana.locator('[data-transition-share]').selectOption('copies')
  await ana.locator('[data-transition-delay]').fill('eine Minute')
  await save(ana)
  await expect(problems(ana)).toHaveCount(1)

  // the last one goes with a way back. The first step moves by two weeks: the page asks, Back changes nothing, and then the second moves too
  team.people[ANA]!.consoleGuard.allow(/status of 409/)
  const change = ana.locator('[data-transition-step]').first().locator('[data-transition-change-step]')
  await change.click()
  await ana.locator('[data-transition-text="wayBack"]').fill('Nichts zu tun.')
  await ana.locator('[data-transition-planned]').fill('2027-03-15')
  await ana.locator('[data-transition-save]').click()
  await expect(ana.locator('[data-transition-later="move"]')).toBeVisible()
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await ana.locator('[data-transition-later="back"]').click()
  await expect(ana.locator('[data-transition-planned]')).toHaveValue('2027-03-15')
  expect((await client.call('specs.transition.get', { params })).steps.map((s) => s.plannedOn)).toEqual(['2027-03-01', '2027-04-01'])
  await ana.locator('[data-transition-save]').click()
  await ana.locator('[data-transition-later="move"]').click()
  await expect(dialog(ana)).toHaveCount(0)
  await expect(problems(ana)).toHaveCount(0)
  expect((await client.call('specs.transition.get', { params })).steps.map((s) => s.plannedOn)).toEqual(['2027-03-15', '2027-04-15'])

  // somebody else changed the step while the form was open: it is said, what was typed stays, and saving again keeps both
  await change.click()
  await ana.locator('[data-transition-text="entry"]').fill('Der Katalog ist kopiert.')
  const first = (await client.call('specs.transition.get', { params })).steps[0]!
  await client.call('specs.transition.updateStep', { params: { ...params, stepId: first.id }, body: { version: first.version, name: 'Nur noch lesen' } })
  await expect(ana.locator('[data-step-head]').first()).toContainText('Nur noch lesen')
  await save(ana)
  expect((await client.call('specs.transition.get', { params })).steps[0]).toMatchObject({ name: 'Nur noch lesen', entry: 'Der Katalog ist kopiert.' })

  // both wrote into the same field (#1316): it is said once, with what was typed still there, and only saving again replaces the other's words
  await change.click()
  await ana.locator('[data-transition-text="exit"]').fill('Ana: eine Woche ohne Fehler.')
  const again = (await client.call('specs.transition.get', { params })).steps[0]!
  await client.call('specs.transition.updateStep', { params: { ...params, stepId: again.id }, body: { version: again.version, name: 'Nur lesen, überall', exit: 'Olivia: zwei Wochen ohne Fehler.' } })
  await expect(ana.locator('[data-step-head]').first()).toContainText('Nur lesen, überall')
  await ana.locator('[data-transition-save]').click()
  await expect(dialog(ana)).toContainText(en('specs.transition.errors.changed'))
  await expect(ana.locator('[data-transition-text="exit"]')).toHaveValue('Ana: eine Woche ohne Fehler.')
  expect((await client.call('specs.transition.get', { params })).steps[0]).toMatchObject({ exit: 'Olivia: zwei Wochen ohne Fehler.' })
  await save(ana)
  expect((await client.call('specs.transition.get', { params })).steps[0]).toMatchObject({ name: 'Nur lesen, überall', exit: 'Ana: eine Woche ohne Fehler.' })

  // somebody else deleted it: the form stays with what was typed, and saving says why it cannot
  const third = (await client.call('specs.transition.addStep', { params, body: { name: 'Altes System aus', wayBack: 'Keiner mehr.' } })).steps.at(-1)!
  await ana.locator(`[data-transition-step="${third.id}"] [data-transition-change-step]`).click()
  await ana.locator('[data-transition-text="exit"]').fill('Der Vertrag ist gekündigt.')
  await client.call('specs.transition.deleteStep', { params: { ...params, stepId: third.id } })
  await expect(ana.locator('[data-step-head]')).toHaveCount(2)
  await expect(ana.locator('[data-transition-text="exit"]')).toHaveValue('Der Vertrag ist gekündigt.')
  team.people[ANA]!.consoleGuard.allow(new RegExp(third.id))
  await ana.locator('[data-transition-save]').click()
  await expect(dialog(ana)).toContainText(en('specs.transition.errors.gone'))
  await ana.keyboard.press('Escape')
  await expect(dialog(ana)).toHaveCount(0)

  // a spec from the copy rules
  await ana.locator('[data-transition-step]').nth(1).locator('[data-transition-make-spec]').click()
  await expect(ana.locator('[data-transition-done]')).toContainText('Kasse zieht um')
  await ana.locator('[data-transition-spec]').click()
  await expect(ana).toHaveURL(/\/s\//)
  await expect(ana.locator('main')).toContainText('Kasse zieht um')
  await ana.goBack()
  await expect(ana.locator('[data-transition-spec]')).toBeVisible()

  // a Viewer reads the same table, and the kill switch leaves it to read
  await expect(vic.locator('[data-transition-step]').first()).toContainText('Der Katalog ist kopiert.')
  await expect(cell(vic, 'Adresse', 2)).toContainText('eine Minute')
  await expect(vic.locator('[data-transition-table] button')).toHaveCount(0)
  await expect(vic.locator('[data-transition-print]')).toBeVisible()
  await expectNoSeriousViolations(vic, { include: 'main' })
  try {
    await setFlag('specs.transition', '--deny-org', team.orgSlug)
    await openShown(cal, team, url, cal.locator('[data-transition-off]'))
    await expect(cell(cal, 'Kasse', 2)).toContainText(en('specs.transition.use.new'))
    await expect(cal.locator('[data-transition-table] button')).toHaveCount(0)
    await expect(cal.locator('[data-transition-add-step]')).toHaveCount(0)
  } finally {
    await setFlag('specs.transition', '--remove-deny-org', team.orgSlug)
  }
})

test('RPL-3: 60 features and eight steps on A3, the steps on top of each sheet and nothing of the page around it', async ({ browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'only Chromium writes a PDF of a page')
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const names = Array.from({ length: 60 }, (_, n) => `Funktion ${String(n + 1).padStart(2, '0')}`)
  const { shop, client, params, url } = await aPlan(team, names)
  await addProjectMember(team, shop.id, ANA, 'editor')
  let table = await client.call('specs.transition.addRecord', { params, body: { name: 'Bestellung' } })
  for (let n = 1; n <= 8; n++) {
    table = await client.call('specs.transition.addStep', { params, body: { name: `Schritt ${'ABCDEFGH'[n - 1]}`, plannedOn: `2027-0${n}-01`, wayBack: 'Zurück' } })
    await client.call('specs.transition.set', { params: { ...params, stepId: table.steps.at(-1)!.id }, body: { features: { items: table.features.slice((n - 1) * 7, n * 7).map((f) => f.itemId), use: 'new' } } })
  }
  const ana = team.people[ANA]!.page
  await openShown(ana, team, url, sheet(ana))
  await expect(ana.locator('[data-transition-feature]')).toHaveCount(60)
  // whoever works in the dark theme prints black on white as well
  await ana.emulateMedia({ media: 'print', colorScheme: 'dark' })
  const dark = await sheet(ana).evaluate((el) => [el.ownerDocument.documentElement, el, ...el.querySelectorAll('*')].filter((x) => {
    const [r = 255, g = 255, b = 255, a = 1] = (getComputedStyle(x).backgroundColor.match(/[\d.]+/g) ?? []).map(Number)
    return a > 0 && Math.min(r, g, b) < 190
  }).map((x) => x.outerHTML.slice(0, 120)))
  expect(dark).toEqual([])
  await expect(ana.locator('html')).toHaveCSS('color-scheme', 'light')
  await ana.emulateMedia({ media: null, colorScheme: null })
  const file = await pdfFile(new Uint8Array(await ana.pdf({ preferCSSPageSize: true, printBackground: true })))
  const pages = file.pages.map((p) => ({ ...p, text: p.text.replace(/\s+/g, ' ') }))
  const all = pages.map((p) => p.text).join(' ')
  for (const name of [...names, 'Bestellung']) expect(all).toContain(name)
  // A3 in landscape: 420 x 297 mm in points
  for (const p of pages) expect([Math.round(p.width), Math.round(p.height)]).toEqual([1191, 842])
  const rows = pages.filter((p) => /Funktion \d\d/.test(p.text))
  expect(rows.length).toBeLessThanOrEqual(3)
  for (const p of rows) for (const letter of 'ABCDEFGH') expect(p.text).toContain(`Schritt ${letter}`)
  for (const words of [en('specs.transition.print'), en('specs.parity.intro'), 'Olivia', 'Nexgile Code', en('specs.transition.filter.label')]) expect(all).not.toContain(words)
})
