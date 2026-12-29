/**
 * SHL-6: smaller tools on the new screens, on the local stack: Scope, Releases with one release and its comparison, Change requests
 * with one request, Demand lists with one list, What happened, one bug of a test and the project's settings. Their names, buttons and menus stand in the page's bar, and the page begins with its content (docs/specs/screen-pieces.md).
 *
 * - The owner: each page with the switch off and on; what stands in the bar and its menu; every dialog from there and the focus after it;
 *   the days of Scope behind their button, which keeps what was typed; the filters of Change requests and What happened.
 * - A Viewer: nothing that would be refused, and why the board cannot be changed.
 * - Light and dark, 1440 to 320 pixels, a finger on a phone.
 * What the tools do is in their own files (specs-scope, specs-release, specs-change-request, specs-demands, specs-versions, specs-tests).
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { editorSpec, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const VIC = 'viewer@acme.test'
const REQUIREMENTS = `# Requirements Document\n\n## Introduction\n\nA till.\n\n## Requirements\n\n${['Pay by card', 'Print a receipt'].map((title, i) => `### Requirement ${i + 1}: ${title}\n\n**User Story:** As a cashier, I want this, so that the queue moves.\n\n#### Acceptance Criteria\n\n1. WHEN I press it THE SYSTEM SHALL do it.\n`).join('\n')}`

const pageOf = (team: SpecsTeam, rest: string) => `${specsPaths.project(team.orgSlug, 'TIL')}${rest}`
const bar = (page: Page) => page.locator('[data-page-bar]')
const dots = (page: Page) => bar(page).locator('[data-page-bar-menu]')
const name = (page: Page) => bar(page).getByRole('heading', { level: 1 })
const dialog = (page: Page, called: string) => page.locator(`[data-settings-dialog="${called}"]`)
const topOf = (locator: Locator) => locator.first().evaluate((el) => Math.round(el.getBoundingClientRect().top))

async function menu(page: Page): Promise<Locator> {
  await dots(page).click()
  await expect(page.getByRole('menu')).toBeVisible()
  return page.getByRole('menu')
}
/** The words of the menu's entries, without what the bar itself adds. */
async function entriesOf(page: Page): Promise<string[]> {
  const words = await (await menu(page)).getByRole('menuitem').evaluateAll((all) => all.map((el) => el.getAttribute('data-bar-entry') ?? ''))
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  return words
}
/** Opens a dialog from the menu and closes it with Escape: the keyboard goes on at the three dots. */
async function lookAt(page: Page, entry: string, called: string, presses = 1): Promise<void> {
  await (await menu(page)).locator(`[data-bar-entry="${entry}"]`).click()
  await expect(dialog(page, called)).toBeVisible()
  for (let i = 0; i < presses; i++) await page.keyboard.press('Escape')
  await expect(dialog(page, called)).toHaveCount(0)
  await expect(dots(page)).toBeFocused()
}

interface Till {
  target: EditorSpec
  /** The planned release. */
  releaseId: string
  /** A regulation without a file, with one demand. */
  listId: string
}

async function till(team: SpecsTeam): Promise<Till> {
  const target = await editorSpec(team, team.people[VIC] ? { [VIC]: 'viewer' } : {}, 'TIL')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: target.project.id }
  const { release } = await client.call('specs.releases.create', { params, body: { name: 'March', kind: 'release', date: '2027-03-31' } })
  const list = await client.call('specs.demandLists.create', { params, body: { name: 'Data protection law', kind: 'regulation', fileIds: [] } }, { idempotencyKey: crypto.randomUUID() })
  await client.call('specs.demands.create', { params: { ...params, listId: list.id }, body: { text: 'Personal data is deleted on request.', number: '17', title: null, kind: 'must', sectionId: null } }, { idempotencyKey: crypto.randomUUID() })
  await client.call('specs.changeRequests.create', { params, body: { title: 'Pay with points', why: 'They asked for it.', what: 'A new way to pay.' } }, { idempotencyKey: crypto.randomUUID() })
  return { target, releaseId: release.id, listId: list.id }
}

test.use({ actionTimeout: 30_000 })

test('SHL-6: the owner finds the name, the first thing to do and everything else in the bar of the five tools', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const { target, releaseId, listId } = await till(team)
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: target.project.id }
  const page = team.owner.page

  await test.step('with the switch off each page is the one of before', async () => {
    await setNewScreens(team, false)
    for (const [path, ready] of [['/scope', '[data-scope-columns]'], ['/releases', '[data-releases-list]'], ['/changes', '[data-changes-list]'], ['/demands', '[data-demand-lists]'], ['/history', '[data-history-day]']] as const) {
      await openShown(page, team, pageOf(team, path), page.locator(ready).first())
      await expect(page.locator('.specs-intro')).toHaveCount(1)
      await expect(bar(page)).toHaveCount(0)
    }
    await openShown(page, team, pageOf(team, `/demands?list=${listId}`), page.locator('[data-demand-list-page]'))
    await expect(page.getByRole('heading', { level: 2, name: 'Data protection law' })).toBeVisible()
    await expect(page.locator('[data-demand-list-page] [data-demands-export]')).toBeVisible()
    await setNewScreens(team, true)
  })

  await test.step('Releases: a new one from the bar, what stops a freeze from the menu, and the focus after the last one went', async () => {
    await openShown(page, team, pageOf(team, '/releases'), page.locator('[data-releases-list]'))
    await expect(name(page)).toHaveText(en('specs.project.tabs.releases'))
    await expect(name(page)).toBeFocused()
    await expect(page.locator('.specs-intro')).toHaveCount(0)
    expect(await topOf(page.locator('[data-releases-list]'))).toBeLessThanOrEqual(130)
    expect(await entriesOf(page)).toEqual(['policy', 'search'])
    const add = bar(page).locator('[data-release-new]')
    await expect(add).toHaveAttribute('data-primary', '')
    await add.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-release-name-input]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-release-name-input]')).toHaveCount(0)
    await expect(add).toBeFocused()
    await lookAt(page, 'policy', 'release-policy')
    await expectNoSeriousViolations(page)
    // the only one goes, and takes the button that was pressed with it
    await page.locator('[data-release-delete]').click()
    await dialog(page, 'delete-release').locator('[data-release-delete-reason]').fill('Not this year.')
    await dialog(page, 'delete-release').locator('[data-release-delete-confirm]').click()
    await expect(page.locator('[data-releases-empty]')).toContainText(en('specs.releases.emptyWriter'))
    await expect(page.locator('[data-releases] h2')).toBeFocused()
    expect((await client.call('specs.releases.list', { params, query: {} })).items.map((r) => r.id)).not.toContain(releaseId)
  })

  await test.step('Scope: the board first, the days behind their button, and the settings in the menu', async () => {
    const { release } = await client.call('specs.releases.create', { params, body: { name: 'April', kind: 'release', date: '2027-04-30' } })
    await openShown(page, team, pageOf(team, '/scope'), page.locator('[data-scope-columns]'))
    await expect(name(page)).toHaveText(en('specs.scope.title'))
    await expect(bar(page)).toContainText('Planned for Apr 30, 2027')
    expect(await topOf(page.locator('[data-scope-columns]'))).toBeLessThanOrEqual(170)
    expect(await entriesOf(page)).toEqual(['settings', 'releases'])
    const toggle = page.locator('[data-scope-plan-toggle]')
    const days = page.locator('[data-scope-capacity]')
    await expect(toggle).toContainText(en('specs.scope.line.noDays'))
    await expect(days).toBeHidden()
    await toggle.focus()
    await page.keyboard.press('Enter')
    await expect(days).toBeVisible()
    // what was typed is there when it is opened again
    await days.fill('9')
    await toggle.click()
    await expect(days).toBeHidden()
    await toggle.click()
    await expect(days).toHaveValue('9')
    await expectNoSeriousViolations(page)
    await days.press('Enter')
    await expect(toggle).toContainText('0 of 9 days')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    // another board: the choice keeps the focus, the bar has the day of that board, and what was typed belongs to the one before
    const of = page.locator('[data-scope-of]')
    await of.focus()
    await of.selectOption(`spec:${target.spec.id}`)
    await expect(page.locator(`[data-scope-board="spec:${target.spec.id}"]`)).toBeVisible()
    await expect(of).toBeFocused()
    await expect(bar(page)).not.toContainText('Planned for')
    await expect(days).toHaveValue('')
    await page.locator('[data-scope-until]').fill('2027-05-01')
    await page.locator('[data-scope-plan-save]').click()
    await expect(bar(page)).toContainText('Ready by May 1, 2027')
    // a spec has no release to go to
    expect(await entriesOf(page)).toEqual(['settings'])
    await lookAt(page, 'settings', 'scope-settings')
    await page.goBack()
    await expect(page.locator(`[data-scope-board="release:${release.id}"]`)).toBeVisible()
    await (await menu(page)).locator('[data-bar-entry="releases"]').click()
    await expect(page.locator('[data-releases-list]')).toBeVisible()
  })

  await test.step('Change requests: a state is a choice when it leaves some and not all', async () => {
    await openShown(page, team, pageOf(team, '/changes'), page.locator('[data-changes-list="1"]'))
    await expect(name(page)).toHaveText(en('specs.menu.tool.changes'))
    // one draft: "Drafts" would show the same as "All"
    await expect(page.locator('[data-change-filter]')).toHaveCount(0)
    expect(await topOf(page.locator('[data-changes-list]'))).toBeLessThanOrEqual(130)
    expect(await entriesOf(page)).toEqual(['export', 'settings', 'search'])
    const downloaded = page.waitForEvent('download')
    await (await menu(page)).locator('[data-bar-entry="export"]').click()
    expect((await downloaded).suggestedFilename()).toMatch(/\.csv$/)
    await lookAt(page, 'settings', 'change-request-settings')
    const second = await client.call('specs.changeRequests.create', { params, body: { title: 'Pay later', askedBy: 'The customer', why: 'They asked for it.', what: 'An invoice.', places: [{ documentId: target.documents.requirements!, anchor: '1.1', change: 'changed' }], effortDays: 1, dateStays: true } }, { idempotencyKey: crypto.randomUUID() })
    await client.call('specs.changeRequests.send', { params: { ...params, number: second.request.number }, body: { version: second.request.version } })
    // it comes by itself, and with it the choice
    await expect(page.locator('[data-change-filter]')).toHaveText(['All (2)', 'Drafts (1)', 'Waiting for a decision (1)'])
    await page.locator('[data-change-filter="draft"]').focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-changes-list="1"]')).toContainText('Pay with points')
    await expect(page.locator('[data-change-filter="draft"]')).toBeFocused()
    await expect(page).toHaveURL(/\?state=draft$/)
    await expectNoSeriousViolations(page)
    await bar(page).locator('[data-change-new-open]').click()
    await expect(page).toHaveURL(/\/changes\/new$/)
  })

  await test.step('Demand lists: all lists, and one list with everything that is done with it in its menu', async () => {
    await openShown(page, team, pageOf(team, '/demands'), page.locator('[data-demand-lists="1"]'))
    await expect(name(page)).toHaveText(en('specs.menu.tool.demands'))
    expect(await topOf(page.locator('[data-demand-lists]'))).toBeLessThanOrEqual(170)
    expect(await entriesOf(page)).toEqual(['use', 'search'])
    await lookAt(page, 'use', 'use-control-list')
    await expectNoSeriousViolations(page)
    // the other page has nothing to begin: the search and the agent stand in the bar
    await page.locator('[data-demands-page="outside"]').click()
    await expect(page.locator('[data-outside-page]')).toBeVisible()
    await expect(bar(page).locator('[data-demand-list-new]')).toHaveCount(0)
    await expect(bar(page).locator('[data-bar-action="search"]')).toBeVisible()
    await page.locator('[data-demands-page="lists"]').click()

    await page.locator('[data-demand-list-link]').click()
    await expect(name(page)).toHaveText('Data protection law')
    await expect(name(page)).toBeFocused()
    await expect(bar(page)).toContainText('1 demand')
    await expect(page.locator('[data-list-in-short]')).toContainText(en('specs.controls.list.noFile'))
    expect(await topOf(page.locator('[data-demand-view]'))).toBeLessThanOrEqual(160)
    const entries = await entriesOf(page)
    expect(entries.filter((e) => e !== 'links')).toEqual(['export', 'edition', 'change', 'people', 'lists', 'delete', 'search'])
    await lookAt(page, 'export', 'export-demands')
    await lookAt(page, 'change', 'change-demand-list')
    await bar(page).locator('[data-demand-add]').click()
    await expect(dialog(page, 'add-demand')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(bar(page).locator('[data-demand-add]')).toBeFocused()
    await expectNoSeriousViolations(page)
    // deleted: back to all lists, whose bar says so
    await (await menu(page)).locator('[data-bar-entry="delete"]').click()
    await dialog(page, 'delete-demand-list').getByRole('button', { name: en('specs.demands.delete.button') }).last().click()
    await expect(page.locator('[data-demands-empty]')).toBeVisible()
    await expect(name(page)).toHaveText(en('specs.menu.tool.demands'))
    await expect(name(page)).toBeFocused()
  })

  await test.step('What happened: everything that was done, by whom, and where it leads', async () => {
    await openShown(page, team, pageOf(team, '/history'), page.locator('[data-history-day]').first())
    await expect(name(page)).toHaveText(en('specs.menu.tool.history'))
    expect(await topOf(page.locator('[data-history-day]'))).toBeLessThanOrEqual(175)
    expect(await entriesOf(page)).toEqual(['table'])
    // the first Escape empties the search of its files, the second closes it
    await lookAt(page, 'table', 'past-versions-table', 2)
    // what the owner did themselves is there, not only versions of documents
    for (const verb of ['specs.change_request.created', 'specs.release.created', 'specs.demand.created', 'specs.spec.created']) await expect(page.locator(`[data-activity-verb="${verb}"]`).first()).toBeVisible()
    await expect(page.locator('[data-history-row]')).toHaveCount(0)
    const change = page.locator('[data-activity-verb="specs.change_request.created"] [data-history-place]').filter({ hasText: 'CR-1 Pay with points' })
    await expect(change).toHaveCount(1)
    await expectNoSeriousViolations(page)
    // an agent did nothing here, and the owner did
    const by = page.locator('[data-history-filter="by"]')
    await page.locator('[data-filters-open]').press('Enter')
    await by.selectOption('agent')
    await expect(page.locator('[data-history-empty]')).toHaveText(en('specs.versions.done.none'))
    await by.selectOption({ index: 1 })
    await expect(change).toBeVisible()
    await change.press('Enter')
    await expect(page).toHaveURL(new RegExp('/changes/CR-1$'))
    // Back keeps who was chosen
    await page.goBack()
    await expect(change).toBeVisible()
    await expect(page.locator('[data-filters-open="1"]')).toBeVisible()
  })

  await test.step('What happened, the versions: the filters behind one button, and one press that takes them away', async () => {
    const versions = page.locator('[data-history-shows="versions"]')
    await openShown(page, team, pageOf(team, '/history'), page.locator('[data-history-day]').first())
    await versions.press('Enter')
    await expect(versions).toHaveAttribute('aria-current', 'page')
    await expect(versions).toBeFocused()
    await expect(page.locator('[data-history-row]').first()).toBeVisible()
    await expect(page.locator('[data-history-entry]')).toHaveCount(0)
    const more = page.locator('[data-filters-open]')
    const kind = page.locator('[data-history-filter="kind"]')
    await expect(kind).toBeHidden()
    await more.focus()
    await page.keyboard.press('Enter')
    await expect(kind).toBeVisible()
    await kind.selectOption('restore')
    await expect(page.locator('[data-history-day]')).toHaveCount(0)
    await expect(more).toHaveAttribute('data-filters-open', '1')
    await expectNoSeriousViolations(page)
    // the address keeps them, and the button says how many there are
    await reloadShown(page, team, page.locator('[data-filters-open="1"]'))
    await expect(kind).toHaveValue('restore')
    await page.locator('[data-filters-clear]').press('Enter')
    await expect(more).toBeFocused()
    await expect(page.locator('[data-history-row]').first()).toBeVisible()
    await expect(page.locator('[data-filters-clear]')).toHaveCount(0)
    expect(new URL(page.url()).search).toBe('?show=versions')
  })
})

test('SHL-6: the five tools for a Viewer, in light and dark, at every width and with a finger', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIC, orgRole: 'viewer' }])
  await setNewScreens(team, true)
  const { target, listId } = await till(team)
  const [owner, vic] = [team.owner.page, team.people[VIC]!.page]
  const pages = [
    ['/scope', '[data-scope-columns]'],
    ['/releases', '[data-releases-list]'],
    ['/changes', '[data-changes-list]'],
    ['/demands', '[data-demand-lists]'],
    [`/demands?list=${listId}`, '[data-demand-view]'],
    ['/history', '[data-history-day]'],
  ] as const

  await test.step('a Viewer has the search and the agent where others begin something, and nothing that would be refused', async () => {
    const offered: Record<string, readonly string[]> = { '/scope': ['releases'], '/changes': ['export'], [`/demands?list=${listId}`]: ['export', 'lists'] }
    for (const [path, ready] of pages) {
      await openShown(vic, team, pageOf(team, path), vic.locator(ready).first())
      await expect(bar(vic).locator('[data-bar-action="search"]')).toBeVisible()
      await expect(bar(vic).locator('[data-primary]')).toHaveCount(0)
      if (offered[path]) expect(await entriesOf(vic), path).toEqual(offered[path])
      else await expect(dots(vic), path).toHaveCount(0)
      await expectNoSeriousViolations(vic)
    }
    // the board says why nothing can be moved, and the days are read behind the same button
    await openShown(vic, team, pageOf(team, '/scope'), vic.locator('[data-scope-hint]'))
    await expect(vic.locator('[data-scope-hint]')).toHaveText(en('specs.scope.hintRead'))
    await vic.locator('[data-scope-plan-toggle]').click()
    await expect(vic.locator('[data-scope-plan-text]')).toHaveText(en('specs.scope.plan.noDays'))
  })

  await test.step('light and dark, and no window that has to be moved sideways', async () => {
    const size = owner.viewportSize()!
    for (const [path, ready] of pages) {
      await owner.setViewportSize(size)
      await openShown(owner, team, pageOf(team, path), owner.locator(ready).first())
      for (const colorScheme of ['dark', 'light'] as const) {
        await owner.emulateMedia({ colorScheme })
        await expectNoSeriousViolations(owner)
      }
      for (const width of [1440, 1024, 768, 640, 390, 320]) {
        await owner.setViewportSize({ width, height: 900 })
        await expect.poll(() => sideways(owner), { message: `${path}: no sideways scroll at ${width} px` }).toEqual([])
      }
    }
    await owner.setViewportSize(size)
  })

  await test.step('a tool that the menu does not have for them says what it is when a link leads there', async () => {
    await openShown(vic, team, pageOf(team, '/security'), vic.locator('[data-findings-empty]'))
    await expect(name(vic)).toHaveText(en('specs.project.tabs.security'))
    await expect(vic).toHaveTitle(new RegExp(`^${en('specs.project.tabs.security')}`))
  })

  await test.step('with a finger on a phone: what the bar has no room for is in its sheet, and the filters open with one press', async () => {
    const phone = await browser.newContext({ storageState: await owner.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      const touched = await phone.newPage()
      await touched.goto(pageOf(team, '/releases'))
      await expect(touched.locator('[data-releases-list]')).toBeVisible()
      await dots(touched).tap()
      await expect(touched.getByRole('menu')).toBeVisible()
      await expectNoSeriousViolations(touched, { include: '[role="menu"]' })
      await touched.getByRole('menu').locator('[data-release-policy-open]').tap()
      await expect(dialog(touched, 'release-policy')).toBeVisible()

      await touched.goto(pageOf(team, '/history'))
      await expect(touched.locator('[data-history-entry]').first()).toBeVisible()
      await expect.poll(() => sideways(touched)).toEqual([])
      for (const control of ['all', 'versions']) expect((await touched.locator(`[data-history-shows="${control}"]`).boundingBox())!.height, control).toBeGreaterThanOrEqual(44)
      await touched.locator('[data-history-shows="versions"]').tap()
      await expect(touched.locator('[data-history-row]').first()).toBeVisible()
      const filters = touched.locator('[data-history-filter]')
      await expect(filters.filter({ visible: true })).toHaveCount(0)
      await touched.locator('[data-filters-open]').tap()
      await expect(filters.filter({ visible: true })).toHaveCount(6)
      await expect.poll(() => sideways(touched)).toEqual([])
      await expectNoSeriousViolations(touched)

      await touched.goto(pageOf(team, '/scope'))
      await expect(touched.locator('[data-scope-columns]')).toBeVisible()
      for (const control of ['[data-scope-of]', '[data-scope-plan-toggle]']) expect((await touched.locator(control).boundingBox())!.height, control).toBeGreaterThanOrEqual(44)
      // both stand on one line, and the board begins under it
      expect(await topOf(touched.locator('[data-scope-of]'))).toBe(await topOf(touched.locator('[data-scope-plan-toggle]')))
      await touched.locator('[data-scope-plan-toggle]').tap()
      await expect(touched.locator('[data-scope-capacity]')).toBeVisible()
      await expect.poll(() => sideways(touched)).toEqual([])

      // a test run: each execution with its result, and nothing of the table past the edge
      const params = { orgId: team.orgId, projectId: target.project.id }
      const { testCase } = await clientOf(team).call('specs.testCases.create', { params, body: { title: 'A till without paper says so', status: 'active', steps: [{ action: 'Take the paper out', expected: 'It says so' }] } }, { idempotencyKey: crypto.randomUUID() })
      const { run } = await clientOf(team).call('specs.testRuns.create', { params, body: { name: 'Before the fair', caseIds: [testCase.id] } }, { idempotencyKey: crypto.randomUUID() })
      await touched.goto(pageOf(team, `/tests/runs/${run.id}`))
      const row = touched.locator('[data-execution-row]')
      await expect(row).toBeVisible()
      expect(await row.locator('[data-result]').evaluate((el) => Math.round(el.getBoundingClientRect().right))).toBeLessThanOrEqual(390)
      expect(await touched.locator('[data-run-table]').evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)).toBeLessThanOrEqual(0)
      // the box for all of them stands alone above the cards, and says what it is
      await expect(touched.locator('[data-run-table] thead').getByText(en('specs.tests.bulk.all'))).toBeInViewport()
      // what is not there has no name either: it was not finished yet
      await expect(row.locator('td[data-field]')).toHaveCount(2)
      await expectNoSeriousViolations(touched)
    } finally {
      await phone.close()
    }
  })
})

test('SHL-6: the page of one release, of its comparison and of one change request', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIC, orgRole: 'viewer' }])
  const { target } = await till(team)
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: target.project.id }
  const { release } = await client.call('specs.releases.create', { params, body: { name: 'June', kind: 'baseline', freeze: true, note: 'Agreed with the shop.' } }, { idempotencyKey: crypto.randomUUID() })
  const asked = { askedBy: 'The customer', why: 'They asked for it.', what: 'An invoice.', places: [{ documentId: target.documents.requirements!, anchor: '1.1', change: 'changed' as const }], effortDays: 1, dateStays: true }
  const { request } = await client.call('specs.changeRequests.create', { params, body: { title: 'Pay later', ...asked } }, { idempotencyKey: crypto.randomUUID() })
  const [page, vic] = [team.owner.page, team.people[VIC]!.page]
  const oneRelease = pageOf(team, `/releases/${release.id}`)
  const oneRequest = pageOf(team, `/changes/CR-${request.number}`)

  await test.step('with the switch off both are the pages of before', async () => {
    await setNewScreens(team, false)
    await openShown(page, team, oneRelease, page.locator('[data-release-banner]'))
    await expect(page.locator('[data-release-in-short]')).toHaveCount(0)
    await expect(page.locator('[data-release-banner] [data-release-download]')).toBeVisible()
    await openShown(page, team, oneRequest, page.locator('[data-change-heading]'))
    await expect(bar(page)).toHaveCount(0)
    await setNewScreens(team, true)
  })

  await test.step('a release: that it is frozen in the bar, what it holds on one line, and the rest in the menu', async () => {
    await openShown(page, team, oneRelease, page.locator('[data-release-in-short]'))
    await expect(name(page)).toHaveText('June')
    await expect(name(page)).toBeFocused()
    await expect(bar(page)).toContainText(en('specs.releases.kind.baseline'))
    await expect(bar(page)).toContainText('Frozen')
    await expect(page.locator('[data-release-banner]')).toHaveCount(0)
    await expect(page.locator('[data-release-in-short]')).toContainText('Agreed with the shop.')
    await expect(page.locator('[data-release-in-short]')).toContainText(en('specs.releases.view.readOnly'))
    expect(await topOf(page.locator('[data-release-documents]'))).toBeLessThanOrEqual(250)
    expect(await entriesOf(page)).toEqual(['download', 'releases', 'search'])
    // the name keeps the focus of the other views, and each has its number
    await page.locator('[data-release-view="approvals"]').click()
    await expect(page.locator('[data-release-approvals]').first()).toBeVisible()
    await expect(page.locator('[data-release-view="approvals"]')).toHaveAttribute('aria-current', 'page')
    await expectNoSeriousViolations(page)
    // refused: the page says why, and the menu is ready for another try
    team.owner.consoleGuard.allow(/export\.zip/)
    await page.route('**/export.zip', (route) => route.fulfill({ status: 422, json: { error: { code: 'secret_in_export', message: 'Forced by the test.', requestId: 'req_e2e', details: { path: '.nexgile/specs/dark-mode/requirements.md' } } } }))
    await (await menu(page)).locator('[data-release-download]').click()
    await expect(page.locator('#main').getByRole('alert')).toContainText('requirements.md')
    await page.unroute('**/export.zip')
    const downloaded = page.waitForEvent('download')
    await (await menu(page)).locator('[data-release-download]').click()
    expect((await downloaded).suggestedFilename()).toMatch(/\.zip$/)
    await expect(page.locator('#main').getByRole('alert')).toHaveCount(0)
  })

  await test.step('its comparison: the two sides on one line, and the way back in the menu', async () => {
    await bar(page).locator('[data-release-compare]').click()
    await expect(page.locator('[data-release-comparison="same"]')).toBeVisible()
    await expect(name(page)).toHaveText(en('specs.releases.compare.title'))
    expect(await topOf(page.locator('[data-release-comparison]'))).toBeLessThanOrEqual(175)
    await expectNoSeriousViolations(page)
    await (await menu(page)).locator('[data-releases-back]').click()
    await expect(page.locator('[data-releases-list]')).toBeVisible()
    // a planned one has nothing to show yet: its page says so and leads back
    const planned = (await client.call('specs.releases.list', { params, query: { state: 'planned' } })).items[0]!
    team.owner.consoleGuard.allow(/409|422/)
    await page.goto(pageOf(team, `/releases/${planned.id}`))
    await expect(page.locator('[data-specs-problem]')).toBeVisible()
    await page.locator('[data-releases-back]').click()
    await expect(page.locator('[data-releases-list]')).toBeVisible()
  })

  await test.step('a change request: a new one, a draft, one that waits, and one that is decided', async () => {
    await openShown(page, team, pageOf(team, '/changes/new'), page.locator('[data-change-new]'))
    await expect(name(page)).toHaveText(en('specs.changes.new'))
    await expect(page.getByRole('heading', { name: en('specs.changes.new') })).toHaveCount(1)
    await expectNoSeriousViolations(page)
    await (await menu(page)).locator('[data-changes-back]').click()
    await page.locator(`[data-change-row="${request.key}"] [data-change-link]`).click()
    const state = bar(page).locator('[data-bar-part="state"]')
    await expect(name(page)).toHaveText('Pay later')
    await expect(name(page)).toBeFocused()
    await expect(state).toHaveText(en('specs.changes.state.draft'))
    await expect(bar(page)).toContainText(`${request.key} · Written by`)
    expect(await topOf(page.locator('[data-change-draft]'))).toBeLessThanOrEqual(130)
    await expectNoSeriousViolations(page)
    await page.locator('[data-change-action="send"]').click()
    await dialog(page, 'send-change-request').locator('[data-change-send-confirm]').click()
    await expect(state).toHaveText(en('specs.changes.state.in_review'))
    // the button that was pressed is gone: the keyboard goes on at the name
    await expect(name(page)).toBeFocused()
    await expect(page.locator('[data-change-my-turn]')).toBeVisible()
    expect(await entriesOf(page)).toEqual(['take-back', 'requests', 'search'])
    await bar(page).locator('[data-change-action="decide"]').click()
    await expect(dialog(page, 'decide-change-request')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(bar(page).locator('[data-change-action="decide"]')).toBeFocused()
    // a Viewer reads it as it is, and follows what others do with it
    await openShown(vic, team, oneRequest, vic.locator('[data-change-read]'))
    await expect(bar(vic).locator('[data-bar-action="search"]')).toBeVisible()
    expect(await entriesOf(vic)).toEqual(['requests'])
    await expectNoSeriousViolations(vic)
    await bar(page).locator('[data-change-action="decide"]').click()
    const decide = dialog(page, 'decide-change-request')
    await decide.locator('[data-change-decision="refused"]').check()
    await decide.locator('[data-change-reason-input]').fill('Too dear this year.')
    await decide.locator('[data-change-decide-confirm]').click()
    await expect(state).toHaveText(en('specs.changes.state.refused'))
    await expect(name(page)).toBeFocused()
    await expect(bar(vic).locator('[data-bar-part="state"]')).toHaveText(en('specs.changes.state.refused'), { timeout: 15_000 })
    // a copy asks again, and says of which one it is
    await (await menu(page)).locator('[data-change-action="copy"]').click()
    await expect(state).toHaveText(en('specs.changes.state.draft'))
    await expect(page.locator('[data-change-request]')).toContainText(`${en('specs.changes.copiedFrom')} ${request.key}`)
  })

  await test.step('at every width', async () => {
    const size = page.viewportSize()!
    for (const [path, ready] of [[oneRelease, '[data-release-documents]'], [`${oneRelease}/compare`, '[data-release-comparison]'], [oneRequest, '[data-change-read]']] as const) {
      await page.setViewportSize(size)
      await openShown(page, team, path, page.locator(ready).first())
      await page.emulateMedia({ colorScheme: 'dark' })
      await expectNoSeriousViolations(page)
      await page.emulateMedia({ colorScheme: 'light' })
      for (const width of [1440, 1024, 768, 640, 390, 320]) {
        await page.setViewportSize({ width, height: 900 })
        await expect.poll(() => sideways(page), { message: `${path}: no sideways scroll at ${width} px` }).toEqual([])
      }
    }
    await page.setViewportSize(size)
  })
})

test("SHL-6: the page of one bug of a test, and the project's settings", async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIC, orgRole: 'viewer' }])
  const { target } = await till(team)
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: target.project.id }
  const { bug } = await client.call('specs.testBugs.create', { params, body: { title: 'The voucher counts twice', description: 'Open a basket with two jackets.\n\nThe total is **20 %** lower.' } })
  const [page, vic] = [team.owner.page, team.people[VIC]!.page]
  const oneBug = pageOf(team, `/tests/bugs/${bug.number}`)
  const description = (at: Page) => at.locator('[data-bug-section="description"]')
  const fields = (at: Page) => at.locator('[data-bug-fields-section]')

  await test.step('with the switch off both are the pages of before', async () => {
    await setNewScreens(team, false)
    await openShown(page, team, oneBug, page.locator('[data-test-bug]'))
    await expect(page.locator('[data-bug-danger] [data-bug-delete]')).toBeVisible()
    await expect(page.locator('nav [data-bug-back]')).toBeVisible()
    expect(await topOf(fields(page))).toBeLessThan(await topOf(description(page)))
    await openShown(page, team, pageOf(team, '/settings/general'), page.locator('[data-general-settings]'))
    await expect(page.locator('[data-project-settings] nav')).toContainText(en('specs.project.settings.label'))
    await expect(bar(page)).toHaveCount(0)
    await setNewScreens(team, true)
  })

  await test.step('a bug: its name and state in the bar, and what went wrong first', async () => {
    await openShown(page, team, oneBug, page.locator('[data-test-bug]'))
    await expect(name(page)).toHaveText(`${bug.key} The voucher counts twice`)
    await expect(name(page)).toBeFocused()
    await expect(bar(page)).toContainText(en('specs.tests.bugs.status.unresolved'))
    expect(await topOf(description(page))).toBeLessThanOrEqual(130)
    // what is known about it stands beside it
    expect(await topOf(fields(page))).toBe(await topOf(description(page)))
    await expect(page.locator('[data-bug-danger]')).toHaveCount(0)
    expect(await entriesOf(page)).toEqual(['back', 'delete'])
    await expectNoSeriousViolations(page)
    // the bar says what the fields say, and the keyboard stays where it is
    const status = page.locator('[data-bug-field="status"]')
    await status.focus()
    await status.selectOption('planned')
    await expect(bar(page)).toContainText(en('specs.tests.bugs.status.planned'))
    await expect(status).toBeFocused()
    // without a title it is called what its description begins with
    await page.locator('[data-bug-field="title"]').fill('')
    await page.locator('[data-bug-field="title"]').press('Enter')
    await expect(name(page)).toHaveText(`${bug.key} Open a basket with two jackets.`)
  })

  await test.step('a Viewer reads it: the way back, and nothing that would be refused', async () => {
    await openShown(vic, team, oneBug, vic.locator('[data-test-bug]'))
    expect(await entriesOf(vic)).toEqual(['back'])
    await expect(vic.locator('[data-test-bug] :is(select, input, textarea)')).toHaveCount(0)
    await expect(bar(vic)).toContainText(en('specs.tests.bugs.status.planned'))
    await expectNoSeriousViolations(vic)
    await (await menu(vic)).locator('[data-bug-back]').click()
    await expect(vic.locator('[data-bug-row]')).toHaveCount(1)
  })

  await test.step('at every width, light and dark: the fields go below it when there is no room beside it', async () => {
    const size = page.viewportSize()!
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    for (const width of [1440, 1024, 768, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(() => sideways(page), { message: `no sideways scroll at ${width} px` }).toEqual([])
    }
    expect(await topOf(description(page))).toBeLessThan(await topOf(fields(page)))
    expect(await topOf(fields(page))).toBeLessThan(await topOf(page.locator('[data-bug-discussion]')))
    await expectNoSeriousViolations(page)
    await page.setViewportSize(size)
  })

  await test.step('Delete is in the menu, asks first, and leads back to all bugs', async () => {
    await lookAt(page, 'delete', 'delete-test-bug')
    await (await menu(page)).locator('[data-bug-delete]').click()
    await dialog(page, 'delete-test-bug').getByRole('button', { name: en('specs.tests.bugs.delete') }).click()
    await expect(page).toHaveURL(/\/tests\/bugs$/)
    await expect(page.locator('[data-bug-row]')).toHaveCount(0)
  })

  await test.step('the settings: whose they are says the bar alone, and the first field stands higher', async () => {
    await openShown(page, team, pageOf(team, '/settings/general'), page.locator('[data-general-settings]'))
    await expect(name(page)).toHaveText(en('specs.project.settings.label'))
    await expect(page.locator('[data-project-settings] nav')).not.toContainText(en('specs.project.settings.label'), { useInnerText: true })
    expect(await topOf(page.locator('[data-general-settings] form'))).toBeLessThanOrEqual(215)
    await expectNoSeriousViolations(page)
  })

  await test.step('on a phone the list of the settings is one field, which keeps the keyboard', async () => {
    const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      const touched = await phone.newPage()
      await touched.goto(pageOf(team, '/settings/general'))
      const which = touched.getByRole('combobox', { name: en('specs.project.settings.label') })
      await expect(which).toBeVisible()
      expect((await which.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      expect(await topOf(touched.locator('[data-general-settings] form'))).toBeLessThanOrEqual(330)
      await which.focus()
      await which.selectOption('statuses')
      await expect(touched.locator('[data-project-settings="statuses"]')).toBeVisible()
      await expect(touched).toHaveURL(/\/settings\/statuses$/)
      await expect(which).toBeFocused()
      // it stays in sight above a long page, and nothing shines through it
      await touched.evaluate(() => document.querySelector('[data-project-settings]')!.lastElementChild!.scrollIntoView({ block: 'end' }))
      await expect.poll(() => which.evaluate((el) => { const at = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)) })).toBe(true)
      await expect.poll(() => sideways(touched)).toEqual([])
      await expectNoSeriousViolations(touched)
    } finally {
      await phone.close()
    }
  })
})
