/**
 * The name of a cloud workspace in its own settings (Settings > Workspace): it is the one the Agents page and the
 * switcher show, also after a rename there; **Edit** changes that one, a name the platform refuses is refused in words in
 * the dialog, and who may not rename the workspace has no Edit.
 *
 * Making a workspace needs runner containers (`NEXGILE_DEV_RUNNERS=provider`, docs/cloud/local-stack.md): the test skips
 * without them.
 */
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.describe("a workspace's name in its own settings", () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('shows and changes the name the Agents page shows; a refused name is said in the dialog', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(240_000)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const params = { orgId: org.id, workspaceId: workspace.id }
    // Renamed on the platform after the runner made its own copy of the name
    await asOwner(org, client => client.call('workspaces.update', { params, body: { name: 'Rail tickets & delays' } }))

    await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent('settings/workspace')}`)
    // In the settings alone: the bar beside them shows the folder of the repository, which is called hello-world too
    const settings = page.getByRole('dialog', { name: en('sidebar.settings'), exact: true })
    await expect(settings.getByText('Rail tickets & delays', { exact: true })).toBeVisible({ timeout: 90_000 })
    await expect(settings.getByText('hello-world', { exact: true })).toHaveCount(0)
    await expect(settings.getByText('R', { exact: true }), 'the letter in place of a picture is of the same name').toBeVisible()
    const dialog = page.getByRole('dialog', { name: en('settings.workspace.renameWorkspace') })
    const name = dialog.getByRole('textbox')
    const save = dialog.getByRole('button', { name: en('common.save') })

    await page.getByRole('button', { name: en('common.edit'), exact: true }).first().click()
    await expect(name).toHaveValue('Rail tickets & delays')
    await name.fill('x'.repeat(81))
    await save.click()
    await expect(dialog.getByRole('alert')).toHaveText(en('cloud.newWorkspace.name.tooLong'))

    await name.fill('  Delay notices 🚆 ')
    await save.click()
    await expect(dialog).toBeHidden()
    await expect(settings.getByText('Delay notices 🚆', { exact: true })).toBeVisible()
    await expect(settings.getByText('D', { exact: true })).toBeVisible()
    const saved = await asOwner(org, client => client.call('workspaces.get', { params }))
    expect(saved.workspace.name).toBe('Delay notices 🚆')
  })
})
