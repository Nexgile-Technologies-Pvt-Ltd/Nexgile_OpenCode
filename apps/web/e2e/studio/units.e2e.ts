/**
 * Units inside an organisation (ORG-3, docs/agents/units.md) on the local stack:
 *
 * - The first unit is made, another one below it, somebody looks after it, and they add people and a budget; who works there makes a project, and
 *   whoever is in another unit finds it nowhere. With axe in both themes, on a phone and at 320 px.
 * - What comes from above: the unit below chooses only among it, and the service says no to more.
 * - Moving and closing: the page says before what changes, two people at once, and a project, a text and a Runtime that belong to a unit.
 * - The last administrator leaves, and whoever is above hears it.
 * - Answers that get lost, and somebody who was faster while the page has read itself again.
 * - Names of any kind at every width; slow answers, errors, a lost line and a sign-in that ends; 1,000 units and 500 projects; the whole way
 *   with the keyboard.
 * - With the switch off none of it shows, and what belongs to a unit stays its own.
 *
 * Every route against every kind of person is in apps/platform-api/src/studio/units/__tests__.
 */
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test'
import type { StudioProject, StudioUnitDetail, StudioUnitList, StudioUnitRight, StudioUnitRuleSet } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signInEnds, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { Hands } from './support/hands.ts'
import { loseAnswers } from './support/lost-answers.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

const [ADMIN, EDITOR, MIA, VIEWER] = ['admin@acme.test', 'editor@acme.test', 'member@acme.test', 'viewer@acme.test']

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'org', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'org', false)
  await leaveStudio(page, org)
})

const say = (key: Parameters<typeof en>[0], values: Record<string, string> = {}) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{{${name}}}`, value), en(key))
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function as<T>(browser: Browser, email: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email)
    return await use(page)
  } finally {
    await context.close()
  }
}

const unitsPath = (org: StudioOrg, unitId?: string) => `/o/${org.slug}/studio/units${unitId ? `/${unitId}` : ''}`
const pane = (page: Page, unitId = 'company') => page.locator(`[data-unit-pane="${unitId}"][data-ready]`)
const openUnit = async (page: Page, org: StudioOrg, unitId?: string) => {
  await page.goto(unitsPath(org, unitId))
  await expect(pane(page, unitId)).toBeVisible()
}
const link = (page: Page, name: string) => page.locator('[data-units-tree] [data-unit-link]').filter({ hasText: name })
const said = (page: Page) => page.locator('[data-unit-said]')
const people = (page: Page, which: 'administrators' | 'others') => page.locator(`[data-unit-people="${which}"]`)
const tile = (page: Page, name: string) => page.locator(`[data-unit-tile="${name}"] dd`)
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="studio-unit-${name}"]`)
const refused = (page: Page, key: string) => page.locator(`[data-unit-refused="studio.unit.refused.${key}"]`)
/** An open page asks again every few seconds. */
const SOON = { timeout: 20_000 }

/** Without the page. */
const makeUnit = async (request: APIRequestContext, org: StudioOrg, name: string, parentId: string | null = null): Promise<StudioUnitDetail['unit']> =>
  (await platformClient(request).call('studio.units.create', { params: { orgId: org.id }, body: { name, parentId } })).unit
const give = (request: APIRequestContext, org: StudioOrg, unitId: string, userId: string, may: StudioUnitRight) =>
  platformClient(request).call('studio.units.addPerson', { params: { orgId: org.id, unitId }, body: { kind: 'person', id: userId, may } })
const put = (request: APIRequestContext, org: StudioOrg, projectId: string, unitId: string | null, was: string | null = null) =>
  platformClient(request).call('studio.units.placeProject', { params: { orgId: org.id, projectId }, body: { unitId, was } })
const NO_RULES: StudioUnitRuleSet = { models: null, connections: null, monthUsd: null, approverOfUnit: false, content: [], limits: [] }
const rule = (request: APIRequestContext, org: StudioOrg, place: string, rules: Partial<StudioUnitRuleSet>, was = 0) =>
  platformClient(request).call('studio.units.setRules', { params: { orgId: org.id, place }, body: { rules: { ...NO_RULES, ...rules }, was } })
const refund = example('refund')

/** In the dialog that is open: types a few letters, takes the first who fits, and gives them this. */
const addSomebody = async (page: Page, words: string, name: string, may: StudioUnitRight) => {
  const field = dialog(page, 'add').locator('[data-who]')
  await field.fill(words)
  await expect(page.locator('[data-who-option]').filter({ hasText: name })).toBeVisible()
  await field.press('Enter')
  await expect(field).toHaveValue(name)
  await page.locator(`[data-unit-may="${may}"] input`).check()
  await page.locator('[data-unit-add-send]').click()
  await expect(dialog(page, 'add')).toHaveCount(0)
}

test('Europe and its Finance: somebody looks after it, adds people and a budget, and nobody of another unit finds its project', async ({ page, org, addMember, browser }) => {
  test.slow()
  const [, , mia] = [await addMember(org, EDITOR, 'editor'), await addMember(org, VIEWER, 'viewer'), await addMember(org, MIA, 'editor')]
  // Nothing there yet: the page says what to do first. The way to it is beside who may see what
  await page.goto(`/o/${org.slug}/studio`)
  await expect(page.locator('[data-studio-home][data-ready]')).toBeVisible()
  await expect(page.locator('[data-studio-units-link]')).toHaveCount(0)
  await page.goto(`/o/${org.slug}/studio/access`)
  await page.getByRole('link', { name: en('studio.unit.open') }).click()
  await expect(page.locator('[data-units-none]')).toContainText(en('studio.unit.none.title'))
  await expect(pane(page)).toBeVisible()
  await shot(page, 'units-none')
  await page.locator('[data-unit-new]').click()
  await expectAccessible(page)
  await page.locator('[data-unit-make]').click()
  await expect(dialog(page, 'new')).toContainText(en('studio.unit.nameMissing'))
  await expect(page.locator('[data-unit-name]')).toBeFocused()
  await page.locator('[data-unit-name]').fill('Europe')
  await page.locator('[data-unit-name]').press('Enter')
  await expect(said(page)).toHaveText(say('studio.unit.said.made', { name: 'Europe' }))
  await expect(page.locator('[data-unit-title]')).toHaveText('Europe')

  await page.locator('[data-unit-new]').click()
  await expect(page.locator('[data-unit-select-below] option:checked')).toHaveText('Europe')
  await page.locator('[data-unit-name]').fill('Finance Europe')
  await page.locator('[data-unit-make]').click()
  await expect(page.locator('[data-unit-title]')).toHaveText('Finance Europe')
  await expect(link(page, 'Finance Europe')).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('[data-unit-above]')).toHaveText('Europe')
  await expect(people(page, 'administrators')).toContainText(say('studio.unit.people.noAdministrator', { name: 'Finance Europe' }))
  await people(page, 'administrators').locator('[data-unit-add]').click()
  await expect(page.locator('[data-unit-may="manage"] input')).toBeChecked()
  await dialog(page, 'add').locator('[data-access-why-field]').fill('She runs the office in Kiel')
  await addSomebody(page, 'mia', 'Mia Member', 'manage')
  await expect(people(page, 'administrators').locator('[data-unit-entry]')).toContainText(['Mia Member'])
  await expect(people(page, 'administrators')).toContainText(say('studio.unit.runs.all', { name: 'Finance Europe' }))
  await expect(tile(page, 'people')).toContainText('1')
  const audit = await platformClient(page.request).call('audit.list', { params: { orgId: org.id }, query: { limit: 20 } })
  expect(audit.items.find(({ action }) => action === 'studio.unit.given')?.details).toMatchObject({ whoId: mia, may: 'manage', reason: 'She runs the office in Kiel' })
  const americas = await makeUnit(page.request, org, 'Americas')
  await give(page.request, org, americas.id, mia, 'look')

  // Mia is not an Owner or Admin, and looks after Finance Europe
  await as(browser, MIA, async (hers) => {
    await hers.goto(`/o/${org.slug}/studio`)
    await hers.locator('[data-studio-units-link]').click()
    await link(hers, 'Finance Europe').click()
    await expect(hers.locator('[data-unit-title]')).toHaveText('Finance Europe')
    await expect(hers.locator('[data-unit-not-moving]')).toHaveText(say('studio.unit.move.byAbove', { above: 'Europe' }))
    await people(hers, 'others').locator('[data-unit-add]').click()
    await expectAccessible(hers)
    await addSomebody(hers, 'eddie', 'Eddie Editor', 'change')
    await expect(people(hers, 'others').locator('[data-unit-entry]')).toContainText(['Eddie Editor'])
    await hers.locator('[data-rule-change="monthUsd"]').click()
    await hers.locator('[data-rule-budget]').fill('4,000')
    await dialog(hers, 'rule-monthUsd').getByLabel(say('studio.unit.rule.why')).fill('The help desk works on Saturdays.')
    await hers.locator('[data-rule-save]').click()
    await expect(hers.locator('[data-rule-said="monthUsd"]')).toBeVisible()
    await expect(tile(hers, 'month')).toHaveText(say('studio.unit.tile.usedOf', { used: '0', budget: '4,000' }))
    await expect(hers.locator('[data-rule-by="own"]')).toContainText(say('studio.unit.rules.why', { why: 'The help desk works on Saturdays.' }))
    // the way to her unit above is there by its name only
    await hers.locator('[data-unit-above]').click()
    await expect(hers.locator('[data-unit-pane]')).toContainText('Europe')
    await expect(hers.locator('[data-unit-add], [data-unit-rename], [data-unit-move], [data-unit-close], [data-rule-change]')).toHaveCount(0)
  })

  // Eddie works only there, so what he makes belongs there
  const projectId = await as(browser, EDITOR, async (his) => {
    await his.goto(`/o/${org.slug}/studio`)
    await his.locator('[data-studio-units-link]').waitFor()
    await his.locator('[data-studio-new]').or(his.locator('[data-studio-begin]')).first().waitFor()
    const { id } = await platformClient(his.request).call('studio.projects.create', { params: { orgId: org.id }, body: { title: 'Refunds of Finance', files: refund } })
    await his.reload()
    const row = his.locator(`[data-studio-project-row="${id}"]`)
    await expect(row.locator('[data-unit-mark]')).toContainText('Finance Europe')
    await his.locator('[data-studio-new]').click()
    await expect(his.locator('[data-unit-select-new] option:checked')).toHaveText('Europe / Finance Europe')
    await his.keyboard.press('Escape')
    return id
  })
  // Mia sees it as its administrator, Victor has no place there
  await as(browser, VIEWER, async (his) => {
    await his.goto(`/o/${org.slug}/studio`)
    await expect(his.locator('[data-studio-home][data-ready]')).toBeVisible()
    await expect(his.locator('body')).not.toContainText('Refunds of Finance')
    await his.goto(projectPath(org, { id: projectId }))
    await expect(his.locator('main')).toContainText(en('web.shell.notFound.description'))
    await his.goto(unitsPath(org))
    await expect(his.locator('[data-units-none]')).toContainText(en('studio.unit.none.titleOfSome'))
    await expect(his.locator('[data-unit-new]')).toHaveCount(0)
    await his.goto(unitsPath(org, americas.id))
    await expect(his.locator('[data-unit-gone]')).toBeVisible()
    await expect(his.locator('body')).not.toContainText('Americas')
  })

  // For whoever looks at all of it, in both themes and small
  await openUnit(page, org, (await platformClient(page.request).call('studio.units.list', { params: { orgId: org.id } })).units.find(({ name }) => name === 'Finance Europe')!.id)
  await expect(tile(page, 'projects')).toContainText('1')
  await expectAccessible(page)
  await shot(page, 'unit')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `the unit at ${width}`)
    await shot(page, `unit-${width}`)
  }
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.locator('[data-unit-projects]').click()
  await expect(page.locator('[data-studio-projects="1"]')).toContainText('Refunds of Finance')
  await page.locator('[data-filter-unit]').selectOption({ label: 'Americas' })
  await expect(page.locator('[data-found-none]')).toHaveText(en('studio.unit.filter.none'))
  await page.goBack()
  await expect(page.locator('[data-unit-pane]')).toBeVisible()
})

test('what comes from above is not looser below: the page offers only what is allowed there, and the service says no to more', async ({ page, org, addMember, browser }) => {
  const mia = await addMember(org, MIA, 'editor')
  const europe = await makeUnit(page.request, org, 'Europe')
  const finance = await makeUnit(page.request, org, 'Finance', europe.id)
  await give(page.request, org, europe.id, mia, 'manage')
  // For the whole organisation, with the keyboard alone in the field for a name
  await openUnit(page, org)
  await expect(page.locator('[data-unit-rule]')).toHaveCount(3)
  await page.locator('[data-rule-change="models"]').click()
  await page.locator('[data-rule-choice="only"] input').check()
  await page.locator('[data-rule-save]').click()
  await expect(dialog(page, 'rule-models')).toContainText(en('studio.unit.rule.models.missing'))
  for (const name of ['mild-large', 'mild-small', 'mild-tiny']) {
    await page.locator('[data-rule-model]').fill(name)
    await page.locator('[data-rule-model]').press('Enter')
    await expect(page.locator(`[data-rule-tick="${name}"] input`)).toBeChecked()
  }
  await expectAccessible(page)
  await page.locator('[data-rule-save]').click()
  await expect(page.locator('[data-rule-said="models"]')).toBeVisible()
  await rule(page.request, org, 'company', { models: ['mild-large', 'mild-small', 'mild-tiny'], monthUsd: '9000' }, 1)

  await as(browser, MIA, async (hers) => {
    await openUnit(hers, org, europe.id)
    const row = hers.locator('[data-unit-rule="models"]')
    await expect(row.locator('[data-rule-above]')).toContainText('mild-large, mild-small, and mild-tiny')
    await expect(row.locator('[data-rule-here]')).toHaveText(new RegExp(`${en('studio.unit.rules.same')}$`))
    await row.locator('[data-rule-change]').click()
    await hers.locator('[data-rule-choice="only"] input').check()
    // Only the three from above, and no field for another one
    await expect(hers.locator('[data-rule-tick]')).toHaveCount(3)
    await expect(hers.locator('[data-rule-model]')).toHaveCount(0)
    await hers.locator('[data-rule-tick="mild-small"] input').check()
    await hers.locator('[data-rule-save]').click()
    await expect(row.locator('[data-rule-here]')).toContainText('mild-small')

    await hers.locator('[data-rule-change="monthUsd"]').click()
    await expect(dialog(hers, 'rule-monthUsd')).toContainText(say('studio.unit.rule.budget.hintAbove', { amount: '9,000', name: org.name }))
    for (const [typed, problem] of [['many', en('studio.unit.rule.budget.wrong')], ['-5', en('studio.unit.rule.budget.wrong')], ['9000.01', say('studio.unit.refused.looser.budget', { most: '9,000' })]] as const) {
      await hers.locator('[data-rule-budget]').fill(typed)
      await hers.locator('[data-rule-save]').click()
      await expect(dialog(hers, 'rule-monthUsd')).toContainText(problem)
    }
    await hers.locator('[data-rule-budget]').fill('0')
    await expect(hers.locator('[data-rule-used-up]')).toBeVisible()
    await hers.locator('[data-rule-budget]').fill('250.50')
    await hers.locator('[data-rule-save]').click()
    await expect(tile(hers, 'month')).toHaveText(say('studio.unit.tile.usedOf', { used: '0', budget: '250.50' }))

    // Who approves: nobody of the unit could do so yet, and the page says it before
    await hers.locator('[data-rule-change="approverOfUnit"]').click()
    await hers.locator('[data-rule-choice="unit"] input').check()
    await expect(dialog(hers, 'rule-approverOfUnit')).toContainText(say('studio.unit.rule.approver.ofLong', { name: 'Europe' }))
    await expectAccessible(hers)
    await hers.locator('[data-rule-save]').click()
    await expect(hers.locator('[data-unit-rule="approverOfUnit"] [data-rule-here]')).toContainText(say('studio.unit.rule.approver.of', { name: 'Europe' }))

    // Two lines about the same kind of data in the same place are one too many
    await hers.locator('[data-rule-change="content"]').click()
    await expect(hers.locator('[data-rule-content-none]')).toBeVisible()
    await hers.locator('[data-content-add]').click()
    await hers.locator('[data-content-add]').click()
    await hers.locator('[data-content-kind]').nth(0).selectOption('iban')
    await hers.locator('[data-content-place]').nth(0).selectOption('to_model')
    await hers.locator('[data-content-rule]').nth(0).selectOption('refuse')
    await hers.locator('[data-content-kind]').nth(1).selectOption('iban')
    await hers.locator('[data-content-place]').nth(1).selectOption('to_model')
    await hers.locator('[data-rule-save]').click()
    await expect(hers.locator('[data-content-twice]')).toBeVisible()
    await expectAccessible(hers)
    await hers.locator('[data-content-remove]').nth(1).click()
    await hers.locator('[data-rule-save]').click()
    await expect(hers.locator('[data-unit-rule="content"] [data-rule-here]')).toContainText(en('studio.unit.contentKind.iban'))
    await shot(hers, 'rules')

    // In the unit below only what holds in Europe can be chosen, and the service refuses the rest whatever a page sends
    await openUnit(hers, org, finance.id)
    await hers.locator('[data-rule-change="models"]').click()
    await hers.locator('[data-rule-choice="only"] input').check()
    await expect(hers.locator('[data-rule-tick]')).toHaveCount(1)
    await hers.keyboard.press('Escape')
    for (const [rules, field] of [[{ models: ['mild-large'] }, 'models'], [{ monthUsd: '251' }, 'monthUsd'], [{ content: [{ kind: 'iban', place: 'to_model', rule: 'note' }] }, 'content']] as const) {
      const no = await rule(hers.request, org, finance.id, rules as Partial<StudioUnitRuleSet>).catch((error: unknown) => error)
      expect(no, field).toMatchObject({ status: 400, details: { reason: 'looser', field: `rules.${field}` } })
    }
    const above = await rule(hers.request, org, 'company', { models: null }, 2).catch((error: unknown) => error)
    expect(above).toMatchObject({ status: 403 })
    await hers.setViewportSize({ width: 320, height: 700 })
    await openUnit(hers, org, europe.id)
    await expectNoSidewaysScroll(hers, 'the rules at 320')
    await hers.locator('[data-rule-change="content"]').click()
    await expectNoSidewaysScroll(hers, 'the content rules at 320')
    await expect(hers.locator('[data-rule-save]')).toBeInViewport()
  })
})

test('a unit is moved and closed: the page says before what changes, and the second of two people is told', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (?:404|409)|ERR_FAILED/)
  await addMember(org, ADMIN, 'admin')
  const [eddie, mia] = [await addMember(org, EDITOR, 'editor'), await addMember(org, MIA, 'editor')]
  const [europe, asia] = [await makeUnit(page.request, org, 'Europe'), await makeUnit(page.request, org, 'Asia')]
  const finance = await makeUnit(page.request, org, 'Finance', europe.id)
  const spain = await makeUnit(page.request, org, 'Spain', finance.id)
  await give(page.request, org, europe.id, eddie, 'change')
  await give(page.request, org, asia.id, mia, 'look')
  const project = await makeProject(page.request, org, 'Refunds', refund)
  await put(page.request, org, project.id, finance.id)
  const other = await makeProject(page.request, org, 'Payroll', refund)
  await put(page.request, org, other.id, spain.id)

  // Under its own unit below is no choice, and the service refuses it too
  await openUnit(page, org, europe.id)
  await page.locator('[data-unit-move]').click()
  await expect(page.locator('[data-unit-select-to] option').filter({ hasNotText: en('studio.unit.choose') })).toHaveText(['Asia'])
  await page.keyboard.press('Escape')
  const under = await platformClient(page.request).call('studio.units.move', { params: { orgId: org.id, unitId: europe.id }, body: { to: spain.id, was: null } }).catch((error: unknown) => error)
  expect(under).toMatchObject({ status: 409, details: { reason: 'under_itself' } })

  await openUnit(page, org, finance.id)
  await page.locator('[data-unit-move]').click()
  await page.locator('[data-unit-move-send]').click()
  await expect(page.locator('[data-unit-select-missing]')).toBeVisible()
  await page.locator('[data-unit-select-to]').selectOption({ label: 'Asia' })
  const changes = page.locator('[data-unit-changes]')
  await expect(changes).toContainText('2 projects')
  await expect(changes.locator('[data-sight="gain"]')).toContainText('Mia Member')
  await expect(changes.locator('[data-sight="lose"]')).toContainText('Eddie Editor')
  await expectAccessible(page)
  await shot(page, 'move')

  // Adam moves it to the top meanwhile, and this page has not heard of it
  await as(browser, ADMIN, (his) => platformClient(his.request).call('studio.units.move', { params: { orgId: org.id, unitId: finance.id }, body: { to: null, was: europe.id } }))
  await page.locator('[data-unit-move-send]').click()
  await expect(refused(page, 'meanwhile')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-unit-above]')).toHaveCount(0, SOON)
  await page.locator('[data-unit-move]').click()
  await page.locator('[data-unit-select-to]').selectOption({ label: 'Asia' })
  await expect(page.locator('[data-unit-changes]')).toBeVisible()
  await page.locator('[data-unit-move-send]').dblclick()
  await expect(said(page)).toHaveText(say('studio.unit.said.moved', { name: 'Finance' }))
  await expect(page.locator('[data-unit-above]')).toHaveText('Asia')
  await as(browser, MIA, async (hers) => {
    await hers.goto(projectPath(org, other))
    await expect(hers.getByRole('heading', { level: 1, name: 'Payroll' })).toBeVisible()
  })

  // Another name, and one that is taken
  await makeUnit(page.request, org, 'Legal', asia.id)
  await page.locator('[data-unit-rename]').click()
  await page.locator('[data-unit-name]').fill('  legal ')
  await page.locator('[data-unit-name]').press('Enter')
  await expect(refused(page, 'nameTaken')).toBeVisible()
  await page.locator('[data-unit-name]').fill('Finance of Asia')
  await page.locator('[data-unit-name]').press('Enter')
  await expect(page.locator('[data-unit-title]')).toHaveText('Finance of Asia')

  // Closing: somebody decides what becomes of its project. The unit below goes one level up with what it has
  await page.locator('[data-unit-close]').click()
  await expect(dialog(page, 'close').locator('input[value="up"]')).toBeChecked()
  await expect(page.locator('[data-unit-changes]')).toContainText('1 unit below')
  await dialog(page, 'close').locator('input[value="delete"]').check()
  await expect(page.locator('[data-unit-close-send]')).toHaveText(en('studio.unit.close.buttonDelete'))
  await expectAccessible(page)
  await shot(page, 'close')
  await page.locator('[data-unit-close-send]').click()
  await expect(said(page)).toHaveText(say('studio.unit.said.closed', { name: 'Finance of Asia' }))
  await expect(page).toHaveURL(new RegExp(`${unitsPath(org, asia.id)}$`))
  await expect(page.locator('[data-unit-title]')).toHaveText('Asia')
  await expect(link(page, 'Spain')).toBeVisible()
  const gone = await platformClient(page.request).call('studio.projects.get', { params: { orgId: org.id, projectId: project.id } }).catch((error: unknown) => error)
  expect(gone).toMatchObject({ status: 404 })
  // Back leads to the unit that is closed, and the page says so
  await page.goto(unitsPath(org, finance.id))
  await expect(page.locator('[data-unit-gone]')).toBeVisible()
  await openUnit(page, org, spain.id)
  await page.locator('[data-unit-close]').click()
  await page.locator('[data-unit-close-send]').click()
  await expect(page.locator('[data-unit-title]')).toHaveText('Asia')
  await expect(tile(page, 'projects')).toContainText('1')
})

test('a project, a text and a Runtime belong to a unit: where they stand they say so, and are moved', async ({ page, org, addMember, browser }) => {
  const [eddie, mia] = [await addMember(org, EDITOR, 'editor'), await addMember(org, MIA, 'editor')]
  const [europe, asia] = [await makeUnit(page.request, org, 'Europe'), await makeUnit(page.request, org, 'Asia')]
  await give(page.request, org, europe.id, eddie, 'change')
  await give(page.request, org, asia.id, mia, 'manage')
  const project = await makeProject(page.request, org, 'Refunds', refund)

  await page.goto(`${projectPath(org, project)}/members`)
  const belongs = page.locator('[data-belongs]')
  await expect(belongs).toContainText(say('studio.unit.belongs.to', { name: org.name }))
  await belongs.locator('[data-unit-place]').click()
  await page.locator('[data-unit-select-place]').selectOption({ label: 'Europe' })
  await expect(page.locator('[data-unit-changes] [data-sight="lose"]')).toContainText('Mia Member')
  await expectAccessible(page)
  await page.locator('[data-unit-place-send]').click()
  await expect(belongs).toContainText(say('studio.unit.belongs.to', { name: 'Europe' }))
  await expect(page.locator('main')).toContainText(say('studio.unit.belongs.everyone', { name: 'Europe' }))
  await as(browser, MIA, async (hers) => {
    await hers.goto(projectPath(org, project))
    await expect(hers.locator('main')).toContainText(en('web.shell.notFound.description'))
    // Of a project that is not theirs nobody hears by placing it either
    const no = await put(hers.request, org, project.id, asia.id, europe.id).catch((error: unknown) => error)
    expect(no).toMatchObject({ status: 404 })
  })

  // A shared text that Mia makes belongs to Asia, the only unit in which she works, and Eddie does not find it
  const text = await as(browser, MIA, async (hers) => {
    const { text: { id } } = await platformClient(hers.request).call('studio.texts.create', { params: { orgId: org.id }, body: { title: 'Polite letters', description: 'How we write', body: 'Write politely.' } })
    await hers.goto(`/o/${org.slug}/studio/texts`)
    await expect(hers.locator('[data-unit-mark]')).toContainText('Asia')
    await hers.goto(`/o/${org.slug}/studio/texts/${id}`)
    await expect(hers.locator('[data-belongs]')).toContainText(say('studio.unit.belongs.to', { name: 'Asia' }))
    return id
  })
  await as(browser, EDITOR, async (his) => {
    await his.goto(`/o/${org.slug}/studio/texts/${text}`)
    await expect(his.locator('main')).not.toContainText('Polite letters')
  })

  const { runtime } = await platformClient(page.request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name: 'Plant one', unitId: europe.id } })
  await page.goto(`/o/${org.slug}/studio/runtimes`)
  const card = page.locator(`[data-runtime="${runtime.id}"]`)
  await expect(card.locator('[data-belongs]')).toContainText(say('studio.unit.belongs.to', { name: 'Europe' }))
  await card.locator('[data-unit-place]').click()
  await page.locator('[data-unit-select-place]').selectOption({ label: 'Asia' })
  await page.locator('[data-unit-place-send]').click()
  await expect(card.locator('[data-belongs]')).toContainText(say('studio.unit.belongs.to', { name: 'Asia' }))
})

test('the last administrator of a unit leaves: whoever looks after the one above hears it, and opens it from there', async ({ page, org, addMember, browser }) => {
  const [eddie, mia] = [await addMember(org, EDITOR, 'editor'), await addMember(org, MIA, 'editor')]
  const europe = await makeUnit(page.request, org, 'Europe')
  const finance = await makeUnit(page.request, org, 'Finance', europe.id)
  await give(page.request, org, europe.id, mia, 'people')
  await give(page.request, org, finance.id, eddie, 'manage')
  // Eddie is asked before he gives up his own right: alone he cannot take it back
  await as(browser, EDITOR, async (his) => {
    await openUnit(his, org, finance.id)
    // Mia's place in Europe holds here too, and is changed there
    await expect(people(his, 'administrators').locator('[data-unit-entry]')).toHaveCount(2)
    await people(his, 'administrators').locator('[data-unit-take]').click()
    await expect(his.getByRole('dialog')).toContainText(say('studio.unit.people.self.text', { name: 'Finance' }))
    await his.keyboard.press('Escape')
    await expect(his.getByRole('dialog')).toHaveCount(0)
    await expect(people(his, 'administrators').locator('[data-unit-entry]').filter({ hasText: 'Eddie Editor' })).toHaveCount(1)
  })
  await platformClient(page.request).call('orgs.members.remove', { params: { orgId: org.id, userId: eddie } })
  await as(browser, MIA, async (hers) => {
    await hers.goto('/inbox')
    await hers.locator('main').getByRole('combobox').selectOption({ label: org.name })
    const notice = hers.locator('[data-inbox-item]').filter({ hasText: 'Finance' }).locator('[data-inbox-link]')
    await expect(notice).toBeVisible()
    await expect(hers.locator('[data-inbox-item]').filter({ hasText: 'Finance' })).toContainText('Eddie Editor')
    await shot(hers, 'notice')
    await notice.click()
    await expect(hers).toHaveURL(new RegExp(unitsPath(org, finance.id)))
    // nobody of its own any more: she is there from the unit above
    await expect(people(hers, 'administrators')).toHaveAttribute('data-total', '1')
    await expect(people(hers, 'administrators')).toContainText('Mia Member')
    // she looks after people and budget, so that is what she can give
    await people(hers, 'administrators').locator('[data-unit-add]').click()
    await expect(hers.locator('[data-unit-may]')).toHaveCount(4)
    await expect(hers.locator('[data-unit-may="manage"]')).toHaveCount(0)
  })
})

test('names of any kind fit at every width and at 200 %, and what somebody typed is shown as text', async ({ page, org, addMember }) => {
  test.slow()
  await addMember(org, EDITOR, 'editor')
  const long = `Rückerstattung für größere Beträge 🧾💶 <b>fett</b> مشروع الرواتب ${'Überprüfungsverantwortlichkeit'.repeat(6)}`.slice(0, 200)
  /** A unit may have a name of 200 characters, a group and a project one of 100. */
  const shorter = long.slice(0, 100)
  let parentId: string | null = null
  const line: string[] = []
  for (const name of [long, `${long.slice(0, 198)}2`, `${long.slice(0, 198)}3`, `${long.slice(0, 198)}4`]) line.push((parentId = (await makeUnit(page.request, org, name, parentId)).id))
  const [top, , , last] = line as [string, string, string, string]
  const { group } = await platformClient(page.request).call('studio.groups.create', { params: { orgId: org.id }, body: { name: shorter } })
  await platformClient(page.request).call('studio.units.addPerson', { params: { orgId: org.id, unitId: last }, body: { kind: 'group', id: group.id, may: 'manage' } })
  const project = await makeProject(page.request, org, shorter, refund)
  await put(page.request, org, project.id, last)
  await rule(page.request, org, top, { models: Array.from({ length: 12 }, (_, at) => `${'a-model-with-a-very-long-name-'.repeat(3)}${at}`), monthUsd: '9999999.99', approverOfUnit: true })
  for (const [address, ready] of [[unitsPath(org, last), `[data-unit-pane="${last}"][data-ready]`], [`/o/${org.slug}/studio`, '[data-studio-projects="1"]'], [`${projectPath(org, project)}/members`, '[data-belongs]']] as const) {
    await page.goto(address)
    // 1280 pixels at 200 % are 640
    for (const width of [1440, 1280, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await expect(page.locator(ready)).toBeVisible()
      await expect(page.locator('main')).toContainText('<b>fett</b> مشروع الرواتب')
      await expectNoSidewaysScroll(page, `${address} at ${width}`)
    }
    await expectNoSeriousViolations(page)
  }
  await openUnit(page, org, last)
  await shot(page, 'names-320')
  for (const button of ['rename', 'move', 'close'] as const) {
    await page.locator(`[data-unit-${button}]`).click()
    await expect(dialog(page, button)).toContainText('<b>fett</b>')
    await expectNoSidewaysScroll(page, `${button} at 320`)
    await page.keyboard.press('Escape')
    await expect(dialog(page, button)).toHaveCount(0)
  }
})

test('slow answers, errors and a lost line are said, nothing happens twice, and what was typed stays', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/ERR_FAILED|status of (?:401|409|500)/)
  await addMember(org, ADMIN, 'admin')
  await addMember(org, EDITOR, 'editor')
  const europe = await makeUnit(page.request, org, 'Europe')
  const LIST = `**/orgs/${org.id}/studio/units`
  await page.route(LIST, async (route) => { await new Promise((resolve) => setTimeout(resolve, 5_000)); await route.continue().catch(() => {}) })
  await page.goto(unitsPath(org, europe.id))
  await expect(page.getByText(en('studio.unit.reading')).first()).toBeAttached()
  await expect(pane(page, europe.id)).toBeVisible({ timeout: 12_000 })
  await page.unroute(LIST)
  await page.route(LIST, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'a word of the service', requestId: 'r-1' } } }))
  await page.reload()
  const retry = page.locator('[data-studio-units]').or(page.locator('main')).getByRole('button', { name: en('common.retry') }).first()
  await expect(retry).toBeVisible()
  await expect(page.locator('main')).not.toContainText('a word of the service')
  await page.unroute(LIST)
  await retry.click()
  await expect(pane(page, europe.id)).toBeVisible()

  // The line is gone while a unit gets its name. Pressed twice, it is made once
  await page.locator('[data-unit-new]').click()
  await page.locator('[data-unit-name]').fill('Finance')
  await page.route(LIST, (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
  await page.locator('[data-unit-make]').click()
  await expect(dialog(page, 'new').getByText(en('cloud.common.offline'))).toBeVisible()
  await expect(page.locator('[data-unit-name]')).toHaveValue('Finance')
  await page.unroute(LIST)
  // The unit is made, and the answer is lost: the next press finds it made
  await page.route(LIST, async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await route.fetch()
    await route.abort()
  })
  await page.locator('[data-unit-make]').click()
  await expect(dialog(page, 'new').getByText(en('cloud.common.offline'))).toBeVisible()
  await page.unroute(LIST)
  await page.locator('[data-unit-make]').dblclick()
  await expect(page.locator('[data-unit-title]')).toHaveText('Finance')
  await expect(page.locator('[data-units-tree="2"]')).toBeVisible()

  // Back, Forward and a second tab show the same
  await link(page, 'Europe').click()
  await expect(page.locator('[data-unit-title]')).toHaveText('Europe')
  await page.goBack()
  await expect(page.locator('[data-unit-title]')).toHaveText('Finance')
  await page.goForward()
  await expect(page.locator('[data-unit-title]')).toHaveText('Europe')
  const tab = await page.context().newPage()
  await openUnit(tab, org, europe.id)
  await people(tab, 'others').locator('[data-unit-add]').click()
  await addSomebody(tab, 'eddie', 'Eddie Editor', 'look')
  await expect(people(page, 'others').locator('[data-unit-entry]')).toHaveCount(1, SOON)

  // Two people give Eddie something else at the same moment: the second one is told, and the page shows what is so
  await page.route('**/people*', (route) => (route.request().method() === 'GET' ? route.abort() : route.continue()))
  await people(tab, 'others').locator('[data-unit-right]').selectOption('change')
  await expect(tab.locator('[data-unit-people-said]')).toBeVisible()
  await tab.close()
  await page.unroute('**/people*')
  await people(page, 'others').locator('[data-unit-right]').selectOption('release')
  await expect(refused(page, 'meanwhile').or(page.locator('[data-unit-people-said]'))).toBeVisible()
  const { entries } = await platformClient(page.request).call('studio.units.people', { params: { orgId: org.id, unitId: europe.id }, query: { which: 'others' } })
  await expect(people(page, 'others').locator('[data-unit-right]')).toHaveValue(entries[0]!.may)

  // The sign-in ends while a unit gets its name: after signing in the name is still there
  await as(browser, ADMIN, async (theirs) => {
    await openUnit(theirs, org)
    await theirs.locator('[data-unit-new]').click()
    await theirs.locator('[data-unit-name]').fill('Quality')
    await signInEnds(theirs, theirs.locator('[data-unit-make]'))
    await signInAs(theirs, ADMIN, unitsPath(org), { fresh: true })
    await theirs.goto(unitsPath(org))
    await theirs.locator('[data-unit-new]').click()
    await expect(theirs.locator('[data-unit-name]')).toHaveValue('Quality')
    await dialog(theirs, 'new').getByRole('button', { name: en('common.cancel') }).click()
    await theirs.locator('[data-unit-new]').click()
    await expect(theirs.locator('[data-unit-name]')).toHaveValue('')
  })
})

test('answers get lost: the page reads that it is done and goes on, and nobody is asked about a change of their own', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/ERR_FAILED|status of 404/)
  const [europe, asia] = [await makeUnit(page.request, org, 'Europe'), await makeUnit(page.request, org, 'Asia')]
  const finance = await makeUnit(page.request, org, 'Finance', europe.id)
  const open = page.locator('dialog[open]')
  // the browser asks twice more by itself
  const line = await loseAnswers(page, new RegExp(`/studio/units/${finance.id}(?:/|$)`))
  await openUnit(page, org, finance.id)

  await page.locator('[data-rule-change="monthUsd"]').click()
  await page.locator('[data-rule-budget]').fill('4,000.50')
  await page.locator('[data-rule-save]').click()
  await expect(page.locator('[data-rule-said="monthUsd"]')).toBeVisible()
  await expect(page.locator('[data-unit-rule="monthUsd"] [data-rule-here]')).toContainText('4,000.50')
  await expect(open).toHaveCount(0)

  await page.locator('[data-limit-new]').click()
  await page.locator('[data-limit-amount]').fill('20')
  await page.locator('[data-rule-save]').click()
  await expect(page.locator('[data-limit-said="new"]')).toBeVisible()
  await expect(page.locator('[data-unit-limits="1"]')).toBeVisible()
  await expect(open).toHaveCount(0)

  await page.locator('[data-unit-rename]').click()
  await page.locator('[data-unit-name]').fill('Books')
  await page.locator('[data-unit-name]').press('Enter')
  await expect(said(page)).toHaveText(en('studio.unit.said.renamed'))
  await expect(page.locator('[data-unit-title]')).toHaveText('Books')
  await expect(open).toHaveCount(0)

  await page.locator('[data-unit-move]').click()
  await page.locator('[data-unit-select-to]').selectOption({ label: 'Asia' })
  await page.locator('[data-unit-move-send]').click()
  await expect(said(page)).toHaveText(say('studio.unit.said.moved', { name: 'Books' }))
  await expect(page.locator('[data-unit-above]')).toHaveText('Asia')
  await expect(open).toHaveCount(0)

  await page.locator('[data-unit-close]').click()
  await page.locator('[data-unit-close-send]').click()
  await expect(said(page)).toHaveText(say('studio.unit.said.closed', { name: 'Books' }))
  await expect(page).toHaveURL(new RegExp(`${unitsPath(org, asia.id)}$`))
  await expect(open).toHaveCount(0)
  expect(line.lost()).toBe(5 * 3)
})

test('the page reads itself again while somebody changes a unit: whoever was faster keeps what they wrote until the second one was told', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, ADMIN, 'admin')
  const [europe, asia] = [await makeUnit(page.request, org, 'Europe'), await makeUnit(page.request, org, 'Asia')]
  const finance = await makeUnit(page.request, org, 'Finance', europe.id)
  const at = { orgId: org.id, unitId: finance.id }
  const budget = async () => (await platformClient(page.request).call('studio.units.rules', { params: { orgId: org.id, place: finance.id } })).sets.find(({ layer }) => layer === 'given')!.rules.monthUsd
  const comesBack = async () => {
    const read = page.waitForEvent('requestfinished', (request) => request.method() === 'GET' && request.url().endsWith(`/units/${finance.id}/rules`))
    await page.evaluate(() => void window.dispatchEvent(new Event('focus')))
    await read
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }
  await openUnit(page, org, finance.id)
  await page.locator('[data-rule-change="monthUsd"]').click()
  await page.locator('[data-rule-budget]').fill('4,000')
  await as(browser, ADMIN, (theirs) => rule(theirs.request, org, finance.id, { monthUsd: '900' }))
  await comesBack()
  await page.locator('[data-rule-save]').click()
  await expect(refused(page, 'meanwhile')).toBeVisible()
  await expect(page.locator('[data-rule-budget]')).toHaveValue('4,000')
  expect(await budget()).toBe('900')
  await page.locator('[data-rule-save]').click()
  await expect(page.locator('[data-rule-said="monthUsd"]')).toBeVisible()
  expect(await budget()).toBe('4000')

  // a name: the first answer is lost, and it was a no
  await page.locator('[data-unit-rename]').click()
  await page.locator('[data-unit-name]').fill('Books')
  await as(browser, ADMIN, (theirs) => platformClient(theirs.request).call('studio.units.rename', { params: at, body: { name: 'Money', was: 'Finance' } }))
  consoleGuard.allow(/ERR_FAILED/)
  await loseAnswers(page, new RegExp(`/studio/units/${finance.id}(?:/move)?$`), 3)
  await page.locator('[data-unit-name]').press('Enter')
  await expect(dialog(page, 'rename').getByText(en('cloud.common.offline'))).toBeVisible()
  await expect(page.locator('[data-unit-title]')).toHaveText('Money')
  await page.locator('[data-unit-name]').press('Enter')
  await expect(refused(page, 'meanwhile')).toBeVisible()
  await expect(page.locator('[data-unit-title]')).toHaveText('Money')
  await page.locator('[data-unit-name]').press('Enter')
  await expect(page.locator('[data-unit-title]')).toHaveText('Books')

  // a place: who loses sight of it is asked for again
  await page.locator('[data-unit-move]').click()
  await page.locator('[data-unit-select-to]').selectOption({ label: 'Asia' })
  await expect(page.locator('[data-unit-changes=""]')).toBeVisible()
  await as(browser, ADMIN, (theirs) => platformClient(theirs.request).call('studio.units.move', { params: at, body: { to: null, was: europe.id } }))
  await page.locator('[data-unit-move-send]').click()
  await expect(refused(page, 'meanwhile')).toBeVisible()
  await expect(page.locator('[data-unit-above]')).toHaveCount(0)
  await page.locator('[data-unit-move-send]').click()
  await expect(page.locator('[data-unit-above]')).toHaveText('Asia')
  expect((await platformClient(page.request).call('studio.units.get', { params: at })).unit.parentId).toBe(asia.id)
})

test('when the units cannot be read, each place that needs them says so, and one press brings them back', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 500/)
  const [europe] = [await makeUnit(page.request, org, 'Europe'), await makeUnit(page.request, org, 'Asia')]
  const project = await makeProject(page.request, org, 'Refunds', refund)
  await put(page.request, org, project.id, europe.id)
  await setGaps(page.request, org, 'lib', true)
  const missing = page.locator('[data-field-missing]'), again = missing.getByRole('button', { name: en('common.retry') })
  let isBroken = false, broken: readonly RegExp[] = []
  await page.route(/\/api\/v1\//, (route) =>
    isBroken && route.request().method() === 'GET' && broken.some((one) => one.test(new URL(route.request().url()).pathname))
      ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'a word of the service', requestId: 'r-1' } } }) : route.continue())
  const UNITS = /\/studio\/units$/, WHO = /\/studio\/access$/, TEXTS = /\/studio\/texts$/
  const without = async (path: string, ...what: RegExp[]) => {
    ;[isBroken, broken] = [true, what]
    await page.goto(`/o/${org.slug}/studio${path}`)
  }

  await test.step('the projects: the choice of a unit and the way to the units', async () => {
    await without('', UNITS)
    await expect(missing).toContainText(en('studio.unit.filter.label'))
    await expect(page.locator('[data-studio-project-row]')).toHaveCount(1)
    await expect(missing).not.toContainText('a word of the service')
    await expectAccessible(page)
    // It fails once more, and stays said
    await again.click()
    await expect(again).toBeEnabled()
    isBroken = false
    await again.click()
    await expect(page.locator('[data-filter-unit]')).toBeVisible()
    await expect(missing).toHaveCount(0)
    await expect(page.getByRole('link', { name: en('studio.unit.title') })).toBeVisible()
  })

  await test.step('everything is missing: the one button of the page brings all of it', async () => {
    await without('', /\/studio(\/|$)/)
    const retry = page.locator('main').getByRole('button', { name: en('common.retry') })
    await expect(retry).toHaveCount(1)
    isBroken = false
    await retry.click()
    await expect(page.locator('[data-filter-unit]')).toBeVisible()
    await expect(page.locator('main').getByRole('button', { name: en('common.retry') })).toHaveCount(0)
  })

  await test.step('a new project: where it belongs, who sees it, and the texts that come with it', async () => {
    isBroken = false
    await page.goto(`/o/${org.slug}/studio`)
    await expect(page.locator('[data-studio-project-row]')).toHaveCount(1)
    ;[isBroken, broken] = [true, [UNITS, WHO, TEXTS]]
    await page.locator('[data-studio-new]').click()
    await expect(missing).toHaveCount(3)
    for (const key of ['studio.unit.belongs.label', 'studio.access.who.label', 'studio.texts.proposed.heading'] as const) await expect(missing.filter({ hasText: en(key) })).toHaveCount(1)
    isBroken = false
    // the line is back for all three of them
    await again.first().click()
    await expect(missing).toHaveCount(0)
    await expect(page.locator('[data-unit-select-new]')).toBeVisible()
    await expect(page.locator('[data-new-project-access]')).toBeVisible()
  })

  for (const [name, path] of [['a first wish', '/start'], ['a new text', '/texts/new'], ['a new skill', '/skills/new']] as const) {
    await test.step(name, async () => {
      await without(path, UNITS)
      await expect(missing).toContainText(en('studio.unit.belongs.label'))
      isBroken = false
      await again.click()
      await expect(page.locator('[data-unit-select-new]')).toBeVisible()
      await expect(missing).toHaveCount(0)
    })
  }

  await test.step('to which unit a project belongs: the way to move it reads them again', async () => {
    await without(`/projects/${project.id}/members`, UNITS)
    const belongs = page.locator('[data-belongs]')
    await expect(belongs).toContainText(say('studio.unit.belongs.to', { name: 'Europe' }))
    await belongs.locator('[data-unit-place]').click()
    await expect(missing).toContainText(en('studio.unit.move.to'))
    isBroken = false
    await again.click()
    await expect(page.locator('[data-unit-select-place]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(missing).toHaveCount(0)
  })

  await test.step('a chat that hears of findings: it would hear of all units', async () => {
    await setGaps(page.request, org, 'qua', true)
    await without('/findings/messages', UNITS)
    await page.locator('[data-chat-add]').first().click()
    await expect(missing).toContainText(en('studio.findings.chat.unit'))
    await expect(page.locator('[data-chat-unit]')).toHaveCount(0)
    isBroken = false
    await again.click()
    await expect(page.locator('[data-chat-unit]')).toBeVisible()
    await expect(missing).toHaveCount(0)
  })
})

test('@speed of 1,000 units and 500 projects, as many as there can be, the right ones are found, and the pages stay quick', async ({ page, org }) => {
  test.slow()
  const ofOrg = { orgId: org.id }
  const id = (kind: number, n: number) => `01920000-0000-7000-800${kind}-${String(n).padStart(12, '0')}`
  const europe = await makeUnit(page.request, org, 'Europe')
  const project = await makeProject(page.request, org, 'Refunds', refund)
  // As many as there can be, as the service answers them: its own time for 500 units is measured in units.integration.ts
  const client = platformClient(page.request)
  const list: StudioUnitList = await client.call('studio.units.list', { params: ofOrg })
  expect(list.limit).toBe(1_000)
  const units = [...list.units, ...Array.from({ length: list.limit - 1 }, (_, n) => ({ ...list.units[0]!, id: id(1, n), name: `Plant ${String(n).padStart(3, '0')}`, parentId: n < 20 ? europe.id : id(1, n % 20) }))]
  await page.route(`**/orgs/${org.id}/studio/units`, (route) => route.fulfill({ json: { ...list, units } }))
  const answer = await client.call('studio.projects.list', { params: ofOrg })
  expect(answer.projects.map((one) => one.id)).toEqual([project.id])
  const projects: StudioProject[] = [...answer.projects, ...Array.from({ length: 499 }, (_, n) => ({ ...answer.projects[0]!, id: id(2, n), title: `Project ${n}`, unit: { id: id(1, n), name: `Plant ${String(n).padStart(3, '0')}`, may: 'manage' as const } }))]
  await page.route(`**/orgs/${org.id}/studio/projects*`, (route) => route.fulfill({ json: { ...answer, projects } }))
  const took: Record<'units' | 'start', number[]> = { units: [], start: [] }
  const counts = await budgetCounts(page)
  /** From the press to what the page is there for. */
  const press = (link: Locator, ready: string) => link.evaluate((element: HTMLElement, wanted) => new Promise<number>((done) => {
    const from = performance.now()
    const look = () => (document.querySelector(wanted) ? done(performance.now() - from) : requestAnimationFrame(look))
    element.click()
    look()
  }), ready)
  await page.goto(`/o/${org.slug}/studio`)
  // the first visit of each compiles it in the development build, and does not count
  for (let look = 0; look <= (counts ? 20 : 2); look++) {
    const units = await press(page.locator('main').getByRole('link', { name: say('studio.unit.title') }), '[data-unit-pane="company"][data-ready]')
    const start = await press(page.locator('main').getByRole('link', { name: say('studio.project.back') }), '[data-studio-projects="500"]')
    if (look > 0) for (const [what, ms] of [['units', units], ['start', start]] as const) took[what].push(ms)
  }
  for (const [what, times] of Object.entries(took)) {
    test.info().annotations.push({ type: `${what}: opened, p95`, description: `${percentile(times, 0.95)} ms (${times.map(Math.round).join(', ')})` })
    if (counts) expect(percentile(times, 0.95), what).toBeLessThan(1_000)
  }

  await page.goto(unitsPath(org, europe.id))
  await page.locator('[data-unit-find]').fill('plant 04')
  // 040 to 049, and 004, 104 to 904
  await expect(page.locator('[data-unit-found="20"]')).toBeVisible()
  await expect(page.locator('[data-units-tree] li')).toHaveCount(20)
  await expect(link(page, 'Plant 047')).toContainText('Europe / Plant 007')
  await page.locator('[data-unit-find]').fill('nothing like this')
  await expect(page.locator('[data-unit-found="0"]')).toHaveText(say('studio.unit.tree.found_other', { number: '0' }))
})

test('the whole way with the keyboard, Escape closes what was opened last, and the focus is never lost', async ({ page, org, addMember }) => {
  test.slow()
  await addMember(org, EDITOR, 'editor')
  const hands = new Hands(page, false)
  await page.goto(unitsPath(org))
  await hands.press(page.locator('[data-unit-new]'))
  await page.keyboard.type('Europe')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-unit-title]')).toHaveText('Europe')
  await hands.press(page.locator('[data-unit-new]'))
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('[data-unit-new]')).toBeFocused()
  await hands.press(page.locator('[data-unit-new]'))
  await page.keyboard.type('Finance')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-unit-title]')).toHaveText('Finance')
  // the tree: closed and opened again
  const below = page.locator('[data-unit-open]')
  await hands.press(below)
  await expect(below).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Enter')
  await expect(below).toHaveAttribute('aria-expanded', 'true')
  await expect(below).toBeFocused()

  await hands.press(people(page, 'administrators').locator('[data-unit-add]'))
  await page.keyboard.type('eddie')
  await expect(page.locator('[data-who-option]').filter({ hasText: 'Eddie Editor' })).toBeVisible()
  await page.keyboard.press('Enter')
  await hands.press(page.locator('[data-unit-add-send]'))
  await expect(people(page, 'administrators').locator('[data-unit-entry]')).toContainText(['Eddie Editor'])
  await expect(people(page, 'administrators').locator('[data-unit-add]')).toBeFocused()
  await hands.press(page.locator('[data-rule-change="monthUsd"]'))
  await page.keyboard.type('120')
  await page.keyboard.press('Enter')
  await expect(tile(page, 'month')).toHaveText(say('studio.unit.tile.usedOf', { used: '0', budget: '120' }))
  await expect(page.locator('[data-rule-change="monthUsd"]')).toBeFocused()
  await hands.press(people(page, 'administrators').locator('[data-unit-take]'))
  await expect(people(page, 'administrators').locator('[data-unit-entry]')).toHaveCount(0)
  await expect(people(page, 'administrators').getByRole('heading', { level: 2 })).toBeFocused()
  await hands.press(page.locator('[data-unit-close]'))
  await expect(page.locator('[data-unit-changes]')).toBeVisible()
  await hands.press(page.locator('[data-unit-close-send]'))
  await expect(page.locator('[data-unit-title]')).toHaveText('Europe')
  // nothing slides for whoever does not want it
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.locator('[data-units-tree]')).toBeVisible()
})

test('with the switch off nothing of it shows, and what belongs to a unit stays its own', async ({ page, org, addMember, browser }) => {
  await addMember(org, EDITOR, 'editor')
  const europe = await makeUnit(page.request, org, 'Europe')
  const project = await makeProject(page.request, org, 'Refunds of Europe', refund)
  await put(page.request, org, project.id, europe.id)
  await setGaps(page.request, org, 'org', false)
  await page.goto(`/o/${org.slug}/studio`)
  await expect(page.locator(`[data-studio-project-row="${project.id}"]`)).toBeVisible()
  await expect(page.locator('[data-studio-units-link], [data-filter-unit], [data-unit-mark]')).toHaveCount(0)
  await page.goto(unitsPath(org))
  await expect(page.locator('[data-studio-units]')).toHaveCount(0)
  await as(browser, EDITOR, async (his) => {
    await his.goto(projectPath(org, project))
    await expect(his.locator('main')).toContainText(en('web.shell.notFound.description'))
  })
  await setGaps(page.request, org, 'org', true)
})
