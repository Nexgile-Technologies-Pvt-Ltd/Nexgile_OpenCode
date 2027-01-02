/**
 * DPH-3, the list of cases on the Templates page of a project's settings, on the local stack: a fresh organisation for each
 * test, with the switch `specs.full_depth` on for it alone. The rules of the list are tested in
 * `apps/platform-api/src/specs/requirement-cases/__tests__/`; here is what a person sees and does.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { REQUIREMENT_CASE_LIMITS, type RequirementCaseList } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { Finger, middleOf } from '../support/finger.ts'
import { OFFLINE_ERRORS } from '../support/guards.ts'
import { sideways } from '../support/sideways.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, isInDepth, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { dragInSteps } from './support/drag.ts'
import { liesOver } from './support/lies-over.ts'

const ADMIN = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const C = 'specs.project.cases'

const cases = (page: Page) => page.locator('[data-requirement-cases]')
const rows = (page: Page) => page.locator('[data-case]')
const row = (page: Page, id: string) => page.locator(`[data-case="${id}"]`)
const names = (page: Page) => page.locator('[data-case-name]')
const field = (page: Page, name: string) => page.locator(`[data-case-field="${name}"]`)
const dialog = (page: Page) => page.locator('[data-settings-dialog="requirement-case"]')

async function openCases(page: Page, team: SpecsTeam, key: string, count = 13): Promise<void> {
  await page.goto(`${specsPaths.project(team.orgSlug, key)}/settings/templates?tab=feature`)
  await expect(rows(page)).toHaveCount(count)
}
const listOf = (team: SpecsTeam, projectId: string): Promise<RequirementCaseList> => clientOf(team).call('specs.requirementCases.get', { params: { orgId: team.orgId, projectId } })
async function choose(page: Page, of: Locator, action: string): Promise<void> {
  await of.locator('[data-row-menu]').click()
  await page.locator(`[data-row-action="${action}"]`).click()
}
async function addCase(page: Page, name: string, question = 'What happens then?'): Promise<void> {
  await page.locator('[data-case-add]').click()
  await field(page, 'name').fill(name)
  await field(page, 'question').fill(question)
  await page.locator('[data-case-save]').click()
  await expect(dialog(page)).toHaveCount(0)
}

test('two cases off, an own one at the top, reload; it is deleted and comes back', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await setFlag('specs.full_depth', '--allow-org', team.orgSlug)
  const project = await createProject(team, { name: 'Invoices', key: 'INV' })
  await openCases(page, team, 'INV')
  await expect(cases(page).getByRole('heading')).toHaveText(en(`${C}.title`))
  await expect(names(page).first()).toHaveText('Normal way')
  await expectNoSeriousViolations(page)

  for (const id of ['dates_languages', 'taken_back']) {
    await row(page, id).getByRole('switch').click()
    await expect(row(page, id).locator('[data-case-off]')).toHaveText(en(`${C}.offHere`))
  }
  await addCase(page, 'Works without a network')
  const own = rows(page).last()
  await expect(own).toContainText('Works without a network (ours)')
  const id = (await own.getAttribute('data-case'))!
  await row(page, id).locator('[data-case-grip]').press('Home')
  await expect(names(page).first()).toHaveText('Works without a network')
  await expect(row(page, id).locator('[data-case-grip]')).toBeFocused()

  await expect.poll(async () => (await listOf(team, project.id)).cases[0]?.name).toBe('Works without a network')
  await page.reload()
  await expect(names(page).first()).toHaveText('Works without a network')
  await expect(page.locator('[data-case-off]')).toHaveCount(2)
  expect((await listOf(team, project.id)).cases.filter((x) => !x.on).map((x) => x.id)).toEqual(['taken_back', 'dates_languages'])

  // deleted, with the way back beside it, and later from the list of what was deleted
  await choose(page, row(page, id), 'delete')
  await expect(rows(page)).toHaveCount(13)
  await expect(row(page, 'normal_way').locator('[data-case-open]')).toBeFocused()
  await expect(page.locator('[data-case-undo]')).toBeInViewport()
  await page.locator('[data-case-undo]').click()
  await expect(rows(page)).toHaveCount(14)
  await choose(page, row(page, id), 'delete')
  await expect(rows(page)).toHaveCount(13)
  await page.reload()
  await page.locator('[data-cases-deleted] summary').click()
  await page.locator(`[data-case-take-back="${id}"]`).click()
  await expect(names(page).last()).toHaveText('Works without a network')
  await expect(page.locator('[data-cases-deleted]')).toHaveCount(0)
})

test('reworded and ours again; two of one name; too long; the grip by mouse and by keys', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await setFlag('specs.full_depth', '--allow-org', team.orgSlug)
  const project = await createProject(team, { name: 'Invoices', key: 'INV' })
  await openCases(page, team, 'INV')

  // the name opens the words; a name that another case has, and one that is too long, are told beside the field
  await row(page, 'done_twice').locator('[data-case-open]').click()
  await expect(field(page, 'question')).not.toHaveValue('')
  await field(page, 'name').fill('  normal   WAY ')
  await page.locator('[data-case-save]').click()
  await expect(dialog(page)).toContainText(en(`${C}.nameTaken`))
  await expect(field(page, 'name')).toBeFocused()
  await field(page, 'name').fill('x'.repeat(REQUIREMENT_CASE_LIMITS.nameChars + 1))
  await expect(dialog(page)).toContainText('1 too many')
  await field(page, 'name').fill('Pressed twice')
  await page.locator('[data-case-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(row(page, 'done_twice').locator('[data-case-name]')).toHaveText('Pressed twice')
  await expect(row(page, 'done_twice')).not.toContainText(en(`${C}.ownMark`))
  await choose(page, row(page, 'done_twice'), 'ours')
  await expect(row(page, 'done_twice').locator('[data-case-name]')).toHaveText('Done twice')

  // with the mouse, then from the keyboard alone, then from the menu
  await dragInSteps(page, row(page, 'no_right').locator('[data-case-grip]'), row(page, 'normal_way').locator('[data-case-grip]'))
  await expect(names(page).first()).toHaveText('No right')
  const grip = row(page, 'no_right').locator('[data-case-grip]')
  await grip.focus()
  await page.keyboard.press('ArrowDown')
  await expect(names(page).nth(1)).toHaveText('No right')
  await expect(grip).toBeFocused()
  await expect(cases(page).locator('p[role="status"]')).toHaveText(en(`${C}.moved`, { name: 'No right', place: 2, count: 13 }))
  await page.keyboard.press('End')
  await expect(names(page).last()).toHaveText('No right')
  await page.keyboard.press('ArrowDown') // the last one stays the last
  await expect(names(page).last()).toHaveText('No right')
  await choose(page, row(page, 'no_right'), 'up')
  await expect(names(page).nth(11)).toHaveText('No right')
  await expect.poll(async () => (await listOf(team, project.id)).cases.map((x) => x.id).indexOf('no_right')).toBe(11)

  // everything given up: the list is Nexgile's again, in its order
  await page.locator('[data-cases-give-up]').click()
  await page.getByRole('dialog').getByRole('button', { name: en(`${C}.giveUp.ours`) }).click()
  await expect(page.locator('[data-cases-whose="product"]')).toBeVisible()
  await expect(names(page).nth(5)).toHaveText('No right')
  expect((await listOf(team, project.id)).from).toBe('product')
})

test('a list for the whole organisation; who may only read sees no control', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'editor' }, { email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  await setFlag('specs.full_depth', '--allow-org', team.orgSlug)
  const one = await createProject(team, { name: 'Invoices', key: 'INV' })
  const two = await createProject(team, { name: 'Payments', key: 'PAY' })
  await addProjectMember(team, one.id, ADMIN, 'admin')
  await addProjectMember(team, one.id, EDITOR, 'editor')
  await addProjectMember(team, one.id, VIEWER, 'viewer')

  await openCases(page, team, 'INV')
  await row(page, 'dates_languages').getByRole('switch').click()
  await addCase(page, 'Works without a network')
  await page.locator('[data-cases-give]').click()
  await page.getByRole('dialog').getByRole('button', { name: en(`${C}.give.confirm`) }).click()
  await expect(page.locator('[data-cases-whose="organisation"]')).toContainText(en(`${C}.whose.followsOrg`))
  const other = await listOf(team, two.id)
  expect(other.from).toBe('organisation')
  expect(other.cases.at(-1)?.name).toBe('Works without a network')

  // an admin of the project alone changes the project's list, and gives nothing to the organisation
  const admin = team.people[ADMIN]!.page
  await openCases(admin, team, 'INV', 14)
  await row(admin, 'taken_back').getByRole('switch').click()
  await expect(admin.locator('[data-cases-whose="project"]')).toBeVisible()
  await expect(admin.locator('[data-cases-give-up]')).toHaveText(en(`${C}.giveUp.org`))
  await expect(admin.locator('[data-cases-give]')).toHaveCount(0)

  for (const email of [EDITOR, VIEWER]) {
    const reader = team.people[email]!.page
    await openCases(reader, team, 'INV', 14)
    await expect(reader.locator('[data-case-switch], [data-case-grip], [data-case-add], [data-cases-give-up], [data-requirement-cases] [data-row-menu]')).toHaveCount(0)
    await expect(reader.locator('[data-case-off]')).toHaveCount(2)
    await expect(cases(reader)).toContainText(en(`${C}.readOnly`))
    // the question is there to read, not to write
    await row(reader, 'normal_way').locator('[data-case-open]').click()
    await expect(dialog(reader)).toContainText('What happens, step by step')
    await expect(reader.locator('[data-case-field], [data-case-save]')).toHaveCount(0)
    await reader.keyboard.press('Escape')
    await expect(row(reader, 'normal_way').locator('[data-case-open]')).toBeFocused()
  }
})

test('two people at once; an answer that is slow, that fails, that is lost; without a network; the switch off', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'editor' }])
  await setFlag('specs.full_depth', '--allow-org', team.orgSlug)
  const project = await createProject(team, { name: 'Invoices', key: 'INV' })
  await addProjectMember(team, project.id, ADMIN, 'admin')
  const admin = team.people[ADMIN]!
  await openCases(page, team, 'INV')
  const LIST = '**/requirement-cases*'
  consoleGuard.allow(/requirement-cases/)
  consoleGuard.allow(OFFLINE_ERRORS)
  consoleGuard.allow(/status of (409|500)/)

  // somebody else changes the list while a dialog is open: the words typed stay, and the page shows the list as it is
  await page.locator('[data-case-add]').click()
  await field(page, 'name').fill('Works without a network')
  await field(page, 'question').fill('What then?')
  let quiet = true
  await page.route(LIST, (route) => (quiet && route.request().method() === 'GET' ? route.abort() : route.continue()))
  await openCases(admin.page, team, 'INV')
  await row(admin.page, 'taken_back').getByRole('switch').click()
  await expect.poll(async () => (await listOf(team, project.id)).from).toBe('project')
  quiet = false
  await page.locator('[data-case-save]').click()
  await expect(dialog(page).or(rows(page).nth(13)).first()).toBeVisible()
  if ((await dialog(page).count()) > 0) {
    await expect(dialog(page)).toContainText(en(`${C}.changedMeanwhile`))
    await expect(field(page, 'question')).toHaveValue('What then?')
    await page.locator('[data-case-save]').click()
  }
  await expect(rows(page)).toHaveCount(14)
  await expect(row(page, 'taken_back').locator('[data-case-off]')).toBeVisible()
  // the other page follows by itself
  await expect(rows(admin.page)).toHaveCount(14)
  await page.unroute(LIST)

  // slow: every press is seen at once, and what is pressed meanwhile goes along
  let sent = 0
  await page.route(LIST, async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    sent++
    await new Promise((done) => setTimeout(done, 1_500))
    return route.continue()
  })
  for (const id of ['normal_way', 'other_ways', 'nothing_yet', 'wrong_input']) await row(page, id).getByRole('switch').click()
  await expect(row(page, 'wrong_input').locator('[data-case-off]')).toBeVisible()
  await expect.poll(async () => (await listOf(team, project.id)).cases.filter((x) => !x.on).length, { timeout: 20_000 }).toBe(5)
  expect(sent).toBe(2)
  await page.unroute(LIST)

  // 500: the list is as it was, with the reason, and one press does it again
  let isBroken = true
  await page.route(LIST, (route) => (isBroken && route.request().method() === 'PUT' ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"made up"}}' }) : route.continue()))
  await row(page, 'no_right').getByRole('switch').click()
  const again = cases(page).getByRole('button', { name: en('specs.project.retry') })
  await expect(again).toBeInViewport()
  await expect(row(page, 'no_right').getByRole('switch')).toBeChecked()
  isBroken = false
  await again.click()
  await expect(row(page, 'no_right').getByRole('switch')).not.toBeChecked()
  await expect(again).toHaveCount(0)
  await page.unroute(LIST)

  // saved, but the answer was lost: doing it again makes no second change
  let isLost = true
  await page.route(LIST, async (route) => {
    if (!isLost || route.request().method() !== 'PUT') return route.continue()
    isLost = false
    await route.fetch()
    return route.abort()
  })
  await addCase(page, 'In the dark', 'Is it readable at night?').catch(() => undefined)
  if ((await dialog(page).count()) > 0) await page.locator('[data-case-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect.poll(async () => (await listOf(team, project.id)).cases.filter((x) => x.name === 'In the dark').length).toBe(1)
  await expect(rows(page)).toHaveCount(15)
  await page.unroute(LIST)

  // without a network nothing is lost, and nothing is claimed
  await page.context().setOffline(true)
  await row(page, 'done_twice').getByRole('switch').click()
  await expect(again).toBeVisible({ timeout: 30_000 })
  await expect(row(page, 'done_twice').getByRole('switch')).toBeChecked()
  await page.context().setOffline(false)
  await again.click()
  await expect(row(page, 'done_twice').getByRole('switch')).not.toBeChecked()

  // the switch goes off: the templates are as they were before it, and nothing of the list is lost
  // the page that is open may ask once more at that moment, and is refused
  consoleGuard.allow(/\/templates\/feature$/)
  await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
  // a page that opens before the service has read the switch again asks for what it is refused a moment later
  await expect.poll(() => isInDepth(team), { timeout: 60_000 }).toBe(false)
  await page.reload()
  await expect(page.locator('[data-template-editor], [data-settings-tab="templates"]').first()).toBeVisible()
  await expect(cases(page)).toHaveCount(0)
})

test('light and dark, a phone and a finger, a list that is long', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  await setFlag('specs.full_depth', '--allow-org', team.orgSlug)
  const project = await createProject(team, { name: 'Invoices', key: 'INV' })
  const at = { orgId: team.orgId, projectId: project.id }
  const list = await listOf(team, project.id)
  const own = Array.from({ length: 20 }, (_, n) => ({ id: randomUUID(), on: n % 3 !== 0, name: n === 0 ? 'Zahlungsbedingungen'.repeat(4) : `Case of our own number ${n + 1}`, question: 'What does a person see and do then?', example: '', notNeeded: '' }))
  await clientOf(team).call('specs.requirementCases.put', { params: at, body: { version: list.version, cases: [...list.cases.map((x) => ({ id: x.id, on: x.on })), ...own] } })
  await openCases(page, team, 'INV', 33)
  await expect(page.locator('[data-case-add]')).toBeDisabled()
  await expect(cases(page)).toContainText(en('specs.refusals.limits.ownCases', { max: 20 }))
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [1440, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await cases(page).scrollIntoViewIfNeeded()
      expect(await sideways(page), `${colorScheme} ${width}`).toEqual([])
      if (colorScheme === 'light') expect(await liesOver(page), `${width}`).toEqual([])
      if (width === 1440 || width === 320) await expectNoSeriousViolations(page, { include: '[data-requirement-cases]' })
    }
  }

  // with a finger that rests on the grip
  const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const small = await phone.newPage()
  await openCases(small, team, 'INV', 33)
  await row(small, 'other_ways').scrollIntoViewIfNeeded()
  const finger = await Finger.on(small)
  await finger.carry(await middleOf(row(small, 'other_ways').locator('[data-case-grip]')), await middleOf(row(small, 'wrong_input').locator('[data-case-grip]')))
  await expect(names(small).nth(3)).toHaveText('Every other way')
  await phone.close()
})

test('a press on a switch is seen at once @speed', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await setFlag('specs.full_depth', '--allow-org', team.orgSlug)
  await createProject(team, { name: 'Invoices', key: 'INV' })
  await openCases(page, team, 'INV')
  const press = await page.evaluate(async () => {
    const times: number[] = []
    for (const one of [...document.querySelectorAll<HTMLInputElement>('[data-case-switch]')].slice(0, 9)) {
      const began = performance.now()
      one.click()
      await new Promise<void>((done) => requestAnimationFrame(() => done()))
      times.push(performance.now() - began)
    }
    return times.sort((a, b) => a - b)[4]!
  })
  expect(press).toBeLessThan(100)
})
