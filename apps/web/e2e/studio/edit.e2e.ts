/**
 * Changing a workflow on the canvas (STU-5) on the local stack:
 *
 * - A person adds, fills in, moves, copies and deletes steps. Each finished change is a version, and only the lines that it is about are
 *   different in the file.
 * - The same with the keyboard alone.
 * - Undo and redo, a double click on "Add", what others use, and what cannot be done: a clear sentence and no broken file.
 * - The forms of a step, of an action and of the workflow in the light and in the dark theme, and on a phone (320 px).
 * - A viewer sees the picture as before.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { closeStudio, expectNoSidewaysScroll, openStudio, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => closeStudio(page.request, org))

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
  await page.keyboard.press('Control+z')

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
  await page.keyboard.press('ArrowUp')
  await expect(page.locator('[data-new-step-kind="end"]')).toBeChecked()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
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
  await field(form(page, 'book'), 'action').locator('[data-open-thing]').click()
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
  } finally {
    await context.close()
  }
})
