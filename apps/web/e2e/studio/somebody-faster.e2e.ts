/**
 * Two people change the same thing, and the page of the second one has read itself again meanwhile (#2215), on the local stack. Pages of Studio
 * read themselves again by the clock and when somebody comes back to the window. Then they know the newest number, and must not send it in the
 * name of a person who never saw what it stands for: that person is told, keeps their words, and writes over nothing until they press again.
 *
 * Each page with its own two people, without the second look: findings, judges, ways, units, agents-list, real-hosted (.e2e.ts).
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { allPath, box, isThere } from './support/all-findings.ts'
import { connectFor, DAY_MS, findingOf, findingPath, isOpen, look, mistake, refunds, WHOLE_INVOICE } from './support/findings.ts'
import { isShown, judgesPath } from './support/judges.ts'
import { makeProject, projectPath, type TextFile } from './support/projects.ts'
import { agentFile, dialog, openRegistry, registryOf } from './support/registry.ts'
import { ADMIN, as, save } from './support/releases.ts'
import { leaveStudio, openStudio, setGaps } from './support/studio.ts'

const PARTS = ['qua', 'lib', 'org'] as const
test.beforeEach(async ({ page, org, addMember, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  consoleGuard.allow(/status of 409/)
  page.setDefaultTimeout(20_000)
  await openStudio(page.request, org)
  for (const group of PARTS) await setGaps(page.request, org, group, true)
  await addMember(org, ADMIN, 'admin')
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of PARTS) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

/** The person comes back to the window, and the page has read what ends with `path` again. */
async function comesBack(page: Page, path: string): Promise<void> {
  // the whole answer: a page that asks twice breaks the first one off, and `Response.finished()` of that one never ends
  const read = page.waitForEvent('requestfinished', (request) => request.method() === 'GET' && new URL(request.url()).pathname.endsWith(path))
  await page.evaluate(() => void window.dispatchEvent(new Event('focus')))
  await read
  // what came is drawn
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}
const press = (page: Page, name: string): Locator => page.locator(`[data-${name}]`)
const inDialog = (page: Page): Locator => page.getByRole('dialog')
const dayFrom = (after: number): string => new Date(Date.now() + after * DAY_MS).toISOString().slice(0, 10)

test('a finding: given to somebody, and why it is no fault', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund desk', refunds())
  await look(page.request, org, project, await connectFor(page.request, org), [mistake(WHOLE_INVOICE, [6, 4])])
  const { finding } = await findingOf(page.request, org, project)
  const params = { orgId: org.id, projectId: project.id, findingId: finding.id }

  await test.step('Adam gives it to somebody while a note is written', async () => {
    await page.goto(allPath(org))
    await isThere(page)
    const worst = box(page, 'worst')
    await worst.locator('[data-give-note]').fill('Please look today.')
    const { version } = (await findingOf(page.request, org, project)).finding
    await as(ADMIN, (request) => platformClient(request).call('studio.findings.give', { params, body: { until: dayFrom(3), timeZone: 'UTC', version } }))
    await comesBack(page, '/studio/findings/agents')
    await worst.locator('[data-give-save]').click()
    await expect(worst.locator('[data-findings-refused]')).toContainText('Somebody else has changed it in the meantime.')
    await expect(worst.locator('[data-give-note]')).toHaveValue('Please look today.')
    await expect(worst.locator('[data-give-until]'), 'as it is now').toHaveValue(dayFrom(3))
    await worst.locator('[data-give-save]').click()
    await expect(worst.locator('[data-give-saved]')).toBeVisible()
  })

  await test.step('Adam says that it is repaired while the reason is written', async () => {
    await page.goto(findingPath(org, project, finding.id))
    await isOpen(page)
    await page.locator('[data-say="dismissed"]').click()
    await press(page, 'dismissed-why').fill('My own reason.')
    const { version } = (await findingOf(page.request, org, project)).finding
    await as(ADMIN, (request) => platformClient(request).call('studio.findings.state', { params, body: { state: 'repaired', repairedIn: 1, version } }))
    await comesBack(page, `/improve/findings/${finding.id}`)
    await press(page, 'save-dismissed').click()
    await expect(inDialog(page).locator('[data-findings-refused]')).toBeVisible()
    await expect(press(page, 'dismissed-why')).toHaveValue('My own reason.')
    expect((await findingOf(page.request, org, project)).finding.state).toBe('repaired')
    await press(page, 'save-dismissed').click()
    await expect(inDialog(page)).toHaveCount(0)
    expect((await findingOf(page.request, org, project)).finding.state).toBe('dismissed')
  })
})

test('how bad a finding is: in the project, and for the organisation', async ({ page, org }) => {
  const TONE: TextFile = { path: 'judges/tone.yaml', content: 'id: tone\ntitle: Tone\nversion: 2\nready: tone\nseverity: { medium: 1, low: 3 }\nfor: every_test\n' }
  const project = await makeProject(page.request, org, 'Help desk', [agentFile('desk', 'Desk'), TONE])
  const howBad = page.locator('[data-judges-part="how-bad"]')
  const problem = press(page, 'judge-refused')

  await test.step('of this agent', async () => {
    await page.goto(judgesPath(org, project))
    await isShown(page)
    await howBad.locator('[data-change-severity]').click()
    const tone = howBad.locator('[data-severity-judge="tone"]')
    await tone.getByLabel('medium up to').selectOption('3')
    await as(ADMIN, (request) => save(request, org, project, (files) => files.map((file) => (file.path === TONE.path ? { ...file, content: file.content.replace('{ medium: 1, low: 3 }', '{ high: 1, low: 3 }') } : file))))
    await comesBack(page, `/projects/${project.id}/judges`)
    await howBad.locator('[data-save-severity]').click()
    await expect(problem).toBeVisible()
    const fileNow = async () => (await platformClient(page.request).call('studio.judges.ofProject', { params: { orgId: org.id, projectId: project.id } })).judges.find(({ name }) => name === 'tone')!.severity.own
    expect(await fileNow(), 'nothing is written over').toEqual({ high: 1, low: 3 })
    await howBad.locator('[data-save-severity]').click()
    await expect(howBad.locator('[data-change-severity]')).toBeFocused()
    expect(await fileNow()).toMatchObject({ medium: 3 })
  })

  await test.step('for everybody', async () => {
    const params = { orgId: org.id, judgeId: 'tone' as const }
    await page.goto(judgesPath(org, project, { judge: 'tone' }))
    await page.locator('[data-change-org-severity]').click()
    await page.locator('[data-org-severity]').getByLabel('high up to').selectOption('2')
    await as(ADMIN, (request) => platformClient(request).call('studio.judges.severity', { params, body: { severity: { critical: 1, low: 3 }, was: { medium: 1, low: 3 } } }))
    await comesBack(page, '/studio/judges')
    await page.locator('[data-save-org-severity]').click()
    await expect(problem).toContainText('Somebody else changed how bad a finding is meanwhile.')
    await page.locator('[data-save-org-severity]').click()
    await expect(page.locator('[data-change-org-severity]')).toBeFocused()
  })
})

test('a field that the company keeps of each agent', async ({ page, org }) => {
  await makeProject(page.request, org, 'Help', [agentFile('desk', 'Desk')])
  const client = platformClient(page.request)
  const params = { orgId: org.id }
  const fields = async () => (await client.call('studio.registry.fields', { params })).fields
  await client.call('studio.registry.makeField', { params, body: { name: 'Region', kind: 'text' } })
  await openRegistry(page, org)
  await expect.poll(async () => (await registryOf(page.request, org)).length).toBe(1)
  await page.locator('[data-change-field]').first().click()
  const open = dialog(page, 'registry-field')
  await open.locator('[data-field-name]').fill('Where it works')
  const [field] = await fields()
  await as(ADMIN, (request) => platformClient(request).call('studio.registry.changeField', { params: { ...params, fieldId: field!.id }, body: { ...(({ kind, choices, several, isRequired, changedBy }) => ({ kind, choices, several, isRequired, changedBy }))(field!), name: 'Country', revision: field!.revision } }))
  await comesBack(page, '/studio/registry')
  await open.getByRole('button', { name: 'Save' }).click()
  await expect(open.getByRole('alert')).toBeVisible()
  expect((await fields()).map(({ name }) => name)).toEqual(['Country'])
  await expect(open.locator('[data-field-name]')).toHaveValue('Where it works')
  await open.getByRole('button', { name: 'Save' }).click()
  await expect(open).toHaveCount(0)
  expect((await fields()).map(({ name }) => name)).toEqual(['Where it works'])
})

test('a way from one step to the next, and the unit to which a project belongs', async ({ page, org }) => {
  const client = platformClient(page.request)
  const params = { orgId: org.id }

  await test.step('the way', async () => {
    await page.goto(`/o/${org.slug}/studio/ways`)
    await expect(page.locator('[data-ways-page][data-ready]')).toBeVisible()
    await page.locator('[data-new-way]').click()
    const form = page.locator('[data-way-form]')
    await form.locator('[data-way-name]').fill('Ours')
    await form.locator('[data-step-form="1"] [data-step-branch-kind]').selectOption('named')
    await form.locator('[data-step-form="1"] [data-step-branch-name]').fill('test')
    await page.locator('[data-save-way]').click()
    await expect(page.locator('[data-one-way="Ours"]')).toBeVisible()
    await page.locator('[data-edit-way]').click()
    await form.locator('[data-way-name]').fill('Mine')
    const { ways: [way] } = await client.call('studio.ways.list', { params })
    const steps = way!.steps.map(({ needs: { people, tests, second, title, judge }, places, id, name, branch }) => ({ id, name, branch, needs: { tests, second, title, judge, people: people.map((person) => person.id) }, places: places.map(({ runtimeId, area }) => ({ runtimeId, area })) }))
    await as(ADMIN, (request) => platformClient(request).call('studio.ways.change', { params: { ...params, wayId: way!.id }, query: { version: way!.version }, body: { name: 'Theirs', isDefault: way!.isDefault, steps } }))
    await comesBack(page, '/studio/ways')
    await expect(form.locator('[data-way-name]'), 'what is typed stays').toHaveValue('Mine')
    await page.locator('[data-save-way]').click()
    await expect(page.locator('[data-way-refused]')).toBeVisible()
    const named = async () => (await client.call('studio.ways.list', { params })).ways[0]!.name
    expect(await named()).toBe('Theirs')
    await page.locator('[data-save-way]').click()
    await expect(page.locator('[data-one-way="Mine"]')).toBeVisible()
    expect(await named()).toBe('Mine')
  })

  await test.step('the unit', async () => {
    const [europe, asia] = [await client.call('studio.units.create', { params, body: { name: 'Europe', parentId: null } }), await client.call('studio.units.create', { params, body: { name: 'Asia', parentId: null } })]
    const project = await makeProject(page.request, org, 'Refunds', [agentFile('desk', 'Desk')])
    await page.goto(`${projectPath(org, project)}/members`)
    const belongs = page.locator('[data-belongs]')
    await belongs.locator('[data-unit-place]').click()
    await page.locator('[data-unit-select-place]').selectOption({ label: 'Europe' })
    await expect(page.locator('[data-unit-changes]')).toContainText('The same people see it as before.')
    await as(ADMIN, (request) => platformClient(request).call('studio.units.placeProject', { params: { ...params, projectId: project.id }, body: { unitId: asia.unit.id, was: null } }))
    await comesBack(page, `/projects/${project.id}/access`)
    await page.locator('[data-unit-place-send]').click()
    await expect(page.locator('[data-unit-refused]')).toBeVisible()
    await expect(belongs).toHaveAttribute('data-belongs', asia.unit.id)
    await expect(page.locator('[data-unit-changes]'), 'read again, now that it is in Asia').toContainText('The same people see it as before.')
    await page.locator('[data-unit-place-send]').click()
    await expect(belongs).toHaveAttribute('data-belongs', europe.unit.id)
  })
})
