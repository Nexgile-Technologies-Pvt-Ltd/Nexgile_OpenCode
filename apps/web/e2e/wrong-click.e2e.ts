/**
 * A wrong click in a real workspace (#2305): what a person loses with one press that was not meant comes back with Undo, a dialog with typed words asks before it
 * closes, and a workspace in which an agent works asks before it stops. The parts one by one, and each way out of a dialog, are
 * `src/cloud/__tests__/wrong-click.browser.test.ts`; which work counts is `apps/platform-api/test/runner-control.integration.ts`.
 */
import type { Page } from '@playwright/test'
import { lastUserText, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.use({ actionTimeout: 30_000 })
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const composer = (page: Page) => page.locator('[contenteditable="true"]').first()
const undo = async (page: Page, notice: string) => {
  await page.locator('[data-sonner-toast]', { hasText: notice }).getByRole('button', { name: en('toast.undo') }).click()
}
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

test('one press too many: a queued message, a draft, a link, an edited message, a dialog with typed words, and Stop while an agent works', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.setTimeout(420_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  let goOn = () => {}
  const held = new Promise<void>((done) => { goOn = done })
  const model = await scriptedModel((body): FakeTurn => {
    if (askedBy(body) === 'reviewer') return { text: 'Shop' }
    const words = lastUserText(body)
    if (/Sort the shelves/.test(words)) return { text: 'The shelves are sorted.', holdUntil: held }
    return { text: 'Done.' }
  })
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model })
  const at = (route: string) => page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`)
  const state = async () => (await asOwner(org, client => client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } }))).workspace.desiredState

  await test.step('a message that waits for the end of the turn is removed, comes back, and is sent once', async () => {
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    await expect(composer(page)).toBeVisible({ timeout: 60_000 })
    await composer(page).click()
    await page.keyboard.type('Sort the shelves')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('user-message-time')).toHaveCount(1)
    await composer(page).click()
    await page.keyboard.type('And the cellar, from the left to the right')
    await page.keyboard.press('Control+Enter')
    const queue = page.locator('[data-queued-messages]')
    await expect(queue).toContainText('And the cellar')
    await queue.getByRole('button', { name: en('chatInput.queue.remove') }).click()
    await expect(queue).toHaveCount(0)
    await undo(page, en('chatInput.queue.removed'))
    await expect(queue).toContainText('And the cellar')
  })

  await test.step('Stop asks while the agent works, and its question is the truth', async () => {
    const other = await page.context().newPage()
    await other.goto(`/o/${org.slug}/settings/workspaces`)
    const row = other.locator('[data-settings-table="workspaces"] tbody tr').filter({ hasText: workspace.name })
    const stop = row.getByRole('button', { name: en('web.settings.workspaces.stopOf', { name: workspace.name }) })
    await stop.click()
    const question = other.getByRole('dialog', { name: en('cloud.agents.stopAtWork.title', { name: workspace.name }) })
    await expect(question).toBeVisible()
    await expectNoSeriousViolations(other)
    await shot(other, 'stop')
    await other.keyboard.press('Escape')
    await expect(question).toHaveCount(0)
    expect(await state()).toBe('running')

    // The same on the page of the agents
    await other.goto(`/o/${org.slug}/agents`)
    await other.getByRole('button', { name: en('cloud.agents.action.stop') }).first().click()
    await expect(question).toBeVisible()
    await question.getByRole('button', { name: en('cloud.common.cancel') }).click()
    expect(await state()).toBe('running')
    await other.close()
    goOn()
    await expect(page.getByText('The shelves are sorted.').first()).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText('Done.').first()).toBeVisible({ timeout: 60_000 })
    // the two messages of the person, each once
    await expect(page.getByTestId('user-message-time')).toHaveCount(2)
    await expect(page.locator('[data-queued-messages]')).toHaveCount(0)
  })

  await test.step('an edited message is there again after Escape, and its own words after Cancel', async () => {
    const message = page.getByText('And the cellar, from the left to the right').last()
    await message.hover()
    await page.getByTestId('chat-message-edit').last().click()
    const editor = page.getByTestId('chat-edit-input')
    await editor.fill('And the cellar, from the right to the left, and the wine last')
    await editor.press('Escape')
    await expect(editor).toHaveCount(0)
    await page.getByTestId('chat-message-edit').last().click()
    await expect(editor).toHaveValue('And the cellar, from the right to the left, and the wine last')
    await page.getByTestId('chat-edit-cancel').click()
    await page.getByTestId('chat-message-edit').last().click()
    await expect(editor).toHaveValue('And the cellar, from the left to the right')
    await page.getByTestId('chat-edit-cancel').click()
  })

  await test.step('the draft of a new workstream', async () => {
    await at('projects')
    await page.getByRole('button', { name: en('projectsPage.newProject') }).first().click({ timeout: 60_000 })
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: new RegExp(`^${en('newProject.importFromProject')}`) }).click()
    await dialog.getByText(workspace.name, { exact: true }).click()
    await dialog.getByLabel(en('newProject.nameLabel')).fill('The wine list of next spring')
    await page.keyboard.press('Escape')
    // It keeps itself, so nothing is asked
    await expect(dialog).toHaveCount(0)
    const draft = page.getByRole('button', { name: en('newProject.resumeDraftNamed', { name: 'The wine list of next spring' }) })
    await draft.click({ button: 'right' })
    await page.getByRole('menuitem', { name: en('newProject.deleteDraft') }).click()
    await expect(draft).toHaveCount(0)
    await undo(page, en('newProject.draftDeleted'))
    await draft.click()
    await expect(page.getByRole('dialog').getByLabel(en('newProject.nameLabel'))).toHaveValue('The wine list of next spring')
    await page.keyboard.press('Escape')
  })

  await test.step('a dialog with typed words', async () => {
    await at('settings/skills')
    await page.getByRole('button', { name: en('settings.skills.addSkill') }).click({ timeout: 60_000 })
    const dialog = page.locator('[data-slot="dialog-content"]').last()
    const field = dialog.locator('textarea, input[type="text"], input:not([type])').last()
    await field.click()
    await page.keyboard.type('Checks the cellar book against the bottles')
    await page.keyboard.press('Escape')
    const question = page.getByTestId('confirm-dialog')
    await expect(question).toContainText(en('dialog.typedWords.title'))
    await expect(question.getByRole('button', { name: en('dialog.typedWords.stay') })).toBeFocused()
    await expectNoSeriousViolations(page)
    await shot(page, 'typed')
    await page.keyboard.press('Enter')
    await expect(question).toHaveCount(0)
    await expect(field).toHaveValue('Checks the cellar book against the bottles')
    await page.keyboard.press('Escape')
    await question.getByRole('button', { name: en('dialog.typedWords.go') }).click()
    await expect(question).toHaveCount(0)
    await expect(page.getByRole('button', { name: en('settings.skills.addSkill') })).toBeVisible()
  })

  await test.step('without work it stops at once', async () => {
    await page.goto(`/o/${org.slug}/agents`)
    await page.getByRole('button', { name: en('cloud.agents.action.stop') }).first().click()
    await expect.poll(state).toBe('stopped')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
})
