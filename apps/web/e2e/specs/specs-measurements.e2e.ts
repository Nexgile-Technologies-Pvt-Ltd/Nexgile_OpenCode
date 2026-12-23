/**
 * IMP-8 (#1031): targets out of what was measured of the system that runs today, in the browser, on the local stack (a fresh
 * organisation per test, SPC-16's `specsTeam`).
 *
 * - **The whole way by keyboard** (every browser the run has): from the features to a page without values and its file to fill in; a
 *   file with a fault, one without the end of a month, then a made-up October; targets with a margin, seen before they
 *   are suggested, and in the document with the measurement as their source.
 * - **A second file** says "Slower by 18%"; the requirement is one of the sources to check until somebody says that it still
 *   holds; a colleague who only reads sees it at once and has no button.
 * - **Ask the agent** fills in the request with the skill **Quality targets**; nothing is sent.
 * - axe on the page and its dialogs, 320 px, the kill switch, a file that is deleted.
 *
 * The calculations are tested in spec-model (`measurements.test.ts`), the rights and both imports in platform-api
 * (`measurements.integration.ts`), what the agent asks and suggests in `test/skill-harness/measured-targets.test.ts`.
 */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { clientOf, expect, openShown, reloadShown, type SpecsTeam, specsPaths, test } from './support/specs-fixtures.ts'
import { editorSpec, seedDocument, untilStored } from './support/spec-editor.ts'

const ANA = 'editor@acme.test'
const VIC = 'viewer@acme.test'
const KEY = 'PAY'
const REQUIREMENTS = [
  '# Requirements Document', '', '## Introduction', '', 'The nightly pay run.', '',
  '### Requirement 1: Pay everyone', '', '**User Story:** As an employee, I want my pay on time, so that I can pay my rent.', '', '#### Acceptance Criteria', '',
  '1. WHEN the pay run ends THE SYSTEM SHALL send the payments to the bank.', '',
].join('\n')

const file = (lines: readonly string[], head = 'name,value,unit,period,source') => ({ name: 'nights.csv', mimeType: 'text/csv', buffer: Buffer.from([head, ...lines].join('\n')) })
const day = (month: number, n: number) => `2026-${String(month).padStart(2, '0')}-${String(n).padStart(2, '0')}`
/** A made-up month: the search of `ms` milliseconds, and nights that end at 4:45, the last one at 5:25. */
const month = (n: number, days: number, ms: number) =>
  Array.from({ length: days }, (_, i) => [
    `Search: answer time,${ms},ms,${day(n, i + 1)},Web server`,
    `Nightly run: end,${i + 1 === days ? '05:25' : '04:45'},time,${day(n, i + 1)},Control-M`,
  ]).flat()

const dialog = (page: Page) => page.locator('dialog[open]')
const measurement = (page: Page, name: string) => page.locator(`[data-measurement="${name}"]`)
const said = (page: Page) => page.locator('[data-measurements-said]')
const press = async (page: Page, selector: string) => {
  await page.locator(selector).focus()
  await page.keyboard.press('Enter')
}
async function fits(page: Page, what: string): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits 320 px` }).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1280, height: 900 })
}
async function look(page: Page, picked: ReturnType<typeof file>): Promise<void> {
  await page.locator('[data-measured-file]').setInputFiles(picked)
  await press(page, '[data-measured-look]')
}
/** An AI connection of the organisation, so that the drawer shows its box. Nothing is sent to it here. */
async function connectModel(team: SpecsTeam): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    // a key for no provider; nothing secret about it
    body: { slug: 'nobody', name: 'Nobody', presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://model.example.test/v1', models: ['some-model'], defaultModel: 'some-model', apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  const { allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'nobody' },
  })
}

test('IMP-8: a month of nights becomes targets with a margin and their source; a second file says "Slower by 18%" and marks the requirement; who may what; axe; 320 px; the kill switch', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [ANA]: 'editor', [VIC]: 'viewer' }, KEY)
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  const home = `${specsPaths.project(team.orgSlug, KEY)}/measurements`
  const [ana, vic] = [ANA, VIC].map((who) => team.people[who]!.page) as [Page, Page]

  await test.step('the way in, what to measure, and a file to fill in', async () => {
    await openShown(ana, team, `${specsPaths.project(team.orgSlug, KEY)}/features`, ana.locator('[data-measurements-link]'))
    await press(ana, '[data-measurements-link]')
    await expect(ana.locator('[data-measurements-empty]')).toBeVisible()
    await expect(ana.locator('[data-measurements-targets]')).toHaveCount(0)
    await expect(ana.locator('[data-to-measure="batch"]')).toContainText('Nightly run: end')
    await ana.locator('[data-to-measure-system]').selectOption('web_shop')
    await expect(ana.locator('[data-to-measure="web_shop"]')).not.toContainText('Nightly run: end')
    const download = ana.waitForEvent('download')
    await press(ana, '[data-to-measure-template]')
    expect(readFileSync(await (await download).path(), 'utf8')).toMatch(/^name,value,unit,period,source\r?\n/)
    await expectNoSeriousViolations(ana, { include: 'main' })
    await fits(ana, 'the empty page')
    await openShown(vic, team, home, vic.locator('[data-measurements-empty]'))
    for (const button of ['import', 'targets', 'ask']) await expect(vic.locator(`[data-measurements-${button}]`)).toHaveCount(0)
    await expect(vic.locator('[data-to-measure]')).toHaveCount(0)
  })

  await test.step('a file is looked at first: a fault with its line, a period without the end of a month', async () => {
    await press(ana, '[data-measurements-import]')
    await press(ana, '[data-measured-look]')
    await expect(ana.getByText(en('specs.measurements.import.fileMissing'))).toBeVisible()
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    await fits(ana, 'the form for a file')
    team.people[ANA]!.consoleGuard.allow(/status of 400/)
    await look(ana, file(['Search: answer time,520,ms,2026-10-01,Web server', 'Search: answer time,520,GB,2026-10-02,Web server']))
    await expect(dialog(ana).locator('[data-specs-problem]')).toContainText('Line 3 has a unit of another kind')
    await look(ana, file(['Search: answer time,520,ms,2026-10-01,anna.muster@shop.test']))
    await expect(dialog(ana).locator('[data-specs-problem]')).toContainText('looks like data of a person in the column “source”')
    await expect(dialog(ana)).not.toContainText('anna.muster')
    await look(ana, file(month(10, 20, 520)))
    await expect(dialog(ana).locator('[data-measured-warning]')).toContainText('no end of a month')
    await expect(dialog(ana)).toContainText('Nothing is kept until you import it.')
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    await fits(ana, 'what a file says')
    await press(ana, '[data-measured-again]')
  })

  await test.step('the whole of October', async () => {
    await look(ana, file(month(10, 31, 520)))
    await expect(dialog(ana).locator('[data-measured-name]')).toHaveCount(2)
    await expect(dialog(ana).locator('[data-measured-warning]')).toHaveCount(0)
    await press(ana, '[data-measured-import]')
    await expect(dialog(ana)).toHaveCount(0)
    await expect(said(ana)).toHaveText('Imported 2 measurements for October 2026.')
    await expect(said(ana)).toBeFocused()
    const night = measurement(ana, 'Nightly run: end')
    for (const words of ['04:46', '05:25', 'on 31 October 2026']) await expect(night).toContainText(words)
    // the colleague's page has it without a reload
    await expect(measurement(vic, 'Nightly run: end')).toContainText('05:25')
    await expect(vic.locator('[data-measurement-delete]')).toHaveCount(0)
    await expectNoSeriousViolations(ana, { include: 'main' })
    await fits(ana, 'the page with values')
  })

  await test.step('targets: no margin is filled in, the sentence is there before it is suggested', async () => {
    await press(ana, '[data-measurements-targets]')
    // the one spec with requirements is chosen
    await expect(dialog(ana).locator('[data-targets-spec]')).toHaveValue(target.spec.id)
    await press(ana, '[data-targets-suggest]')
    await expect(ana.locator('[data-targets-none]')).toHaveText('Choose at least one value.')
    const rows = { search: dialog(ana).locator('[data-target="Search: answer time"]'), night: dialog(ana).locator('[data-target="Nightly run: end"]') }
    await rows.search.getByRole('checkbox').focus()
    await ana.keyboard.press('Space')
    await rows.night.getByRole('checkbox').check()
    await press(ana, '[data-targets-suggest]')
    // the first value without a margin has the focus
    await expect(rows.search.locator('[data-target-margin]')).toBeFocused()
    await expect(rows.search.locator('[data-target-margin]')).toHaveValue('')
    await expect(rows.search).toContainText('Write a number from -90 to 1,000.')
    await ana.keyboard.type('10')
    await expect(rows.search.locator('[data-target-preview]')).toContainText('520 ms')
    await rows.search.locator('[data-target-what]').fill('the fast search')
    await expect(rows.search.locator('[data-target-preview-problem]')).toContainText('fast')
    await rows.search.locator('[data-target-what]').fill('the search')
    await expect(rows.search.locator('[data-target-preview-problem]')).toHaveCount(0)
    await rows.night.locator('[data-target-margin]').fill('35')
    await expect(rows.night.locator('[data-target-preview]')).toContainText('06:00')
    await dialog(ana).locator('[data-targets-called]').fill('the payroll')
    await expect(rows.night.locator('[data-target-preview]')).toContainText('THE payroll SHALL')
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    await fits(ana, 'the form for targets')
    await press(ana, '[data-targets-suggest]')
    await expect(dialog(ana)).toHaveCount(0)
    await expect(said(ana)).toContainText(`Suggested 2 targets in “${target.spec.title}”.`)
    await expect(measurement(ana, 'Search: answer time')).toContainText('Suggested')
  })

  const client = clientOf(team)
  await test.step('accepted, the target has the measurement as its source', async () => {
    const waiting = await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: {} })
    expect(waiting.items).toHaveLength(1)
    await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: waiting.items[0]!.id } })
    const markdown = await untilStored(team, documentId, (text) => text.includes('06:00'), 'the targets')
    expect(markdown).toContain('520 ms')
    await reloadShown(ana, team, measurement(ana, 'Search: answer time'))
    await expect(measurement(ana, 'Search: answer time').locator('[data-measured-place] a').first()).toBeVisible()
    await press(ana, '[data-measurement="Search: answer time"] [data-measured-place] a')
    const own = ana.locator('[data-source-kind="measurement"]').filter({ hasText: 'Search: answer time' })
    await expect(own).toContainText('What was measured of the system that runs today')
    await expect(own.locator('[data-source-measurement="same"]')).toBeVisible()
    await press(ana, '[data-source-kind="measurement"]:has-text("Search: answer time") [data-source-measurements-link]')
    await expect(ana).toHaveURL(new RegExp(`${home}$`))
  })

  await test.step('November is slower by 18%, and the requirement needs a look', async () => {
    await press(ana, '[data-measurements-import]')
    await look(ana, file(month(11, 30, 614)))
    await expect(dialog(ana).locator('[data-measured-name="Search: answer time"]')).toContainText('Slower by 18%')
    await expect(dialog(ana).locator('[data-measured-name="Nightly run: end"]')).toContainText('At the same time as before')
    await press(ana, '[data-measured-import]')
    await expect(said(ana)).toContainText('1 requirement needs a look')
    const search = measurement(ana, 'Search: answer time')
    await expect(search.locator('[data-measured-change]')).toHaveText('Slower by 18%')
    await expect(search.locator('[data-measured-worse]')).toBeVisible()
    await expect(search.locator('[data-measured-beyond]')).toBeVisible()
    await expect(measurement(ana, 'Nightly run: end').locator('[data-measured-look]')).toHaveCount(0)
    await expect(measurement(vic, 'Search: answer time')).toContainText('Slower by 18%')
    await expectNoSeriousViolations(ana, { include: 'main' })
    await fits(ana, 'the page with a change')

    await press(ana, '[data-measurement="Search: answer time"] [data-measured-look]')
    const entry = ana.locator('[data-check-source]')
    await expect(entry).toHaveCount(1)
    await expect(entry.locator('[data-source-measured="was"]')).toContainText('520 ms')
    await expect(entry.locator('[data-source-measured="now"]')).toContainText('614 ms')
    await expect(entry.locator('[data-source-beyond]')).toBeVisible()
    await expectNoSeriousViolations(ana, { include: 'main' })
    await fits(ana, 'the source to check')
    await press(ana, '[data-check-action="confirm"]')
    await expect(dialog(ana)).toContainText('The requirement still holds with the new values.')
    await press(ana, '[data-check-confirm]')
    await expect(ana.locator('[data-check-said]')).toContainText('The new values are its source.')
    await expect(entry).toHaveCount(0)
    // whoever has the measurements open sees that somebody looked
    await expect(measurement(vic, 'Search: answer time').locator('[data-measured-look]')).toHaveCount(0)
  })

  await test.step('the same file again, a file that is deleted, and the switch', async () => {
    await openShown(ana, team, home, measurement(ana, 'Search: answer time'))
    await press(ana, '[data-measurements-import]')
    await look(ana, file(month(11, 30, 614)))
    await expect(dialog(ana)).toContainText('These values were imported before')
    await press(ana, '[data-measured-import]')
    await expect(dialog(ana)).toHaveCount(0)
    await expect(ana.locator('[data-measurement-import]')).toHaveCount(2)
    await ana.locator('[data-measurement-import]').first().locator('[data-measurement-delete]').click()
    await expect(dialog(ana)).toContainText('The values of November 2026 are deleted.')
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    await dialog(ana).getByRole('button', { name: en('specs.measurements.imports.delete') }).click()
    await expect(said(ana)).toHaveText(en('specs.measurements.done.deleted'))
    await expect(ana.locator('[data-measurement-import]')).toHaveCount(1)
    await expect(measurement(ana, 'Search: answer time')).toContainText('520 ms')

    // Ask the agent fills in the request and chooses the skill; the person sends it
    await connectModel(team)
    await openShown(ana, team, home, measurement(ana, 'Search: answer time'))
    await press(ana, '[data-measurements-ask]')
    await expect(ana.locator('[data-agent-drawer] [data-chat-question]')).toHaveValue(en('specs.measurements.agentRequest'), { timeout: 30_000 })
    await expect(ana.locator('[data-agent-drawer] [data-chat-skill="quality-targets"]')).toBeVisible()

    await setFlag('specs.measurements', '--deny-org', team.orgSlug)
    await expect(async () => {
      await reloadShown(ana, team, measurement(ana, 'Search: answer time'))
      await expect(ana.getByText(en('specs.measurements.off'))).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    for (const button of ['import', 'targets', 'ask']) await expect(ana.locator(`[data-measurements-${button}]`)).toHaveCount(0)
  })
})
