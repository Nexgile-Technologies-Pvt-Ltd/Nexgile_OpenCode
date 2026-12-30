/**
 * Choosing what a ready connection can do (CNX-3, docs/agents/ready-connections.md) on the local stack, with the switch `studio.gaps.cnx`:
 *
 * - An action, a read and a start are found by the task and taken in, together with the connection and with what takes the action back.
 *   One undo takes all of it away.
 * - A step gets its new read this way, and stays the thing that the person works on.
 * - The forms and the editor offer the actions, the starts and the fields of the system, and the version is set by itself.
 * - What cannot be taken in: names that are taken, no field at all, a limit that is none, a system that could not be loaded.
 * - Pressed twice, with the keyboard only, on a phone, in both themes, for somebody who only looks, and with the switch off.
 */
import type { Locator, Page } from '@playwright/test'
import { join } from 'node:path'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { codePath, cursorBehind, filesOf, text } from './support/code.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { closeServices, openServices } from './support/service.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await openServices(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await leaveStudio(page, org)
  await closeServices(page.request, org)
})

/** Where the pictures of the pages go, for whoever wants to look at them: `READY_PICTURES=<folder>`. */
const PICTURES = process.env.READY_PICTURES
const picture = async (page: Page, name: string) => { if (PICTURES) await page.screenshot({ path: join(PICTURES, `${name}.png`) }) }

const dialog = (page: Page) => page.getByRole('dialog')
const thing = (page: Page, name: string) => page.locator(`[data-thing="${name}"]`)
const field = (within: Page | Locator, path: string) => within.locator(`[data-field="${path}"]`)
const found = (page: Page) => page.locator('button[data-ready]').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-ready')))
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
const version = (page: Page, number: number) => expect(page.locator('[data-project-version]')).toHaveAttribute('data-project-version', String(number))

async function openReady(page: Page, org: StudioOrg, project: { id: string }, workflow: string): Promise<void> {
  await page.goto(projectPath(org, project, { workflow }))
  await page.locator('[data-parts-open]').click()
  await page.locator('[data-ready-open]').click()
  await expect(page.locator('[data-ready-find]')).toBeFocused()
}

test('an action is found by its task and taken in with its connection and its counterpart, and one undo takes all of it away', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const first = await filesOf(page, org, project)
  await openReady(page, org, project, 'refund')
  await expect(page.locator('[data-ready-count]')).toHaveText(/^\d+ systems?$/)
  await picture(page, '1-systems')

  await page.keyboard.type('add a task')
  await expect(page.locator('button[data-ready="todoist/action/make-task"]')).toBeVisible()
  await picture(page, '2-found')
  await page.locator('button[data-ready="todoist/action/make-task"]').click()
  // The first field has the keyboard, and what nobody can leave out is ticked already
  await expect(page.locator('[data-ready-connection]')).toBeFocused()
  await expect(page.locator('[data-ready-connection-name]')).toHaveValue('todoist')
  await expect(page.locator('[data-ready-rights]')).toBeVisible()
  await expect(dialog(page).getByText('was tried with a made-up service so far')).toBeVisible()
  const takes = page.locator('[data-ready-fields="takes"]')
  await expect(takes.locator('input:disabled:checked')).toHaveCount(1)
  await takes.locator('input[value="due"]').check()
  await page.locator('[data-ready-access]').selectOption('person')
  await page.locator('[data-ready-title]').fill('Ask the supplier')
  await expect(page.locator('[data-ready-name]')).toHaveValue('ask-the-supplier')
  await expect(page.locator('[data-ready-back-too] input')).toBeChecked()
  await picture(page, '3-take-in')
  // Pressed twice, it comes in once
  await page.locator('[data-ready-add]').dblclick()
  await expect(dialog(page)).toHaveCount(0)
  const action = thing(page, 'actions/ask-the-supplier')
  await expect(action.getByRole('heading', { level: 3 })).toBeFocused()
  await isSaved(page)
  await version(page, 2)
  await picture(page, '4-action')

  const { files } = await filesOf(page, org, project)
  expect([...files.keys()].filter((path) => !first.files.has(path)).sort()).toEqual(['ontology/actions/ask-the-supplier.yaml', 'ontology/actions/delete-a-task.yaml'])
  expect(files.get('connections.yaml')).toMatch(/todoist: ?(\{|\n)/)
  expect(files.get('connections.yaml')).toContain('person')
  const made = files.get('ontology/actions/ask-the-supplier.yaml')!
  for (const words of ['title: Ask the supplier', 'connection: todoist', 'undo: delete-a-task', 'effect: reversible', 'state: draft']) expect(made).toContain(words)
  // What a person has to decide is not decided for them
  expect(made).not.toMatch(/^(approval|limit|check|key|object):/m)

  await page.locator('[data-undo]').click()
  await version(page, 3)
  expect((await filesOf(page, org, project)).files).toEqual(first.files)
  await page.locator('[data-redo]').click()
  await version(page, 4)
  expect((await filesOf(page, org, project)).files).toEqual(files)
})

test('a read: names that are taken, no field and a wrong limit are said at once, and it is ready afterwards', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Late orders', example('tasks'))
  await openReady(page, org, project, 'follow-up')
  // By the system, for whoever knows it
  await page.locator('button[data-ready="todoist"]').click()
  await page.locator('button[data-ready="todoist/action/find-tasks"]').click()
  // The connection of the project is chosen already
  await expect(page.locator('[data-ready-connection]')).toHaveValue('to-do')
  await expect(page.locator('[data-ready-connection-name]')).toHaveCount(0)
  await expect(page.locator('[data-ready-limit]')).toHaveValue('100')

  await page.locator('[data-ready-title]').fill('')
  await page.locator('[data-ready-add]').click()
  await expect(dialog(page).getByText(en('studio.edit.newThing.noTitle'))).toBeVisible()
  await expect(page.locator('[data-ready-title]')).toBeFocused()
  await page.locator('[data-ready-title]').fill('Open tasks of purchasing')
  await page.locator('[data-ready-name]').fill('open-tasks')
  await expect(dialog(page).getByText(en('studio.form.nameTaken', { name: 'open-tasks' }))).toBeVisible()
  await page.locator('[data-ready-name]').fill('Open tasks')
  await page.locator('[data-ready-add]').click()
  await expect(page.locator('[data-ready-name]')).toBeFocused()
  await page.locator('[data-ready-name]').fill('purchasing')

  for (const limit of ['0', '1.5', '-3', '1e9', 'many', '']) {
    await page.locator('[data-ready-limit]').fill(limit)
    await page.locator('[data-ready-add]').click()
    await expect(page.locator('[data-ready-limit]')).toBeFocused()
    await expect(page.locator('[data-ready-limit]')).toHaveAttribute('aria-invalid', 'true')
  }
  await page.locator('[data-ready-limit]').fill('20')
  const gives = page.locator('[data-ready-fields="gives"]')
  for (const box of await gives.locator('input').all()) await box.uncheck()
  await page.locator('[data-ready-add]').click()
  await expect(gives.getByRole('alert')).toHaveText(en('studio.ready.gives.none'))
  await expect(gives.locator('input').first()).toBeFocused()
  await gives.locator('input[value="task"]').check()
  await gives.locator('input[value="title"]').check()
  await expect(gives.getByRole('alert')).toHaveCount(0)
  await page.locator('[data-ready-add]').click()
  await expect(thing(page, 'reads/purchasing')).toBeVisible()
  await isSaved(page)
  const made = (await filesOf(page, org, project)).files.get('ontology/reads/purchasing.yaml')!
  for (const words of ['action: find-tasks', 'limit: 20', 'maxItems: 20', 'version: "1"']) expect(made).toContain(words)
  expect(made).not.toContain('labels')
  // Nothing of it is left to repair
  await expect(page.getByText(/things? to repair/)).toHaveCount(0)
  await picture(page, '5-read')
})

test('an event of a system starts the workflow of the page', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Late orders', example('tasks'))
  await openReady(page, org, project, 'follow-up')
  await page.keyboard.type('task was finished')
  await page.locator('button[data-ready="todoist/start/task-finished"]').click()
  await expect(page.locator('[data-ready-title], [data-ready-fields]')).toHaveCount(0)
  await picture(page, '6-start')
  await page.locator('[data-ready-add]').click()
  await expect(dialog(page)).toHaveCount(0)
  const flow = thing(page, 'workflows/follow-up')
  await expect(flow).toBeVisible()
  await isSaved(page)
  await picture(page, '7-start-form')
  const now = (await filesOf(page, org, project)).files.get('workflows/follow-up.yaml')!
  expect(now).toMatch(/kind: app,? ?\n? *connection: to-do/)
  expect(now).toContain('start: task-finished')
})

test('a step gets its read from a ready connection, and the person stays with the step', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Late orders', example('tasks'))
  await page.goto(projectPath(org, project, { workflow: 'follow-up', step: 'look' }))
  const step = page.locator('[data-step-form][data-step-details="look"]')
  await field(step, 'read').locator('select').selectOption({ label: en('studio.form.new') })
  await expect(page.locator('[data-new-thing-title]')).toBeFocused()
  await picture(page, '8-instead')
  await page.locator('[data-ready-instead]').click()
  // Only what a step like this one can use
  await page.locator('button[data-ready="todoist"]').click()
  expect(await found(page)).toEqual(['todoist/action/find-tasks', 'todoist/action/read-task', 'todoist/action/find-projects'])
  await page.locator('button[data-ready="todoist/action/find-projects"]').click()
  await page.locator('[data-ready-add]').click()
  await expect(dialog(page)).toHaveCount(0)
  await isSaved(page)
  const { files } = await filesOf(page, org, project)
  expect(files.has('ontology/reads/list-projects.yaml')).toBe(true)
  expect(files.get('workflows/follow-up.yaml')).toContain('read: list-projects')
})

test('a form offers what the system can do, and sets the version by itself', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Late orders', example('tasks'))
  await page.goto(projectPath(org, project, { workflow: 'follow-up', thing: 'actions/tick-off' }))
  const form = thing(page, 'actions/tick-off')
  const action = field(form, 'call.action')
  await expect(action.locator('select')).toHaveValue('finish-task')
  expect(await action.locator('option').evaluateAll((all) => all.map((one) => (one as HTMLOptionElement).value).filter(Boolean))).toEqual(expect.arrayContaining(['make-task', 'reopen-task', 'comment-on-task']))
  await expect(action.locator('option[value="find-tasks"]')).toHaveCount(0)
  await action.scrollIntoViewIfNeeded()
  await picture(page, '9-form')
  await action.locator('select').selectOption('comment-on-task')
  await isSaved(page)
  expect((await filesOf(page, org, project)).files.get('ontology/actions/tick-off.yaml')).toMatch(/call: ?\{? ?\n? *action: comment-on-task/)
})

test('a new connection to a system of the catalogue, and the one of an own system stays as before', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(projectPath(org, project, { workflow: 'refund' }))
  const add = async () => {
    await page.locator('[data-parts-open]').click()
    await page.locator('[data-parts-of="connections"]').getByRole('button', { name: en('studio.edit.parts.add', { what: en('studio.form.label.connection') }) }).click()
  }
  await add()
  await page.locator('[data-new-thing-title]').fill('Tasks of purchasing')
  await page.locator('[data-new-connection-app]').selectOption('todoist')
  await page.locator('[data-new-connection-access]').selectOption('person')
  await picture(page, '10-new-connection')
  await page.keyboard.press('Enter')
  await expect(thing(page, 'connections/tasks-of-purchasing')).toBeVisible()
  await isSaved(page)
  await picture(page, '11-connection')
  await expect(field(thing(page, 'connections/tasks-of-purchasing'), 'app').locator('select')).toHaveValue('todoist')
  const { files } = await filesOf(page, org, project)
  expect(files.get('connections.yaml')).toContain('app: todoist')
  await expect(page.getByText(/things? to repair/)).toHaveCount(0)
})

test('the editor knows the actions, the versions and the fields of the system', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Late orders', example('tasks'))
  const READ = 'ontology/reads/open-tasks.yaml'
  await page.goto(codePath(org, project, READ))
  const list = page.getByRole('listbox', { name: en('studio.code.hints.list') })
  const written = (words: string) => text(page, READ).locator('.cm-line', { hasText: words })
  await cursorBehind(page, READ, 'action: find-tasks')
  for (let left = 0; left < 'find-tasks'.length; left++) await page.keyboard.press('Backspace')
  await page.keyboard.press('Control+Space')
  await expect(list.getByRole('option')).toHaveText([/^find-tasks/, /^read-task/, /^find-projects/])
  await list.getByRole('option', { name: /find-tasks/ }).click()
  await expect(written('action: find-tasks')).toBeVisible()
  // The fields that the action takes, in the place where they are filled in
  await written('values: {').click()
  await page.keyboard.press('End')
  for (let left = 0; left < ' }'.length; left++) await page.keyboard.press('ArrowLeft')
  await page.keyboard.type(', ')
  await page.keyboard.press('Control+Space')
  await expect(list.getByRole('option', { name: /^project/ })).toBeVisible()
  await picture(page, '12-editor')
})

test.describe('when something is in the way', () => {
  test('nothing found, another kind of system, and back again with the keyboard where it was', async ({ page, org }) => {
    const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
    await openReady(page, org, project, 'refund')
    await page.keyboard.type('launch a rocket to the moon')
    await expect(dialog(page).getByText(en('studio.ready.none'))).toBeVisible()
    await expect(page.locator('[data-ready-count]')).toHaveAttribute('data-ready-count', '0')
    await page.locator('[data-ready-find]').fill('   ')
    await page.locator('[data-ready-group]').selectOption('finance')
    await expect(page.locator('button[data-ready="todoist"]')).toHaveCount(0)
    await page.locator('[data-ready-group]').selectOption('office')
    await page.locator('button[data-ready="todoist"]').click()
    await page.locator('button[data-ready="todoist/action/delete-task"]').click()
    await expect(page.locator('[data-ready-final]')).toHaveText(en('studio.ready.final'))
    await expect(page.locator('[data-ready-back-too]')).toHaveCount(0)
    await page.locator('[data-ready-back]').click()
    await expect(page.locator('button[data-ready="todoist/action/delete-task"]')).toBeFocused()
    await page.locator('[data-ready-all]').click()
    await expect(page.locator('button[data-ready="todoist"]')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.locator('[data-ready-open]')).toBeFocused()
    await version(page, 1)
  })

  test('a system that could not be loaded says so, and comes with the next press', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/Failed to load|net::ERR|dynamically imported module/)
    const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
    await openReady(page, org, project, 'refund')
    await page.route(/catalogue\/files\/todoist|assets\/todoist/, (route) => route.abort())
    await page.locator('button[data-ready="todoist"]').click()
    await page.locator('button[data-ready="todoist/action/make-task"]').click()
    await expect(page.locator('[data-ready-not-loaded]')).toContainText(en('studio.ready.notLoaded'))
    await picture(page, '13-not-loaded')
    await page.unrouteAll({ behavior: 'wait' })
    await page.locator('[data-ready-retry]').click()
    // Chromium 153 and Safari keep that the file did not arrive for as long as the page is open: there the person is offered a new load of it
    const title = page.locator('[data-ready-title]')
    const reload = page.locator('[data-ready-reload]')
    await expect(title.or(reload)).toBeVisible()
    if (await reload.isVisible()) {
      await Promise.all([page.waitForEvent('load'), reload.click()])
      await openReady(page, org, project, 'refund')
      await page.locator('button[data-ready="todoist"]').click()
      await page.locator('button[data-ready="todoist/action/make-task"]').click()
    }
    await expect(title).toHaveValue('Make a task')
  })

  test('somebody who only looks, and a project without the switch, are not offered any of it', async ({ page, org, addMember }) => {
    await addMember(org, 'viewer@acme.test', 'viewer')
    const project = await makeProject(page.request, org, 'Late orders', example('tasks'))
    await signInAs(page, 'viewer@acme.test', projectPath(org, project, { workflow: 'follow-up' }), { fresh: true })
    await expect(page.locator('[data-step="look"]')).toBeVisible()
    await expect(page.locator('[data-ready-open], [data-parts-open]')).toHaveCount(0)

    await signInAs(page, org.owner.email, projectPath(org, project, { workflow: 'follow-up' }), { fresh: true })
    await closeServices(page.request, org)
    await page.reload()
    await page.locator('[data-parts-open]').click()
    await expect(page.locator('[data-parts-of="connections"]')).toBeVisible()
    await expect(page.locator('[data-ready-open]')).toHaveCount(0)
    await page.locator('[data-parts-of="connections"]').getByRole('button', { name: en('studio.edit.parts.add', { what: en('studio.form.label.connection') }) }).click()
    await expect(page.locator('[data-new-thing-title]')).toBeFocused()
    await expect(page.locator('[data-new-connection-app]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.goto(projectPath(org, project, { workflow: 'follow-up', step: 'look' }))
    await field(page.locator('[data-step-form]'), 'read').locator('select').selectOption({ label: en('studio.form.new') })
    await expect(page.locator('[data-new-thing-title]')).toBeVisible()
    await expect(page.locator('[data-ready-instead]')).toHaveCount(0)
  })
})

test.describe('for everybody', () => {
  /** Each view of the dialog, one after the other. */
  async function eachView(page: Page, org: StudioOrg, look: (what: string) => Promise<void>): Promise<void> {
    const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
    await openReady(page, org, project, 'refund')
    await look('systems')
    await page.locator('button[data-ready="todoist"]').click()
    await expect(dialog(page).getByRole('heading', { name: 'Todoist' })).toBeFocused()
    await look('one system')
    await page.locator('button[data-ready="todoist/action/make-task"]').click()
    await expect(page.locator('[data-ready-title]')).toBeVisible()
    await page.locator('[data-ready-title]').fill('')
    await page.locator('[data-ready-add]').click()
    await expect(dialog(page).getByText(en('studio.edit.newThing.noTitle'))).toBeInViewport({ ratio: 1 })
    await look('take in')
  }

  test('the list of the systems has its height from the beginning: in Safari a line that gets another one while it is drawn moves what somebody presses', async ({ page, org }) => {
    const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
    await openReady(page, org, project, 'refund')
    const heights = await page.locator('button[data-ready="todoist"]').evaluate(async (button) => {
      const box = button.closest('[role="region"]')!
      const before = box.scrollHeight
      box.scrollTop = before
      for (let frame = 0; frame < 5; frame++) await new Promise(requestAnimationFrame)
      return { before, after: box.scrollHeight, scrolls: box.scrollTop > 100 }
    })
    expect(heights).toEqual({ before: heights.before, after: heights.before, scrolls: true })
  })

  test('no serious finding in either theme', async ({ page, org }) => {
    test.slow()
    await eachView(page, org, async (what) => {
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme })
        await expectNoSeriousViolations(page)
        await picture(page, `14-${what.replaceAll(' ', '-')}-${colorScheme}`)
      }
    })
  })

  for (const [width, height] of [[390, 844], [320, 640], [720, 450]] as const) {
    test(`${width} pixels wide: nothing scrolls sideways, and everything can be reached`, async ({ page, org }) => {
      test.slow()
      await page.setViewportSize({ width, height })
      await eachView(page, org, async (what) => {
        await expectNoSidewaysScroll(page, what)
        expect(await dialog(page).evaluate((one) => [one, ...one.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' && e.clientWidth > 40).map((e) => e.outerHTML.slice(0, 120))), what).toEqual([])
        await picture(page, `15-${width}-${what.replaceAll(' ', '-')}`)
      })
      await page.locator('[data-ready-title]').fill('Make a task')
      await page.locator('[data-ready-add]').click()
      await expect(thing(page, 'actions/make-a-task')).toBeVisible()
    })
  }

  test('the whole way with the keyboard only', async ({ page, org }) => {
    test.slow()
    const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
    await page.goto(projectPath(org, project, { workflow: 'refund' }))
    /** Tab until this has the focus; it is always somewhere. */
    const tabTo = async (selector: string) => {
      for (let presses = 0; presses < 80; presses++) {
        if (await page.locator(selector).first().evaluate((one) => one === document.activeElement).catch(() => false)) return
        await page.keyboard.press('Tab')
      }
      throw new Error(`Tab never reached ${selector}`)
    }
    await expect(page.locator('[data-parts-open]')).toBeVisible()
    await tabTo('[data-parts-open]')
    await page.keyboard.press('Enter')
    await tabTo('[data-ready-open]')
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-ready-find]')).toBeFocused()
    await page.keyboard.type('tick off')
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toBeVisible()
    await expect(page.locator('button[data-ready="todoist/action/finish-task"]')).toBeVisible()
    await tabTo('button[data-ready="todoist/action/finish-task"]')
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-ready-connection]')).toBeFocused()
    await tabTo('[data-ready-back-too] input')
    await page.keyboard.press('Space')
    await expect(page.locator('[data-ready-back-too] input')).not.toBeChecked()
    await tabTo('[data-ready-add]')
    await page.keyboard.press('Enter')
    await expect(thing(page, 'actions/finish-a-task')).toBeVisible()
    await isSaved(page)
    const { files } = await filesOf(page, org, project)
    // Whoever does not want what takes it back decides that in the form
    expect(files.get('ontology/actions/finish-a-task.yaml')).not.toMatch(/^(undo|effect):/m)
    expect([...files.keys()].filter((path) => path.startsWith('ontology/actions/')).sort()).toEqual(expect.arrayContaining(['ontology/actions/finish-a-task.yaml']))
    expect(files.has('ontology/actions/open-a-finished-task-again.yaml')).toBe(false)
  })
})
