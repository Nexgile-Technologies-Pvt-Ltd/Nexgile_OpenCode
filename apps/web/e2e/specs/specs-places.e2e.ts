/**
 * RPL-7 (#1043): where each feature is live, by country, customer or site, in the browser, on the local stack (a fresh
 * organisation per test, SPC-16's `specsTeam`).
 *
 * - **The matrix by keyboard** (every browser the run has): from the features to the first places, a block of 50 cells chosen with
 *   the arrow keys and set as one action, taken back with one button; filters; the names hidden from somebody who only reads the
 *   project because it is open; the kill switch; axe on the page and its dialogs; 320 px.
 * - **For one place**: a transition step for France that is over proposes the new state; the document of a feature says that it is not live
 *   in Spain and leads to the old one; the search says the state there; the choice stays for the next feature.
 * - **1,000 features in 100 places** are on the page in less than two seconds. The answer of the API is made here; the time
 *   the API takes for it is tested in platform-api.
 *
 * The rights, the undo and the steps in full are tested in platform-api (`places.integration.ts`), the two questions to the agent in
 * `test/skill-harness/places-questions.test.ts`.
 */
import type { Page } from '@playwright/test'
import type { Places } from '@nexgile/platform-client'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { openFacts } from './support/facts.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { seedDocument } from './support/spec-editor.ts'

const ANA = 'editor@acme.test'
const VIC = 'viewer@acme.test'
const KEY = 'NEU'
const OLD = 'ALT'

const dialog = (page: Page) => page.locator('dialog[open]')
const cell = (page: Page, row: number, column: number) => page.locator(`[data-at="${row}:${column}"]`)
const grid = (page: Page) => page.getByRole('grid')
async function fits(page: Page, what: string): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits 320 px` }).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1280, height: 900 })
}

/** The project of the new shop, open to the organisation, with Ana as an editor of it, and these features. */
async function aShop(team: SpecsTeam, titles: readonly string[], key = KEY, name = 'Neuer Laden') {
  const client = clientOf(team)
  const project = await createProject(team, { name, key, visibility: 'organisation' })
  await addProjectMember(team, project.id, ANA, 'editor')
  const params = { orgId: team.orgId, projectId: project.id }
  const features: string[] = []
  for (const [n, title] of titles.entries()) features.push((await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: `f-${n}`, title } })).id)
  return { client, project, params, features, home: `${specsPaths.project(team.orgSlug, key)}/places` }
}

test('RPL-7: the matrix by keyboard: places, 50 cells as one action with an undo, filters; a reader without a role sees no names; axe; 320 px; the kill switch', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const { client, params, home } = await aShop(team, ['Warenkorb', 'Kasse 🛒', 'Rechnung', 'Lager', 'Konto'])
  const [ana, vic] = [ANA, VIC].map((who) => team.people[who]!.page) as [Page, Page]

  // the way in, and nothing there yet
  await openShown(ana, team, `${specsPaths.project(team.orgSlug, KEY)}/features`, ana.locator('[data-places-link]'))
  await ana.locator('[data-places-link]').focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-places-none]')).toBeVisible()
  await expectNoSeriousViolations(ana, { include: 'main' })
  await ana.locator('[data-places-add]').focus()
  await ana.keyboard.press('Enter')
  // the first question of the first form is what they are
  await expect(ana.locator('[data-places-word]')).toBeFocused()
  await ana.locator('[data-places-save]').click()
  await expect(ana.getByText(en('specs.places.add.none'))).toBeVisible()
  await expect(ana.locator('[data-places-names]')).toBeFocused()
  // what the server refused is not said any more once the form itself asks for something else
  await ana.locator('[data-places-names]').fill('Frank\u202ereich')
  await ana.locator('[data-places-save]').click()
  await expect(ana.locator('dialog[open]').getByText(en('specs.project.errors.invalidText'))).toBeVisible()
  await ana.locator('[data-places-names]').fill('')
  await ana.locator('[data-places-save]').click()
  await expect(ana.getByText(en('specs.places.add.none'))).toBeVisible()
  await expect(ana.locator('dialog[open]').getByText(en('specs.project.errors.invalidText'))).toHaveCount(0)
  await ana.locator('[data-places-word]').fill('Länder')
  await ana.locator('[data-places-names]').focus()
  await ana.keyboard.type(['Frankreich', 'Österreich', 'Schweiz', '日本', 'Perú'].join('\n'))
  await ana.locator('[data-places-group-name]').fill('Welle 1')
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await fits(ana, 'the form for places')
  await ana.locator('[data-places-save]').click()
  await expect(grid(ana)).toBeVisible()
  // the button that opened the form is gone: the sentence about it has the focus
  await expect(ana.locator('[data-places-done]')).toBeFocused()
  await client.call('specs.places.add', { params, body: { names: ['Peine', 'Celle', 'Uelzen', 'Gifhorn', 'Soltau', 'Verden'], group: 'Welle 2' } })
  // another person's change arrives without a reload
  await expect(ana.locator('[data-places-shown]')).toHaveAttribute('data-places-shown', '5x11')
  await expect(ana.locator('[data-places-shown]')).toContainText('Länder')

  // the grid is one stop of the Tab key; 5 features in 10 places are chosen from the last place back
  await ana.locator('[data-places-filter="state"]').focus()
  await ana.keyboard.press('Tab')
  await expect(cell(ana, 0, 0)).toBeFocused()
  await ana.keyboard.press('Control+End')
  await expect(cell(ana, 4, 10)).toBeFocused()
  await ana.keyboard.press('Shift+Control+ArrowUp')
  for (let n = 0; n < 9; n++) await ana.keyboard.press('Shift+ArrowLeft')
  await expect(cell(ana, 0, 1)).toBeFocused()
  await expect(ana.locator('[data-places-chosen]')).toHaveAttribute('data-places-chosen', '50')
  await expect(ana.getByRole('gridcell', { selected: true })).toHaveCount(50)
  await expectNoSeriousViolations(ana, { include: 'main' })
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-places-state="live"]')).toBeFocused()
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await fits(ana, 'the form for a state')
  await ana.locator('[data-places-since]').fill('2031-01-01')
  await ana.locator('[data-places-save]').click()
  await expect(ana.getByText(en('specs.places.set.sinceFuture'))).toBeVisible()
  await ana.locator('[data-places-since]').fill('2026-12-01')
  await ana.locator('[data-places-save]').click()
  await expect(dialog(ana)).toHaveCount(0)
  await expect(ana.locator('[data-places-done]')).toContainText('50')
  await expect(cell(ana, 0, 1)).toBeFocused()
  await expect(ana.locator('[role="gridcell"][data-state="live"]')).toHaveCount(50)
  await expect(ana.locator('[data-places-change]')).toHaveCount(1)
  // a second change on top: the undo of the first one leaves it alone, and says so
  await ana.keyboard.press('Shift+Space')
  await expect(ana.locator('[data-places-chosen]')).toHaveAttribute('data-places-chosen', '11')
  await ana.keyboard.press('Escape')
  await ana.keyboard.press('Space')
  await expect(ana.locator('[data-places-chosen]')).toHaveAttribute('data-places-chosen', '1')
  await ana.keyboard.press('Enter')
  await ana.locator('[data-places-state="off"]').check()
  await ana.locator('[data-places-save]').click()
  await expect(cell(ana, 0, 1)).toHaveAttribute('data-state', 'off')
  await ana.locator('[data-places-undo]').last().click()
  await expect(ana.locator('[data-places-done]')).toBeFocused()
  await expect(ana.locator('[role="gridcell"][data-state="live"]')).toHaveCount(0)
  await expect(cell(ana, 0, 1)).toHaveAttribute('data-state', 'off')
  await expect(ana.locator('[data-places-change="undone"]')).toHaveCount(1)

  // filters: a group, a place by its words, a state; nothing is chosen that is not shown
  await ana.locator('[data-places-filter="group"]').selectOption({ label: 'Welle 1' })
  await expect(ana.locator('[data-places-shown]')).toHaveAttribute('data-places-shown', '5x5')
  await ana.locator('[data-places-filter="place"]').fill('per')
  await expect(ana.locator('[data-places-shown]')).toHaveAttribute('data-places-shown', '5x1')
  await ana.locator('[data-places-filter="state"]').selectOption('off')
  await expect(ana.locator('[data-places-shown]')).toHaveAttribute('data-places-shown', /^0x/)
  // a name can be that of a customer: it is not in the address
  expect(new URL(ana.url()).search).toBe('')
  await ana.locator('[data-places-filter-clear]').click()
  await expect(ana.locator('[data-places-shown]')).toHaveAttribute('data-places-shown', '5x11')

  // the list: a name, a group for two, and one that goes
  await ana.locator('[data-places-view="places"]').click()
  await expectNoSeriousViolations(ana, { include: 'main' })
  await fits(ana, 'the list of the places')
  team.people[ANA]!.consoleGuard.allow(/status of 409/)
  await ana.getByRole('button', { name: 'Rename Peine' }).click()
  await ana.locator('[data-places-name]').fill('Celle')
  await ana.locator('[data-places-save]').click()
  await expect(dialog(ana).locator('[data-specs-problem]')).toContainText('Celle')
  // what was wrong with that name says nothing of an empty one
  await ana.locator('[data-places-name]').fill('')
  await ana.locator('[data-places-save]').click()
  await expect(dialog(ana).getByText(en('specs.places.rename.missing'))).toBeVisible()
  await expect(dialog(ana).locator('[data-specs-problem]')).toHaveCount(0)
  await ana.locator('[data-places-name]').fill('Hannover')
  await ana.locator('[data-places-save]').click()
  await expect(dialog(ana)).toHaveCount(0)
  await ana.getByRole('checkbox', { name: 'Choose Hannover' }).check()
  await ana.getByRole('checkbox', { name: 'Choose Celle' }).check()
  await ana.locator('[data-places-group-button]').click()
  await ana.locator('[data-places-group-name]').fill('Norden')
  await ana.locator('[data-places-save]').click()
  await expect(ana.locator('[data-places-row]').filter({ hasText: 'Norden' })).toHaveCount(2)
  await ana.getByRole('button', { name: 'Delete Celle' }).click()
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await ana.locator('[data-places-delete-confirm]').click()
  await expect(ana.locator('[data-places-row]')).toHaveCount(10)
  await expect(ana.locator('[data-places-done]')).toBeFocused()

  // a reader without a role of their own: numbers for names, no button, an export without the question about names
  await openShown(vic, team, home, grid(vic))
  await expect(vic.locator('[data-places-hidden-names]')).toBeVisible()
  await expect(vic.getByRole('columnheader', { name: /Place 1\b/ })).toBeVisible()
  for (const name of ['Frankreich', 'Hannover', 'Welle 1']) expect(await vic.locator('main').innerText()).not.toContain(name)
  await expect(grid(vic).getByRole('button')).toHaveCount(0)
  await cell(vic, 0, 0).focus()
  await vic.keyboard.press('ArrowRight')
  await vic.keyboard.press('Enter')
  await expect(cell(vic, 0, 1)).toBeFocused()
  await expect(dialog(vic)).toHaveCount(0)
  await expectNoSeriousViolations(vic, { include: 'main' })
  await vic.locator('[data-places-export]').click()
  await expect(vic.locator('[data-places-export-names]')).toHaveCount(0)
  await Promise.all([vic.waitForEvent('download'), vic.locator('[data-places-save]').click()])

  // the page on a phone, and the kill switch
  await ana.locator('[data-places-view="matrix"]').click()
  await fits(ana, 'the matrix')
  try {
    await setFlag('specs.places', '--deny-org', team.orgSlug)
    await reloadShown(ana, team, ana.locator('[data-places-off]'))
    await expect(grid(ana)).toBeVisible()
    await expect(ana.locator('[data-places-add], [data-places-set]')).toHaveCount(0)
    await openShown(ana, team, `${specsPaths.project(team.orgSlug, KEY)}/features/f-0`, ana.locator('[data-project-doc="f-0"]'))
    await expect(ana.locator('[data-feature-places]')).toHaveCount(0)
  } finally {
    await setFlag('specs.places', '--remove-deny-org', team.orgSlug)
  }
})

test('RPL-7: for one place: a step that is over proposes the state, the feature leads to the old one where it is not live, and the search says it too', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const old = await aShop(team, ['Kasse'], OLD, 'Alter Laden')
  const { client, project, params, features, home } = await aShop(team, ['Bezahlen auf Rechnung', 'Gutscheine'])
  await seedDocument(team, features[0]!, '# Bezahlen auf Rechnung\n\nEine Rechnung ist nach 14 Tagen fällig.\n')
  // a text written by a script is not indexed by itself
  await platformScript(['scripts/specs-search-reindex.ts', '--project', project.id, '--restart'])
  const ana = team.people[ANA]!.page
  const { places } = await client.call('specs.places.add', { params, body: { names: ['France', 'Spain'], word: 'countries' } })
  const [france, spain] = places.map((p) => p.id) as [string, string]
  const plan = await client.call('specs.parity.create', { params, body: { name: 'Alt zu neu', old: { projectId: old.project.id } } })
  const planParams = { ...params, planId: plan.id }
  const { items } = await client.call('specs.parity.items', { params: planParams, query: { level: 'feature' } })
  const till = items.find((i) => i.old?.name === 'Kasse')!
  await client.call('specs.parity.pair', { params: { ...planParams, itemId: till.id }, body: { version: till.version, with: [features[0]!] } })

  // a step only for France, written in its form
  const steps = `${specsPaths.project(team.orgSlug, KEY)}/parity?plan=${plan.id}&view=steps`
  await openShown(ana, team, steps, ana.locator('[data-transition-add-step]').first())
  await ana.locator('[data-transition-add-step]').first().click()
  await ana.keyboard.type('Die erste Welle')
  await ana.locator(`[data-place-check="${france}"]`).check()
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await ana.locator('[data-transition-save]').click()
  await expect(ana.locator('[data-transition-places="1"]')).toContainText('Only for France')
  await expect(ana.locator('[data-transition-to-places]')).toHaveCount(0)
  const table = await client.call('specs.transition.get', { params: planParams })
  await client.call('specs.transition.set', { params: { ...planParams, stepId: table.steps[0]!.id }, body: { features: { items: [till.id], use: 'new' } } })
  // the form of a page that has not heard of it yet would be refused as out of date
  await reloadShown(ana, team, ana.locator('[data-transition-change-step]'))
  await ana.locator('[data-transition-change-step]').click()
  await expect(ana.locator(`[data-place-check="${france}"]`)).toBeChecked()
  await ana.locator('[data-transition-done]').fill('2026-12-01')
  await ana.locator('[data-transition-save]').click()

  // it is over: the page of the places proposes what that means, and a person says yes
  await ana.locator('[data-transition-to-places]').click()
  await expect(ana.locator('[data-places-step]')).toContainText('1 feature in France: 1 state becomes Live.')
  await expectNoSeriousViolations(ana, { include: 'main' })
  await ana.locator('[data-places-step-set]').click()
  await expect(ana.locator('[data-places-step]')).toHaveCount(0)
  await expect(cell(ana, 0, 0)).toHaveAttribute('data-state', 'live')
  await expect(cell(ana, 0, 1)).toHaveAttribute('data-state', 'not_yet')

  // the feature: live in France, and for Spain the old one, which opens
  const doc = (n: number) => `${specsPaths.project(team.orgSlug, KEY)}/features/f-${n}`
  await openShown(ana, team, doc(0), ana.locator('[data-editor-ready="true"]'))
  await openFacts(ana)
  await expect(ana.locator('[data-feature-places="1"]')).toBeVisible()
  await expect(ana.locator('[data-feature-places-line]')).toHaveText('Live in 1 of 2 countries')
  await ana.locator('[data-feature-show-for]').selectOption(france)
  await expect(ana.locator('[data-feature-shown-for="live"]')).toContainText('This feature is live in France since')
  await expect(ana.locator('[data-feature-old]')).toHaveCount(0)
  await ana.locator('[data-feature-show-for]').selectOption(spain)
  await expect(ana.locator('[data-feature-shown-for="not_yet"]')).toContainText('This feature is not live in Spain yet.')
  await expectNoSeriousViolations(ana, { include: '[data-feature-places]' })
  await fits(ana, 'a feature for one place')
  // the next feature is shown for Spain too, and has no old one
  await openShown(ana, team, doc(1), ana.locator('[data-feature-shown-for="not_yet"]'))
  await expect(ana.locator('[data-feature-no-old]')).toBeVisible()
  // so is the search in this project
  await expect.poll(async () => (await client.call('specs.search.query', { params: { orgId: team.orgId }, query: { q: `project:${KEY} Rechnung` } })).items.length, { message: 'the text is in the search', timeout: 30_000, intervals: [1_000, 2_000] }).toBeGreaterThan(0)
  await openShown(ana, team, `/o/${team.orgSlug}/specs/search?q=${encodeURIComponent(`project:${KEY} Rechnung`)}`, ana.locator('[data-search-for-place]'))
  await expect(ana.locator('[data-search-for-place]')).toHaveValue(spain)
  await expect(ana.locator('[data-search-in-place="not_yet"]').first()).toContainText('In Spain: Not yet')
  await ana.locator('[data-search-for-place]').selectOption(france)
  await expect(ana.locator('[data-search-in-place="live"]').first()).toContainText('In France: Live since')
  await expectNoSeriousViolations(ana, { include: 'main' })
  expect(ana.url()).not.toContain(france)
  // and back on the feature it is France; the old one opens from Spain
  await openShown(ana, team, doc(0), ana.locator('[data-feature-shown-for="live"]'))
  await openFacts(ana)
  await ana.locator('[data-feature-show-for]').selectOption(spain)
  await ana.locator('[data-feature-old] a').click()
  await expect(ana).toHaveURL(new RegExp(`/specs/${OLD}/features/f-0$`))
  // a place that is deleted is chosen no more
  await client.call('specs.places.delete', { params: { ...params, placeId: spain } })
  await openShown(ana, team, doc(0), ana.locator('[data-editor-ready="true"]'))
  await openFacts(ana)
  await expect(ana.locator('[data-feature-places="1"]')).toBeVisible()
  await expect(ana.locator('[data-feature-show-for]')).toHaveValue('')
  await openShown(ana, team, home, grid(ana))
})

test('RPL-7: 1,000 features in 100 places are on the page in less than two seconds, and the last cell is one key away', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const { client, params } = await aShop(team, ['Eins'])
  const ana = team.people[ANA]!.page
  const real = await client.call('specs.places.add', { params, body: { names: ['Ort'] } })
  const id = (kind: number, n: number) => `01a2a165-0000-7000-8${kind}00-${String(n).padStart(12, '0')}`
  const answer: Places = {
    ...real,
    places: Array.from({ length: 100 }, (_, n) => ({ id: id(1, n), name: `Ort ${n + 1}`, group: `Welle ${Math.floor(n / 25) + 1}` })),
    features: Array.from({ length: 1_000 }, (_, n) => ({ id: id(2, n), name: `f-${n}`, title: `Funktion ${n + 1}`, level: 1, states: [{ state: 'live', since: '2026-12-01', places: Array.from({ length: 50 }, (_, p) => p * 2) }, { state: 'pilot', since: null, places: Array.from({ length: 25 }, (_, p) => p * 4 + 1) }] })),
  }
  await openShown(ana, team, `${specsPaths.project(team.orgSlug, KEY)}/features`, ana.locator('[data-places-link]'))
  await ana.route(`**/spec-projects/${params.projectId}/places`, (route) => route.fulfill({ json: answer }))
  // the page's own code is loaded once, so that the time is that of the matrix
  await ana.locator('[data-places-link]').click()
  await expect(grid(ana)).toBeVisible()
  await ana.goBack()
  await expect(ana.locator('[data-places-link]')).toBeVisible()
  const ms = await ana.evaluate(async () => {
    const from = performance.now()
    document.querySelector<HTMLAnchorElement>('[data-places-link]')!.click()
    while (!document.querySelector('[role="gridcell"]')) await new Promise((next) => requestAnimationFrame(next))
    return performance.now() - from
  })
  test.info().annotations.push({ type: 'matrix of 1,000 features and 100 places', description: `${Math.round(ms)} ms` })
  expect(ms).toBeLessThan(2_000)
  await expect(grid(ana)).toHaveAttribute('aria-rowcount', '1002')
  // only what is in view is in the page
  expect(await ana.getByRole('gridcell').count()).toBeLessThan(700)
  await cell(ana, 0, 0).focus()
  await ana.keyboard.press('Control+End')
  await expect(cell(ana, 999, 99)).toBeFocused()
  await expect(cell(ana, 999, 99)).toBeInViewport()
  // everything is chosen, though not everything is there
  await ana.keyboard.press('Control+a')
  await expect(ana.locator('[data-places-chosen]')).toHaveAttribute('data-places-chosen', '100000')
  await ana.keyboard.press('Control+Home')
  await expect(cell(ana, 0, 0)).toBeInViewport()
})
