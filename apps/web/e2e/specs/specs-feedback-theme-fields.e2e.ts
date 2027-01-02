/**
 * FB-2, a feedback theme's details, in the web app on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`):
 *
 * - The criteria: on a theme's page an Editor sets its type, priority, feature, assignee and labels (typed, by the
 *   keyboard, removed with ×) and writes a brief in Markdown (its byte counter, Escape and Cancel leave it unsaved,
 *   markup in it is text). The Themes list shows each field under the theme's title and filters by each (type, none,
 *   priority, feature, none, assignee, Me, Unassigned, label), alone and together, kept in the address across a reload,
 *   with Clear filters; it sorts by priority and by label. The feature "Checkout" lists the themes set to it on its
 *   Connected tab ("set to this feature"); a theme moved to Search leaves it.
 * - A Viewer reads the same details without a control (no select, no × and no Edit brief) and filters the list.
 * - While the page is open, the assignee picked becomes a Viewer and the feature picked goes to the trash: each is
 *   refused in words, nothing changes, and the selects stop offering them.
 * - No serious or critical axe issue on the theme page (with the brief's editor open) and the list, for both; at
 *   320 px the details fit without a sideways scroll.
 * - The details are under **More** of the theme (FDB-2): folded away while nothing stands in them, open from the start once something does.
 * The rights, the checks and the limits in full are in `apps/platform-api/src/feedback/__tests__/theme-fields.integration.ts`.
 */
import type { Locator, Page } from '@playwright/test'
import type { ThemeDetail } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { openThemeMore } from './support/feedback-page.ts'
import { expectPanelOpen, openPanel } from './support/side-panel.ts'
import { CLEAR_FILTERS, FILTERS } from './support/own-bar.ts'

const EDITOR = 'editor@acme.test'
const SECOND = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

/** Markup that would run if it were ever made into elements. */
const MARKUP = '<img src=x onerror="window.__fbHit=1">'

const themesPath = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/feedback/themes`
const themePath = (team: SpecsTeam, key: string, themeKey: string) => `${themesPath(team, key)}/${themeKey}`
const featurePage = (team: SpecsTeam, key: string, name: string) => `${specsPaths.project(team.orgSlug, key)}/features/${name}`
const row = (page: Page, key: string) => page.locator(`[data-theme-row="${key}"]`)
const filter = (page: Page, name: string) => page.locator(`[data-filter="theme-${name}"]`)
const details = (page: Page) => page.locator('[data-theme-details]')
const set = (page: Page, field: string) => details(page).locator(`[data-theme-set="${field}"]`)

/** The keys the list shows, in its order. */
async function listed(page: Page): Promise<string[]> {
  await expect(page.locator('[data-themes-list], [data-themes-empty]').first()).toBeVisible()
  return await page.locator('[data-theme-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-theme-row') ?? ''))
}

/** Waits for the list to show exactly `keys`, in that order. */
async function expectListed(page: Page, keys: readonly string[]): Promise<void> {
  await expect.poll(async () => await listed(page), { timeout: 15_000 }).toEqual(keys)
}

/** The label names shown in `scope`, in order (a chip of an Editor also holds its ×). */
async function expectLabels(scope: Locator, names: readonly string[]): Promise<void> {
  await expect.poll(async () => await scope.locator('[data-theme-label]').evaluateAll((els) => els.map((e) => e.getAttribute('data-theme-label'))), { timeout: 15_000 }).toEqual(names)
}

async function themeOf(team: SpecsTeam, themeId: string): Promise<ThemeDetail> {
  return (await clientOf(team).call('specs.themes.get', { params: { orgId: team.orgId, themeId } })).theme
}

/**
 * The feature's Connected tab, once the page has settled: the document's outline appears above the tabs with its text
 * and moves them down, and a click whose press and release that move parts is lost (WebKit: the tab took the focus and
 * stayed unselected).
 */
async function showConnected(page: Page): Promise<void> {
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await openPanel(page, 'feature-connected')
  await expectPanelOpen(page, 'feature-connected')
}

async function neverRan(page: Page): Promise<void> {
  expect(await page.evaluate(() => (window as unknown as { __fbHit?: number }).__fbHit ?? 0)).toBe(0)
}

test('FB-2: an Editor sets a theme’s type, priority, feature, assignee, labels and brief; the list shows and filters by each; Checkout’s Connected tab lists its themes; a Viewer reads them; axe; 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: SECOND, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Theme fields', key: 'TFE' })
  for (const [email, role] of [[EDITOR, 'editor'], [SECOND, 'editor'], [VIEWER, 'viewer']] as const) await addProjectMember(team, project.id, email, role)
  const client = clientOf(team)
  const at = { orgId: team.orgId, projectId: project.id }
  const checkout = await client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'checkout', title: 'Checkout' } })
  const search = await client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'search', title: 'Search' } })
  const make = async (title: string, n: number) => (await client.call('specs.themes.create', { params: at, body: { title } }, { idempotencyKey: `e2e-tfe-${project.id}-${n}` })).theme
  const slow = await make('Slow checkout', 1)
  const coupons = await make('Coupons', 2)
  const unrelated = await make('Dark mode', 3)
  const editorId = userIdOf(team, EDITOR)
  const secondId = userIdOf(team, SECOND)

  const editor = team.people[EDITOR]!.page
  let dialogs = 0
  editor.on('dialog', (d) => void d.dismiss().then(() => dialogs++))
  await editor.goto(themePath(team, project.key, slow.key))
  await expect(editor.locator(`[data-theme-page="${slow.key}"]`)).toBeVisible()
  // nothing stands in them yet
  await openThemeMore(editor)
  await expect(details(editor)).toBeVisible()
  // each field is saved as soon as it is picked
  await set(editor, 'type').selectOption('bug')
  await expect(set(editor, 'type')).toBeEnabled()
  await set(editor, 'priority').selectOption('high')
  await expect(set(editor, 'priority')).toBeEnabled()
  await expect(set(editor, 'feature').locator('option')).toHaveText([en('specs.feedback.themes.field.noFeature'), 'Checkout', 'Search'])
  await set(editor, 'feature').selectOption(checkout.id)
  await expect(details(editor).locator('[data-theme-feature-link]')).toHaveText(en('specs.feedback.themes.field.openFeature', { name: 'Checkout' }))
  // only the people who may triage are offered: the Viewer is not
  await expect(set(editor, 'assignee').locator(`option[value="${userIdOf(team, VIEWER)}"]`)).toHaveCount(0)
  await set(editor, 'assignee').selectOption(secondId)
  await expect(set(editor, 'assignee')).toHaveValue(secondId)

  // labels: typed, separated by commas, added with Enter from the keyboard; the same name in another case is not added twice
  const labelInput = details(editor).locator('[data-theme-label-input]')
  await labelInput.focus()
  await editor.keyboard.type('Mobile, web 🌐, mobile')
  await editor.keyboard.press('Enter')
  await expectLabels(details(editor), ['Mobile', 'web 🌐'])
  await expect(labelInput).toHaveValue('')
  // the next label, typed while this one is being saved, stays in the field
  let saves = () => {}
  const isTyped = new Promise<void>((done) => (saves = done))
  const saving = new RegExp(`/themes/${slow.id}$`)
  await editor.route(saving, async (route) => {
    if (route.request().method() === 'PATCH') await isTyped
    await route.fallback()
  })
  await labelInput.fill('slow')
  await details(editor).locator('[data-theme-label-add]').click()
  await labelInput.fill('tomorrow')
  saves()
  await expectLabels(details(editor), ['Mobile', 'slow', 'web 🌐'])
  await expect(labelInput).toHaveValue('tomorrow')
  await editor.unroute(saving)
  await details(editor).locator('[data-theme-label-remove="slow"]').click()
  await expectLabels(details(editor), ['Mobile', 'web 🌐'])
  // a label of 51 characters is refused before it is sent
  await labelInput.fill('x'.repeat(51))
  await expect(details(editor).locator('[data-theme-label-error]')).toHaveText(en('specs.feedback.themes.field.labelTooLong', { max: 50 }))
  await expect(details(editor).locator('[data-theme-label-add]')).toBeDisabled()
  await labelInput.fill('')

  // the brief: Escape leaves it unsaved; the counter counts bytes (an emoji is 4); Markdown is shown, markup is text
  await expect(details(editor).locator('[data-theme-brief-empty]')).toHaveText(en('specs.feedback.themes.field.noBrief'))
  await details(editor).locator('[data-theme-brief-edit]').click()
  const brief = details(editor).locator('[data-theme-brief-input]')
  await brief.fill('Not this one')
  await brief.press('Escape')
  await expect(brief).toHaveCount(0)
  await expect(details(editor).locator('[data-theme-brief-empty]')).toBeVisible()
  await details(editor).locator('[data-theme-brief-edit]').click()
  await expect(brief).toHaveValue('')
  const text = `**12 people** say checkout is slow 🛒.\n\n- On mobile\n- ${MARKUP}`
  await brief.fill(text)
  // "More" is folded and opened again: what was begun in it is there
  await labelInput.fill('begun')
  const more = editor.locator('[data-desk-more-toggle]')
  await more.click()
  await expect(brief).toBeHidden()
  await more.click()
  await expect(brief).toHaveValue(text)
  await expect(labelInput).toHaveValue('begun')
  await labelInput.fill('')
  await expect(details(editor).locator('[data-theme-brief-size]')).toHaveText(en('specs.feedback.themes.field.briefSize', { used: String(new TextEncoder().encode(text).length), max: '8,192' }))
  await expectNoSeriousViolations(editor)
  await details(editor).locator('[data-theme-brief-save]').click()
  await expect(brief).toHaveCount(0)
  const shown = details(editor).locator('[data-theme-brief-text]')
  await expect(shown.locator('strong')).toHaveText('12 people')
  await expect(shown.locator('li')).toHaveText(['On mobile', MARKUP])
  expect(await shown.locator('img').count()).toBe(0)
  await expect(details(editor).locator('[data-theme-brief-edit]')).toHaveText(en('specs.feedback.themes.field.editBrief'))
  // Cancel leaves the saved brief as it was
  await details(editor).locator('[data-theme-brief-edit]').click()
  await expect(brief).toHaveValue(text)
  await brief.fill('Changed my mind')
  await details(editor).locator('[data-theme-brief-cancel]').click()
  await expect(shown.locator('strong')).toHaveText('12 people')

  // a colleague saves a label and another brief while this page is open: the label stays, and their brief is shown before mine replaces it
  await details(editor).locator('[data-theme-brief-edit]').click()
  await brief.fill('Mine')
  const other = 'A colleague wrote **this**.'
  // the page hears of it only by the answer to Save: on a slow machine it heard sooner, showed their brief, and the press replaced it
  let hears = () => {}
  const isRefused = new Promise<void>((done) => (hears = done))
  const ofTheme = new RegExp(`/themes/${slow.id}$`)
  await editor.route(ofTheme, async (route) => {
    if (route.request().method() === 'GET') await isRefused
    await route.fallback()
  })
  await client.call('specs.themes.update', { params: { orgId: team.orgId, themeId: slow.id }, body: { labelsAdd: ['theirs'], brief: other } })
  const refusal = editor.waitForResponse((answer) => ofTheme.test(new URL(answer.url()).pathname) && answer.request().method() === 'PATCH')
  await details(editor).locator('[data-theme-brief-save]').click()
  expect((await refusal).status()).toBe(409)
  hears()
  await expect(details(editor).locator('[data-theme-brief]')).toContainText(en('specs.feedback.themes.field.briefChanged'))
  await editor.unroute(ofTheme)
  await expect(details(editor).locator('[data-theme-brief-now] strong')).toHaveText('this')
  await expect(brief).toHaveValue('Mine')
  expect((await themeOf(team, slow.id)).brief).toBe(other)
  await brief.fill(text)
  await details(editor).locator('[data-theme-brief-save]').click()
  await expect(shown.locator('strong')).toHaveText('12 people')
  await expect(details(editor).locator('[data-theme-brief-now]')).toHaveCount(0)
  await details(editor).locator('[data-theme-label-remove="theirs"]').click()
  await expectLabels(details(editor), ['Mobile', 'web 🌐'])
  await neverRan(editor)
  expect(dialogs, 'no markup opened a dialog').toBe(0)
  await expectNoSeriousViolations(editor)

  // what was saved, after a reload too
  expect(await themeOf(team, slow.id)).toMatchObject({ type: 'bug', priority: 'high', feature: { id: checkout.id, name: 'checkout', title: 'Checkout' }, assignee: { userId: secondId, former: false }, brief: text, hasBrief: true })
  expect((await themeOf(team, slow.id)).labels.map((l) => l.name)).toEqual(['Mobile', 'web 🌐'])
  await editor.reload()
  await expect(set(editor, 'type')).toHaveValue('bug')
  await expect(set(editor, 'priority')).toHaveValue('high')
  await expect(set(editor, 'feature')).toHaveValue(checkout.id)
  await expect(set(editor, 'assignee')).toHaveValue(secondId)

  // two more themes through the API: Coupons (a low feature request for Checkout, the Editor's, labelled web 🌐) and Dark mode (nothing set)
  await client.call('specs.themes.update', { params: { orgId: team.orgId, themeId: coupons.id }, body: { type: 'feature_request', priority: 'low', featureId: checkout.id, assigneeId: editorId, labels: ['WEB 🌐'] } })

  // the list shows each field under the title
  await editor.goto(themesPath(team, project.key))
  await expectListed(editor, [slow.key, coupons.key, unrelated.key])
  const first = row(editor, slow.key).locator('[data-theme-fields]')
  await expect(first.locator('[data-theme-type="bug"]')).toHaveText(en('specs.feedback.themes.type.bug'))
  await expect(first.locator('[data-theme-priority="high"]')).toHaveText(en('specs.feedback.themes.field.priorityIs', { priority: en('specs.workItems.priority.high') }))
  await expect(first.locator('[data-theme-feature="checkout"]')).toHaveText('Checkout')
  await expect(first.locator(`[data-theme-assignee="${secondId}"]`)).toBeVisible()
  await expectLabels(first, ['Mobile', 'web 🌐'])
  // the existing label was reused, whatever the case it was typed in
  await expectLabels(row(editor, coupons.key), ['web 🌐'])
  await expect(row(editor, unrelated.key).locator('[data-theme-fields]')).toHaveCount(0)
  await expectNoSeriousViolations(editor)

  // filters, one at a time
  await editor.locator(FILTERS).click()
  const one = async (name: string, value: string, keys: readonly string[]) => {
    await filter(editor, name).selectOption(value)
    await expectListed(editor, keys)
    await editor.locator(CLEAR_FILTERS).click()
    await expectListed(editor, [slow.key, coupons.key, unrelated.key])
  }
  await one('type', 'bug', [slow.key])
  await one('type', 'none', [unrelated.key])
  await one('priority', 'low', [coupons.key])
  await one('priority', 'none', [unrelated.key])
  await one('feature', checkout.id, [slow.key, coupons.key])
  await one('feature', search.id, [])
  await one('feature', 'none', [unrelated.key])
  await one('assignee', secondId, [slow.key])
  await one('assignee', 'me', [coupons.key])
  await one('assignee', 'none', [unrelated.key])
  await expect(filter(editor, 'label').locator('option')).toHaveText([en('specs.feedback.filters.any'), 'Mobile', 'web 🌐'])
  await one('label', 'Mobile', [slow.key])
  await one('label', 'web 🌐', [slow.key, coupons.key])

  // together, kept in the address across a reload; then nothing matches
  await filter(editor, 'feature').selectOption(checkout.id)
  await filter(editor, 'label').selectOption('web 🌐')
  await expectListed(editor, [slow.key, coupons.key])
  await filter(editor, 'priority').selectOption('high')
  await expectListed(editor, [slow.key])
  const address = new URL(editor.url())
  expect(Object.fromEntries(address.searchParams)).toMatchObject({ feature: checkout.id, label: 'web 🌐', priority: 'high' })
  await editor.reload()
  await expectListed(editor, [slow.key])
  // the filters were open, and a reload leaves them open (#2508)
  await expect(editor.locator(FILTERS)).toHaveAttribute('aria-expanded', 'true')
  await expect(filter(editor, 'priority')).toBeVisible()
  await expect(filter(editor, 'priority')).toHaveValue('high')
  await filter(editor, 'type').selectOption('feature_request')
  await expectListed(editor, [])
  await expect(editor.locator('[data-themes-empty]')).toHaveText(en('specs.feedback.themes.noMatch'))
  await editor.locator(CLEAR_FILTERS).click()
  await expectListed(editor, [slow.key, coupons.key, unrelated.key])
  expect(new URL(editor.url()).search).toBe('')

  // sorts: priority (urgent first, none last), label (by name, none last)
  await filter(editor, 'sort').selectOption('priority')
  await expectListed(editor, [slow.key, coupons.key, unrelated.key])
  await client.call('specs.themes.update', { params: { orgId: team.orgId, themeId: unrelated.id }, body: { priority: 'urgent' } })
  await editor.reload()
  await expectListed(editor, [unrelated.key, slow.key, coupons.key])
  await filter(editor, 'sort').selectOption('labels')
  await expectListed(editor, [slow.key, coupons.key, unrelated.key])

  // the feature Checkout lists the themes set to it; Coupons moved to Search leaves it
  await editor.goto(featurePage(team, project.key, 'checkout'))
  await expect(editor.locator('[data-project-doc="checkout"]')).toBeVisible()
  await showConnected(editor)
  const themes = editor.locator('[data-connected-group="themes"] [data-connected-theme]')
  await expect(themes).toHaveCount(2, { timeout: 15_000 })
  expect(await themes.evaluateAll((els) => els.map((e) => e.getAttribute('data-connected-theme')))).toEqual([String(slow.number), String(coupons.number)])
  await expect(themes.first()).toContainText(en('specs.features.connected.via.feature'))
  await client.call('specs.themes.update', { params: { orgId: team.orgId, themeId: coupons.id }, body: { featureId: search.id } })
  await editor.reload()
  await showConnected(editor)
  await expect(themes).toHaveCount(1, { timeout: 15_000 })
  await expect(themes).toHaveAttribute('data-connected-theme', String(slow.number))

  // a Viewer reads the details without a control, and filters the list
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(themePath(team, project.key, slow.key))
  await expect(details(viewer)).toBeVisible()
  await expect(details(viewer).locator('select, input, textarea')).toHaveCount(0)
  await expect(details(viewer).locator('[data-theme-label-remove], [data-theme-brief-edit]')).toHaveCount(0)
  await expect(details(viewer).locator('[data-theme-field-value="type"]')).toHaveText(en('specs.feedback.themes.type.bug'))
  await expect(details(viewer).locator('[data-theme-field-value="priority"]')).toHaveText(en('specs.workItems.priority.high'))
  await expect(details(viewer).locator('[data-theme-field-value="feature"] a')).toHaveText('Checkout')
  await expectLabels(details(viewer), ['Mobile', 'web 🌐'])
  await expect(details(viewer).locator('[data-theme-brief-text] strong')).toHaveText('12 people')
  await expectNoSeriousViolations(viewer)
  await viewer.goto(`${themesPath(team, project.key)}?assignee=none`)
  await expectListed(viewer, [unrelated.key])
  // the address's filters are counted on the closed Filters button
  await expect(viewer.locator(FILTERS)).toContainText('1')
  await viewer.locator(FILTERS).click()
  await filter(viewer, 'assignee').selectOption('')
  await expectListed(viewer, [slow.key, coupons.key, unrelated.key])
  await filter(viewer, 'type').selectOption('feature_request')
  await expectListed(viewer, [coupons.key])
  await expectNoSeriousViolations(viewer)
  await neverRan(viewer)

  // while the page is open, Search goes to the trash and the second Editor becomes a Viewer (which unassigns their
  // theme): picking either is refused in words, nothing changes, and the lists no longer offer them
  await editor.goto(themePath(team, project.key, slow.key))
  await expect(set(editor, 'feature').locator(`option[value="${search.id}"]`)).toHaveCount(1)
  await expect(set(editor, 'assignee')).toHaveValue(secondId)
  await addProjectMember(team, project.id, SECOND, 'viewer')
  team.people[EDITOR]!.consoleGuard.allow(/\/themes\/[0-9a-f-]+$/)
  // (a refusal reads both lists again, so Search goes to the trash after the person is refused)
  await set(editor, 'assignee').selectOption('')
  await expect(set(editor, 'assignee')).toHaveValue('')
  await expect(editor.locator('[data-feedback-problem]')).toHaveCount(0)
  await set(editor, 'assignee').selectOption(secondId)
  await expect(editor.locator('[data-feedback-problem="specs.feedback.theme.errors.assignee"]')).toContainText(en('specs.feedback.theme.errors.assignee'))
  await expect(set(editor, 'assignee')).toHaveValue('')
  await expect(set(editor, 'assignee').locator(`option[value="${secondId}"]`)).toHaveCount(0)
  await expect(set(editor, 'feature').locator(`option[value="${search.id}"]`)).toHaveCount(1)
  await client.call('specs.projectDocs.delete', { params: { orgId: team.orgId, documentId: search.id } })
  await set(editor, 'feature').selectOption(search.id)
  await expect(editor.locator('[data-feedback-problem="specs.feedback.theme.errors.feature"]')).toContainText(en('specs.feedback.theme.errors.feature'))
  await expect(set(editor, 'feature')).toHaveValue(checkout.id)
  await expect(set(editor, 'feature').locator(`option[value="${search.id}"]`)).toHaveCount(0)
  expect(await themeOf(team, slow.id)).toMatchObject({ feature: { id: checkout.id }, assignee: null })
  expect((await themeOf(team, coupons.id)).feature).toBeNull()

  // 320 px: the details fit without a sideways scroll
  await editor.setViewportSize({ width: 320, height: 800 })
  await editor.goto(themePath(team, project.key, slow.key))
  await expect(details(editor)).toBeVisible()
  expect(await editor.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await set(editor, 'assignee').scrollIntoViewIfNeeded()
  await expect(set(editor, 'assignee')).toBeInViewport({ ratio: 0.5 })
  console.log(`[fb-2] ${slow.key}: type, priority, feature, assignee, 2 labels and a ${new TextEncoder().encode(text).length}-byte brief set in the browser; 13 filters, 2 sorts and the Connected tab checked`)
})
