/**
 * DBR-5 (#1016) in the web app on the local stack (a fresh organisation per test): the states of feature flags, so that only
 * what customers go through becomes a rule of today.
 *
 * - An Editor imports the made-up shop's flags by keyboard: a file without states is refused with the reason, the environment
 *   that customers use is chosen already, a word that is no state is said, and a double click makes one list. Each flag says
 *   what customers get, and which rules of the feature document name it, those under Not live marked.
 * - A second export changes one state: the page opens on that flag with the rule that it touches, and Sources to check has it.
 *   A file that names no environment asks for it. A Viewer reads all of it and changes nothing; somebody without a role finds
 *   no page; the kill switch.
 * - The report from the code: with the project's agent asleep it says so. Its answer is stubbed here in the browser: the
 *   runner of the local stack is an older one. The platform's part runs in `config-tables/__tests__/flag-reads.integration.ts`,
 *   the search in the code in `packages/code-graph/src/__tests__/flags.test.ts`.
 */
import type { Page } from '@playwright/test'
import { csv } from '../../../platform-api/src/specs/config-tables/__tests__/made-up-tables.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'member@acme.test'
const KEY = 'SHO'

const f = (key: string, values?: Record<string, string | number>) => en(`specs.configTables.flags.${key}`, values)
const lists = (team: SpecsTeam, id = '') => `${specsPaths.project(team.orgSlug, KEY)}/config-tables${id && `/${id}`}`
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="import-config-table"]')
const problem = (page: Page) => dialog(page).locator('[data-config-import-problem]')
const flag = (page: Page, name: string) => page.locator(`[data-config-flag="${name}"]`)
const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10)
const file = (rows: Parameters<typeof csv>[0], name = 'flags_2027-01-04.csv') => ({ name, mimeType: 'text/csv', buffer: Buffer.from(csv(rows)) })
const choose = (page: Page, chosen: ReturnType<typeof file>) => dialog(page).locator('[data-config-file]').setInputFiles(chosen)

async function expectFits320(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })
}

const flagsWith = (pricing: string, since: string) => [
  ['flag', 'environment', 'state', 'date'],
  ['new-pricing', 'production', pricing, since],
  ['new-pricing', 'test', 'on', day(300)],
  ['old-discount', 'production', 'off', day(200)],
  ['old-discount', 'test', 'off', day(200)],
  ['fast-checkout', 'production', '20%', day(40)],
  ['fast-checkout', 'test', 'on', day(40)],
  ['gift-wrap', 'production', 'maybe', ''],
]

const PRICES = [
  '# Prices', '', '## Requirements', '',
  '- REQ-PRC-001: Only while `new-pricing` is on, the price of an order over 100 euros is 10 % lower.',
  '- REQ-PRC-002: For a part of the customers (`fast-checkout` at 20 %), the address is asked last.', '',
  '## Not live', '', '- While `old-discount` is on, members pay 5 % less.', '',
].join('\n')

test('the states of flags: an import by keyboard, what customers get, the rules behind each flag, another state, a Viewer, nobody else, the switch off', async ({ browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  consoleGuard.allow(/status of (403|404|409|422)/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }, { email: OUTSIDER, orgRole: 'editor' }])
  for (const person of Object.values(team.people)) person!.consoleGuard.allow(/status of (403|404|409|422)/)
  const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const { page } = team.people[EDITOR]!
  const reader = team.people[VIEWER]!.page
  const outsider = team.people[OUTSIDER]!.page
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const feature = await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: 'prices', title: 'Prices' } })
  await seedDocument(team, feature.id, PRICES)

  await test.step('a file without states is refused with the reason, before anything is stored', async () => {
    await openShown(page, team, lists(team), page.locator('[data-config-import-flags]'))
    await expectNoSeriousViolations(page)
    await page.locator('[data-config-import-flags]').press('Enter')
    await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText(f('title'))
    await expect(dialog(page).locator('[data-config-import-submit]')).toBeDisabled()
    await choose(page, { name: 'nothing.csv', mimeType: 'text/csv', buffer: Buffer.alloc(0) })
    await expect(problem(page)).toContainText(en('specs.configTables.refused.empty'))
    await choose(page, file([['flag', 'owner'], ['new-pricing', 'team a'], ['old-discount', 'team b']]))
    await expect(problem(page)).toContainText(f('refused.noState'))
    await choose(page, file([['flag', 'environment', 'state'], ['new-pricing', 'production', 'on'], ['new-pricing', 'production', 'off']]))
    await expect(problem(page)).toContainText(f('refused.twoStates', { rows: '2, 3' }))
    expect((await client.call('specs.configTables.list', { params })).items).toEqual([])
  })

  await test.step('what the file says; which environment customers use; a double click makes one list', async () => {
    await choose(page, file(flagsWith('off', day(90))))
    await expect(dialog(page).locator('[data-config-chosen]')).toHaveText(f('holds_other', { file: 'flags_2027-01-04.csv', flags: 4 }))
    await expect(dialog(page).locator('[data-config-flag-states]')).toHaveText(f('states', { on: 2, off: 3, share: 1, rule: 0, unknown: 1 }))
    await expect(dialog(page).locator('[data-config-flags-unknown="1"]')).toBeVisible()
    await expect(dialog(page).locator('[data-config-column], [data-config-key], [data-config-environment]')).toHaveCount(0)
    const production = dialog(page).locator('[data-config-live-environment="production"]')
    await expect(production).toBeChecked()
    await expect(dialog(page).locator('[data-config-live-environment="test"]')).not.toBeChecked()
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('import-flags.png') })
    await expectFits320(page)
    await production.press('Space')
    await dialog(page).locator('[data-config-name]').fill('')
    await dialog(page).locator('[data-config-import-submit]').press('Enter')
    await expect(dialog(page).locator('[data-config-name]')).toBeFocused()
    await expect(dialog(page)).toContainText(f('nameMissing'))
    await expect(dialog(page).locator('[data-config-fault="live"]')).toHaveText(f('liveMissing'))
    await dialog(page).locator('[data-config-name]').fill('Flags of the shop')
    await production.press('Space')
    await dialog(page).locator('[data-config-day]').fill(day(20))
    await dialog(page).locator('[data-config-import-submit]').dblclick()
    await expect(page.locator('[data-config-about="1"]')).toBeVisible()
    const { items } = await client.call('specs.configTables.list', { params })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ kind: 'flags', name: 'Flags of the shop', live: ['production'], takenOn: day(20) })
  })
  const { items: [list] } = await client.call('specs.configTables.list', { params })

  await test.step('each flag: what customers get, its states, and the rules that name it', async () => {
    await expect(page.locator('[data-config-flags="4"]')).toBeVisible()
    for (const [name, path] of [['new-pricing', 'off'], ['old-discount', 'off'], ['fast-checkout', 'both'], ['gift-wrap', 'unknown']] as const) await expect(flag(page, name)).toHaveAttribute('data-config-path', path)
    await expect(flag(page, 'fast-checkout')).toContainText(f('path.both'))
    await expect(flag(page, 'gift-wrap')).toContainText('maybe')
    await expect(flag(page, 'gift-wrap').locator('[data-config-flag-rules="0"]')).toHaveText(f('noRule'))
    await expect(flag(page, 'old-discount').locator('[data-config-rule-live="false"]')).toContainText(f('notLive'))
    await expect(flag(page, 'old-discount').locator('[data-config-same]')).toBeVisible()
    await expect(flag(page, 'new-pricing').locator('[data-config-rule="REQ-PRC-001"]')).toHaveAttribute('data-config-rule-live', 'true')
    // nothing was imported before it
    await expect(page.locator('[data-config-view="changed"]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('flags.png'), fullPage: true })
    await expectFits320(page)
    await page.locator('[data-config-view="unknown"]').press('Enter')
    await expect(page.locator('[data-config-flags="1"]')).toBeVisible()
    await expect(flag(page, 'gift-wrap')).toBeVisible()
    await page.locator('[data-config-view="all"]').press('Enter')
    await page.locator('[data-config-flag-search]').fill('PRICING')
    await page.locator('[data-config-flag-search]').press('Enter')
    await expect(page.locator('[data-config-flags-shown]')).toHaveText(f('shown_one', { shown: 1, total: 1 }))
    await page.locator('[data-config-flag-search]').fill('nothing 🧾')
    await page.locator('[data-config-flag-search]').press('Enter')
    await expect(page.locator('[data-config-flags-shown]')).toHaveText(f('none.words', { words: 'nothing 🧾' }))
  })

  await test.step('another state: the page opens on that flag, with the rule that it touches', async () => {
    // a rule rests on the state itself
    await client.call('specs.sources.create', { params: { orgId: team.orgId, documentId: feature.id }, body: { anchor: 'REQ-PRC-001', target: { kind: 'config_row', tableId: list!.id, key: ['new-pricing', 'production'], column: 'state' } } })
    await page.locator('[data-config-again]').click()
    await choose(page, file(flagsWith('on', day(3))))
    await expect(dialog(page).locator('[data-config-live-environment="production"]')).toBeChecked()
    await expect(dialog(page).locator('[data-config-name]')).toHaveCount(0)
    await dialog(page).locator('[data-config-day]').fill(day(1))
    await dialog(page).locator('[data-config-import-submit]').click()
    await expect(page.locator('[data-config-said="2"]')).toContainText(f('difference', { added: 0, changed: 1, gone: 0 }))
    await expect(page.locator('[data-config-flags-view="changed"][data-config-flags="1"]')).toBeVisible()
    await expect(flag(page, 'new-pricing').locator('[data-config-flag-changed="1"]')).toHaveText(f('changed.other', { environment: 'production', was: f('state.off'), now: f('state.on') }))
    await expect(flag(page, 'new-pricing').locator('[data-config-rule="REQ-PRC-001"]')).toBeVisible()
    await expect(flag(page, 'new-pricing')).toHaveAttribute('data-config-path', 'on')
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('flags-changed.png'), fullPage: true })
    await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/sources-to-check`, page.locator('[data-check-source]').first())
    await expect(page.locator('[data-check-source] [data-cell-value="now"]')).toContainText('on')
  })

  await test.step('a Viewer reads all of it and changes nothing; somebody without a role finds no page', async () => {
    await openShown(reader, team, lists(team, list!.id), flag(reader, 'new-pricing'))
    await expect(reader.locator('[data-config-again], [data-config-remove]')).toHaveCount(0)
    await expect(flag(reader, 'new-pricing').getByRole('link').first()).toHaveAttribute('href', /prices/)
    await openShown(reader, team, lists(team), reader.locator('[data-config-kind="flags"]'))
    await expect(reader.locator('[data-config-import-flags]')).toHaveCount(0)
    await outsider.goto(lists(team, list!.id))
    await expect(outsider.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
  })

  await test.step('a file that names no environment asks for it, and lists it by the name that is typed', async () => {
    await openShown(page, team, lists(team), page.locator('[data-config-import-flags]'))
    await page.locator('[data-config-import-flags]').click()
    await choose(page, { name: 'flags.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ 'dark-mode': true, 'new-basket': false })) })
    await dialog(page).locator('[data-config-name]').fill('Flags of the app')
    await dialog(page).locator('[data-config-import-submit]').click()
    await expect(dialog(page).locator('[data-config-environment]')).toBeFocused()
    await expect(dialog(page)).toContainText(f('environmentMissing'))
    await page.keyboard.type('live shop')
    await expect(dialog(page).locator('[data-config-live-environment="live shop"]')).toBeChecked()
    await expectNoSeriousViolations(page)
    await dialog(page).locator('[data-config-import-submit]').press('Enter')
    await expect(page.locator('[data-config-about="1"]')).toBeVisible()
    await expect(flag(page, 'dark-mode').locator('[data-config-environment="live shop"]')).toHaveAttribute('data-config-state', 'on')
    await expect(page.locator('[data-config-live-now]')).toHaveText('live shop')
  })

  await test.step('the switch off: the pages say so, and it comes back as it was', async () => {
    await setFlag('specs.config_tables', '--deny-org', team.orgSlug)
    try {
      await expect(async () => {
        await reloadShown(page, team, page.locator('h1'))
        await page.goto(lists(team, list!.id))
        await expect(page.locator('[data-config-off]')).toBeVisible({ timeout: 3_000 })
      }).toPass({ timeout: 60_000 })
      await expect(page.locator('[data-config-flag]')).toHaveCount(0)
    } finally {
      await setFlag('specs.config_tables', '--remove-deny-org', team.orgSlug)
    }
    await expect(async () => {
      await openShown(page, team, lists(team, list!.id), page.locator('h1'))
      await expect(flag(page, 'new-pricing')).toBeVisible({ timeout: 3_000 })
    }).toPass({ timeout: 60_000 })
  })
})

test('where the code reads the flags: the agent asleep, then the one that nothing reads, a read without a known state and a name that is not resolved', async ({ browser, page: owner, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['payroll-demo'] })
  const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'private' })
  const params = { orgId, projectId: project.id }
  const client = clientOf(team)
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repositories[0]!.id } })
  const { table } = await client.call('specs.configTables.create', {
    params,
    body: { file: { name: 'flags.csv', content: file(flagsWith('on', day(90))).buffer.toString('base64') }, takenOn: day(20), name: 'Flags of the shop', key: ['flag', 'environment'], flags: { live: ['production'] } },
  })
  const reads = owner.locator('[data-config-flag-reads]')
  await openShown(owner, team, lists(team, table.id), reads.locator('[data-uses-state="asleep"]'))
  await expect(reads).toContainText(f('machine.asleep'))
  await expectNoSeriousViolations(owner)

  const at = (line: number) => ({ name: 'priceOf', file: 'src/prices.ts', line, url: `https://github.example/shop/blob/c0ffee1/src/prices.ts#L${line}` })
  const read = (name: string, livePath: string, lines: number[]) => ({ name, livePath, reads: lines.length, at: lines.map((line) => ({ ...at(line), through: line > 10 ? 'pricingOn' : null })), tests: 0, elsewhere: null, perhaps: 0 })
  await owner.route('**/config-tables/*/reads?*', (route) =>
    route.fulfill({
      json: {
        state: 'answered', commit: 'c0ffee1234567890c0ffee1234567890c0ffee12',
        flags: [read('fast-checkout', 'both', [4]), read('gift-wrap', 'unknown', [7]), read('new-pricing', 'on', [9, 12]), read('old-discount', 'off', [])],
        unknown: [{ name: 'dark-mode', reads: 1, at: [at(30)] }], unknownTotal: 1,
        unresolved: [{ ...at(41), pattern: 'pricing-…' }], unresolvedTotal: 1, readers: ['isEnabled'], cut: false,
      },
    }),
  )
  await reloadShown(owner, team, reads.locator('[data-config-reads="unused"]'))
  await expect(reads.locator('[data-config-reads="unused"] [data-config-read]')).toHaveText(['old-discount'])
  await expect(reads.locator('[data-config-reads="unknown"] [data-config-read]')).toHaveCount(2)
  await expect(reads.locator('[data-config-reads="unresolved"]')).toContainText('pricing-…')
  await reads.locator('[data-config-reads-open]').press('Enter')
  await expect(reads.locator('[data-config-reads="read"] [data-config-read="new-pricing"]')).toContainText('pricingOn')
  await expectNoSeriousViolations(owner)
  await reads.screenshot({ path: test.info().outputPath('flag-reads.png') })
  await expectFits320(owner)
})
