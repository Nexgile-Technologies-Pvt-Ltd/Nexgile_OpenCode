/**
 * RPL-6 (#1042): what the old and the new system answered differently on the same input, in the browser, on the local stack
 * (a fresh organisation per test, SPC-16's `specsTeam`): an old shop and a new one, whose plan was started through the API.
 *
 * - **A run and its decisions by keyboard** (every browser the run has): the way in from the parity page; the form names what is
 *   missing, and a column of email addresses by its name; a night with 3,000 differences and four expected ones leaves two kinds;
 *   one becomes an expected difference, the other a bug that opens; the next night has none that is new; the same file counts
 *   once and another one for the day asks first; the rows behind a kind; an expected difference that has ended; another person's
 *   page follows, a Viewer reads and has no button; the change of another person is not saved over; the kill switch; axe on the
 *   page and the dialogs; 320 px.
 *
 * The rules, the count of quiet runs, the numbers and the rights in full are tested in platform-api
 * (`parity-runs.integration.ts`) and in `packages/spec-model` (`run-differences.test.ts`).
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const CAL = 'admin@acme.test'
const VIC = 'viewer@acme.test'
const OLD = 'ALT'
const NEW = 'NEU'

async function aPlan(team: SpecsTeam) {
  const client = clientOf(team)
  const old = await createProject(team, { name: 'Alter Laden', key: OLD, visibility: 'private' })
  const shop = await createProject(team, { name: 'Neuer Laden', key: NEW, visibility: 'private' })
  await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: old.id }, body: { kind: 'feature', name: 'versand', title: 'Versandkosten Österreich' } })
  const plan = await client.call('specs.parity.create', { params: { orgId: team.orgId, projectId: shop.id }, body: { name: 'Alt nach neu', old: { projectId: old.id } } })
  const params = { orgId: team.orgId, projectId: shop.id, planId: plan.id }
  return { client, shop, params, url: `${specsPaths.project(team.orgSlug, NEW)}/parity?plan=${plan.id}&view=runs` }
}
const dialog = (page: Page) => page.locator('dialog[open]')
const kinds = (page: Page) => page.locator('[data-runs-open] [data-runs-group]')
const kind = (page: Page, field: string) => page.locator('[data-runs-group]').filter({ hasText: field })
const numbers = async (page: Page, day: string) =>
  Object.fromEntries(await page.locator(`[data-runs-run="${day}"] [data-runs-of]`).evaluateAll((cells) => cells.map((c) => [c.getAttribute('data-runs-of'), Number(c.lastChild!.textContent!.replace(/\D/g, ''))])))
const save = async (page: Page) => {
  await page.locator('[data-runs-save]').click()
  await expect(dialog(page)).toHaveCount(0)
}
const csv = (lines: readonly string[], head = 'case,field,old,new,group') => ({ name: 'nacht.csv', mimeType: 'text/csv', buffer: Buffer.from([head, ...lines].join('\n')) })
async function upload(page: Page, day: string, cases: number, file: ReturnType<typeof csv>): Promise<void> {
  await page.locator('[data-runs-import]').first().click()
  await page.locator('[data-runs-day]').fill(day)
  await page.locator('[data-runs-cases]').fill(String(cases))
  await page.locator('[data-runs-file]').setInputFiles(file)
  await page.locator('[data-runs-save]').click()
}
async function fits(page: Page, what: string): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits 320 px` }).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1280, height: 900 })
}
/** The night of the issue: 2,950 differences that are expected for four reasons, and 50 of two new kinds. */
const night = (n: number, fresh = true): string[] => [
  ...Array.from({ length: 1_500 }, (_, i) => `R-${i},Summe,${100 + i}.004,${100 + i}.00,DE`),
  ...Array.from({ length: 900 }, (_, i) => `S-${i},Steuer,1.${10 + (i % 80)},1.${11 + (i % 80)},DE`),
  ...Array.from({ length: 400 }, (_, i) => `T-${i},Status,OFFEN,open,DE`),
  ...Array.from({ length: 150 }, (_, i) => `U-${n}${i},Rabatt,${i + 1}.00,0.00,Mitarbeiter`),
  ...(fresh ? [...Array.from({ length: 48 }, (_, i) => `V-${i},Versandkosten,4.90,0.00,AT`), 'W-1,Hinweis,Danke!,,DE', 'W-2,Hinweis,Bis bald!,,DE'] : []),
]

test('RPL-6: a night with 3,000 differences leaves two kinds, each decided once; the next night has none; a column of addresses; the same file; ended; who may what; axe; 320 px; the kill switch', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: CAL, orgRole: 'admin' }, { email: VIC, orgRole: 'viewer' }])
  const { shop, client, params, url } = await aPlan(team)
  await addProjectMember(team, shop.id, ANA, 'editor')
  await addProjectMember(team, shop.id, CAL, 'editor')
  await addProjectMember(team, shop.id, VIC, 'viewer')
  const [ana, cal, vic] = [ANA, CAL, VIC].map((who) => team.people[who]!.page) as [Page, Page, Page]

  // the way in, and nothing there yet
  await openShown(ana, team, `${specsPaths.project(team.orgSlug, NEW)}/parity`, ana.locator('[data-parity-plan]'))
  await ana.locator('[data-parity-view="runs"]').focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-runs-none]')).toBeVisible()
  await expect(ana).toHaveURL(/view=runs/)
  await expectNoSeriousViolations(ana, { include: 'main' })
  await openShown(vic, team, url, vic.locator('[data-runs-none]'))
  await expect(vic.locator('[data-runs-import]')).toHaveCount(0)

  // the form says what is missing, and a file with addresses is refused with the name of the column
  await ana.locator('[data-runs-import]').focus()
  await ana.keyboard.press('Enter')
  await ana.locator('[data-runs-save]').click()
  await expect(ana.getByText(en('specs.parityRuns.import.fileMissing')).first()).toBeVisible()
  await expect(ana.locator('[data-runs-cases]')).toBeFocused()
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await fits(ana, 'the form of a run')
  await ana.locator('[data-runs-day]').fill('2026-12-01')
  await ana.locator('[data-runs-cases]').fill('10000')
  team.people[ANA]!.consoleGuard.allow(/status of 400/)
  await ana.locator('[data-runs-file]').setInputFiles(csv(['1,Summe,1.00,2.00,DE,kunde@shop.test'], 'case,field,old,new,group,Kundin'))
  await ana.locator('[data-runs-save]').click()
  await expect(dialog(ana).locator('[data-specs-problem]')).toContainText('Kundin')

  // four expected differences, then the night
  const add = (body: object) => client.call('specs.parityRuns.addRule', { params, body: { groups: null, itemId: null, until: null, reason: 'Bekannt.', ...body } as never })
  await add({ field: 'Summe', when: { kind: 'rounded', places: 2 } })
  await add({ field: 'Steuer', when: { kind: 'below', amount: '0.05' } })
  await add({ field: 'Status', when: { kind: 'values', old: ['OFFEN'], new: ['open'] } })
  await add({ field: 'Rabatt', when: { kind: 'any' }, groups: ['Mitarbeiter'] })
  await ana.locator('[data-runs-file]').setInputFiles(csv(night(1)))
  await save(ana)
  await expect(ana.locator('[data-runs-done]')).toContainText('3,000 differences. Expected: 2,950, known: 0, new: 50.')
  await expect(kinds(ana)).toHaveCount(2)
  await expect.poll(() => numbers(ana, '2026-12-01')).toEqual({ cases: 10_000, equal: 7_000, expected: 2_950, known: 0, fresh: 50, open: 2 })
  await expect(ana.locator('[data-runs-quiet]')).toHaveAttribute('data-runs-quiet', '0')
  await expect(kind(ana, 'Versandkosten')).toContainText('old 4.90, new 0.00')
  await expect(kind(ana, 'Versandkosten')).toContainText('48 differences, 48 cases, all in group AT')
  await expectNoSeriousViolations(ana, { include: 'main' })
  await fits(ana, 'the page of the runs')
  // the other page follows without a reload, and has the rows but no decision
  await expect(kinds(vic)).toHaveCount(2)
  for (const none of ['[data-runs-decide]', '[data-runs-tick]', '[data-runs-add-rule]', '[data-runs-delete-run]', '[data-runs-set-goal]', '[data-runs-ask]']) await expect(vic.locator(none)).toHaveCount(0)
  await kind(vic, 'Hinweis').locator('[data-runs-show-rows]').click()
  await expect(vic.locator('[data-runs-rows] tbody tr')).toHaveCount(2)
  await expect(vic.locator('[data-runs-rows]')).toContainText('W-2')
  await expectNoSeriousViolations(vic, { include: 'dialog[open]' })
  await vic.keyboard.press('Escape')
  await expect(dialog(vic)).toHaveCount(0)

  // by keyboard: free shipping to Austria is on purpose; the form is filled in with the rule that fits
  await kind(ana, 'Versandkosten').locator('[data-runs-decide]').focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-runs-decision="expected"]')).toBeFocused()
  await ana.locator('[data-runs-save]').click()
  await expect(ana.getByText(en('specs.parityRuns.decide.missing')).first()).toBeVisible()
  await ana.locator('[data-runs-decision="expected"]').focus()
  await ana.keyboard.press('Space')
  await expect(ana.locator('[data-runs-rule="old"]')).toHaveValue('4.90')
  await expect(ana.locator('[data-runs-rule="groups"]')).toHaveValue('AT')
  await ana.locator('[data-runs-save]').click()
  await expect(ana.locator('[data-runs-rule="reason"]')).toBeFocused()
  await ana.keyboard.type('Österreich ist im neuen Laden frei.')
  await ana.locator('[data-runs-item-search]').fill('versandkosten')
  await expect(ana.locator('[data-runs-items]')).toBeVisible()
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await fits(ana, 'the form of a decision')
  await ana.locator('[data-runs-items] button').first().focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-runs-item]')).toContainText('Versandkosten Österreich')
  await save(ana)
  await expect(kinds(ana)).toHaveCount(1)
  await expect(ana.locator('[data-runs-rules]')).toHaveAttribute('data-runs-rules', '5')
  await expect(ana.locator('[data-runs-rule-row]').filter({ hasText: 'Versandkosten' })).toContainText('Covers 48 differences')

  // the lost note is a mistake of the new shop. Somebody else decides first: nothing is saved over it
  await kind(ana, 'Hinweis').locator('[data-runs-decide]').click()
  await ana.locator('[data-runs-decision="new_wrong"]').check()
  await expect(ana.locator('[data-runs-bug="title"]')).toHaveValue('Hinweis, the new system has no value')
  await openShown(cal, team, url, kinds(cal))
  const [open] = (await client.call('specs.parityRuns.get', { params })).open
  await client.call('specs.parityRuns.decide', { params, body: { state: 'unknown', groups: [{ id: open!.id, version: open!.version }], note: 'Das Lager fragen.' } })
  await expect(kind(cal, 'Hinweis')).toContainText('Das Lager fragen.')
  // her form says so before she saves: each page hears of it in its own time
  await expect(dialog(ana).locator('[data-runs-meanwhile]')).toContainText('Hinweis, the new system has no value: Not known yet.')
  await ana.locator('[data-runs-bug="title"]').fill('Der Hinweis fehlt auf der Rechnung')
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await save(ana)
  await expect(ana.locator('[data-runs-done]')).toContainText('BUG-1')
  await expect(ana.locator('[data-runs-all-decided]')).toBeVisible()
  await ana.locator('[data-runs-decided] summary').click()
  await ana.locator('[data-runs-bug-link="1"]').click()
  await expect(ana.getByRole('heading', { name: 'Der Hinweis fehlt auf der Rechnung' })).toBeVisible()
  await ana.goBack()
  await expect(ana.locator('[data-runs]')).toBeVisible()

  // the next night: the shipping is expected, the note is known, nothing is new
  await upload(ana, '2026-12-02', 10_000, csv(night(2)))
  await expect(dialog(ana)).toHaveCount(0)
  await expect.poll(() => numbers(ana, '2026-12-02')).toEqual({ cases: 10_000, equal: 7_000, expected: 2_998, known: 2, fresh: 0, open: 0 })
  await expect(ana.locator('[data-runs-quiet]')).toHaveAttribute('data-runs-quiet', '1')
  // the same file counts once
  await upload(ana, '2026-12-02', 10_000, csv(night(2)))
  await expect(ana.locator('[data-runs-done]')).toContainText('counts once')
  await expect(ana.locator('[data-runs-run]')).toHaveCount(2)
  // another one asks first; Back keeps what was filled in
  team.people[ANA]!.consoleGuard.allow(/status of 409/)
  await upload(ana, '2026-12-02', 9_000, csv(night(2, false)))
  await expect(ana.locator('[data-settings-dialog="runs-replace"]')).toBeVisible()
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await ana.locator('[data-runs-replace="no"]').click()
  await expect(ana.locator('[data-runs-cases]')).toHaveValue('9000')
  await ana.locator('[data-runs-save]').click()
  await ana.locator('[data-runs-replace="yes"]').click()
  await expect(dialog(ana)).toHaveCount(0)
  await expect.poll(() => numbers(ana, '2026-12-02')).toEqual({ cases: 9_000, equal: 6_050, expected: 2_950, known: 0, fresh: 0, open: 0 })
  await expect(ana.locator('[data-runs-run="2026-12-02"]')).toContainText('Replaced 1 time.')

  // the goal
  await ana.locator('[data-runs-set-goal]').click()
  await expect(ana.locator('[data-runs-goal]')).toBeFocused()
  await ana.locator('[data-runs-goal]').fill('0')
  await ana.keyboard.press('Enter')
  await expect(ana.getByText(en('specs.parityRuns.goal.wrong', { max: 365 })).first()).toBeVisible()
  await ana.locator('[data-runs-goal]').fill('1')
  await save(ana)
  await expect(ana.locator('[data-runs-reached]')).toBeVisible()

  // the shipping rule ends on the 2nd: the night after, its rows are new again, and the count starts again
  await ana.locator('[data-runs-rule-row]').filter({ hasText: 'Versandkosten' }).locator('[data-runs-change-rule]').click()
  await expect(ana.locator('[data-runs-rule="field"]')).toBeDisabled()
  await ana.locator('[data-runs-rule="until"]').fill('2026-12-02')
  await save(ana)
  await upload(ana, '2026-12-03', 10_000, csv(night(3)))
  await expect(dialog(ana)).toHaveCount(0)
  await expect(kind(ana, 'Versandkosten')).toContainText(en('specs.parityRuns.again.ruleOver'))
  await expect(ana.locator('[data-runs-quiet]')).toHaveAttribute('data-runs-quiet', '0')
  await expect(ana.locator('[data-runs-rule-row][data-over]')).toHaveCount(1)
  await reloadShown(ana, team, kinds(ana))

  // an expected difference goes after a question; from the next night on what it covered is new
  await ana.locator('[data-runs-rule-row]').filter({ hasText: 'Status' }).locator('[data-runs-delete-rule]').click()
  await expect(ana.locator('[data-settings-dialog="runs-delete"]')).toBeVisible()
  await ana.locator('[data-runs-delete="rule"]').click()
  await expect(dialog(ana)).toHaveCount(0)
  await expect(ana.locator('[data-runs-rules]')).toHaveAttribute('data-runs-rules', '4')
  await expect(kind(ana, 'Status')).toHaveCount(0)
  await upload(ana, '2026-12-04', 10_000, csv(night(4)))
  await expect(dialog(ana)).toHaveCount(0)
  await expect(kind(ana, 'Status')).toContainText('old OFFEN, new open')
  await expect(kinds(ana)).toHaveCount(2)

  // off: everything stays to read, and nothing can be changed
  try {
    await setFlag('specs.parity_runs', '--deny-org', team.orgSlug)
    await reloadShown(ana, team, ana.locator('[data-runs-off]'))
    await expect(kinds(ana)).toHaveCount(2)
    for (const none of ['[data-runs-import]', '[data-runs-decide]', '[data-runs-add-rule]']) await expect(ana.locator(none)).toHaveCount(0)
  } finally {
    await setFlag('specs.parity_runs', '--remove-deny-org', team.orgSlug)
  }
})
