/**
 * SHL-2 (#1872): the five numbers at the top of a project's home, on the local stack.
 *
 * - The made-up shop (`bigProject()`): each number is pressed and its list has exactly that many lines; so has each choice above
 *   the list. Screens before: no numbers, and the address of a list is the not-found page.
 * - Accepting a suggestion, finishing an item and adding a test change their number within 5 seconds, without a reload.
 * - A new project says "Not used yet" five times. A Viewer has the same numbers, somebody with a part of the project those of the
 *   part and no word of Feedback; somebody of another organisation gets 404.
 * - One number fails: the other four are there, and Try again pressed twice asks once. The whole answer fails, and it takes 3
 *   seconds. A list that fails says so.
 * - From 320 to 1920 pixels and with large letters nothing is cut or lies over another; axe finds nothing serious, light and dark; by
 *   keyboard; a reload and a second tab show the same.
 */
import type { Locator, Page } from '@playwright/test'
import type { ProjectStage } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signedInRequestContext } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { steady } from '../support/waits.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, setNewScreens, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { seedDocument } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const SUPPLIER = 'member@acme.test'
const LIVE = { timeout: 5_000 }
const STAGES: readonly ProjectStage[] = ['requirements', 'designs', 'work', 'tests', 'feedback']

const stages = (page: Page) => page.locator('[data-stages="ready"]')
const cell = (page: Page, stage: ProjectStage) => page.locator(`[data-stage="${stage}"]`)
const link = (page: Page, stage: ProjectStage) => page.locator(`[data-stage-link="${stage}"]`)
const number = (page: Page, stage: ProjectStage) => cell(page, stage).locator('[data-stage-number]')
const numbers = (page: Page) => page.locator('[data-stage]').evaluateAll((cells) => cells.map((c) => (c.querySelector('[data-stage-number]') ?? c.querySelector('[data-stage-state] *'))?.textContent ?? ''))
const said = async (page: Page, stage: ProjectStage) => ((await cell(page, stage).innerText()).split('\n').map((s) => s.trim()).filter(Boolean)).join(' | ')

/** The lines of the list that is open, each of them loaded. */
async function lines(page: Page, stage: ProjectStage): Promise<number> {
  if (stage === 'work') {
    // it stands in groups, and those that are finished may be folded
    const items = page.locator('[data-work-list] [data-work-item-row]')
    const folded = page.locator('[data-work-list] [data-list-fold][aria-expanded="false"]')
    await expect(items.or(folded).first()).toBeVisible()
    while (await folded.count()) await folded.first().click()
    return steady(() => items.count(), 500)
  }
  if (stage === 'feedback') {
    await expect(page.locator('[data-feedback-table]')).toBeVisible()
    return page.locator('[data-feedback-row]').count()
  }
  const more = page.locator('[data-stage-more]')
  await expect(page.locator('[data-stage-rows], [data-stage-empty]')).toBeVisible()
  while (await more.count()) {
    const before = await page.locator('[data-stage-rows]').getAttribute('data-stage-rows')
    await more.click()
    await expect(page.locator('[data-stage-rows]')).not.toHaveAttribute('data-stage-rows', before!)
  }
  if (await page.locator('[data-stage-empty]').count()) return 0
  return Number(await page.locator('[data-stage-rows]').getAttribute('data-stage-rows'))
}

const home = (team: SpecsTeam, key: string) => specsPaths.project(team.orgSlug, key)
const requirements = (criteria: readonly string[]) =>
  ['# Requirements Document', '', '## Introduction', '', 'Customers find their basket again.', '', '## Requirements', '', '### Requirement 1: The basket survives', '', '**User Story:** As a customer, I want to keep my basket, so that I need not search again.', '', '#### Acceptance Criteria', '',
    ...criteria.map((c, i) => `${i + 1}. ${c}`), ''].join('\n')

test('the made-up shop: each number is pressed and its list has as many lines; each choice above a list too; without the new screens neither is there', async ({ page, bigProject, consoleGuard }) => {
  test.setTimeout(240_000)
  const shop = await bigProject()
  const { team } = shop
  const url = home(team, shop.project.key)
  const list = `${url}/progress/requirements`
  await setNewScreens(team, false)
  await openShown(page, team, url, page.locator('[data-project-name]'))
  await expect(page.locator('[data-specs-view]').or(page.locator('[data-specs-list]')).first()).toBeVisible()
  await expect(page.locator('[data-stages]')).toHaveCount(0)
  consoleGuard.allow(/status of 404/)
  await openShown(page, team, list, page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') }))

  await setNewScreens(team, true)
  await openShown(page, team, url, stages(page))
  // counted by hand in what the shop is made of
  expect((await said(page, 'work')).split(' | ').slice(1).join(' ')).toBe('14 of 22 done 3 in progress, 1 blocked')
  await expect(number(page, 'feedback')).toHaveText('14')

  for (const stage of STAGES) {
    await openShown(page, team, url, stages(page))
    const shown = Number((await number(page, stage).textContent())!.replaceAll(',', ''))
    await link(page, stage).click()
    await expect(page).toHaveURL(/\/(progress|items|feedback)/)
    // while nothing of a part is done its number is 0 and the cell opens all of it
    const isWhole = !/done|days/.test(new URL(page.url()).search)
    const count = await lines(page, stage)
    if (isWhole) expect([stage, shown]).toEqual([stage, 0])
    else expect([stage, count]).toEqual([stage, shown])
    if (stage !== 'requirements' && stage !== 'designs' && stage !== 'tests') continue
    const choices = await page.locator('[data-stage-count]').evaluateAll((all) => all.map((c) => [(c.closest('[data-stage-show]') as HTMLElement).dataset.stageShow!, Number((c as HTMLElement).dataset.stageCount)] as const))
    expect(choices.length).toBeGreaterThanOrEqual(3)
    for (const [show, n] of choices) {
      await page.locator(`[data-stage-show="${show}"]`).click()
      await expect(page.locator(`[data-stage-show="${show}"]`)).toHaveAttribute('aria-current', 'page')
      await expect.poll(() => lines(page, stage), `${stage} ${show}`).toBe(n)
    }
  }
})

/** A project where one line of the starter text is left, an item is open and a criterion has no test. */
async function small(team: SpecsTeam, key: string) {
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Storefront checkout', key })
  const params = { orgId: team.orgId, projectId: project.id }
  const spec = await createSpec(team, project.id, { name: 'Saved basket', type: 'feature' })
  const document = spec.documents.find((d) => d.kind === 'requirements')!.id
  await seedDocument(team, document, `${requirements(['WHEN a customer signs in THE SYSTEM SHALL keep the basket', 'WHEN a price has changed THE SYSTEM SHALL say so'])}\nStill to say: <trigger>\n`)
  const item = await client.call('specs.workItems.create', { params, body: { title: 'Merge the older basket' } })
  return { project, params, spec, document, item }
}

test('a suggestion accepted, an item finished and a test added change their number within 5 seconds, without a reload', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  await setNewScreens(team, true)
  const { project, params, spec, document, item } = await small(team, 'LIVE')
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const editor = clientOf(team, team.people[EDITOR])
  await openShown(page, team, home(team, project.key), stages(page))
  await page.evaluate(() => void ((window as unknown as { still: boolean }).still = true))
  expect(await Promise.all(STAGES.slice(0, 4).map((stage) => said(page, stage)))).toEqual([
    'Requirements | 0 | of 1 page written',
    `Designs | ${en('specs.project.stages.unused')} | ${en('specs.project.stages.designs.for')}`,
    'Work | 0 | of 1 done',
    'Tests | 0 | of 2 criteria | 2 criteria have no test',
  ])

  const suggestion = await editor.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: document }, body: { kind: 'replace', anchor: { quote: { exact: '<trigger>' } }, text: 'nothing' } })
  await clientOf(team).call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: suggestion.id } })
  await expect(number(page, 'requirements')).toHaveText('1', LIVE)

  await editor.call('specs.workItems.update', { params: { orgId: team.orgId, key: item.key }, body: { version: item.version, status: 'done' } })
  await expect(number(page, 'work')).toHaveText('1', LIVE)

  const { testCase } = await editor.call('specs.testCases.create', { params, body: { title: 'The basket is there', steps: [{ action: 'Sign in', expected: 'The basket is there' }], status: 'active', criteria: [`${spec.slug}:1.1`] } })
  await expect(number(page, 'tests')).toHaveText('1', LIVE)
  await expect(cell(page, 'tests').locator('[data-stage-note]')).toHaveText('1 criterion has no test')
  // …and back: a deleted test is counted no more
  await clientOf(team).call('specs.testCases.delete', { params: { orgId: team.orgId, caseId: testCase.id } })
  await expect(number(page, 'tests')).toHaveText('0', LIVE)

  await editor.call('specs.comments.createThread', { params: { orgId: team.orgId, documentId: document }, body: { anchor: { type: 'document' }, body: 'How long is a basket kept?', kind: 'missing' } })
  await expect(cell(page, 'requirements').locator('[data-stage-note]')).toHaveText('1 has open flags', LIVE)
  expect(await page.evaluate(() => (window as unknown as { still?: boolean }).still), 'no reload').toBe(true)
})

test('a new project uses none of the five; a Viewer has the numbers of the Owner; with a part of the project they are of that part and Feedback is not named; another organisation gets 404', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }, { email: SUPPLIER, orgRole: 'editor' }])
  await setNewScreens(team, true)
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Storefront checkout', key: 'NEWP' })
  const params = { orgId: team.orgId, projectId: project.id }
  const url = home(team, project.key)
  await openShown(page, team, url, stages(page))
  for (const stage of STAGES) {
    await expect(cell(page, stage)).toHaveAttribute('data-stage-state', 'unused')
    await expect(cell(page, stage)).toContainText(en('specs.project.stages.unused'))
    await expect(cell(page, stage)).toContainText(en(`specs.project.stages.${stage}.for`))
    await expect(link(page, stage)).toBeVisible()
  }
  await expect(page.locator('[data-stage-bar]')).toHaveCount(0)
  expect(await stages(page).innerText()).not.toMatch(/NaN|Infinity|\d/)

  // ten specs, three of them of the feature Shipping
  const feature = await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', title: 'Shipping', name: 'shipping' } })
  for (let n = 0; n < 10; n++) {
    const spec = await client.call('specs.specs.create', { params, body: { name: n < 3 ? `Parcel ${n}` : `Secret ${n}`, type: 'feature', flow: 'requirements-first', ...(n < 3 ? { features: [feature.id] } : {}) } })
    if (n % 2 === 0) await seedDocument(team, spec.documents.find((d) => d.kind === 'requirements')!.id, requirements(['WHEN a parcel is sent THE SYSTEM SHALL say so']))
  }
  await client.call('specs.feedback.submit', { params, body: { title: 'Secret wish', body: 'More discounts' } })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await client.call('specs.areas.put', { params: { ...params, userId: userIdOf(team, SUPPLIER) }, body: { role: 'editor', documentIds: [feature.id] } })

  await openShown(page, team, url, stages(page))
  await expect(number(page, 'requirements')).toHaveText('5')
  const viewer = team.people[VIEWER]!
  await openShown(viewer.page, team, url, stages(viewer.page))
  expect(await numbers(viewer.page)).toEqual(await numbers(page))

  const supplier = team.people[SUPPLIER]!
  await openShown(supplier.page, team, url, stages(supplier.page))
  await expect(cell(supplier.page, 'feedback')).toHaveCount(0)
  await expect(supplier.page.locator('[data-stage]')).toHaveCount(4)
  expect(await said(supplier.page, 'requirements')).toBe('Requirements | 2 | of 4 pages written')
  await link(supplier.page, 'requirements').click()
  expect(await lines(supplier.page, 'requirements')).toBe(2)
  await supplier.page.locator('[data-stage-show="all"]').click()
  await expect.poll(() => lines(supplier.page, 'requirements')).toBe(4)
  await expect(supplier.page.locator('[data-stage-page]')).not.toContainText('Secret')

  const { request } = await signedInRequestContext('member@globex.test')
  try {
    for (const path of ['home', 'stages/requirements', 'stages/tests?show=done']) {
      const response = await request.get(`/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/${path}`)
      expect(response.status(), path).toBe(404)
      expect(await response.text(), path).not.toMatch(/Storefront|NEWP|Parcel/)
    }
  } finally {
    await request.dispose()
  }
})

test('one number that fails offers Try again and asks once for two presses; the whole answer fails or takes 3 seconds; a list that fails says so', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(120_000)
  consoleGuard.allow(/status of 503/)
  const team = await specsTeam(browser, [])
  await setNewScreens(team, true)
  const { project } = await small(team, 'FAIL')
  const url = home(team, project.key)
  const answer = `**/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/home`
  const down = { status: 503, json: { error: { code: 'unavailable', message: 'Unavailable', requestId: 'e2e' } } }

  let asked = 0
  let isBroken = true
  await page.route(answer, async (route) => {
    asked += 1
    const response = await route.fetch()
    const body = (await response.json()) as { stages: Record<string, unknown> }
    if (isBroken) body.stages.tests = { state: 'failed' }
    else await new Promise((done) => setTimeout(done, 1_000))
    await route.fulfill({ response, json: body })
  })
  await openShown(page, team, url, stages(page))
  await expect(cell(page, 'tests')).toContainText(en('specs.project.stages.failed'))
  await expect(number(page, 'work')).toHaveText('0')
  await expect(page.locator('[data-stage-state="counted"], [data-stage-state="unused"]')).toHaveCount(4)
  // The home also reads itself again after what was just made in the project: pressed once that is over
  let quiet = -1
  await expect.poll(() => {
    const isQuiet = quiet === asked
    quiet = asked
    return isQuiet
  }, { intervals: [2_000], timeout: 30_000 }).toBe(true)
  isBroken = false
  const before = asked
  const retry = cell(page, 'tests').locator('[data-stage-retry]')
  await retry.dblclick()
  await expect(cell(page, 'tests')).toContainText('2 criteria have no test')
  expect(asked - before, 'two presses ask once').toBe(1)
  await page.unroute(answer)

  // Nothing comes at all: five times "Could not count", and the rest of the home is there
  await page.route(answer, (route) => route.fulfill(down))
  await reloadShown(page, team, stages(page))
  await expect(page.locator('[data-stage-state="failed"]')).toHaveCount(5)
  await page.unroute(answer)
  await cell(page, 'work').locator('[data-stage-retry]').click()
  await expect(page.locator('[data-stage-state="failed"]')).toHaveCount(0)
  await expect(number(page, 'work')).toHaveText('0')

  // It takes three seconds: the five names and a waiting state, and nothing moves when the numbers come
  await page.route(answer, async (route) => {
    await new Promise((done) => setTimeout(done, 3_000))
    await route.continue()
  })
  await page.reload()
  const waiting = page.locator('[data-stages="loading"]')
  await expect(waiting).toBeVisible()
  await expect(waiting).toHaveAttribute('aria-busy', 'true')
  await expect(waiting).toContainText('Requirements')
  await expect(waiting.locator('[data-stage-number]')).toHaveCount(0)
  const height = (await waiting.boundingBox())!.height
  await expect(stages(page)).toBeVisible({ timeout: 10_000 })
  expect(Math.abs((await stages(page).boundingBox())!.height - height)).toBeLessThanOrEqual(1)
  await page.unroute(answer)

  // The list
  const rows = `**/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/stages/requirements**`
  await page.route(rows, (route) => route.fulfill(down))
  await openShown(page, team, `${url}/progress/requirements`, page.locator('[data-stage-page] [data-specs-problem]'))
  await page.unroute(rows)
  await page.locator('[data-stage-page] [data-specs-problem]').getByRole('button').click()
  await expect(page.locator('[data-stage-rows="1"]')).toBeVisible()
})

/** What is cut, lies outside its cell or makes the page wider. */
const wrongIn = (root: Locator) =>
  root.evaluate((element) => {
    const wrong: string[] = []
    if (document.documentElement.scrollWidth > window.innerWidth) wrong.push('the page scrolls sideways')
    for (const c of element.querySelectorAll<HTMLElement>('[data-stage]')) {
      const box = c.getBoundingClientRect()
      if (c.scrollWidth > c.clientWidth + 1) wrong.push(`${c.dataset.stage} is ${c.scrollWidth} wide in ${c.clientWidth}`)
      for (const part of c.querySelectorAll('span, strong, button')) {
        const p = part.getBoundingClientRect()
        if (p.width > 0 && (p.right > box.right + 1 || p.bottom > box.bottom + 1 || p.left < box.left - 1)) wrong.push(`${c.dataset.stage}: "${part.textContent}" stands outside`)
      }
    }
    return wrong
  })

test('from 320 to 1920 pixels, light and dark, with large letters, by keyboard, after a reload and in a second tab', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  await setNewScreens(team, true)
  const { project, params } = await small(team, 'SIZE')
  await clientOf(team).call('specs.feedback.submit', { params, body: { title: 'My basket was empty', body: 'It was gone.' } })
  const url = home(team, project.key)
  const listUrl = `${url}/progress/tests?show=open`
  for (const [width, height] of [[1440, 900], [1280, 800], [390, 844], [320, 700]] as const) {
    await page.setViewportSize({ width, height })
    await openShown(page, team, url, stages(page))
    expect(await wrongIn(stages(page)), `${width} pixels`).toEqual([])
    for (const stage of ['requirements', 'work', 'tests', 'feedback'] as const) expect((await link(page, stage).boundingBox())!.height, 'to hit with a thumb').toBeGreaterThanOrEqual(44)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page, { include: '[data-stages]' })
    }
    await openShown(page, team, listUrl, page.locator('[data-stage-rows="2"]'))
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `the list at ${width} pixels`).toBe(true)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page, { include: '[data-stage-page]' })
    }
  }
  await page.emulateMedia({ colorScheme: 'light' })
  // Browser zoom of 200 % on 1440 and 1280 pixels
  for (const width of [720, 640]) {
    await page.setViewportSize({ width, height: 450 })
    await openShown(page, team, url, stages(page))
    expect(await wrongIn(stages(page)), `${width} pixels`).toEqual([])
  }
  await page.setViewportSize({ width: 1920, height: 1080 })
  await reloadShown(page, team, stages(page))
  expect(await wrongIn(stages(page))).toEqual([])
  await page.evaluate(() => void (document.documentElement.style.fontSize = '24px'))
  await expect.poll(() => wrongIn(stages(page))).toEqual([])
  await page.evaluate(() => void (document.documentElement.style.fontSize = ''))

  // By keyboard: one Tab for each cell, in the order of the row, and Enter opens the list
  await link(page, 'requirements').focus()
  for (const stage of STAGES.slice(1)) {
    await page.keyboard.press('Tab')
    await expect(link(page, stage)).toBeFocused()
  }
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-stage-page="tests"]')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Tests' })).toBeFocused()
  await page.goBack()
  await expect(stages(page)).toBeVisible()

  const first = await numbers(page)
  const second = await page.context().newPage()
  await openShown(second, team, url, stages(second))
  expect(await numbers(second)).toEqual(first)
  await second.close()
  await reloadShown(page, team, stages(page))
  expect(await numbers(page)).toEqual(first)
})
