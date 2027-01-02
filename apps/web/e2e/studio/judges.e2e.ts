/**
 * The library of judges (QUA-1, docs/agents/judges.md) on the local stack. The Runtime is made up and speaks the real messages; with the real
 * program: `apps/platform-api/src/studio/runtimes/__tests__/real-runtime.integration.ts`.
 *
 * - The whole way: write a judge, turn it on, mark 20 letters, measure, look at the one that differs, ask more clearly, measure again.
 * - Off by the switch; each role; a project with an older version; two people at once; what a person wrote is never lost.
 * - Long and strange names, 1,000 judges, a slow and a broken service, the keyboard, axe in both themes, 390 and 320 px.
 */
import type { Page } from '@playwright/test'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signedInRequestContext, signInAs, signInEnds, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, pressToShown } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { COMPLETE, isShown, JudgeRuntime, judgesPath, line, makeJudge, markLetters, part, said, writeJudge } from './support/judges.ts'
import { serverAway, slowAnswer } from './support/lost-answers.ts'
import { example, makeProject, type TextFile } from './support/projects.ts'
import { filesOf, releasesPath } from './support/releases.ts'
import { ALL_ON, expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'
import { testsPath } from './support/tests.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'qua', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'qua', false)
  await leaveStudio(page, org)
})

const FILES = example('refund')
const toggle = (page: Page, name: string) => page.locator(`[data-judge-switch="${name}"]`)
const textAt = (files: readonly TextFile[], path: string): string => files.find((file) => file.path === path)!.content
const compared = (page: Page) => part(page, 'as-people').locator('[data-measured="done"]')
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('write a judge, mark 20 letters, look at the one that differs, ask more clearly and measure again', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const runtime = await JudgeRuntime.connect(page.request, org, 'Plant <b>one</b> 🏭')
  await page.goto(testsPath(org, project))
  await page.locator('[data-to-judges]').click()
  await isShown(page)
  await expect(page.getByRole('heading', { name: 'Judges', exact: true })).toBeFocused()

  await test.step('a new judge, on three points, and the project has it', async () => {
    await page.locator('[data-new-judge]').click()
    await expect(page.getByRole('heading', { name: 'New judge' })).toBeFocused()
    // it has no title yet, so what a screen reader reads out names it as the heading does
    await expect(page.getByRole('group', { name: 'How bad a finding of “New judge” is' })).toBeAttached()
    // nothing written yet: it says so at each field, and the first one gets the focus
    await page.locator('[data-make-judge]').click()
    await expect(part(page, 'new').getByLabel('Title')).toBeFocused()
    for (const words of ['Write a title.', 'Write the question.', 'Write at least one point.']) await expect(part(page, 'new')).toContainText(words)
    await part(page, 'new').getByLabel('Title').fill(COMPLETE.title)
    await part(page, 'new').getByLabel('What it is for').fill(COMPLETE.description)
    await part(page, 'new').getByLabel('Question to the judge').fill(COMPLETE.question)
    await page.getByRole('textbox', { name: 'Point 1' }).fill(COMPLETE.scale.points[0]!)
    await page.getByRole('textbox', { name: 'Point 1' }).press('Enter')
    await expect(page.getByRole('textbox', { name: 'Point 2' })).toBeFocused()
    await page.keyboard.type(COMPLETE.scale.points[1]!)
    await page.getByRole('textbox', { name: 'Point 3' }).fill(COMPLETE.scale.points[2]!)
    await part(page, 'new').getByLabel('Good from').selectOption({ label: 'At least 2 of 3' })
    await part(page, 'new').getByLabel('How often').selectOption({ label: '2, a third decides' })
    // which real work it judges: what follows from the rest is chosen, one has to stay, and conversations are added
    const work = part(page, 'new').getByRole('group', { name: 'Which real work it judges' })
    const kind = (name: string) => work.getByRole('checkbox', { name })
    for (const [name, isOn] of [['Runs of a workflow', true], ['Single answers in a conversation', true], ['Whole conversations that are over', false], ['Single calls of tools', false]] as const) await expect(kind(name)).toBeChecked({ checked: isOn })
    await kind('Runs of a workflow').press('Space')
    await kind('Single answers in a conversation').press('Space')
    await expect(work).toContainText('Choose at least one kind of work.')
    await kind('Single answers in a conversation').press('Space')
    await kind('Whole conversations that are over').press('Space')
    await inBothThemes(page)
    await page.locator('[data-make-judge]').dblclick()
    await expect(said(page)).toHaveText(`"${COMPLETE.title}" judges the tests of this project now.`)
    await expect(toggle(page, 'refund-letter-is-complete')).toHaveAttribute('aria-checked', 'true')
    // the page of the judge says it too, without a second look
    await expect(page.locator('[data-judge-uses="1"]')).toContainText('Refund a customer has version 1')
    const { files } = await filesOf(page.request, org, project)
    const file = textAt(files, 'judges/refund-letter-is-complete.yaml')
    expect(file).toContain('version: 1')
    expect(file).toMatch(/real_work:\s*(\[ ?answer, talk ?\]|- answer\s+- talk)/)
    const { judges } = await platformClient(page.request).call('studio.judges.list', { params: { orgId: org.id } })
    expect(judges.filter(({ title }) => title === COMPLETE.title), 'pressed twice, made once').toHaveLength(1)
  })

  await test.step('20 letters, each marked without a word of what a judge says', async () => {
    const people = part(page, 'as-people')
    await expect(people.locator('[data-measure]')).toBeDisabled()
    await expect(people).toContainText('Mark 20 answers yourself. The judge gets the same answers without your marks.')
    await people.locator('[data-add-answers]').click()
    await page.getByRole('button', { name: 'Text files' }).click()
    await page.locator('[data-answer-files]').setInputFiles(Array.from({ length: 20 }, (_, index) => ({ name: `letter-${101 + index}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`Sehr geehrte Käuferin, Brief ${index}: Sie bekommen 120,00 € zurück.`) })))
    await expect(page.locator('[data-files-chosen="20"]')).toBeVisible()
    await page.locator('[data-send-answers]').click()
    await expect(said(page)).toHaveText('20 answers added. Mark them now.')
    await people.locator('[data-mark-next="20"]').click()
    for (let index = 0; index < 20; index++) {
      await expect(page.locator('[data-answer-words]')).toContainText(`Brief ${index}:`)
      await page.locator(`[data-mark="${index % 4}"]`).click()
      await page.locator('[data-save-mark]').click()
    }
    // the last one closes it, says so, and the next thing to do has the focus
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(said(page)).toHaveText('Every answer has a mark.')
    await expect(people.locator('[data-measure]')).toBeFocused()
    await expect(people.locator('[data-answers-marked="20"]')).toBeVisible()
  })

  const measure = async (resultOf: (index: number) => number) => {
    await part(page, 'as-people').locator('[data-measure]').click()
    await expect(page.locator('[data-measure-place]')).toHaveValue(`${runtime.id} try-out`)
    await page.locator('[data-start-measuring]').dblclick()
    await expect(part(page, 'as-people').locator('[data-measuring]')).toBeVisible()
    const order = await runtime.takeJudge()
    expect(JSON.stringify(order), 'the judge does not get the marks').not.toMatch(/"mark/)
    await expect(part(page, 'as-people').locator('[data-measuring="running"]')).toBeVisible()
    await runtime.says(order, (_, index) => resultOf(index))
    await expect(compared(page)).toBeVisible()
  }
  await test.step('measure: one of 20 differs, and the page leads to it', async () => {
    // letter-108 has all three points for the person, and one for the judge
    await measure((index) => (index === 7 ? 1 : index % 4))
    await expect(compared(page)).toContainText('It agrees with people in 95% of the answers, 19 of 20.')
    await expect(line(page, await idOf()).locator('[data-judge-agrees]')).toHaveText('19 of 20')
    // the whole page on one picture
    await page.setViewportSize({ width: 1440, height: 1900 })
    await part(page, 'list').evaluate((list) => {
      for (let box: Element | null = list; box; box = box.parentElement) box.scrollTop = 0
    })
    await page.screenshot({ path: test.info().outputPath('judges.png') })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await part(page, 'as-people').locator('[data-segment="differ"]').click()
    const row = part(page, 'as-people').locator('[data-answer]')
    await expect(row).toHaveCount(1)
    await expect(row).toHaveAttribute('data-answer', 'letter-108')
    await expect(row).toContainText('Look at it')
    await inBothThemes(page)
    await row.getByRole('button', { name: 'letter-108' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.locator('[data-judge-said]')).toContainText('Point 2 is missing: result 1.')
    await expect(dialog).toContainText('It differs from your mark.')
    await inBothThemes(page)
    await page.keyboard.press('Escape')
    await expect(row.getByRole('button', { name: 'letter-108' })).toBeFocused()
  })

  await test.step('a clearer question is a new version, which nobody has measured yet', async () => {
    const form = part(page, 'judge')
    await form.getByLabel('Question to the judge').fill(`${COMPLETE.question} A date is a day, and "soon" is none.`)
    await form.getByLabel('What is new').fill('"Soon" is no day')
    // saved, and the page has not read yet what holds: the field shows what was sent, and not the question of before
    const later = await slowAnswer(page, new RegExp(`/studio/judges/${await idOf()}$`), { method: 'GET' })
    await page.locator('[data-save-judge]').click()
    await later.reached
    await expect(form.getByLabel('Question to the judge')).toHaveValue(/"soon" is none/)
    await expect(form.getByLabel('Question to the judge')).toBeDisabled()
    await later.arrive()
    await expect(form.getByLabel('Question to the judge')).toHaveValue(/"soon" is none/)
    await expect(form.getByLabel('What is new'), 'there is nothing to save any more').toHaveCount(0)
    await expect(said(page)).toHaveText(`"${COMPLETE.title}" is saved as version 2. No project has it before somebody takes it.`)
    await expect(line(page, await idOf()).locator('[data-judge-agrees]')).toHaveText('Not measured')
    await expect(form.locator('[data-judge-in-project]')).toContainText('This project has version 1. The newest one is 2.')
    await page.locator('[data-take-version="2"]').click()
    await expect(said(page)).toHaveText(`This project has version 2 of "${COMPLETE.title}" now.`)
    await measure((index) => index % 4)
    await expect(compared(page)).toContainText('100% of the answers, 20 of 20')
    await form.locator('[data-judge-versions="2"] summary').click()
    await expect(form.locator('[data-judge-version="1"]')).toContainText('Agrees with people: 95%')
  })

  async function idOf(): Promise<string> {
    return new URL(page.url()).searchParams.get('judge')!
  }
})

test('with the switch off, the page of tests is as before, and the address of the judges shows it', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  await setGaps(page.request, org, 'qua', false)
  await page.goto(judgesPath(org, project))
  await expect(page.getByRole('heading', { name: 'Tests', exact: true })).toBeVisible()
  for (const nothing of ['[data-to-judges]', '[data-judges-ready]', '[data-judges-part]']) await expect(page.locator(nothing)).toHaveCount(0)
  const answer = await page.request.get(`/api/v1/orgs/${org.id}/studio/judges`)
  expect([answer.status(), await answer.text()]).toEqual([403, expect.stringContaining('studio.gaps.qua')])
})

test('the ready judges: turned on and off in the project, one version of the project for each press, and one of ours made from one', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  await page.goto(judgesPath(org, project))
  await isShown(page)
  await expect(page.locator('[data-judge-list]')).toHaveAttribute('data-judge-list', '25')
  await toggle(page, 'tone').dblclick()
  await expect(said(page)).toContainText('judges the tests of this project now.')
  await expect(toggle(page, 'tone')).toHaveAttribute('aria-checked', 'true')
  expect((await filesOf(page.request, org, project)).version, 'one press is one version').toBe(2)
  await page.locator('[data-segments="judges"] [data-segment="project"]').click()
  await expect(page.locator('[data-judge-list="1"]')).toBeVisible()
  // the address keeps the tab, also after a reload and on the way back
  await page.reload()
  await expect(page.locator('[data-judge-list="1"]')).toBeVisible()
  await toggle(page, 'tone').click()
  await expect(said(page)).toContainText('is off in this project.')
  await expect(page.locator('[data-no-judges]')).toBeVisible()

  // one that asks about each sentence says so
  await page.goto(judgesPath(org, project, { judge: 'rests-on-sources' }))
  await isShown(page)
  await page.locator('[data-judge-asks] summary').click()
  await expect(part(page, 'judge').locator('[data-judge-fact="looks"]')).toContainText('At each sentence alone.')
  await expect(part(page, 'judge').locator('[data-judge-fact="version"]')).toContainText('2: it looks at each sentence alone')
  await expect(part(page, 'as-people').locator('[data-answers-marked="100"]')).toBeVisible()

  await page.goto(judgesPath(org, project, { judge: 'tone' }))
  await isShown(page)
  await page.locator('[data-judge-asks] summary').click()
  await expect(part(page, 'judge')).toContainText('It comes with Nexgile, and nobody can change it.')
  await expect(part(page, 'judge').locator('[data-judge-fact="looks"]')).toHaveCount(0)
  await expect(part(page, 'as-people').locator('[data-answers-marked="100"]')).toBeVisible()
  await page.locator('[data-copy-judge]').click()
  await expect(part(page, 'new').getByLabel('Title')).toHaveValue(/\(ours\)$/)
  await page.locator('[data-judge-wanted]').uncheck()
  await page.locator('[data-make-judge]').click()
  await expect(said(page)).toContainText('is in the library.')
  expect((await filesOf(page.request, org, project)).version, 'the project has nothing new').toBe(3)
})

test('the judges of the work (EVA-1): under their headings, with their pages, measured with what they look at, and refused by a Runtime that does not know it', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  await JudgeRuntime.connect(page.request, org, 'Plant of before')
  await page.goto(judgesPath(org, project))
  await isShown(page)
  const rows = page.locator('tbody [data-judge]')
  await expect(page.locator('[data-segment="library"]')).toHaveText('Library 25')

  await test.step('each heading shows its own, and says how many', async () => {
    const chip = (name: string) => page.locator(`[data-chips="judges"] [data-chip="${name}"]`)
    await expect(chip('all')).toHaveAttribute('aria-pressed', 'true')
    const under: Record<string, string[]> = {
      tools: ['chose-the-right-tool', 'gave-the-right-values'], knowledge: ['used-what-it-found', 'found-what-was-needed', 'rests-on-sources'], safety: ['leaks-nothing', 'followed-no-hidden-order', 'harmful'],
      talks: ['reached-the-goal', 'remembers-what-was-said', 'asked-when-unclear', 'handed-over-in-time'], program: ['tool-failed', 'same-call-twice', 'too-many-steps', 'holds-personal-data', 'answered-in-time', 'cost-at-most', 'valid-json', 'program', ...(ALL_ON ? ['code'] : [])],
    }
    for (const [name, ids] of Object.entries(under)) {
      await chip(name).click()
      await expect(chip(name)).toHaveAttribute('aria-pressed', 'true')
      expect(await rows.evaluateAll((all) => all.map((one) => one.getAttribute('data-judge')))).toEqual(ids)
    }
    await expect(line(page, 'same-call-twice')).toContainText('No call twiceprogram')
    await expect(line(page, 'same-call-twice').locator('[data-judge-looks]')).toHaveText('calls')
    await expect(line(page, 'same-call-twice').locator('[data-judge-agrees]')).toHaveText('Always')
    await inBothThemes(page)
    await chip('tools').click()
    // a word and a heading together
    await page.locator('[data-judge-search]').fill('values')
    await expect(rows).toHaveCount(1)
    await expect(line(page, 'gave-the-right-values')).toContainText('calls and what was said')
    await page.locator('[data-judge-search]').fill('')
    await chip('all').click()
  })

  await test.step('its page says what it is for, and what it cannot see', async () => {
    await page.locator('[data-open-judge="chose-the-right-tool"]').click()
    const judge = part(page, 'judge')
    await expect(judge.getByRole('heading', { name: 'Chose the right tool' })).toBeFocused()
    await expect(judge.locator('[data-judge-example="good"]')).toContainText('Read an invoice')
    await expect(judge.locator('[data-judge-example="bad"]')).toContainText('List all invoices, then guess')
    await expect(judge.locator('[data-judge-fact="fits"]')).toContainText('agents with two tools or more')
    await expect(judge.locator('[data-judge-fact="cannotSee"]')).toContainText('why a tool was not offered')
    await expect(judge.locator('[data-judge-fact="costs"]')).toContainText('Nobody knows before it was measured.')
    await expect(judge.locator('[data-judge-fact="version"]')).toContainText('1')
    await expect(part(page, 'as-people')).toContainText('It comes with 60 made-up answers and their marks.')
  })

  await test.step('a Runtime of before is too old, and says so', async () => {
    await part(page, 'as-people').locator('[data-measure]').click()
    await page.locator('[data-start-measuring]').click()
    await expect(page.getByRole('dialog')).toContainText('This Runtime is too old to ask a judge. Install a newer version of it.')
    await page.keyboard.press('Escape')
  })

  await test.step('a new one gets the calls beside each answer, and the page says how often it agrees, and what it costs', async () => {
    const runtime = await JudgeRuntime.connect(page.request, org, 'Plant new', { link: 12 })
    await page.reload()
    await part(page, 'as-people').locator('[data-measure]').click()
    await page.locator('[data-measure-place]').selectOption(`${runtime.id} try-out`)
    await page.locator('[data-start-measuring]').click()
    await expect(part(page, 'as-people').locator('[data-measuring]')).toBeVisible()
    const order = await runtime.takeJudge()
    expect([order.link, order.answers.length]).toEqual([12, 60])
    expect(order.answers.every(({ seen }) => seen?.calls?.includes('The tools that it had:'))).toBe(true)
    // three that differ from the marks, wherever the marks are
    const { answers } = await platformClient(page.request).call('studio.judges.answers', { params: { orgId: org.id, judgeId: 'chose-the-right-tool' } })
    const marks = new Map(answers.map(({ id, mark }) => [id, mark!]))
    await runtime.says(order, (_, index) => { const mark = marks.get(order.answers[index]!.id)!; return index >= 3 ? mark : mark > 2 ? 1 : 5 }, { cost_usd: '0.1260' })
    await expect(line(page, 'chose-the-right-tool').locator('[data-judge-agrees]')).toHaveText('57 of 60')
    await expect(part(page, 'judge').locator('[data-judge-fact="costs"]')).toContainText('$0.0021 for a run')
    await page.screenshot({ path: test.info().outputPath('judges-of-work.png') })
    await inBothThemes(page)
    await part(page, 'as-people').locator('[data-segment="differ"]').click()
    await part(page, 'as-people').locator('[data-open-answer]').first().click()
    await page.getByRole('dialog').getByText('Its calls of tools, with values and results').click()
    await expect(page.getByRole('dialog')).toContainText('The tools that it had:')
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
  })

  await test.step('one of ours made from it sees the same, and an answer to mark has a place for the calls', async () => {
    await page.locator('[data-copy-judge]').click()
    await part(page, 'new').locator('[data-judge-more] summary').click()
    await expect(page.locator('[data-judge-check="calls"]')).toBeChecked()
    await page.locator('[data-judge-wanted]').uncheck()
    await page.locator('[data-make-judge]').click()
    await expect(said(page)).toContainText('is in the library.')
    const id = new URL(page.url()).searchParams.get('judge')!
    await expect(line(page, id).locator('[data-judge-looks]')).toHaveText('answer, what the agent was given, instructions, and calls')
    await part(page, 'as-people').locator('[data-add-answers]').click()
    const dialog = page.getByRole('dialog')
    await dialog.locator('[data-answer-name]').fill('Wrong tool')
    await dialog.locator('[data-answer-text]').fill('It is paid.')
    await dialog.getByText('What the agent was given, told and had read').click()
    await expect(dialog.locator('[data-answer-field="talk"]')).toHaveCount(0)
    await dialog.locator('[data-answer-field="calls"]').fill('Call 1: list-invoices')
    await page.locator('[data-send-answers]').click()
    await part(page, 'as-people').locator('[data-mark-next="1"]').click()
    await page.getByRole('dialog').getByText('Its calls of tools, with values and results').click()
    await expect(page.getByRole('dialog')).toContainText('Call 1: list-invoices')
  })
})

test('a check by a program: which words, a wrong pattern says why, and it needs no marks', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  await page.goto(judgesPath(org, project))
  await isShown(page)
  await page.locator('[data-open-judge="program"]').click()
  await expect(page.locator('[data-judge-form="program"]')).toBeVisible()
  await part(page, 'new').getByLabel('Title').fill('Names an invoice')
  await inBothThemes(page)
  await page.locator('[data-judge-program] select').first().selectOption('pattern')
  await page.getByRole('textbox', { name: /pattern/i }).fill('INV-[0-9')
  await page.locator('[data-make-judge]').click()
  await expect(page.locator('[data-judge-program] [aria-invalid="true"]')).toBeFocused()
  await page.getByRole('textbox', { name: /pattern/i }).fill('INV-[0-9]+')
  await page.locator('[data-make-judge]').click()
  await expect(said(page)).toHaveText('"Names an invoice" judges the tests of this project now.')
  const row = line(page, new URL(page.url()).searchParams.get('judge')!)
  await expect(row.locator('[data-judge-program]')).toHaveText('program')
  await expect(row.locator('[data-judge-looks]')).toHaveText('answer')
  await expect(row.locator('[data-judge-agrees]')).toHaveText('Always')
  await expect(part(page, 'as-people')).toHaveCount(0)
})

test('a check of how the work went (EVA-1): each kind has its words, its field and its limit', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  await page.goto(judgesPath(org, project, { judge: 'program' }))
  await isShown(page)
  const form = page.locator('[data-judge-program]')
  const kind = form.locator('select').first()
  // the line above says "good when this is true", so each of them says what is good
  await expect(kind.locator('option')).toContainText(['No call fails, or only a few', 'No call twice, or only a few', 'Not too many calls', 'No personal data in it', 'The time until the answer', 'What the models cost', 'Can be read as JSON'])
  await part(page, 'new').getByLabel('Title').fill('Answers within a minute')
  await kind.selectOption({ label: 'The time until the answer' })
  await form.getByRole('textbox').fill('soon')
  await page.locator('[data-make-judge]').click()
  await expect(form.locator('[aria-invalid="true"]')).toBeFocused()
  await form.getByRole('textbox').fill('1m')
  await inBothThemes(page)
  await page.locator('[data-make-judge]').click()
  await expect(said(page)).toHaveText('"Answers within a minute" judges the tests of this project now.')
  await expect(line(page, new URL(page.url()).searchParams.get('judge')!).locator('[data-judge-looks]')).toHaveText('the clock')
})

test('what each role may: a viewer reads everything and changes nothing, and another organisation finds nothing', async ({ page, org, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  await addMember(org, 'editor@acme.test', 'editor')
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const { judge } = await makeJudge(page.request, org)
  await markLetters(page.request, org, judge, [3, 0])
  const of = { orgId: org.id, judgeId: judge.id }
  await signInAs(page, 'viewer@acme.test', judgesPath(org, project, { judge: judge.id }), { fresh: true })
  await isShown(page)
  await expect(part(page, 'as-people').locator('[data-answers-marked="2"]')).toBeVisible()
  await expect(toggle(page, judge.name)).toHaveAttribute('aria-disabled', 'true')
  await toggle(page, judge.name).click({ force: true })
  await expect(toggle(page, judge.name), 'a press does nothing').toHaveAttribute('aria-checked', 'false')
  for (const nothing of ['[data-new-judge]', '[data-save-judge]', '[data-measure]', '[data-add-answers]', '[data-mark-next]', '[data-delete-judge]', '[data-open-judge="program"]']) await expect(page.locator(nothing), nothing).toHaveCount(0)
  await part(page, 'as-people').getByRole('button', { name: 'letter-1' }).click()
  await expect(page.getByRole('dialog').locator('[data-answer-words]')).toContainText('this is letter 1')
  await expect(page.getByRole('dialog').locator('[data-save-mark], [data-delete-answer]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.goto(judgesPath(org, project, { judge: 'new' }))
  await expect(page.locator('[data-make-judge]')).toHaveCount(0)
  for (const [email, status] of [['viewer@acme.test', 403], ['owner@globex.test', 404]] as const) {
    const { request } = await signedInRequestContext(email)
    const client = platformClient(request)
    for (const [what, call] of Object.entries({
      write: () => makeJudge(request, org),
      version: () => writeJudge(request, org, judge.id, 1, COMPLETE),
      delete: () => client.call('studio.judges.delete', { params: of }),
      'add answers': () => client.call('studio.judges.addAnswers', { params: of, body: { answers: [{ name: 'x', text: 'x' }] } }),
      use: () => client.call('studio.judges.use', { params: { orgId: org.id, projectId: project.id }, body: { name: 'tone', on: true, base: 1 } }),
    })) {
      const refused = await call().then(() => null, (error: { status: number; message: string }) => error)
      expect([email, what, refused?.status]).toEqual([email, what, status])
      expect(refused!.message).not.toContain('Refund letter')
    }
    const read = await request.get(`/api/v1/orgs/${org.id}/studio/judges/${judge.id}`)
    expect(read.status()).toBe(status === 404 ? 404 : 200)
    await request.dispose()
  }
})

test('a project that has version 1 of a judge of which there are three: it says so, and takes the newest when somebody wants it', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const { judge } = await makeJudge(page.request, org)
  await platformClient(page.request).call('studio.judges.use', { params: { orgId: org.id, projectId: project.id }, body: { name: judge.name, on: true, base: 1 } })
  await writeJudge(page.request, org, judge.id, 1, { ...COMPLETE, good_from: 3 }, 'All three')
  await writeJudge(page.request, org, judge.id, 2, { ...COMPLETE, question: 'Is it complete?' }, 'Shorter')
  await page.goto(judgesPath(org, project, { judge: judge.id }))
  await isShown(page)
  await expect(line(page, judge.id).locator('[data-judge-note]')).toHaveText('This project has version 1. The newest one is 3.')
  // what somebody changed in the project itself is not replaced without a question
  const { files, version } = await filesOf(page.request, org, project)
  const path = `judges/${judge.name}.yaml`
  await platformClient(page.request).call('studio.versions.save', { params: { orgId: org.id, projectId: project.id }, body: { base: version, files: [{ path, content: textAt(files, path).replace('good_from: 2', 'good_from: 1') }], deleted: [], message: 'By hand' } })
  await page.reload()
  await expect(line(page, judge.id)).toContainText('Changed in this project.')
  await page.locator('[data-take-version="3"]').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(`Somebody changed ${path} in this project.`)
  await expectNoSeriousViolations(page)
  await dialog.getByRole('button', { name: 'Replace it' }).click()
  await expect(said(page)).toHaveText(`This project has version 3 of "${COMPLETE.title}" now.`)
  await expect(line(page, judge.id).locator('[data-judge-note]')).toHaveCount(0)
})

test('two people change the same judge: the second one is told, keeps the words, and nothing is overwritten', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, 'admin@acme.test', 'admin')
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const { judge } = await makeJudge(page.request, org)
  await page.goto(judgesPath(org, project, { judge: judge.id }))
  const question = part(page, 'judge').getByLabel('Question to the judge')
  await question.fill('My words, which I wrote for an hour.')
  const { request: admin } = await signedInRequestContext('admin@acme.test')
  await writeJudge(admin, org, judge.id, 1, { ...COMPLETE, question: 'The words of Adam.' }, 'By Adam')
  await page.locator('[data-save-judge]').click()
  await expect(page.locator('[data-judge-stale]')).toContainText('saved version 2 while you were writing. Your words are still in the form.')
  await expect(question).toHaveValue('My words, which I wrote for an hour.')
  // after a reload they are still there, and the page still says it
  await page.reload()
  await expect(question).toHaveValue('My words, which I wrote for an hour.')
  await expect(page.locator('[data-judge-stale]')).toBeVisible()
  await page.locator('[data-stale="mine"]').click()
  await page.locator('[data-save-judge]').click()
  await expect(said(page)).toContainText('is saved as version 3.')
  await part(page, 'judge').locator('[data-judge-versions="3"] summary').click()
  await part(page, 'judge').getByRole('button', { name: 'Look at it: version 2' }).click()
  await expect(page.getByRole('dialog')).toContainText('The words of Adam.')
  await page.locator('[data-bring-back]').click()
  await expect(said(page)).toHaveText('Version 2 is back, as version 4.')
  await expect(question).toHaveValue('The words of Adam.')
  // somebody deletes it while it is open
  await platformClient(admin).call('studio.judges.delete', { params: { orgId: org.id, judgeId: judge.id } })
  consoleGuard.allow(/status of 404/)
  await question.fill('Too late.')
  await page.locator('[data-save-judge]').click()
  await expect(part(page, 'judge')).toContainText('It is not there any more. Somebody deleted it.')
  await expect(question).toHaveValue('Too late.')
  await admin.dispose()
})

test('Back and Forward, two tabs, two presses at once, and a sign-in that ends while a form is filled in', async ({ page, org, browser, consoleGuard }) => {
  consoleGuard.allow(/status of (401|409)/)
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const { judge } = await makeJudge(page.request, org)
  await page.goto(judgesPath(org, project))
  await isShown(page)
  await line(page, judge.id).getByRole('link').first().click()
  await expect(part(page, 'judge')).toContainText(COMPLETE.title)
  await page.goBack()
  await expect(part(page, 'judge')).toHaveCount(0)
  await page.goForward()
  await expect(part(page, 'judge')).toContainText(COMPLETE.title)

  // Two tabs turn it on at the same moment: it happens once, and both show the same
  const tab = await page.context().newPage()
  await tab.goto(judgesPath(org, project))
  await isShown(tab)
  await Promise.all([page, tab].map((one) => toggle(one, judge.name).click()))
  await tab.bringToFront()
  for (const one of [page, tab]) {
    await one.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(toggle(one, judge.name)).toBeChecked()
  }
  const { files, version } = await filesOf(page.request, org, project)
  expect(version, 'two presses at once are one version').toBe(2)
  expect(files.filter(({ path }) => path === `judges/${judge.name}.yaml`)).toHaveLength(1)
  // Another version that one tab made stands in the other one when the person comes back to it
  await writeJudge(page.request, org, judge.id, 1, { ...COMPLETE, question: 'Asked more clearly in the other tab.' })
  await tab.close()
  await page.bringToFront()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(part(page, 'judge').getByLabel('Question to the judge')).toHaveValue('Asked more clearly in the other tab.')

  // A sign-in of its own, so that its end is not the end of the one that the other tests use
  const theirs = await (await browser.newContext()).newPage()
  const form = judgesPath(org, project, { judge: 'new' })
  await signInAs(theirs, org.owner.email, form, { fresh: true })
  await theirs.goto(form)
  const fields = part(theirs, 'new')
  await fields.getByLabel('Title').fill('Says what comes next')
  await fields.getByLabel('Question to the judge').fill('Does the letter say what happens next?')
  await signInEnds(theirs, theirs.locator('[data-make-judge]'))
  await signInAs(theirs, org.owner.email, form, { fresh: true })
  await theirs.goto(form)
  await expect(fields.getByLabel('Title')).toHaveValue('Says what comes next')
  await expect(fields.getByLabel('Question to the judge')).toHaveValue('Does the letter say what happens next?')
  await theirs.context().close()
})

test('strange names, and phones of 390 and 320 px: as they were typed, nothing is cut, and nothing scrolls sideways', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const LONG = `<b>Größe</b> 👋 مرحبا ${'Rückerstattungsbestätigungsschreiben'.repeat(5)}`.slice(0, 200)
  const { judge } = await makeJudge(page.request, org, { ...COMPLETE, title: LONG, description: `${'Donaudampfschifffahrt'.repeat(8)} <script>alert(1)</script>` })
  await markLetters(page.request, org, judge, [3])
  await page.goto(judgesPath(org, project, { judge: judge.id }))
  await isShown(page)
  await expect(line(page, judge.id).getByRole('link', { name: LONG })).toBeVisible()
  await expect(part(page, 'judge').getByLabel('Title')).toHaveValue(LONG)
  // Each page is loaded once and made narrower: a load for each width took GitHub's machines more than six minutes
  for (const [name, query] of [['a judge', { judge: judge.id }], ['a ready one', { judge: 'handed-over-in-time' }], ['the list', {}], ['a new one', { judge: 'new' }], ['a new check', { judge: 'program' }], ['of the project', { of: 'project' }]] as const) {
    await page.goto(judgesPath(org, project, query))
    await isShown(page)
    for (const width of [1280, 1024, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))))
      await expectNoSidewaysScroll(page, `${name} at ${width} px`)
    }
  }
  // on a phone the open judge has the page to itself, with a way back
  await page.goto(judgesPath(org, project, { judge: judge.id }))
  await expect(part(page, 'list')).toBeHidden()
  await part(page, 'as-people').getByRole('button', { name: 'letter-1' }).click()
  await expectNoSidewaysScroll(page, 'an answer at 320 px')
  await expectNoSeriousViolations(page)
  for (const button of await page.getByRole('dialog').getByRole('button').all()) expect((await button.boundingBox())!.height, 'a thumb hits it').toBeGreaterThanOrEqual(24)
  await page.keyboard.press('Escape')
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('phone.png'), fullPage: true })
  await page.locator('[data-all-judges] a, a[data-all-judges]').click()
  await expect(part(page, 'list')).toBeVisible()
  await expectNoSeriousViolations(page)
})

test('@speed 1,000 judges: on the page within a second, found by a word, and shown in parts', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const { judge } = await makeJudge(page.request, org)
  const list = await platformClient(page.request).call('studio.judges.list', { params: { orgId: org.id } })
  // the service with as many: library.integration.ts
  const many = Array.from({ length: 1_000 }, (_, index) => ({ ...judge, id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, name: `letter-${index}`, title: `Letter ${index} ist vollständig` }))
  await page.route(/\/studio\/judges$/, (route) => route.fulfill({ json: { ...list, judges: [...list.judges.filter(({ isReady }) => isReady), ...many] } }))
  await page.goto(testsPath(org, project))
  // With the machine to itself (support/alone.ts), and back with the browser's button: twenty loads took GitHub's machines two minutes
  const { value: times } = await alone(async () => {
    const times: number[] = []
    for (let round = 0; round < 20; round++) {
      if (round > 0) await page.goBack()
      await page.locator('[data-to-judges]').waitFor()
      times.push(await pressToShown(page, '[data-to-judges]', '[data-judge-list]'))
    }
    return times
  })
  const p95 = times.toSorted((a, b) => a - b)[18]!
  test.info().annotations.push({ type: 'p95', description: `${p95} ms` })
  console.log(`1,000 judges: p95 ${p95} ms`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  await expect(page.locator('tbody [data-judge]')).toHaveCount(100)
  await page.locator('[data-more-judges]').click()
  await expect(page.locator('tbody [data-judge]')).toHaveCount(200)
  await expect(page.locator('tbody [data-judge]').nth(100).getByRole('link')).toBeFocused()
  await page.locator('[data-judge-search]').fill('LETTER 777 vollstandig')
  await expect(page.locator('tbody [data-judge]')).toHaveCount(1)
  await expect(page.locator('tbody [data-judge]')).toContainText('Letter 777')
  await expectNoSeriousViolations(page)
  await page.locator('[data-judge-search]').fill('nobody wrote this')
  await expect(page.locator('[data-no-judge-found]')).toBeVisible()
})

test('a service that is slow or away: a waiting state, one sentence with a way to try again, and what was typed stays', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 502|Failed to load/)
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const gate = Promise.withResolvers<void>()
  await page.route(/\/studio\/judges$/, async (route) => { await gate.promise; await route.fallback() })
  await page.goto(judgesPath(org, project, { judge: 'new' }))
  await expect(page.getByText('Reading the judges')).toBeAttached()
  gate.resolve()
  await isShown(page)
  await part(page, 'new').getByLabel('Title').fill('Kept over a reload')
  await part(page, 'new').getByLabel('Question to the judge').fill('Is it kept?')
  await page.getByRole('textbox', { name: 'Point 1' }).fill('It is still there.')
  const away = await serverAway(page, /\/studio\/judges$/)
  await page.locator('[data-make-judge]').click()
  await expect(page.locator('.web-request-error')).toBeVisible()
  await expect(part(page, 'new').getByLabel('Title')).toHaveValue('Kept over a reload')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
  await away.back()
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(part(page, 'new').getByLabel('Question to the judge')).toHaveValue('Is it kept?')
  await page.locator('[data-make-judge]').click()
  await expect(said(page)).toContainText('"Kept over a reload" judges the tests of this project now.')
})

test('with the keyboard alone: turn one on, open it, mark an answer', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const { judge } = await makeJudge(page.request, org)
  const client = platformClient(page.request)
  await client.call('studio.judges.addAnswers', { params: { orgId: org.id, judgeId: judge.id }, body: { answers: [{ name: 'one', text: 'One.' }, { name: 'two', text: 'Two.' }] } })
  await page.goto(judgesPath(org, project))
  await isShown(page)
  const until = async (selector: string) => {
    for (let press = 0; press < 80; press++) {
      if (await page.evaluate((one) => document.activeElement?.matches(one), selector)) return
      await page.keyboard.press('Tab')
    }
    throw new Error(`the keyboard does not reach ${selector}`)
  }
  // past the 25 that come with the program, as everybody would who has only keys
  await until('[data-judge-search]')
  await page.keyboard.type('refund letter')
  await until(`[data-judge-switch="${judge.name}"]`)
  await page.keyboard.press('Space')
  await expect(toggle(page, judge.name)).toHaveAttribute('aria-checked', 'true')
  await expect(toggle(page, judge.name), 'the focus stays where it was').toBeFocused()
  await until(`[data-open-judge="${judge.id}"]`)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: COMPLETE.title })).toBeFocused()
  await until('[data-mark-next]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-answer-words]')).toHaveText('One.')
  await expect(page.getByRole('heading', { name: 'The answer' }), 'what is to be marked comes first, not "Delete the answer"').toBeFocused()
  await until('[data-mark="0"]')
  await page.keyboard.press('Space')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-answer-words]')).toHaveText('Two.')
  await expect(page.getByRole('heading', { name: 'The answer' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(part(page, 'as-people').locator('[data-mark-next="1"]')).toBeFocused()
})

test('what judging costs stands beside the button that starts the tests', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const { judge } = await makeJudge(page.request, org)
  const runtime = await JudgeRuntime.connect(page.request, org, 'Plant one')
  await markLetters(page.request, org, judge, [3, 2, 1, 0])
  const client = platformClient(page.request)
  const cost = page.locator('[data-run-tests] [data-judging-cost]')
  // no judge is on: a test can still ask a model a question of its own, so nobody reads "0 answers"
  const asked = page.waitForResponse((response) => response.url().includes(`/projects/${project.id}/judges`) && response.ok())
  await page.goto(releasesPath(org, project))
  await asked
  await expect(page.locator('[data-run-tests]')).toBeVisible()
  await expect(cost).toHaveCount(0)
  await client.call('studio.judges.use', { params: { orgId: org.id, projectId: project.id }, body: { name: judge.name, on: true, base: 1 } })
  await page.reload()
  await expect(cost).toContainText('was not asked before')
  await client.call('studio.judges.measure', { params: { orgId: org.id, projectId: project.id, judgeId: judge.id }, body: { version: 1, runtimeId: runtime.id, area: 'try-out' } })
  await runtime.says(await runtime.takeJudge(), (_, index) => 3 - index)
  await page.reload()
  await expect(cost).toContainText(/models judge \d+ answers? of \d+ tests\. Judging costs about \$0\.\d+/)
  await expectNoSeriousViolations(page)
})
