/**
 * Ready connections in Studio (CNX-3, #2011) on the local stack:
 *
 * - A package that works in a system of the catalogue is checked with the description of this system, which the page loads for it alone.
 * - A wrong action, a wrong field and a system that nobody knows stand at their line, with what there is.
 */
import type { Page } from '@playwright/test'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { codePath, cursorBehind, text } from './support/code.ts'
import { example, makeProject } from './support/projects.ts'
import { closeStudio, openStudio } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await closeStudio(page.request, org)
})

const ADD = 'ontology/actions/add-task.yaml'
const found = async (page: Page, counts: string) => {
  await expect(page.locator('[data-code-findings]')).toHaveAttribute('data-code-findings', counts)
  await expect(page.locator('[data-code-findings]')).toHaveAttribute('data-check-state', 'ready')
}

test('a package with a ready connection is checked with the description of its system', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Late orders', example('tasks'))
  await page.goto(codePath(org, project, ADD, 5))
  await found(page, '0 0')

  // an action that Todoist does not have: the message says which one is meant
  const line = 'call: { action: make-task, version: "1", values: { priority: high } }'
  await cursorBehind(page, ADD, line)
  for (let n = line.length; n > line.indexOf(','); n--) await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('s')
  await found(page, '1 0')
  await page.locator('[data-toggle-findings]').click()
  const list = page.locator('[data-findings-list] [data-finding]')
  await expect(list.first()).toContainText('make-tasks')
  await expect(list.first()).toContainText('Did you mean "make-task"?')
  await text(page, ADD).focus()
  await page.keyboard.press('Backspace')
  await found(page, '0 0')

  // a system that nobody knows: each call to it is one that nobody can check
  await page.locator('[data-code-file="connections.yaml"]').click()
  await cursorBehind(page, 'connections.yaml', 'app: todoist')
  await page.keyboard.type('x')
  await expect(list.filter({ hasText: 'connections.yaml' }).first()).toContainText('todoistx')
  await page.keyboard.press('Backspace')
  await found(page, '0 0')
})
