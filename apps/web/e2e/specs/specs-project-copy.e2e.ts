/**
 * SPJ-1's **Copy project** on the local stack (a fresh organisation per test, SPC-16's `specsTeam`).
 *
 * - The dialog: an organisation editor who is no member of an organisation-visible project opens Copy project on its
 *   home; the name is the project's with "(copy)", the key the project's with a number, the description and
 *   visibility the project's, every part ticked with its hint, and what is never copied is said. axe on the dialog.
 *   Unticking Phases and copying: the copy's automations are off, one that names the old project's spec is left out
 *   and the dialog says so, Open takes the person to the new project, which holds the product document but no spec,
 *   no phase and the person as its only member; its activity says it is a copy. The Specs home lists it at once.
 * - Rights: an organisation viewer sees no Copy project; the server refuses the copy with 403 all the same.
 * - Corner cases, by keyboard: Enter opens the dialog and Escape closes it (focus back on the button); a taken key is
 *   said before anything is sent and again by the server's 409 (focus on the key); no part ticked is said under the
 *   parts (nothing sent); a double click sends one request; a copy the network drops says so and Retry makes one
 *   project with the same Idempotency-Key; a copy that stopped at a part says which and why and offers Open; 320 px
 *   width without a sideways scroll, with axe; the project archived while the dialog is open (not found, nothing made).
 * - Links: a copied document's link to another page of the project opens that page of the copy, a link to a spec, which
 *   is never copied, still opens the old project's; the list of projects says at once how many features the copy has.
 */
import type { Page, Request } from '@playwright/test'
import { PROJECT_COPY_PARTS, type ProjectCopy, type SpecProjectDetail } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { clientOf, createProject, createSpec, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { expectBackAt, hasTool, pressTool, tool } from './support/own-bar.ts'
import { editorContent, seedDocuments } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const COPY = /\/api\/v1\/orgs\/[0-9a-f-]+\/spec-projects\/[0-9a-f-]+\/copy$/

/** The page with the list of specs, where Copy project stands. */
const listPath = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/requirements`
const dialog = (page: Page) => page.locator('[data-settings-dialog="copy-project"]')
const OPEN = '[data-copy-project-open]'
const nameField = (page: Page) => dialog(page).getByLabel(en('specs.project.form.name'), { exact: true })
const keyField = (page: Page) => dialog(page).getByLabel(en('specs.project.form.key'), { exact: true })
const part = (page: Page, name: string) => dialog(page).locator(`[data-copy-part="${name}"]`)
const submit = (page: Page) => dialog(page).locator('[data-copy-submit]')

/** A project with what a copy takes and what it leaves: a product document, a spec, two automations, a phase. */
async function aSource(team: SpecsTeam, key: string): Promise<SpecProjectDetail> {
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Checkout', key, visibility: 'organisation', description: 'Payments for the shop' })
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.projectDocs.create', { params, body: { kind: 'product', name: 'vision', title: 'Vision' } })
  const spec = await createSpec(team, project.id, { name: 'Login flow', type: 'feature' })
  await client.call('specs.automations.create', { params, body: { name: 'Morning refine', trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'UTC' }, action: { type: 'agent_job', kind: 'refine', target: 'steering-tech', instruction: 'Tighten the criteria' } } })
  await client.call('specs.automations.create', { params, body: { name: 'New login items', trigger: { type: 'work_item_created', specId: spec.id }, action: { type: 'agent_job', kind: 'refine', target: 'requirements', instruction: 'Tighten the criteria' } } })
  await client.call('specs.phases.create', { params, body: { name: 'Alpha', startDate: '2026-01-05', targetDate: '2026-02-05' } })
  return project
}

async function openDialog(page: Page, team: SpecsTeam, key: string): Promise<void> {
  await page.goto(listPath(team, key))
  await pressTool(page, OPEN)
  await expect(dialog(page)).toBeVisible()
  await expect(nameField(page)).toBeFocused()
}

test('WLK-6: Copy project stands in the settings too, in the page of who looks after the project and in the menu; not for somebody who may not make a project', async ({ browser, specsTeam, consoleGuard }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  await createProject(team, { name: 'Checkout', key: 'CHK', visibility: 'organisation' })
  const settings = `${specsPaths.project(team.orgSlug, 'CHK')}/settings/general`
  // the key check's answer for a free key, for whoever has the dialog open
  for (const guard of [consoleGuard, team.people[EDITOR]!.consoleGuard]) guard.allow(/\/spec-projects\/by-key\/[A-Z0-9]+$/)
  const owner = team.owner.page
  await owner.goto(settings)
  await owner.locator('[data-copy-project-button]').click()
  await expect(nameField(owner)).toHaveValue('Checkout (copy)')
  await owner.keyboard.press('Escape')
  await expect(dialog(owner)).toHaveCount(0)
  // the part "General" is for who looks after the project; whoever may make projects has the menu
  const editor = team.people[EDITOR]!.page
  await editor.goto(settings)
  await editor.locator('[data-page-bar-menu]').click()
  await editor.getByRole('menuitem', { name: en('specs.project.copy.open'), exact: true }).click()
  await expect(nameField(editor)).toHaveValue('Checkout (copy)')
  await submit(editor).click()
  // nothing was left out and nothing stopped, so there is nothing to say: the copy opens
  await expect(editor).toHaveURL(new RegExp(`${specsPaths.project(team.orgSlug, 'CHK2')}(?:[/?#]|$)`), { timeout: 30_000 })
  await expect(dialog(editor)).toHaveCount(0)
  // somebody who only looks has neither
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(settings)
  await expect(viewer.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(viewer.locator('[data-copy-project-button]')).toHaveCount(0)
})

test('an organisation editor copies a project from its home: the dialog\'s parts, automations off and one left out, the new project opens with only what was chosen', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const source = await aSource(team, 'CHK')
  const editor = team.people[EDITOR]!.page
  // the key check's answer for a free key
  team.people[EDITOR]!.consoleGuard.allow(/\/spec-projects\/by-key\/[A-Z0-9]+$/)

  await openDialog(editor, team, 'CHK')
  await expect(nameField(editor)).toHaveValue('Checkout (copy)')
  await expect(keyField(editor)).toHaveValue('CHK2')
  await expect(dialog(editor).locator('[data-key-check]')).toHaveAttribute('data-key-check', 'free')
  await expect(dialog(editor).getByLabel(en('specs.project.form.description'))).toHaveValue('Payments for the shop')
  await expect(dialog(editor).locator('input[type="radio"][value="organisation"]')).toBeChecked()
  for (const name of PROJECT_COPY_PARTS) {
    await expect(part(editor, name)).toBeChecked()
    await expect(part(editor, name)).toHaveAccessibleDescription(en(`specs.project.copy.parts.${name}Hint`))
  }
  await expect(dialog(editor).getByRole('group', { name: en('specs.project.copy.partsLegend') })).toHaveAccessibleDescription(en('specs.project.copy.neverCopied'))
  await expectNoSeriousViolations(editor)

  // Untick Phases (by its label), copy
  await dialog(editor).getByText(en('specs.project.copy.parts.phases'), { exact: true }).click()
  await expect(part(editor, 'phases')).not.toBeChecked()
  await submit(editor).click()

  // One automation names the old project's spec: left out, and said; Open goes to the new project
  await expect(dialog(editor).locator('[data-copy-result="done"]')).toBeVisible()
  await expect(dialog(editor).locator('[data-copy-skipped]')).toHaveText(en('specs.project.copy.skipped_one', { count: 1 }))
  await expect(dialog(editor).locator('[data-copy-copied]')).toContainText(en('specs.project.copy.parts.automations'))
  await expect(dialog(editor).locator('[data-copy-copied]')).not.toContainText(en('specs.project.copy.parts.phases'))
  const open = dialog(editor).locator('[data-copy-open-new]')
  await expect(open).toBeFocused()
  await expect(open).toHaveText(en('specs.project.copy.openNew', { key: 'CHK2' }))
  await expectNoSeriousViolations(editor)
  await open.click()
  await expect(editor).toHaveURL(`${stack.web}${specsPaths.project(team.orgSlug, 'CHK2')}`)
  await expect(editor.locator('[data-project-switcher]').getByText('Checkout (copy)')).toBeVisible()
  await expect(editor.locator('[data-activity-verb="specs.project.copied"]')).toContainText('made the project as a copy of another project')
  await editor.goto(listPath(team, 'CHK2'))
  await expect(editor.locator('[data-place-empty="specs"]')).toBeVisible()

  // What the new project holds, as its owner reads it
  const client = clientOf(team, team.people[EDITOR]!)
  const made = await client.call('specs.projects.getByKey', { params: { orgId: team.orgId, key: 'CHK2' } })
  const params = { orgId: team.orgId, projectId: made.id }
  expect((await client.call('specs.projectDocs.list', { params, query: { kind: 'product' } })).items.map(d => d.title)).toEqual(['Vision'])
  expect((await client.call('specs.specs.list', { params, query: { limit: 100 } })).items).toEqual([])
  expect((await client.call('specs.phases.list', { params })).items).toEqual([])
  const automations = (await client.call('specs.automations.list', { params })).items
  expect(automations.map(a => [a.name, a.enabled])).toEqual([['Morning refine', false]])
  expect((await client.call('specs.members.list', { params, query: { limit: 100 } })).items.map(m => [m.userId, m.role])).toEqual([[team.people[EDITOR]!.userId, 'owner']])
  const record = await client.call('specs.projects.copyRecord', { params })
  expect(record).toMatchObject({ sourceProjectId: source.id, status: 'done', failedPart: null })
  expect(record.parts).not.toContain('phases')

  // The Specs home lists it at once
  await editor.locator('[data-project-switcher]').click()
  await editor.locator('[data-all-projects]').click()
  await expect(editor).toHaveURL(`${stack.web}${specsPaths.home(team.orgSlug)}`)
  await expect(editor.locator('[data-project-row="CHK2"]')).toBeVisible()

  // An organisation viewer has no Copy project, and the server refuses it
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(listPath(team, 'CHK'))
  await expect(viewer.locator('[data-spec-list-section]')).toBeVisible()
  expect(await hasTool(viewer, OPEN)).toBe(false)
  const refused = await clientOf(team, team.people[VIEWER]!).call('specs.projects.copy', { params: { orgId: team.orgId, projectId: source.id }, body: { name: 'Not mine', key: 'NOPE', visibility: 'private', parts: ['labels'] } }).catch((error: unknown) => error)
  expect(refused).toMatchObject({ status: 403, code: 'forbidden' })
})

test('by keyboard: Escape, a taken key, no part, a double click, a dropped request and Retry, a copy that stopped, 320 px', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  await aSource(team, 'KBD')
  await createProject(team, { name: 'Taken', key: 'TKN' })
  const posts: string[] = []
  page.on('request', (request: Request) => {
    if (request.method() === 'POST' && COPY.test(new URL(request.url()).pathname)) posts.push(request.headers()['idempotency-key'] ?? '')
  })

  // Enter opens, Escape closes, the focus goes back to the button
  await page.goto(listPath(team, 'KBD'))
  await (await tool(page, OPEN)).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await expect(nameField(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expectBackAt(page, OPEN)

  // A taken key: said while typing, and by the server when sent anyway (focus on the key)
  await (await tool(page, OPEN)).press('Enter')
  await keyField(page).fill('TKN')
  await expect(dialog(page).locator('[data-key-check]')).toHaveAttribute('data-key-check', 'taken')
  await expect(keyField(page)).toHaveAccessibleDescription(new RegExp(en('specs.project.errors.keyTaken')))
  expect(posts).toEqual([])
  consoleGuard.allow(COPY)
  consoleGuard.allow(/\/spec-projects\/by-key\/[A-Z0-9]+$/)
  await submit(page).click()
  await expect.poll(() => posts.length).toBe(1)
  await expect(keyField(page)).toBeFocused()
  await expect(keyField(page)).toHaveAttribute('aria-invalid', 'true')

  // No part: said under the parts, focus on the first box, nothing sent
  await keyField(page).fill('KBD3')
  for (const name of PROJECT_COPY_PARTS) {
    await part(page, name).focus()
    await page.keyboard.press('Space')
    await expect(part(page, name)).not.toBeChecked()
  }
  await submit(page).click()
  await expect(dialog(page).locator('[data-copy-parts-error]')).toHaveText(en('specs.project.copy.partsRequired'))
  await expect(part(page, 'product')).toBeFocused()
  expect(posts).toHaveLength(1)

  // A dropped request: said, the values kept; Retry sends the same key and makes one project; a double click sends one
  await part(page, 'labels').focus()
  await page.keyboard.press('Space')
  let drop = true
  await page.route(COPY, route => (drop ? route.abort('connectionreset') : route.fallback()))
  consoleGuard.allow(/ERR_CONNECTION_RESET|net::ERR_FAILED/)
  await submit(page).dblclick()
  await expect(dialog(page).locator('[data-specs-problem="specs.project.errors.offline"]')).toBeVisible()
  await expect(keyField(page)).toHaveValue('KBD3')
  const dropped = posts.slice(1)
  expect(new Set(dropped).size, 'the client\'s retries of one submission share a key').toBe(1)
  drop = false
  await dialog(page).getByRole('button', { name: en('specs.project.retry') }).click()
  await expect(page).toHaveURL(`${stack.web}${specsPaths.project(team.orgSlug, 'KBD3')}`)
  expect(posts.at(-1)).toBe(dropped[0])
  const projects = await clientOf(team).call('specs.projects.list', { params: { orgId: team.orgId }, query: { limit: 100 } })
  expect(projects.items.filter(p => p.key === 'KBD3')).toHaveLength(1)
  await page.unroute(COPY)

  // A copy that stopped at a part (the answer changed on its way): which part and why; Open goes to the new project
  // The answer waits: the new project has its key by then, and the dialog must not call its own key taken
  let copied = false
  let answer = () => {}
  const mayAnswer = new Promise<void>((resolve) => (answer = resolve))
  await page.route(COPY, async (route) => {
    const response = await route.fetch()
    copied = true
    await mayAnswer
    const body = (await response.json()) as { project: SpecProjectDetail; copy: ProjectCopy }
    const copy: ProjectCopy = { ...body.copy, status: 'failed', failedPart: 'automations', error: 'limit_reached', done: body.copy.done.filter(p => p !== 'automations'), counts: body.copy.counts.filter(c => c.part !== 'automations') }
    await route.fulfill({ response, json: { ...body, copy } })
  })
  await page.goto(listPath(team, 'KBD'))
  await pressTool(page, OPEN)
  await keyField(page).fill('KBD4')
  await submit(page).click()
  await expect.poll(() => copied).toBe(true)
  await holds(() => keyField(page).getAttribute('aria-invalid'), null, 1_000, 'no word against the key while it copies')
  answer()
  await expect(dialog(page).locator('[data-copy-result="failed"]')).toContainText(en('specs.project.copy.stopped', { key: 'KBD4', part: en('specs.project.copy.parts.automations') }))
  await expect(dialog(page).locator('[data-copy-result="failed"]')).toContainText(en('specs.project.errors.limitReached'))
  await expect(dialog(page).locator('[data-copy-copied]')).toContainText(en('specs.project.copy.parts.product'))
  await expect(dialog(page).locator('[data-copy-open-new]')).toBeFocused()
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${stack.web}${specsPaths.project(team.orgSlug, 'KBD4')}`)
  await page.unroute(COPY)

  // 320 px: the dialog fits without a sideways scroll
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto(listPath(team, 'KBD'))
  await pressTool(page, OPEN)
  await expect(dialog(page)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(await dialog(page).evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await expectNoSeriousViolations(page)

  // The project is archived while the dialog is open: Copy says it is gone, and nothing is made
  const source = await clientOf(team).call('specs.projects.getByKey', { params: { orgId: team.orgId, key: 'KBD' } })
  await clientOf(team).call('specs.projects.delete', { params: { orgId: team.orgId, projectId: source.id } })
  await keyField(page).fill('KBD5')
  await submit(page).click()
  await expect(dialog(page).locator('[data-specs-problem="specs.project.errors.notFound"]')).toBeVisible()
  const after = await clientOf(team).call('specs.projects.list', { params: { orgId: team.orgId }, query: { limit: 100 } })
  expect(after.items.map(p => p.key)).not.toContain('KBD5')
})

test('a link in a copied document opens the page of the copy, a link to a spec the old project\'s, and the list counts the features that came along', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  // the dialog asks whether the key is free, where the press comes later than its pause
  consoleGuard.allow(/\/spec-projects\/by-key\/PARC$/)
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Parcels', key: 'PAR' })
  const params = { orgId: team.orgId, projectId: project.id }
  const vision = await client.call('specs.projectDocs.create', { params, body: { kind: 'product', name: 'vision', title: 'Vision' } })
  await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: 'shipping', title: 'Shipping' } })
  const spec = await createSpec(team, project.id, { name: 'Ship faster', type: 'feature' })
  const base = specsPaths.project(team.orgSlug, 'PAR')
  await seedDocuments(team, [{ document: vision.id, markdown: `# Vision\n\nEach parcel arrives, see [the feature](${base}/features/shipping) and [the plan](${base}/s/${spec.slug}/requirements).\n` }], { links: true })

  await page.goto(listPath(team, 'PAR'))
  await pressTool(page, OPEN)
  await keyField(page).fill('PARC')
  await submit(page).click()
  // nothing was left out: the copy opens at once
  await expect(page).toHaveURL(`${stack.web}${specsPaths.project(team.orgSlug, 'PARC')}`)

  // the list of projects, without reading it again
  await page.locator('[data-project-switcher]').click()
  await page.locator('[data-all-projects]').click()
  await expect(page.locator('[data-project-row="PARC"]')).toContainText(en('specs.project.home.featuresCount_one', { count: 1 }))

  await page.goto(`${specsPaths.project(team.orgSlug, 'PARC')}/product/vision`)
  // who writes opens a link with Ctrl, in another tab
  const opened = async (name: string) => {
    const popup = page.waitForEvent('popup')
    await editorContent(page).getByRole('link', { name, exact: true }).click({ modifiers: ['Control'] })
    return popup
  }
  const feature = await opened('the feature')
  await expect(feature).toHaveURL(`${stack.web}${specsPaths.project(team.orgSlug, 'PARC')}/features/shipping`)
  await expect(editorContent(feature)).toBeVisible()
  await feature.close()
  const plan = await opened('the plan')
  await expect(plan).toHaveURL(`${stack.web}${base}/s/${spec.slug}/requirements`)
  await plan.close()
})
