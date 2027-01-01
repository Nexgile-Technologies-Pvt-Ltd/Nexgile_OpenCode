/** A step that puts a document into a knowledge base of the company (KNW-10), made by hand on the canvas. */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { filesOf } from './support/code.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  for (const group of ['kbs', 'flw'] as const) await setGaps(page.request, org, group, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of ['kbs', 'flw'] as const) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})
const FLOW = 'workflows/close-ticket.yaml'
const WHOLE = example('closed-tickets')
/** Before somebody has built the step: the ticket is closed, and what has helped is nowhere. */
const WITHOUT: TextFile[] = WHOLE.filter(({ path }) => !path.startsWith('tests/')).map((file) => (file.path !== FLOW ? file : { ...file, content: file.content.replace(/ {2}- id: keep\n[\s\S]*?(?= {2}- id: found)/, '').replace('  key: ${steps.keep.output.key}\n', '') }))
const KIND = 'keep-in-knowledge'
const label = (name: string) => en(`studio.form.label.${KIND}_${name}`)
const card = (page: Page, id: string) => page.locator(`[data-step="${id}"]`)
const formOf = (page: Page, id: string) => page.locator(`[data-step-form][data-step-details="${id}"]`)
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
/** The fields that a person sees without opening anything, by their names in the files. */
const shown = (form: Locator) => form.locator('[data-field]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.field!.split('.').at(-1)!))
const codeOf = async (page: Page, org: StudioOrg, project: { id: string }) => (await filesOf(page, org, project)).files.get(FLOW)!

test('a person builds "close a ticket and keep the solution", and the form says what the step still needs', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Close a ticket', WITHOUT)
  await page.setViewportSize({ width: 1440, height: 1200 })
  await page.goto(projectPath(org, project, { workflow: 'close-ticket' }))
  await page.locator('[data-insert="after:known"]').click({ timeout: 60_000 })
  const fresh = page.locator('[data-new-step]')
  await fresh.getByText(en(`studio.canvas.kind.${KIND}`), { exact: true }).click()
  await fresh.locator('[data-new-step-title]').fill('Keep the solution')
  await fresh.locator('[data-add-step]').click()
  const form = formOf(page, 'keep-the-solution')
  // everything that decides is there at once: where, under which key, what it is called, what is in it, and whether the run waits
  await expect.poll(() => shown(form)).toEqual(['title', 'connection', 'key', 'name', 'file', 'text', 'then', 'id'])
  const [base, key, then] = [form.getByRole('combobox', { name: label('connection'), exact: true }), form.getByRole('textbox', { name: label('key'), exact: true }), form.getByRole('combobox', { name: label('then'), exact: true })]
  await expect(then).toHaveValue('wait')
  await expect(then.locator('option')).toHaveText([en('studio.form.choice.then_wait'), en('studio.form.choice.then_go_on')])
  await expect(form.getByText(en('studio.form.isMissing'), { exact: true })).toHaveCount(2)

  await expect(base.locator('option:not([disabled])')).toHaveText(['Solutions of the help desk (solutions)', en('studio.form.new')])
  await base.selectOption('solutions')
  await key.fill('ticket-${input.number}')
  await page.keyboard.press('Tab')
  await expect(form).toContainText('exactly one of "file", "text", "look" and "take_out". None is there.')
  await form.getByRole('textbox', { name: label('name'), exact: true }).fill('Solution of ticket ${input.number}')
  await form.getByRole('textbox', { name: label('text'), exact: true }).fill('# ${input.subject}\n\n${input.solution}')
  await page.keyboard.press('Tab')
  await expect(form).not.toContainText('None is there.')
  // a name that the input does not have is said beside the field
  const problems = form.locator('[data-field-problem]')
  await key.fill('ticket-${input.numer}')
  await page.keyboard.press('Tab')
  await expect(problems).toContainText('numer')
  await key.fill('ticket-${input.number}')
  await page.keyboard.press('Tab')
  await expect(problems).toHaveCount(0)
  // a document has a file or a text, and the step does one thing: the other ways are not offered beside it
  for (const name of ['file', 'look', 'take_out']) await expect(form.locator(`[data-more-field="${name}"], [data-field$="${name}"]`)).toHaveCount(0)
  await expect(card(page, 'keep-the-solution')).toContainText(en('studio.canvas.kind.keep-in-knowledge'))
  await expect(card(page, 'keep-the-solution')).toContainText('solutions')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await isSaved(page)
  expect(await codeOf(page, org, project)).toContain('    kind: keep-in-knowledge\n    connection: solutions\n    key: ticket-${input.number}\n    name: Solution of ticket ${input.number}\n')
  // nothing is written about the time after it, as long as the person has chosen nothing
  expect(await codeOf(page, org, project)).not.toContain('then:')
  await page.screenshot({ path: test.info().outputPath('step.png') })

  // who goes on at once waits for nothing
  await expect(form.locator('[data-more-field="deadline"]')).toBeVisible()
  await then.selectOption('go_on')
  await expect(form.locator('[data-more-field="deadline"]')).toHaveCount(0)
  await isSaved(page)
  expect(await codeOf(page, org, project)).toContain('    then: go_on\n')
  await then.selectOption('wait')
  await expect(form.locator('[data-more-field="deadline"]')).toBeVisible()
})

test('the same step looks whether the document is there, or takes it out, and has only the fields of that', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Close a ticket', WHOLE)
  await page.goto(projectPath(org, project, { workflow: 'close-ticket', step: 'known' }))
  const form = formOf(page, 'known')
  await expect.poll(() => shown(form), { timeout: 60_000 }).toEqual(['title', 'connection', 'key', 'look', 'id'])
  await form.getByRole('button', { name: en('studio.form.take', { name: label('look') }) }).click()
  await expect(form).toContainText('None is there.')
  await form.locator('[data-more-field="take_out"]').click()
  const takesOut = form.getByRole('combobox', { name: label('take_out'), exact: true })
  await takesOut.selectOption('true')
  await expect(form).not.toContainText('None is there.')
  // what a document is called and who finds it is no question any more. Whether the run waits is one again
  await expect.poll(() => shown(form)).toEqual(['title', 'connection', 'key', 'take_out', 'then', 'id'])
  await expect(card(page, 'known')).toContainText('Takes it out of solutions')
  await isSaved(page)
  expect(await codeOf(page, org, project)).toMatch(/id: known\n[\s\S]*?key: ticket-\$\{input\.number\}\n\s+take_out: true\n/)
  await form.getByRole('heading', { level: 3 }).click()
  for (const _ of ['taken out', 'looked']) await page.keyboard.press('ControlOrMeta+z')
  await expect(card(page, 'known')).toContainText('Looks whether it is in solutions')
})

test('with the keyboard alone, and on phones of 390 and 320 px: nothing is cut, and nothing scrolls sideways', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Close a ticket', WHOLE)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(projectPath(org, project, { workflow: 'close-ticket', step: 'keep' }))
  const form = formOf(page, 'keep')
  const [key, then] = [form.getByRole('textbox', { name: label('key'), exact: true }), form.getByRole('combobox', { name: label('then'), exact: true })]
  await expect(key).toHaveValue('ticket-${input.number}', { timeout: 60_000 })
  await key.focus()
  await page.keyboard.press('End')
  await page.keyboard.type('-de')
  for (let n = 0; n < 40 && !(await then.evaluate((one) => one === document.activeElement)); n++) await page.keyboard.press('Tab')
  await expect(then).toBeFocused()
  await page.keyboard.type('Go')
  await expect(then).toHaveValue('go_on')
  // the time that it waits at most stands in the file and goes with nobody's word: the form says that the two do not belong together
  await expect(form).toContainText('A step that goes on at once waits for nothing.')
  await expect(card(page, 'keep')).toContainText('solutions · key: ticket-“number” from the start-de')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(form).toBeVisible()
    await then.scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `the step at ${width} px`)
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath(`phone-${width}.png`) })
  }
})

test('without the switch the kind is not offered, and a workflow that has such a step is shown and edited as before', async ({ page, org, addMember, browser }) => {
  await setGaps(page.request, org, 'kbs', false)
  const project = await makeProject(page.request, org, 'Close a ticket', WHOLE)
  await page.goto(projectPath(org, project, { workflow: 'close-ticket', step: 'keep' }))
  const name = formOf(page, 'keep').getByRole('textbox', { name: label('name'), exact: true })
  await expect(name).toHaveValue('Solution of ticket ${input.number}', { timeout: 60_000 })
  await name.fill('What helped with ticket ${input.number}')
  await page.keyboard.press('Tab')
  await isSaved(page)
  expect(await codeOf(page, org, project)).toContain('name: What helped with ticket ${input.number}\n')
  await page.locator('[data-insert="after:keep"]').click()
  await expect(page.locator('[data-new-step-kind="ask"]')).toBeAttached()
  await expect(page.locator(`[data-new-step-kind="${KIND}"]`)).toHaveCount(0)

  // a viewer reads what the step does, in words, and has nothing to change
  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  const looks = await context.newPage()
  await signInAs(looks, 'viewer@acme.test')
  await looks.goto(projectPath(org, project, { workflow: 'close-ticket', step: 'keep' }))
  const words = looks.locator('[data-step-details="keep"]')
  await expect(words).toContainText('What helped with ticket ${input.number}', { timeout: 60_000 })
  await expect(words).toContainText(en('studio.canvas.about.keep-in-knowledge'))
  await expect(looks.locator('[data-step-form], [data-insert]')).toHaveCount(0)
  await context.close()
})

test('a project without any system: the new connection for the step is a knowledge base at once, and asks which one', async ({ page, org }) => {
  const files = WHOLE.filter(({ path }) => path === FLOW || path === 'agent-package.yaml').map((file) => (file.path !== FLOW ? file : { ...file, content: `${file.content.slice(0, file.content.indexOf('steps:'))}steps:\n  - { id: over, title: Over, kind: end, result: closed }\n` }))
  const project = await makeProject(page.request, org, 'Close a ticket', files)
  await page.goto(projectPath(org, project, { workflow: 'close-ticket' }))
  await page.locator('[data-insert]').first().click({ timeout: 60_000 })
  const fresh = page.locator('[data-new-step]')
  await fresh.getByText(en(`studio.canvas.kind.${KIND}`), { exact: true }).click()
  await fresh.locator('[data-new-step-title]').fill('Keep the solution')
  await fresh.locator('[data-add-step]').click()
  const base = formOf(page, 'keep-the-solution').getByRole('combobox', { name: label('connection'), exact: true })
  await expect(base.locator('option:not([disabled])')).toHaveText([en('studio.form.new')])
  await base.selectOption({ label: en('studio.form.new') })

  const dialog = page.getByRole('dialog', { name: en('studio.edit.parts.add', { what: en('studio.store.connection.knowledge') }) })
  await expect(dialog).toContainText(en('studio.ready.base.about'))
  // no system of the company fits here, so none is offered
  await expect(dialog.locator('[data-new-connection-app]')).toHaveCount(0)
  const name = dialog.locator('[data-new-connection-base]')
  await dialog.locator('[data-new-thing-title]').fill('Solutions of the help desk')
  await page.keyboard.press('Enter')
  await expect(dialog).toContainText(en('studio.ready.base.missing'))
  await name.fill('Our Solutions')
  await expect(dialog).toContainText(en('studio.ready.base.wrong'))
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('new-base.png') })
  await name.fill('solutions')
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await isSaved(page)
  const written = (await filesOf(page, org, project)).files
  expect(written.get('connections.yaml')).toMatch(/solutions-of-the-help-desk:[\s\S]*kind: knowledge[\s\S]*base: solutions/)
  expect(written.get(FLOW)).toContain('connection: solutions-of-the-help-desk')
})
