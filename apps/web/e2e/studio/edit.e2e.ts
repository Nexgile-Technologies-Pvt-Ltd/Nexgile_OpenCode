/**
 * Changing a workflow on the canvas (STU-5) on the local stack:
 *
 * - A person adds, fills in, moves, copies and deletes steps. Each finished change is a version, and only the lines that it is about are
 *   different in the file.
 * - The same with the keyboard alone.
 * - Undo goes back over changes that the list of versions shows as one line (#1505), also after a look at that list.
 * - Undo and redo, a double click on "Add", what others use, and what cannot be done: a clear sentence and no broken file.
 * - A new action asks its four questions, a value of an earlier step is chosen from a list, and a step goes to another project.
 * - The heading of a panel, which stays at the top, never covers what the keyboard is on.
 * - Two people in the same workflow, and a network that is gone for a minute.
 * - The forms of a step, of an action and of the workflow in the light and in the dark theme, and on a phone (320 px).
 * - A tablet that is turned takes no words away that somebody was writing.
 * - A viewer sees the picture as before.
 */
import type { Locator, Page, Route } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { copyElsewhere } from '../support/clipboard.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { colleagueSaves } from './support/code.ts'
import { lineBreaks } from './support/lost-answers.ts'
import { example, makeProject, projectPath, workflow } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, noGaps, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const FLOW = 'workflows/refund.yaml'
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const step = (page: Page, id: string) => page.locator(`[data-step="${id}"]`)
const form = (page: Page, id?: string) => page.locator(id === undefined ? '[data-step-form]' : `[data-step-form][data-step-details="${id}"]`)
const field = (within: Page | Locator, path: string) => within.locator(`[data-field="${path}"]`)
const steps = (page: Page) => page.locator('[data-step]').evaluateAll(cards => cards.map(card => card.getAttribute('data-step')!))
/** Everything is a version of the project. */
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')

/** The files of the newest version, as the service has them. */
async function filesOf(page: Page, org: StudioOrg, project: { id: string }): Promise<{ version: number; files: Map<string, string> }> {
  const params = { orgId: org.id, projectId: project.id }
  const { version } = await platformClient(page.request).call('studio.projects.get', { params })
  const { files } = await platformClient(page.request).call('studio.versions.package', { params: { ...params, version } })
  return { version, files: new Map(files.map(({ path, content }) => [path, content])) }
}
/** The lines that are different, as `- old` and `+ new`. */
function different(before: string, after: string): string[] {
  const [a, b] = [before.split('\n'), after.split('\n')]
  const [left, right] = [new Map<string, number>(), new Map<string, number>()]
  for (const line of a) left.set(line, (left.get(line) ?? 0) + 1)
  for (const line of b) right.set(line, (right.get(line) ?? 0) + 1)
  const extra = (lines: string[], others: Map<string, number>, sign: string) => {
    const rest = new Map(others)
    return lines.flatMap((line) => {
      const count = rest.get(line) ?? 0
      rest.set(line, count - 1)
      return count > 0 ? [] : [`${sign} ${line.trim()}`]
    })
  }
  return [...extra(a, right, '-'), ...extra(b, left, '+')]
}

/** Both themes, one after the other; the test goes on in the light one. */
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('a step is added, filled in, moved, copied and deleted, and each change is saved as it is made', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const first = await filesOf(page, org, project)
  await page.goto(projectPath(org, project, { workflow: 'refund' }))
  await expect(step(page, 'book')).toBeVisible()

  // The "+" after a step opens the form of a new one, at this place
  await page.locator('[data-insert="after:invoice"]').click()
  const fresh = page.locator('[data-new-step]')
  await expect(fresh.getByRole('heading', { name: en('studio.edit.newStep.title') })).toBeFocused()
  await expect(fresh.locator('[data-choose-place]')).toHaveValue('after:invoice')
  await expectAccessible(page)
  await fresh.locator('[data-add-step]').click()
  await expect(fresh.getByText(en('studio.edit.newStep.noKind'))).toBeVisible()
  await fresh.getByText(en('studio.canvas.kind.ask'), { exact: true }).click()
  await fresh.locator('[data-add-step]').click()
  await expect(fresh.getByText(en('studio.edit.newStep.noName'))).toBeVisible()
  await expect(fresh.locator('[data-new-step-title]')).toBeFocused()
  await fresh.locator('[data-new-step-title]').fill('Ask the customer')
  // A double click makes one step
  await fresh.locator('[data-add-step]').dblclick()
  await expect(form(page, 'ask-the-customer')).toBeVisible()
  await expect(form(page).getByRole('heading', { level: 3, name: 'Ask the customer' })).toBeFocused()
  expect((await steps(page)).slice(0, 5)).toEqual(['read-letter', 'invoice', 'ask-the-customer', 'decide', 'allowed'])
  await isSaved(page)
  await expect(page.locator('[data-project-version]')).toHaveAttribute('data-project-version', '2')
  const added = await filesOf(page, org, project)
  expect(different(first.files.get(FLOW)!, added.files.get(FLOW)!)).toEqual(['+ - { id: ask-the-customer, title: Ask the customer, kind: ask }', '+ '])

  // What has to be there is asked for, and nothing is filled in for the person
  const ask = form(page, 'ask-the-customer')
  for (const name of ['to', 'question', 'form', 'deadline']) await expect(field(ask, name)).toContainText(en('studio.form.isMissing'))
  await field(ask, 'to').getByRole('textbox').fill('role:customer-care')
  await page.keyboard.press('Enter')
  await field(ask, 'question').getByRole('textbox').fill('Which invoice is it?')
  await field(ask, 'deadline').getByRole('textbox').fill('2d')
  await field(ask, 'form').getByRole('button', { name: en('studio.form.addToAs', { name: en('studio.form.label.form'), way: en('studio.changes.word.form.text').replace(/^./, first => first.toUpperCase()) }) }).click()
  await expect(field(ask, 'form').locator('[data-entry]')).toHaveCount(1)
  await isSaved(page)
  await shot(page, 'filled')
  const filled = await filesOf(page, org, project)
  expect(filled.files.get(FLOW)).toContain("to: role:customer-care")
  expect(filled.files.get(FLOW)).toContain('question: Which invoice is it?')
  expect(filled.files.get(FLOW)).toContain('deadline: 2d')
  expect([...filled.files].filter(([path, content]) => first.files.get(path) !== content).map(([path]) => path)).toEqual([FLOW])
  for (const line of different(first.files.get(FLOW)!, filled.files.get(FLOW)!)) expect(line).toMatch(/^\+/)

  // Down by one, into a branch, a copy, and away again
  await ask.locator('[data-step-do="down"]').click()
  await expect.poll(async () => (await steps(page)).slice(0, 5)).toEqual(['read-letter', 'invoice', 'decide', 'ask-the-customer', 'allowed'])
  await ask.locator('[data-step-do="moveTo"]').click()
  const dialog = page.getByRole('dialog', { name: en('studio.edit.move.title', { title: 'Ask the customer' }) })
  await expectNoSeriousViolations(page)
  await dialog.getByRole('combobox').selectOption('after:refused')
  await dialog.getByRole('button', { name: en('studio.edit.move.go') }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => steps(page)).toEqual(['read-letter', 'invoice', 'decide', 'allowed', 'book', 'ask-finance', 'booked', 'refused', 'ask-the-customer'])
  await ask.locator('[data-step-do="copy"]').click()
  await expect(form(page, 'ask-the-customer-2')).toBeVisible()
  await form(page).locator('[data-step-do="remove"]').click()
  await expect(step(page, 'ask-the-customer-2')).toHaveCount(0)
  await expect(step(page, 'ask-the-customer')).toBeFocused()
  await isSaved(page)

  // Back to the beginning, one after the other
  const undo = page.locator('[data-undo]')
  while (await undo.isEnabled()) await undo.click()
  await isSaved(page)
  expect((await filesOf(page, org, project)).files).toEqual(first.files)
  // And everything again
  const redo = page.locator('[data-redo]')
  while (await redo.isEnabled()) await redo.click()
  await isSaved(page)
  expect((await filesOf(page, org, project)).files.get(FLOW)).toContain('question: Which invoice is it?')
})

test('undo goes back over a sitting that the list of versions shows as one line, also after a look at the list', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const first = await filesOf(page, org, project)
  const version = (number: number) => expect(page.locator('[data-project-version]')).toHaveAttribute('data-project-version', String(number))
  await page.goto(projectPath(org, project, { workflow: 'refund', step: 'book' }))
  const titled = field(form(page, 'book'), 'title').getByRole('textbox')
  for (const [index, words] of ['One', 'Two', 'Three'].entries()) {
    await titled.fill(words)
    await page.keyboard.press('Tab')
    await version(index + 2)
  }

  await page.getByRole('link', { name: en('studio.project.views.versions') }).click()
  const sitting = page.locator('[data-sitting="1-4"]')
  await expect(sitting).toContainText('4 changes in one sitting')
  await expect(page.locator('[data-sittings]')).toHaveAttribute('data-sittings', '1')
  await sitting.locator('[data-open-sitting]').click()
  await expect(sitting.locator('[data-version]')).toHaveCount(4)

  await page.getByRole('link', { name: en('studio.project.views.picture') }).click()
  const [undo, redo] = [page.locator('[data-undo]'), page.locator('[data-redo]')]
  for (const number of [5, 6, 7]) {
    await undo.click()
    await version(number)
  }
  await expect(undo).toBeDisabled()
  expect((await filesOf(page, org, project)).files).toEqual(first.files)
  await redo.click()
  await version(8)
  expect(different(first.files.get(FLOW)!, (await filesOf(page, org, project)).files.get(FLOW)!)).toContainEqual(expect.stringContaining('One'))
  // They are one line again, with what was taken back
  await page.getByRole('link', { name: en('studio.project.views.versions') }).click()
  await expect(page.locator('[data-sitting="1-8"]')).toContainText('8 changes in one sitting')

  // A page that is opened again begins with nothing to undo
  await page.reload()
  await page.getByRole('link', { name: en('studio.project.views.picture') }).click()
  await expect(undo).toBeDisabled()
})

test('everything with the keyboard alone, also moving a step', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(projectPath(org, project, { workflow: 'refund' }))
  await expect(step(page, 'invoice')).toBeVisible()
  await step(page, 'invoice').focus()
  await page.keyboard.press('Alt+ArrowUp')
  // It uses nothing of the step before it, so it can stand first, and the focus goes with it
  await expect.poll(async () => (await steps(page)).slice(0, 3)).toEqual(['invoice', 'read-letter', 'decide'])
  await expect(step(page, 'invoice')).toBeFocused()
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await steps(page)).slice(0, 3)).toEqual(['read-letter', 'invoice', 'decide'])
  await page.keyboard.press('Control+Shift+z')
  await expect.poll(async () => (await steps(page)).slice(0, 3)).toEqual(['invoice', 'read-letter', 'decide'])
  // also when nothing has the focus, as after a press of a button with a mouse in Safari
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await steps(page)).slice(0, 3)).toEqual(['read-letter', 'invoice', 'decide'])

  // A step that would use a result before it is there stays, and the page says why
  await step(page, 'decide').focus()
  await page.keyboard.press('Alt+ArrowUp')
  await expect(page.locator('[data-edit-refusal="too_early"]')).toBeVisible()
  await page.keyboard.press('Alt+ArrowUp')
  await expect.poll(async () => (await steps(page)).slice(0, 3)).toEqual(['read-letter', 'invoice', 'decide'])
  await shot(page, 'refusal')

  // A new step behind the one that has the keyboard: Tab goes to its "+"
  await step(page, 'invoice').focus()
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-insert="after:invoice"]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-new-step]').getByRole('heading')).toBeFocused()
  // The cross, then the kinds: the arrows choose
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  // To the last one. Safari does not go from the first to the last with one press.
  const kinds = await page.locator('[data-new-step-kind]').count()
  for (let place = 1; place < kinds; place++) await page.keyboard.press('ArrowDown')
  await expect(page.locator('[data-new-step-kind="end"]')).toBeChecked()
  // back to a wait, however many kinds stand between the two
  const wait = await page.locator('[data-new-step-kind]').evaluateAll((all) => all.findIndex((one) => one.getAttribute('data-new-step-kind') === 'wait'))
  for (let place = kinds - 1; place > wait; place--) await page.keyboard.press('ArrowUp')
  await expect(page.locator('[data-new-step-kind="wait"]')).toBeChecked()
  await page.keyboard.press('Tab')
  await page.keyboard.type('Wait a day')
  await page.keyboard.press('Enter')
  await expect(form(page, 'wait-a-day').getByRole('heading', { level: 3 })).toBeFocused()
  // Escape in a field takes back what was written, and the next one closes the page
  const title = field(form(page), 'title').getByRole('textbox')
  await title.focus()
  await page.keyboard.type(' or two')
  await page.keyboard.press('Escape')
  await expect(title).toHaveValue('Wait a day')
  await page.keyboard.press('End')
  await page.keyboard.type(' or two')
  await page.keyboard.press('Enter')
  await expect(step(page, 'wait-a-day')).toContainText('Wait a day or two')
  // A field that was not there yet gets the keyboard as soon as it is added
  await form(page).locator('[data-more-field="for"]').focus()
  await page.keyboard.press('Enter')
  await expect(field(form(page), 'for').getByRole('textbox')).toBeFocused()
  await page.keyboard.type('2d')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(form(page)).toHaveCount(0)
  await expect(step(page, 'wait-a-day')).toBeFocused()
  await page.keyboard.press('Delete')
  await expect(step(page, 'wait-a-day')).toHaveCount(0)
  await expect(step(page, 'invoice')).toBeFocused()
  await isSaved(page)
})

test('what a step uses opens beside it, a new name goes everywhere, and what others use is not deleted without a question', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const first = await filesOf(page, org, project)
  await page.goto(projectPath(org, project, { workflow: 'refund', step: 'book' }))
  await form(page, 'book').locator('[data-open-action="book-refund"]').click()
  const action = page.locator('[data-thing="actions/book-refund"]')
  await expect(action.getByRole('heading', { level: 3 })).toBeFocused()
  await expectAccessible(page)
  // Whether it is approved is decided in the map, and not by a field of the form
  await expect(field(action, 'state')).toHaveCount(0)
  await expect(action.locator('[data-to-map]')).toHaveAttribute('href', projectPath(org, project).concat('/map?entry=action%2Fbook-refund'))
  // From the action to its business system, and the whole way back
  await field(action, 'connection').locator('[data-open-thing]').click()
  await expect(page.locator('[data-thing^="connections/"]')).toBeVisible()
  await page.locator('[data-panel-back]').click()
  await expect(action).toBeVisible()
  await field(action, 'title').getByRole('textbox').fill('Pay the money back')
  await page.keyboard.press('Enter')
  await page.locator('[data-panel-back]').click()
  await expect(form(page, 'book')).toBeVisible()

  // Another name in the files: every place that names it follows, here and in the tests of the workflow
  const id = field(form(page, 'book'), 'id').getByRole('textbox')
  await id.fill('Pay back')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-edit-refusal="bad_id"]')).toBeVisible()
  await expect(id).toHaveValue('Pay back')
  await id.fill('pay-back')
  await page.keyboard.press('Enter')
  await expect(form(page, 'pay-back')).toBeVisible()
  await expect(page).toHaveURL(/step=pay-back/)
  await isSaved(page)
  const renamed = await filesOf(page, org, project)
  expect(renamed.files.get(FLOW)).toContain('refundId: ${steps.pay-back.output.refundId}')
  expect([...renamed.files.values()].join('\n')).not.toMatch(/steps\.book\b|\bid: book$/m)
  expect(renamed.files.get('ontology/actions/book-refund.yaml')).toContain('title: Pay the money back')
  expect(renamed.files.get(FLOW)!.split('\n').length).toBe(first.files.get(FLOW)!.split('\n').length)

  // Others use its result: who, and then only on purpose
  await form(page).locator('[data-step-do="remove"]').click()
  const dialog = page.getByRole('dialog', { name: en('studio.edit.remove.title', { title: 'Book the refund' }) })
  await expect(dialog.locator('[data-used-by]')).toContainText(FLOW)
  await expectNoSeriousViolations(page)
  await shot(page, 'used-by')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(step(page, 'pay-back')).toBeVisible()
  await form(page).locator('[data-step-do="remove"]').click()
  await dialog.locator('[data-remove-anyway]').click()
  await expect(step(page, 'pay-back')).toHaveCount(0)
  await expect(step(page, 'ask-finance')).toHaveCount(0)
  await isSaved(page)
  // The check says at once what is missing now
  await expect(page.getByText(/things? to repair in this package/)).toBeVisible()
  await page.locator('[data-undo]').click()
  await expect(step(page, 'ask-finance')).toBeVisible()
  await isSaved(page)
  expect((await filesOf(page, org, project)).files).toEqual(renamed.files)
})

test('the heading of a panel stays at the top while the panel scrolls, and never covers what the keyboard is on', async ({ page, org }) => {
  const long = 'Reads the letters of the customers in the north and in the south, and says what each of them asks for'
  const files = example('everything').map((file) => file.path === 'agents/helper.yaml' ? { ...file, content: file.content.replace('title: Helper', `title: ${long}`) } : file)
  const project = await makeProject(page.request, org, 'Everything', files)
  await page.setViewportSize({ width: 1280, height: 800 })
  const panel = page.locator('[data-canvas-aside]')
  const heading = panel.locator('section > header')
  const focused = panel.locator(':focus')

  for (const thing of [null, 'agents/helper']) {
    await page.goto(projectPath(org, project, { workflow: 'everything', ...(thing && { thing }) }))
    if (!thing) await page.locator('[data-parts-open]').click()
    await expect(panel.getByRole('heading', { level: 3 }).first()).toContainText(thing ? long : en('studio.edit.parts.title'))
    // From the last control of the panel up to its heading, as somebody goes who missed one
    const controls = panel.locator('button, a[href], input, select, textarea, summary').filter({ visible: true })
    await controls.last().focus()
    const top = await panel.evaluate((element) => element.scrollTop)
    expect(top, 'the panel is longer than the window').toBeGreaterThan(300)
    let stops = 0
    for (; stops < 200; stops += 1) {
      if (await heading.locator(':focus').count()) break
      const [bar, box] = [await heading.boundingBox(), await focused.boundingBox()]
      expect(box!.y, `${await focused.evaluate((element) => element.outerHTML.slice(0, 200))} stands below the heading`).toBeGreaterThanOrEqual(bar!.y + bar!.height - 1)
      await page.keyboard.press('Shift+Tab')
    }
    expect(stops).toBeGreaterThan(15)
    await expect(heading).toBeInViewport()
  }
})

test('an empty project gets its first workflow, and the last step can go again', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Holidays 2027', [])
  await page.goto(projectPath(org, project))
  await expect(page.locator('[data-no-workflow]')).toBeVisible()
  await expectAccessible(page)
  await page.locator('[data-first-workflow]').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: en('studio.edit.newThing.make') }).click()
  await expect(dialog.getByText(en('studio.edit.newThing.noTitle'))).toBeVisible()
  await dialog.locator('[data-new-thing-title]').fill('Ask for a holiday')
  await expect(dialog.locator('[data-new-thing-id]')).toHaveValue('ask-for-a-holiday')
  await dialog.getByRole('button', { name: en('studio.edit.newThing.make') }).click()
  const flow = page.locator('[data-thing="workflows/ask-for-a-holiday"]')
  await expect(flow.getByRole('heading', { level: 3 })).toBeFocused()
  await isSaved(page)
  const { files } = await filesOf(page, org, project)
  expect([...files.keys()].sort()).toEqual(['agent-package.yaml', 'workflows/ask-for-a-holiday.yaml'])
  expect(files.get('agent-package.yaml')).toContain('name: holidays-2027')
  await shot(page, 'first-workflow')
  // The first step goes to the only place that there is
  await page.locator('[data-insert]').click()
  await page.locator('[data-new-step]').getByText(en('studio.canvas.kind.end'), { exact: true }).click()
  await page.locator('[data-new-step-title]').fill('Done')
  await page.keyboard.press('Enter')
  await expect(step(page, 'done')).toBeVisible()
  // The last step can go again: a workflow without a step is a finding, not a broken file
  await form(page, 'done').locator('[data-step-do="remove"]').click()
  await expect(step(page, 'done')).toHaveCount(0)
  await isSaved(page)
  expect((await filesOf(page, org, project)).files.get('workflows/ask-for-a-holiday.yaml')).toContain('steps: []')
  await page.reload()
  await expect(page.locator('[data-workflow-canvas="ask-for-a-holiday"]')).toBeVisible()
  await expect(page.locator('[data-insert]')).toHaveCount(1)
})

test('a tablet is turned while somebody writes in a step: the words are in the field of the list, and in that of the picture again', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto(projectPath(org, project, { workflow: 'refund', step: 'book' }))
  const title = field(form(page, 'book'), 'title').getByRole('textbox')
  for (const [width, height, now, word] of [[768, 1024, 'list', ' at once'], [1024, 768, 'picture', ' or later']] as const) {
    const before = await title.inputValue()
    await title.press('End')
    await title.pressSequentially(word)
    await page.setViewportSize({ width, height })
    await expect(page.locator(`[data-canvas-form="${now}"]`)).toBeVisible()
    await expect(title).toHaveValue(`${before}${word}`)
  }
  await isSaved(page)
  expect((await filesOf(page, org, project)).files.get(FLOW)).toContain('title: Book the refund at once or later')
})

test('on a phone the list has the same functions, and a viewer changes nothing', async ({ page, org, addMember, browser, signInAs }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(projectPath(org, project, { workflow: 'refund' }))
  await expect(page.locator('[data-canvas-form="list"]')).toBeVisible()
  await page.locator('[data-insert="after:invoice"]').click()
  await page.locator('[data-new-step]').getByText(en('studio.canvas.kind.wait'), { exact: true }).click()
  await page.locator('[data-new-step-title]').fill('Wait a day')
  await page.locator('[data-add-step]').click()
  await expect(form(page, 'wait-a-day')).toBeVisible()
  await form(page).locator('[data-more-field="for"]').click()
  await field(form(page), 'for').getByRole('textbox').fill('1d')
  await page.keyboard.press('Enter')
  await isSaved(page)
  await expectNoSidewaysScroll(page, 'the form of a step')
  await expectAccessible(page)
  await shot(page, 'phone')
  await form(page).locator('[data-step-do="up"]').click()
  await expect.poll(async () => (await steps(page)).slice(0, 3)).toEqual(['read-letter', 'wait-a-day', 'invoice'])
  await isSaved(page)

  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  const theirs = await context.newPage()
  try {
    await signInAs(theirs, 'viewer@acme.test', projectPath(org, project, { workflow: 'refund', step: 'wait-a-day' }))
    await expect(theirs.locator('[data-step-details="wait-a-day"]')).toBeVisible()
    for (const what of ['[data-step-form]', '[data-insert]', '[data-new-step-open]', '[data-undo]', '[data-save-state]']) await expect(theirs.locator(what)).toHaveCount(0)
    await theirs.locator('[data-step="wait-a-day"]').focus()
    await theirs.keyboard.press('Delete')
    await theirs.keyboard.press('Alt+ArrowUp')
    await expect(theirs.locator('[data-step="wait-a-day"]')).toBeVisible()
    // and pulls nothing (#1506)
    const { x, y } = (await theirs.locator('[data-step="wait-a-day"]').boundingBox())!
    await theirs.mouse.move(x + 20, y + 20)
    await theirs.mouse.down()
    await theirs.mouse.move(x + 20, y + 200, { steps: 6 })
    await theirs.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
    for (const what of ['[data-held-step]', '[data-pull-mark]', '[data-pulling]']) await expect(theirs.locator(what)).toHaveCount(0)
    await theirs.mouse.up()
  } finally {
    await context.close()
  }
})

test('a new action asks its four questions, fills in nothing, and a policy allows it with one press', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(projectPath(org, project, { workflow: 'refund', step: 'book' }))
  // One that is finished has its answers in words, and each can be opened again
  const questions = form(page).locator('[data-questions]')
  await expect(questions).toHaveAttribute('data-questions', '0')
  const question = (name: string) => questions.locator(`[data-question="${name}"]`)
  await expect(question('limit')).toContainText('At most EUR 5,000.00 a day')
  await expect(question('approval')).toContainText('finance-lead has to say yes')
  await expect(questions.locator('select')).toHaveCount(0)
  await question('limit').locator('[data-change-answer]').click()
  await expect(field(question('limit'), 'limit').locator('select').first()).toHaveValue('sum_of')

  await page.locator('[data-insert="after:invoice"]').click()
  await page.locator('[data-new-step]').getByText(en('studio.canvas.kind.action'), { exact: true }).click()
  await page.locator('[data-new-step-title]').fill('Write a note')
  await page.keyboard.press('Enter')
  await expect(form(page, 'write-a-note')).toBeVisible()
  await expect(questions).toHaveAttribute('data-questions', '4')
  await expect(questions.getByText(en('studio.edit.questions.actionFirst'))).toHaveCount(2)
  // The new action is made from here, and the person stays with the step
  await field(question('what'), 'action').locator('select').selectOption({ label: en('studio.form.new') })
  await page.locator('[data-new-thing-title]').fill('Write a note')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(form(page).getByRole('heading', { level: 3 })).toBeFocused()
  await expect(questions).toHaveAttribute('data-questions', '4')
  await expectAccessible(page)
  await shot(page, 'open')
  await isSaved(page)
  const ACTION = 'ontology/actions/write-a-note.yaml'
  const open = await filesOf(page, org, project)
  // Not one of the four answers is there, so nobody can overlook one that somebody else chose
  expect(open.files.get(ACTION)).not.toMatch(/^(object|connection|effect|undo|limit|approval):/m)
  expect(different(example('refund').find(({ path }) => path === FLOW)!.content, open.files.get(FLOW)!).join('\n')).not.toContain('on_failure')

  await expect(form(page).locator('[data-not-allowed="write-a-note"]')).toBeVisible()
  await form(page).locator('[data-allow-it]').click()
  await expect(form(page).locator('[data-not-allowed]')).toHaveCount(0)
  await isSaved(page)
  const allowed = await filesOf(page, org, project)
  expect(different(open.files.get('policies/refund.cedar')!, allowed.files.get('policies/refund.cedar')!)).toEqual(['+ // "Refund a customer" may use "Write a note".', '+ permit (', '+ principal == Workflow::"refund",', '+ action == Action::"write-a-note",', '+ resource', '+ );', '+ '])

  const choose = async (name: string, path: string, value: string) => field(question(name), path).locator('select').first().selectOption(value)
  await choose('what', 'object', 'invoice')
  await choose('what', 'connection', 'ledgerly')
  await choose('what', 'effect', 'final')
  // Nothing takes a final action back, so nobody is asked by what
  await expect(field(question('what'), 'undo').getByText(en('studio.form.isMissing'))).toHaveCount(0)
  await expect(question('what')).toHaveAttribute('data-answered', 'yes')
  await choose('limit', 'limit', 'actions')
  await expect(question('limit')).toHaveAttribute('data-answered', 'no')
  await field(question('limit'), 'limit.max').getByRole('textbox').fill('20')
  await page.keyboard.press('Enter')
  await choose('limit', 'limit.per', 'day')
  await choose('limit', 'limit.for', 'workflow')
  await expect(question('limit')).toHaveAttribute('data-answered', 'yes')
  await choose('approval', 'approval', 'never')
  await field(question('approval'), 'approval.reason').getByRole('textbox').fill('A note changes no money.')
  // Enter begins a new line in a reason, so it is taken over when the person leaves the field
  await page.keyboard.press('Tab')
  await expect(question('approval')).toHaveAttribute('data-answered', 'yes')
  await choose('failure', 'on_failure', 'stop')
  await expect(questions).toHaveAttribute('data-questions', '0')
  await expect(field(question('failure'), 'on_failure').locator('select').first()).toHaveValue('stop')
  // The card says it too
  await expect(step(page, 'write-a-note')).toContainText('20')
  await shot(page, 'answered')
  await isSaved(page)
  const { files } = await filesOf(page, org, project)
  for (const line of [/^object: invoice$/m, /^connection: ledgerly$/m, /^effect: final$/m, /^undo: null$/m]) expect(files.get(ACTION)).toMatch(line)
  // The action still has to say how the system is called: one press away
  await expect(questions.locator('[data-action-needs-more]')).toBeVisible()
  await questions.locator('[data-open-action]').click()
  await expect(page.locator('[data-thing="actions/write-a-note"]').getByRole('heading', { level: 3 })).toBeFocused()
})

test('a knowledge base of the area is offered as the kind of a connection with its switch, and not without', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const connection = page.locator('[data-thing="connections/ledgerly"]')
  const kinds = async (): Promise<string[]> => {
    await page.goto(projectPath(org, project, { workflow: 'refund', step: 'book' }))
    await form(page, 'book').locator('[data-open-action="book-refund"]').click()
    await field(page.locator('[data-thing="actions/book-refund"]'), 'connection').locator('[data-open-thing]').click()
    await expect(connection).toBeVisible()
    return field(connection, 'kind').locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value))
  }
  await noGaps(page.request, org)
  const without = await kinds()
  expect(without).toContain('http')
  expect(without).not.toContain('knowledge')
  await expect(field(connection, 'base')).toHaveCount(0)
  await setGaps(page.request, org, 'kbs', true)
  try {
    expect((await kinds()).filter(kind => !without.includes(kind))).toEqual(['knowledge'])
    // another kind of a system has no field for it
    await expect(field(connection, 'base')).toHaveCount(0)
    await field(connection, 'kind').locator('select').selectOption('knowledge')
    await field(connection, 'base').getByRole('textbox').fill('refund-rules')
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await filesOf(page, org, project)).files.get('connections.yaml')).toMatch(/kind: knowledge[\s\S]*base: refund-rules/)
    await expectAccessible(page)
    await shot(page, 'knowledge-base')
  } finally {
    await setGaps(page.request, org, 'kbs', false)
  }
  // what is in the project stays as it is without the switch, and can be read
  await page.reload()
  await expect(field(connection, 'base').getByRole('textbox')).toHaveValue('refund-rules')
})

test('a value of an earlier step is chosen from a list with its type', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(projectPath(org, project, { workflow: 'refund', step: 'book' }))
  const amount = field(form(page, 'book'), 'with.amount')
  const choice = amount.locator('[data-value-choice]')
  await expect(choice).toHaveValue('${steps.read-letter.output.amount}')
  await expect(choice.locator('optgroup').first()).toHaveJSProperty('label', en('studio.form.value.step', { title: 'Read the letter' }))
  const label = await choice.locator('option[value="${steps.invoice.output.amount}"]').textContent()
  expect(label).toBe(en('studio.form.value.one', { name: 'amount', type: en('studio.form.type.moneyIn', { currency: 'EUR' }) }))
  // What does not fit stands at the end, and what comes later is not there
  await expect(choice.locator('optgroup').last()).toHaveJSProperty('label', en('studio.form.value.others'))
  await expect(choice.locator('optgroup').last().locator('option[value="${steps.invoice.output.status}"]')).toHaveCount(1)
  await expect(choice.locator('option[value*="steps.book"], option[value*="steps.booked"]')).toHaveCount(0)
  await choice.selectOption('${steps.invoice.output.amount}')
  await expect(amount.getByRole('textbox')).toHaveValue('${steps.invoice.output.amount}')
  await isSaved(page)
  const { files } = await filesOf(page, org, project)
  expect(different(example('refund').find(({ path }) => path === FLOW)!.content, files.get(FLOW)!)).toEqual(['- amount: ${steps.read-letter.output.amount}', '+ amount: ${steps.invoice.output.amount}'])
  // In a sentence the words stay, and the value comes behind them
  await page.goto(projectPath(org, project, { workflow: 'refund', step: 'booked' }))
  const message = field(form(page, 'booked'), 'message')
  await message.locator('[data-value-choice]').selectOption('${steps.book.output.refundId}')
  await expect(message.getByRole('textbox')).toHaveValue('You get ${steps.read-letter.output.amount} euros back. ${steps.book.output.refundId}')
  await isSaved(page)
})

test('a step is pasted into another project, with what is missing there', async ({ page, org }) => {
  const from = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const to = await makeProject(page.request, org, 'Answer letters', [
    { path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: answer-letters\nversion: 0.1.0\ntitle: Answer letters\n' },
    { path: 'connections.yaml', content: '# The systems of the shop\nconnections:\n  mail: { kind: http, title: The mailbox, access: itself }\n' },
    workflow('answer', 'Answer a letter', { input: { type: 'object', properties: { invoiceId: { type: 'string' } }, required: ['invoiceId'] }, steps: [{ id: 'invoice', title: 'Done', kind: 'end', result: 'done' }] }),
  ])
  await page.goto(projectPath(org, from, { workflow: 'refund' }))
  await step(page, 'invoice').focus()
  await page.keyboard.press('Control+c')
  await page.goto(projectPath(org, to, { workflow: 'answer' }))
  await step(page, 'invoice').focus()
  await page.keyboard.press('Control+v')
  // The name is taken here, so it gets another one
  await expect(form(page, 'invoice-2').getByRole('heading', { level: 3 })).toBeFocused()
  const came = page.locator('[data-pasted]')
  await expect(came).toContainText('Read an invoice')
  await expect(came).toContainText('Ledgerly, the finance system')
  await expectAccessible(page)
  await shot(page, 'pasted')
  await isSaved(page)
  const { files, version } = await filesOf(page, org, to)
  expect(version).toBe(2)
  // The system came along by its name, beside the one that is here, and nobody has approved the entry for this project
  expect(files.get('connections.yaml')!.startsWith('# The systems of the shop\nconnections:\n  mail: { kind: http, title: The mailbox, access: itself }\n  ledgerly:')).toBe(true)
  expect(files.get('ontology/reads/get-invoice.yaml')).toContain('state: draft')
  // Nor does a policy allow it here
  await expect(form(page).locator('[data-not-allowed="get-invoice"]')).toBeVisible()
  await page.locator('[data-undo]').click()
  await expect(step(page, 'invoice-2')).toHaveCount(0)
  await isSaved(page)
  expect([...(await filesOf(page, org, to)).files.keys()].sort()).toEqual(['agent-package.yaml', 'connections.yaml', 'workflows/answer.yaml'])
  // Any other text on the clipboard is no step
  await copyElsewhere(page, 'Dear customer')
  await step(page, 'invoice').focus()
  await page.keyboard.press('Control+v')
  await expect(page.locator('[data-step]')).toHaveCount(1)
})

test('two people in one workflow see what the other does within seconds, and nothing of either is overwritten', async ({ page, org, addMember, browser, signInAs, consoleGuard }) => {
  // The browser itself writes the refusal of a save into its console, when both save at once
  consoleGuard.allow(/status of 409/)
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await addMember(org, 'editor@acme.test', 'editor')
  const context = await browser.newContext()
  const theirs = await context.newPage()
  const title = (whose: Page) => field(form(whose), 'title').getByRole('textbox')
  /** One of them does something, and the other one sees it. */
  const seenWithin = async (act: () => Promise<unknown>, seen: Locator, words: string) => {
    await act()
    const from = Date.now()
    await expect(seen).toContainText(words, { timeout: 5_000 })
    return Date.now() - from
  }
  try {
    await signInAs(theirs, 'editor@acme.test', projectPath(org, project, { workflow: 'refund', step: 'book' }))
    await page.goto(projectPath(org, project, { workflow: 'refund', step: 'invoice' }))
    await expect(form(page, 'invoice')).toBeVisible()
    await expect(form(theirs, 'book')).toBeVisible()
    await title(page).fill('Find the invoice')
    const there = await seenWithin(() => page.keyboard.press('Enter'), step(theirs, 'invoice'), 'Find the invoice')
    await title(theirs).fill('Pay the money back')
    const back = await seenWithin(() => theirs.keyboard.press('Enter'), step(page, 'book'), 'Pay the money back')
    console.log(`[stu-5] a change of the other person is seen after ${there} and ${back} ms`)

    // Both at the same moment, in different steps
    await title(page).fill('My invoice')
    await title(theirs).fill('Their refund')
    await Promise.all([page.keyboard.press('Enter'), theirs.keyboard.press('Enter')])
    for (const whose of [page, theirs]) {
      await expect(step(whose, 'invoice')).toContainText('My invoice')
      await expect(step(whose, 'book')).toContainText('Their refund')
      await isSaved(whose)
    }
    const both = await filesOf(page, org, project)
    expect(different(example('refund').find(({ path }) => path === FLOW)!.content, both.files.get(FLOW)!).sort()).toEqual(['+ title: My invoice', '+ title: Their refund', '- title: Book the refund', '- title: Look at the invoice'])

    // Another step comes before the one in which somebody is just writing: the words stay, and go to the right step
    await title(page).fill('Look it up')
    await theirs.locator('[data-insert="in::steps"]').click()
    await theirs.locator('[data-new-step]').getByText(en('studio.canvas.kind.wait'), { exact: true }).click()
    await theirs.locator('[data-new-step-title]').fill('Wait a day')
    await theirs.keyboard.press('Enter')
    await expect(step(page, 'wait-a-day')).toBeVisible()
    await expect(title(page)).toHaveValue('Look it up')
    await expect(title(page)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(step(page, 'invoice')).toContainText('Look it up')
    await isSaved(page)
    await expect(step(theirs, 'invoice')).toContainText('Look it up')

    // Both write into the same field: nobody's words are lost before the person has chosen
    await title(page).fill('Mine')
    await step(theirs, 'invoice').click()
    await title(theirs).fill('Theirs')
    await theirs.keyboard.press('Enter')
    const other = field(form(page), 'title').locator('[data-somebody-else]')
    await expect(other).toContainText('Theirs')
    await expect(title(page)).toHaveValue('Mine')
    await expectAccessible(page)
    await shot(page, 'both')
    await page.keyboard.press('Tab')
    await expect(other).toBeVisible()
    await expect(step(page, 'invoice')).toContainText('Theirs')
    await other.locator('[data-keep-mine]').click()
    await expect(other).toHaveCount(0)
    await expect(step(theirs, 'invoice')).toContainText('Mine')

    // What somebody else has changed since is not taken back
    await title(theirs).fill('Changed since')
    await theirs.keyboard.press('Enter')
    await expect(step(page, 'invoice')).toContainText('Changed since')
    await page.locator('[data-undo]').click()
    await expect(page.locator('[data-edit-refusal]')).toContainText(en('studio.edit.changedSince', { what: '' }).trim())
    await expect(step(page, 'invoice')).toContainText('Changed since')

    // The step that is open goes away, with a word about it
    await form(theirs).locator('[data-step-do="remove"]').click()
    await theirs.locator('[data-remove-anyway]').click()
    const gone = page.locator('[data-gone]')
    await expect(gone).toContainText(en('studio.edit.gone', { title: 'Changed since' }))
    await expect(form(page)).toHaveCount(0)
    await expect(step(page, 'invoice')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await shot(page, 'gone')
    // Whoever deleted it is told nothing
    await expect(theirs.locator('[data-gone]')).toHaveCount(0)
    expect(await theirs.locator('[data-to-decide]').count()).toBe(0)
  } finally {
    await context.close()
  }
})

test('the answer to a save gets lost: what is written further, or taken back, is saved on top of it, and nobody is asked about their own words', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/ERR_FAILED/)
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(projectPath(org, project, { workflow: 'refund', step: 'invoice' }))
  const title = field(form(page, 'invoice'), 'title').getByRole('textbox')
  const write = async (words: string) => {
    await title.fill(words)
    await page.keyboard.press('Enter')
  }
  const isWaiting = () => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'waiting')
  const first = await lineBreaks(page, /\/versions$/)
  await write('Find the')
  await isWaiting()
  await write('Find the invoice')
  await isWaiting()
  await first.back()
  await isSaved(page)
  await expect(page.locator('[data-to-decide]')).toHaveCount(0)
  const written = await filesOf(page, org, project)
  expect([first.done(), written.version, written.files.get(FLOW)!.match(/title: Find the.*/g)]).toEqual([1, 3, ['title: Find the invoice']])

  const second = await lineBreaks(page, /\/versions$/)
  await write('Find the letter')
  await isWaiting()
  await page.locator('[data-undo]').click()
  await expect(title).toHaveValue('Find the invoice')
  await isWaiting()
  await second.back()
  await isSaved(page)
  await expect(title).toHaveValue('Find the invoice')
  const back = await filesOf(page, org, project)
  expect([second.done(), back.version, back.files.get(FLOW)]).toEqual([1, 5, written.files.get(FLOW)])

  // The page goes before the answer comes, and is opened again
  const third = await lineBreaks(page, /\/versions$/)
  await write('Find a')
  await isWaiting()
  await write('Find a bill')
  await isWaiting()
  const noSave = (route: Route) => (route.request().method() === 'POST' ? route.abort('failed') : route.fallback())
  await page.route(/\/versions$/, noSave)
  await third.back()
  await page.reload()
  const kept = page.locator('[data-kept-draft]')
  await expect(kept).toBeVisible()
  await page.unroute(/\/versions$/, noSave)
  await kept.getByRole('button', { name: en('studio.code.kept.goOn') }).click()
  await expect(title).toHaveValue('Find a bill')
  await isSaved(page)
  await expect(page.locator('[data-to-decide]')).toHaveCount(0)
  await expect.poll(async () => (await filesOf(page, org, project)).files.get(FLOW)).toContain('title: Find a bill')
})

test('without a network for a minute the work goes on, and everything is saved when it is back', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/ERR_INTERNET_DISCONNECTED|status of 409/)
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.clock.install()
  await page.goto(projectPath(org, project, { workflow: 'refund', step: 'invoice' }))
  await expect(form(page, 'invoice')).toBeVisible()
  // the computer itself has none, and knows it: nothing that it tries meanwhile has reached anybody
  await page.context().setOffline(true)
  await field(form(page), 'title').getByRole('textbox').fill('Find the invoice')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'waiting')
  await expect(page.locator('[data-waiting]')).toContainText(en('studio.edit.waiting'))
  await form(page).locator('[data-step-do="copy"]').click()
  await expect(form(page, 'invoice-2')).toBeVisible()
  await expectNoSeriousViolations(page)
  // A minute passes
  await page.clock.fastForward('01:00')
  await form(page).locator('[data-step-do="down"]').click()
  await expect.poll(async () => (await steps(page)).slice(0, 4)).toEqual(['read-letter', 'invoice', 'decide', 'invoice-2'])
  await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'waiting')
  await shot(page, 'waiting')
  // Meanwhile somebody else saves another step
  const flow = example('refund').find(({ path }) => path === FLOW)!.content
  await colleagueSaves(page, org, project, 1, [{ path: FLOW, content: flow.replace('title: No refund', 'title: Not this time') }])
  await page.context().setOffline(false)
  await page.clock.fastForward('00:15')
  await isSaved(page)
  await expect(page.locator('[data-waiting]')).toHaveCount(0)
  await expect(step(page, 'refused')).toContainText('Not this time')
  const { files, version } = await filesOf(page, org, project)
  // Behind the one of the other person: the save that was tried without a network, as it was, and all that was done since in one version
  expect(version).toBe(4)
  expect(files.get(FLOW)).toContain('title: Not this time')
  expect(files.get(FLOW)!.match(/title: Find the invoice/g)).toHaveLength(2)
  await page.reload()
  await expect.poll(async () => (await steps(page)).slice(0, 4)).toEqual(['read-letter', 'invoice', 'decide', 'invoice-2'])
  await expect(page.locator('[data-kept-draft]')).toHaveCount(0)

  // Again, and this time it is only the line to us, and both change the same place: the person chooses, and nothing is saved before
  const cut = (route: { abort(why: string): Promise<void> }) => route.abort('internetdisconnected')
  await page.route('**/api/**', cut)
  await step(page, 'refused').click()
  await field(form(page, 'refused'), 'title').getByRole('textbox').fill('No money back')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'waiting')
  await colleagueSaves(page, org, project, 4, [{ path: FLOW, content: files.get(FLOW)!.replace('title: Not this time', 'title: Not allowed') }])
  await page.unroute('**/api/**', cut)
  await page.clock.fastForward('00:15')
  const choice = page.locator('[data-to-decide="1"]')
  await expect(choice).toContainText('No money back')
  await expect(choice).toContainText('Not allowed')
  await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'decide')
  await expectAccessible(page)
  await shot(page, 'decide')
  expect((await filesOf(page, org, project)).version).toBe(5)
  await choice.locator('[data-keep-mine]').click()
  await expect(choice).toHaveCount(0)
  await isSaved(page)
  const decided = await filesOf(page, org, project)
  expect(decided.version).toBe(6)
  expect(decided.files.get(FLOW)).toContain('title: No money back')
})
