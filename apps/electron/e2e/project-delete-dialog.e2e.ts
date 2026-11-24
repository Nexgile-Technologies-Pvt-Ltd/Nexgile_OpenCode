/**
 * The Delete Workstream confirmation keeps its title and its buttons in place: only what is
 * deleted and kept scrolls between them, under a line below the header and above the footer.
 * Before, the whole dialog scrolled as one, with no line between its parts.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openProjectSettings } from './support/project-page'
import { useExistingFolder } from './support/new-project'

const PROJECT = 'Delete me'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

async function top(locator: Locator): Promise<number> {
  return (await locator.boundingBox())!.y
}

/** With E2E_SCREENSHOT_DIR set, a picture of the dialog */
async function shot(dialog: Locator, name: string) {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await dialog.screenshot({ path: join(dir, `project-delete-dialog-${name}.png`) })
}

test('Delete Workstream: the header and the buttons stay put, and only the list between them scrolls', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // A workstream with a folder: the confirmation lists the most (worktrees, branches, the checkbox)
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, join(profile.home, PROJECT))
  await window.getByPlaceholder('Workstream name').fill(PROJECT)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: PROJECT })).toBeVisible()
  const folder = join(profile.home, 'code', 'delete-folder')
  mkdirSync(folder, { recursive: true })
  await window.evaluate(async ({ name, folder }) => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const projects = await api.getProjects(workspace.id)
    const project = projects.find((p: any) => p.config.name === name)
    await api.updateProject(workspace.id, project.config.slug, { workingDirectory: folder })
  }, { name: PROJECT, folder })

  // A short window, so the list is taller than the room the dialog has
  await app.evaluate(({ BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows().find(w => w.isVisible() && !w.webContents.getURL().includes('browser-toolbar'))
    main?.setMinimumSize(400, 300)
    main?.setSize(1000, 480)
  })
  await expect.poll(() => window.evaluate(() => innerHeight)).toBeLessThanOrEqual(480)

  await openProjectSettings(window, 'advanced')
  await window.getByRole('button', { name: 'Delete Workstream' }).click()
  const dialog = window.getByTestId('project-delete-dialog')
  const title = dialog.getByText(`Delete ${PROJECT}?`)
  const body = dialog.getByTestId('project-delete-body')
  const deleteButton = dialog.getByRole('button', { name: 'Delete Workstream' })
  const cancel = dialog.getByRole('button', { name: 'Cancel' })
  const unpushed = dialog.getByRole('checkbox', { name: 'Also delete worktrees with unpushed work' })
  await expect(title).toBeVisible()
  await dialog.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))

  // A line under the header and one over the footer: solid, drawn (one screen pixel, so 0.8px
  // at 125% scaling) and a colour that shows
  const lines = await body.evaluate(el => {
    const style = getComputedStyle(el)
    const visible = (color: string) => color !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(color)
    return {
      top: parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle === 'solid' && visible(style.borderTopColor),
      bottom: parseFloat(style.borderBottomWidth) > 0 && style.borderBottomStyle === 'solid' && visible(style.borderBottomColor),
    }
  })
  expect(lines).toEqual({ top: true, bottom: true })

  // The list scrolls; the dialog itself does not, and fits the window
  expect(await body.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
  expect(await dialog.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true)
  const box = (await dialog.boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(await window.evaluate(() => innerHeight))
  await expect(title).toBeInViewport({ ratio: 1 })
  await expect(deleteButton).toBeInViewport({ ratio: 1 })
  await expect(cancel).toBeInViewport({ ratio: 1 })

  // Scrolled to its end: the title and the buttons have not moved, and the last choice shows
  await shot(dialog, 'top')
  const before = { title: await top(title), delete: await top(deleteButton), body: await top(body) }
  await body.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect.poll(() => body.evaluate(el => Math.ceil(el.scrollTop + el.clientHeight) >= el.scrollHeight)).toBe(true)
  expect({ title: await top(title), delete: await top(deleteButton), body: await top(body) }).toEqual(before)
  await expect(unpushed).toBeInViewport({ ratio: 1 })
  await shot(dialog, 'scrolled')
  // The header and footer sit outside the scrolling part
  expect(await dialog.locator('[data-slot="dialog-header"]').evaluate((el, b) => !b!.contains(el), await body.elementHandle())).toBe(true)
  expect(await dialog.locator('[data-slot="dialog-footer"]').evaluate((el, b) => !b!.contains(el), await body.elementHandle())).toBe(true)

  // Everything in it still works: the checkbox, then Cancel
  await unpushed.check()
  await expect(dialog.getByText('Every branch, and its pull requests on GitHub')).toBeVisible()
  await cancel.click()
  await expect(dialog).toBeHidden()

  expect(pageErrors).toEqual([])
})
