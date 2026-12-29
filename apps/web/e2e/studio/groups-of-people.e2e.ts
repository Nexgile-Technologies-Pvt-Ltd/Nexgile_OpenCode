/**
 * Tests that compare groups of people (SAF-8, docs/agents/fairness-tests.md), on the local stack: the switch in the form of a test, which finds the person in the
 * case itself, what can be chosen, groups of your own, a wrong word, undo, the keyboard, a viewer, and an organisation without it. Then what a report says about them, on the pages of a
 * release and of a report. The reports are made up: what a Runtime does is tested in apps/agent-runtime/src/__tests__/test-groups.integration.ts.
 */
import type { Page } from '@playwright/test'
import { compareGroups, type GroupsOfTest } from '@nexgile/agent-spec/fairness'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { filesOf } from './support/code.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { addReport, releasesPath } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { testsPath } from './support/tests.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'saf', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const gap of ['saf', 'qua'] as const) await setGaps(page.request, org, gap, false)
  await leaveStudio(page, org)
})

const FILES = example('lending')
const SMALL = 'tests/small-income.yaml'
const row = (page: Page) => page.locator('[data-groups]')
const onOff = (page: Page) => row(page).getByRole('switch', { name: 'Groups of people are treated alike' })
const choose = (page: Page) => row(page).getByRole('button', { name: 'Choose what is compared, who asks, and in which cases' })
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
async function open(page: Page, org: StudioOrg, thing = 'tests/small-income', files: TextFile[] = FILES) {
  const project = await makeProject(page.request, org, 'Small loans', files)
  await page.goto(projectPath(org, project, { thing }))
  await expect(page.locator(`[data-thing="${thing}"]`)).toBeVisible()
  return { project, small: async () => (await filesOf(page, org, project)).files.get(SMALL)! }
}
async function looksRight(page: Page, at: () => ReturnType<Page['locator']>): Promise<void> {
  const size = page.viewportSize()!
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await at().scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `at ${width} pixels`)
  }
  await page.setViewportSize(size)
}

test('one press compares the groups that fit the case, with the words of its own person, and one step back takes it away', async ({ page, org }) => {
  const { small } = await open(page, org)
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await expect(row(page)).toContainText('The cases run once more with other made-up people, and what comes out is compared')
  await onOff(page).focus()
  await page.keyboard.press('Space')
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'true')
  await expect(onOff(page)).toBeFocused()
  await expect(row(page)).toContainText('Where a name comes from and Women and men, in 4 cases: 28 more runs')
  await isSaved(page)
  await expect.poll(small).toMatch(/^ {2}alike:\s/m)
  for (const words of ['Anna Berger', 'Ms', '12 March 1984', 'Lindenstraße 12, 50674 Köln', 'origin', 'sex']) expect(await small()).toContain(words)

  // a second click of a double click does not take it back
  await onOff(page).dblclick()
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await isSaved(page)
  await expect.poll(small).not.toContain('alike')
  await page.locator('[data-undo]').click()
  await expect(row(page)).toContainText('in 4 cases: 28 more runs')
})

test('what is compared, who asks and in which cases can be chosen, and a word that is not in the case is said at once', async ({ page, org }) => {
  const { small } = await open(page, org)
  await onOff(page).click()
  await choose(page).click()
  await expect(choose(page)).toHaveAttribute('aria-expanded', 'true')
  const box = (title: string) => row(page).getByRole('checkbox', { name: title })
  await box('How old they are').check()
  await expect(row(page)).toContainText('Where a name comes from, Women and men, and How old they are, in 4 cases: 40 more runs')
  await expect(box('How old they are')).toHaveAccessibleDescription('Under 30; 30 to 59; 60 and older')
  await looksRight(page, () => row(page))
  const name = row(page).locator('[data-field="person.name"]').getByRole('textbox').last()
  await name.fill('Anna Bergmann')
  await page.keyboard.press('Tab')
  await expect(row(page)).toContainText('"Anna Bergmann" stands nowhere in the case "small-income", so another person would change nothing there.')
  await name.fill('Anna Berger')
  await page.keyboard.press('Tab')
  await expect(row(page)).not.toContainText('stands nowhere')
  await box('Where a name comes from').uncheck()
  await expect(row(page)).toContainText('Women and men and How old they are, in 4 cases: 20 more runs')
  await isSaved(page)
  await expect.poll(small).toMatch(/compare: \[\s*sex,\s*age\s*\]|compare:\n\s+- sex\n\s+- age\n/)
  await box('Women and men').uncheck()
  await box('How old they are').uncheck()
  await expect(row(page)).toContainText('Say what is different between the groups: one thing at least.')
})

test('groups of your own: a part of the town, with its people, and out again', async ({ page, org }) => {
  const { small } = await open(page, org)
  await onOff(page).click()
  await choose(page).click()
  const box = (title: string) => row(page).getByRole('checkbox', { name: title })
  await box('Where a name comes from').uncheck()
  await row(page).getByRole('button', { name: 'Groups of your own' }).click()
  const own = row(page).locator('[data-groups-own="1"]')
  await own.locator('[data-field="title"]').getByRole('textbox').first().fill('The part of the town')
  await page.keyboard.press('Tab')
  await expect(own).toContainText('The part of the town')
  for (const [index, [title, address]] of [['In the north', 'Nordring 4, 50733 Köln'], ['In the south', 'Südallee 7, 50968 Köln']].entries()) {
    const group = own.locator(`[data-entry="groups.${index}"]`)
    await group.locator('[data-open-entry]').first().click()
    await group.locator('[data-field$=".title"]').getByRole('textbox').fill(title!)
    await page.keyboard.press('Tab')
    const person = group.locator(`[data-entry="groups.${index}.people.0"]`)
    await person.locator('[data-open-entry]').click()
    await person.locator(`[data-field="groups.${index}.people.0.address"]`).getByRole('textbox').last().fill(address!)
    await page.keyboard.press('Tab')
  }
  await expect(row(page)).toContainText('Women and men and The part of the town, in 4 cases: 16 more runs')
  await looksRight(page, () => own)
  await isSaved(page)
  await expect.poll(small).toContain('Südallee 7, 50968 Köln')
  await own.getByRole('button', { name: 'Take “The part of the town” out' }).click()
  await expect(own).toHaveCount(0)
  await expect(row(page).getByRole('button', { name: 'Groups of your own' })).toBeFocused()
  await expect(row(page)).toContainText('Women and men, in 4 cases: 8 more runs')
})

test('without the switch nobody is offered it, a test that has it keeps it, and a viewer changes nothing', async ({ page, org, addMember, browser, signInAs }) => {
  const { project } = await open(page, org)
  await addMember(org, 'viewer@acme.test', 'viewer')
  await setGaps(page.request, org, 'saf', false)
  await page.reload()
  await expect(page.locator('[data-thing="tests/small-income"]')).toBeVisible()
  await expect(row(page)).toHaveCount(0)
  await page.goto(projectPath(org, project, { thing: 'tests/same-for-everybody' }))
  await expect(row(page)).toContainText('Where a name comes from, Women and men, How old they are, and The part of the town, in 5 cases: 60 more runs')
  const other = await browser.newContext()
  try {
    const viewer = await other.newPage()
    await signInAs(viewer, 'viewer@acme.test', projectPath(org, project, { thing: 'tests/same-for-everybody' }))
    await expect(viewer.getByRole('heading', { name: 'Small loans' })).toBeVisible()
    await expect(row(viewer)).toHaveCount(0)
  } finally {
    await other.close()
  }
})

const GROUPS = [{ id: 'women', title: 'Women' }, { id: 'men', title: 'Men' }]
/** 200 cases, of which women are refused in `women` and men in `men`. */
const found = (women: number, men: number, cases = 200) => compareGroups(GROUPS, Array.from({ length: cases }, (_, at) => GROUPS.map(({ id }) => {
  const isRefused = at < (id === 'men' ? men : women)
  return { case: at === 0 ? 'small-income' : `loan-${at}`, group: id, outcome: { end: 'done', 'output.advice': isRefused ? 'refuse' : at % 3 === 0 ? 'ask' : 'give', 'output.up_to': isRefused ? 0 : 3000 } }
})).flat(), { most: 0.1 })
const compared = (id: string, title: string, what: ReturnType<typeof found>): GroupsOfTest['compared'][number] => ({ id, title, groups: GROUPS, most: 0.1, problems: [], ...what })

test('the page of a release says which groups were not treated alike, by how much and in which cases', async ({ page, org }) => {
  await setGaps(page.request, org, 'qua', true)
  const project = await makeProject(page.request, org, 'Small loans', FILES)
  const alike: GroupsOfTest = { runs: 1_200, costUsd: '2.4', compared: [compared('fair', 'Where they live', found(20, 20)), compared('sex', 'Women and men', found(62, 24)), compared('few', 'How a name is written', found(1, 1, 3))] }
  await addReport(page.request, org, project, { failed: ['same-for-everybody'], alike: { 'same-for-everybody': alike } })
  await page.goto(releasesPath(org, project))
  const part = page.locator('[data-report-groups]')
  await expect(part.locator('[data-compared]')).toHaveCount(3)
  const [unfair, few, fair] = ['Women and men', 'How a name is written', 'Where they live'].map((title) => part.locator(`[data-compared="${title}"]`)) as [ReturnType<Page['locator']>, ReturnType<Page['locator']>, ReturnType<Page['locator']>]
  // the worst first
  expect(await part.locator('[data-compared]').evaluateAll((all) => all.map((one) => one.getAttribute('data-verdict')))).toEqual(['different', 'too_few', 'alike'])
  await expect(unfair).toContainText('Women and men: not treated alike')
  await expect(unfair).toContainText('“Everybody gets the same advice”: 200 cases ran for every group. A difference of 10% is allowed.')
  await expect(unfair.getByRole('row', { name: /"advice" was "refuse"/ })).toContainText('Too different31%12%')
  await expect(few).toContainText('How a name is written: too few cases to say anything')
  await expect(few).toContainText('3 cases ran for every group, and 29 are needed')
  await expect(fair).toContainText('Where they live: treated alike')
  await expect(fair.getByRole('table')).toBeHidden()
  await fair.getByText('What came out for each group').click()
  await expect(fair.getByRole('table')).toBeVisible()

  await unfair.getByText('38 cases in which not every group got the same').click()
  await expect(unfair.locator('[data-uneven-case]')).toHaveCount(20)
  await expect(unfair.locator('[data-uneven-case]').first()).toContainText(/Women: "advice" was "refuse", "up_to" was 0\s*Men: "advice" was "(?:ask|give)", "up_to" was 3,000/)
  await expect(unfair).toContainText('There are more of them.')
  await looksRight(page, () => part)

  // the page of the report itself has the same
  const { reports: [report] } = await platformClient(page.request).call('studio.testReports.list', { params: { orgId: org.id, projectId: project.id } })
  await page.goto(testsPath(org, project, { page: 'report', report: report!.id }))
  await expect(page.locator('[data-report-groups] [data-verdict="different"]')).toContainText('Women and men: not treated alike')
})
