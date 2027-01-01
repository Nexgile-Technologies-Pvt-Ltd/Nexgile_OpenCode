/**
 * "Are the scores right?" (FLW-6, docs/agents/scores.md) on the local stack. The Runtime is made up and speaks the real messages; with the real
 * program: `apps/platform-api/src/studio/runtimes/__tests__/real-runtime.integration.ts`.
 *
 * - The whole way: from the step to the page, cases from a table, marks one after the other, measure, look, set right, undo, other classes.
 * - Off by the switch; who may only look; two people at once; a renamed step; what goes wrong.
 * - The keyboard, axe in both themes, 390 px, 500 cases.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { TEST_AREA } from '../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { ABOUT, addLetters, band, casesNow, ClassRuntime, letterFiles, MAILBOX, part, told } from './support/classes.ts'
import { loseAnswers, serverAway } from './support/lost-answers.ts'
import { makeProject, projectPath } from './support/projects.ts'
import { as, changed, EDITOR, filesOf, save } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'
import { file, testsPath } from './support/tests.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'flw', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'flw', false)
  await leaveStudio(page, org)
})

const FLOW = `workflows/${MAILBOX}.yaml`
const AT = { page: 'scores', workflow: MAILBOX, step: ABOUT }
const isShown = (page: Page) => expect(page.locator('[data-cases-count]')).toBeVisible()
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
const saved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved', { timeout: 20_000 })

test('add cases from a table, mark the others, measure, see what a score is worth and set the scores right', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Mailbox', letterFiles())
  const runtime = await ClassRuntime.connect(page.request, org, 'Plant <b>one</b> 🏭')

  await test.step('from the step in the picture to the page', async () => {
    await page.goto(projectPath(org, project, { workflow: MAILBOX, step: ABOUT }))
    await page.locator('[data-scores-right]').click()
    await isShown(page)
    await expect(page.getByRole('heading', { name: 'Are the scores of "What is it about?" right?' })).toBeVisible()
    await expect(part(page, 'worth').locator('[data-measure]')).toBeDisabled()
    await expect(part(page, 'worth')).toContainText('The scores of this step are what the model says.')
    await expect(part(page, 'cases')).toContainText('There are no cases yet.')
    await inBothThemes(page)
  })

  await test.step('a table: the class stands in one of its columns, two rows name no class of the step', async () => {
    await page.locator('[data-add-cases]').click()
    await page.locator('[data-segment="table"]').click()
    await expect(page.locator('[data-send-cases]')).toBeDisabled()
    const rows = Array.from({ length: 60 }, (_, index) => `${index + 1};"Letter ${index + 1}: please send two chairs.";${index < 58 ? 'Order' : 'Greeting'}`)
    await page.locator('[data-case-file]').setInputFiles(file('letters.csv', `Number;Letter;Class\n${rows.join('\n')}\n`))
    await expect(page.locator('[data-table-rows]')).toHaveText('letters.csv: 60 rows.')
    await expect(page.locator('[data-class-column]')).toHaveValue('2')
    await expect(page.locator('[data-classes-unknown="2"]')).toHaveText('2 rows name classes that this step does not have: Greeting. You mark them yourself.')
    // the number of the letter is nothing that the step looks at
    await page.locator('[data-look-column="Number"]').uncheck()
    await expect(page.locator('[data-first-case]')).toHaveText('Letter 1: please send two chairs.')
    await expect(page.locator('[data-cases-found="60"][data-cases-marked="58"]')).toBeVisible()
    await inBothThemes(page)
    await page.locator('[data-send-cases="60"]').dblclick()
    await expect(told(page)).toHaveText('60 cases are added.')
    await expect(page.locator('[data-cases-count="60"][data-cases-marked="58"]')).toHaveText('58 of 60 cases are marked.')
    expect((await casesNow(page.request, org, project)).cases, 'pressed twice, added once').toHaveLength(60)
  })

  await test.step('the others are marked with the keyboard, one after the other', async () => {
    await page.locator('[data-mark-next="2"]').press('Enter')
    await expect(page.locator('[data-case-of]')).toHaveText('Letter 59: please send two chairs.')
    await expect(page.locator('[data-save-mark]')).toBeDisabled()
    await page.locator('[data-mark="question"]').focus()
    await page.keyboard.press('Space')
    await inBothThemes(page)
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-case-of]')).toHaveText('Letter 60: please send two chairs.')
    await page.locator('[data-mark="other"]').check()
    await page.locator('[data-save-mark]').click()
    await expect(told(page)).toHaveText('All cases are marked.')
    await expect(part(page, 'worth').locator('[data-measure]')).toBeFocused()
  })

  await test.step('measure: the Runtime gets the cases, and no mark', async () => {
    await part(page, 'worth').locator('[data-measure]').click()
    await expect(page.locator('[data-measure-place]')).toHaveValue(`${runtime.id} try-out`)
    await expect(page.getByRole('dialog')).toContainText('The model of this step says how sure it is of 60 marked cases. It does not get the marks.')
    await inBothThemes(page)
    await page.locator('[data-start-measuring]').click()
    await expect(page.locator('[data-measuring]')).toBeVisible()
    const order = await runtime.takeCases()
    expect([order.cases.length, order.step.model, JSON.stringify(order).includes('Greeting'), JSON.stringify(order.cases).includes('question')]).toEqual([60, 'small', false, false])
    // 40 with 0.95, of which 30 are right, 20 with 0.55, of which 11 are
    await runtime.says(order, (_, index) => (index >= 58 ? null : index < 40 ? [index < 30 ? 'order' : 'question', '0.95'] : [index < 51 ? 'order' : 'other', '0.55']))
    await expect(part(page, 'worth').locator('[data-measured="done"]')).toContainText('Model: quick-1.', { timeout: 20_000 })
    await expect(page.locator('[data-without-result="2"]')).toHaveText('2 cases got no result.')
  })

  await test.step('what a score is worth, as the model says it and after setting right', async () => {
    await expect(page.locator('[data-worth="58"][data-worth-right="41"]')).toContainText('The model chose the right class in 71% of the cases, 41 of 58.')
    await expect(band(page, 0.9)).toHaveText(/0\.90 to 1\.00\s*40\s*75%\s*Less than it says/)
    await expect(band(page, 0.5)).toHaveText(/0\.50 to 0\.59\s*18\s*61%\s*What it says/)
    await expect(band(page, 0.7)).toHaveText(/0\.70 to 0\.79\s*0\s*—\s*—/)
    await page.locator('[data-segments="worth"] [data-segment="right"]').click()
    await expect(band(page, 0.9)).toHaveAttribute('data-band-cases', '0')
    await expect(page.locator('[data-bands] [data-band-holds="false"]')).toHaveCount(0)
    await inBothThemes(page)
    // the ones that are not right, to look at them
    await page.locator('[data-segments="cases"] [data-segment="differ"]').click()
    await expect(page.locator('[data-cases="17"]')).toBeVisible()
    await page.locator('[data-open-case]').first().click()
    await expect(page.locator('[data-model-said="question"]')).toContainText('It differs from your mark.')
    await expect(page.locator('[data-model-said="question"]')).toContainText('It asks for goods.')
    await page.keyboard.press('Escape')
  })

  await test.step('set right: it stands in the package, can be undone and done again', async () => {
    await page.locator('[data-set-scores]').click()
    await expect(told(page)).toHaveText('The scores of "What is it about?" are set right')
    await expect(page.locator('[data-set-right="yes"]')).toContainText('The scores of this step are set right with 58 cases.')
    await expect(page.locator('[data-set-scores]')).toHaveCount(0)
    await saved(page)
    const flow = async () => (await filesOf(page.request, org, project)).files.find(({ path }) => path === FLOW)!.content
    expect(await flow()).toMatch(/set_right:\s+cases: 58\s+of: "?sha256:[0-9a-f]{64}/)
    await page.locator('[data-undo]').click()
    await expect(page.locator('[data-set-right="no"]')).toBeVisible()
    await saved(page)
    expect(await flow()).not.toContain('set_right')
    await page.locator('[data-redo]').click()
    await expect(page.locator('[data-set-right="yes"]')).toBeVisible()
    await saved(page)
    expect(await flow()).toContain('set_right')
  })

  await test.step('somebody gives the step another class: the page says that its results are of others', async () => {
    await save(page.request, org, project, (files) => changed(files, FLOW, '      - { id: other', '      - { id: complaint, title: Complaint, description: Something is wrong. }\n      - { id: other'))
    await page.reload()
    await isShown(page)
    await expect(page.locator('[data-other-classes]')).toBeVisible()
    await expect(page.locator('[data-set-right="others"]')).toContainText('were set right with 58 cases, for other classes')
    await page.locator('[data-unset-scores]').click()
    await expect(page.locator('[data-set-right="no"]')).toBeVisible()
    await expect(page.locator('[data-set-scores]')).toHaveCount(0)
    await saved(page)
    // the list of all steps says it too
    await page.locator('[data-tests-back]').click()
    await expect(page.locator(`[data-class-step="${ABOUT}"]`)).toContainText('60 of 60 cases are marked. Its classes, its question or its model are others since the last measurement.')
    await expect(page.getByRole('heading', { name: 'Are the scores right?' })).toBeFocused()
    await inBothThemes(page)
  })
})

test('off by the switch, only to look at for a Viewer, and the address of a step that is not there', async ({ page, org, addMember }) => {
  const project = await makeProject(page.request, org, 'Mailbox', letterFiles())
  await addLetters(page.request, org, project, 3, (index) => (index === 0 ? null : 'order'))
  await page.goto(testsPath(org, project))
  await page.locator('[data-to-scores]').click()
  await page.locator(`[data-class-step="${ABOUT}"] a`).click()
  await isShown(page)
  await page.goto(testsPath(org, project, { ...AT, step: 'gone' }))
  await expect(page.locator('[data-class-step-missing]')).toBeVisible()
  await expect(part(page, 'gone')).toHaveCount(0)

  await setGaps(page.request, org, 'flw', false)
  await page.goto(testsPath(org, project, AT))
  await expect(page.locator('[data-tests-view="all"][data-ready]')).toBeVisible()
  await expect(page.locator('[data-to-scores]')).toHaveCount(0)
  await setGaps(page.request, org, 'flw', true)

  await addMember(org, 'viewer@acme.test', 'viewer')
  // the page that is open asks again every few seconds, also while somebody else signs in
  await page.goto('about:blank')
  await signInAs(page, 'viewer@acme.test', '/unsubscribe')
  await page.goto(testsPath(org, project, AT))
  await isShown(page)
  for (const nothing of ['[data-measure]', '[data-add-cases]', '[data-mark-next]', '[data-empty-cases]', '[data-set-scores]', '[data-undo]']) await expect(page.locator(nothing), nothing).toHaveCount(0)
  await page.locator('[data-open-case]').first().click()
  await expect(page.locator('[data-case-of]')).toHaveText('Letter 1: please send two chairs.')
  for (const nothing of ['[data-class-choices]', '[data-save-mark]', '[data-delete-case]']) await expect(page.locator(nothing), nothing).toHaveCount(0)
  await expect(page.locator('[data-case-mark-shown]')).toHaveText('Not marked')
})

test('answers get lost: a mark that arrived leads on to the next case, and one that somebody else gave is not taken for mine', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409|ERR_FAILED/)
  await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Mailbox', letterFiles())
  const { cases } = await addLetters(page.request, org, project, 3, () => null)
  await page.goto(testsPath(org, project, AT))
  await isShown(page)
  await loseAnswers(page, /\/about\/cases\/[0-9a-f-]{36}$/)
  const marked = async () => (await casesNow(page.request, org, project)).cases.map(({ class: mark }) => mark)
  const mark = async (name: string, press = '[data-save-mark]') => {
    await page.locator(`[data-mark="${name}"]`).check()
    await page.locator(press).click()
  }

  await page.locator('[data-mark-next]').click()
  await expect(page.locator(`[data-case-shown="${cases[0]!.id}"] [data-case-of]`)).toBeVisible()
  await mark('order')
  await expect(page.locator(`[data-case-shown="${cases[1]!.id}"] [data-case-of]`)).toBeVisible()

  // Eddie was faster with the second one, and nobody hears that the service said no: his mark stands there, with the words that it is his
  await as(EDITOR, (request) => platformClient(request).call('studio.classes.mark', { params: { orgId: org.id, projectId: project.id, workflow: MAILBOX, step: ABOUT, caseId: cases[1]!.id }, body: { class: 'other', was: null } }))
  await mark('order')
  await expect(page.getByRole('dialog')).toContainText('Somebody else marked this case meanwhile. Their mark is shown now.')
  await expect(page.locator('[data-mark="other"]')).toBeChecked()
  await page.locator('[data-save-mark]').click()

  await expect(page.locator(`[data-case-shown="${cases[2]!.id}"] [data-case-of]`)).toBeVisible()
  await mark('question')
  await expect(told(page)).toHaveText('All cases are marked.')
  expect(await marked()).toEqual(['order', 'other', 'question'])
})

test('two people at once, a renamed step, a delete of all, and a service that is away', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of (409|50\d)|ERR_FAILED|ERR_CONNECTION/)
  test.slow()
  await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Mailbox', letterFiles())
  const { cases } = await addLetters(page.request, org, project, 2, () => null)
  await page.goto(testsPath(org, project, AT))
  await isShown(page)

  // Eddie marks the first one while the person looks at it: what he said is not written over
  await page.locator('[data-mark-next]').click()
  await expect(page.locator('[data-case-of]')).toBeVisible()
  await as(EDITOR, (request) => platformClient(request).call('studio.classes.mark', { params: { orgId: org.id, projectId: project.id, workflow: MAILBOX, step: ABOUT, caseId: cases[0]!.id }, body: { class: 'other', was: null } }))
  await page.locator('[data-mark="order"]').check()
  await page.locator('[data-save-mark]').click()
  await expect(page.getByRole('dialog')).toContainText('Somebody else marked this case meanwhile. Their mark is shown now.')
  await expect(page.locator('[data-mark="other"]')).toBeChecked()
  await page.keyboard.press('Escape')

  // the service is away for a press: the page says so, and the second press works
  const away = await serverAway(page, /\/classes\/mailbox\/about\/cases$/)
  await page.locator('[data-add-cases]').click()
  await page.locator('[data-send-cases]').click()
  await expect(page.getByRole('dialog')).toContainText('Write what the step looks at.')
  await expect(page.locator('[data-case-text]')).toBeFocused()
  await page.locator('[data-case-text]').fill('When do you open?')
  await page.locator('select[data-case-class]').selectOption({ label: 'Question' })
  await page.locator('[data-send-cases]').click()
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible()
  await expect(page.locator('[data-case-text]')).toHaveValue('When do you open?')
  await away.back()
  await page.locator('[data-send-cases]').click()
  await expect(told(page)).toHaveText('1 case is added.')

  // the step gets another name: its cases wait, and it takes them over
  await save(page.request, org, project, () => letterFiles({}, 'what-is-it'))
  await page.goto(testsPath(org, project, { page: 'scores' }))
  await expect(part(page, 'gone')).toContainText(`3 cases of "${ABOUT}" in "${MAILBOX}".`)
  await page.locator('[data-class-step="what-is-it"] a').click()
  await page.locator(`[data-take-cases="${ABOUT}"]`).click()
  await expect(told(page)).toHaveText('3 cases are here now.')
  await expect(page.locator('[data-cases-count="3"][data-cases-marked="2"]')).toBeVisible()

  await page.locator('[data-empty-cases]').click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(told(page)).toHaveText('The cases are deleted.')
  await expect(page.locator('[data-cases-count="0"]')).toBeVisible()
})

test('500 cases on a phone: the page is there at once, nothing scrolls sideways, and what is wrong stands beside the press', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 390, height: 844 })
  const project = await makeProject(page.request, org, 'Mailbox', letterFiles())
  await addLetters(page.request, org, project, 500)
  const runtime = await ClassRuntime.connect(page.request, org, 'Old plant', { link: 8 })
  await page.goto(testsPath(org, project, AT))
  await isShown(page)
  await expect(page.locator('[data-case]')).toHaveCount(25)
  await expect(page.locator('[data-add-cases]')).toBeDisabled()
  await expectNoSidewaysScroll(page, 'the page with 500 cases')
  await page.locator('[data-measure]').click()
  await expect(page.getByRole('dialog')).toContainText('This Runtime is too old to say its scores.')
  await expect(page.locator('[data-start-measuring]')).toBeDisabled()
  await page.keyboard.press('Escape')
  // it was updated, and its area has no model for the role
  Object.assign(runtime, { link: 9, areas: [TEST_AREA] })
  await runtime.news()
  await page.reload()
  await page.locator('[data-measure]').click()
  await expect(page.locator('[data-no-model="small"]')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the dialog')
  await expectNoSeriousViolations(page)
})
