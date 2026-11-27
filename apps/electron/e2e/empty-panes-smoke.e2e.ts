import { expect, test } from './support/fixtures'
import { enterWithoutConnection, openCustomizeEntry } from './support/setup'
import { currentWorkspace, openArtifactPage, seedArtifact } from './support/artifacts'

test('empty Checks and Comments center within the visible artifact pane', async ({ launch }) => {
  const { app, window } = await launch()
  await enterWithoutConnection(window)
  const workspace = await currentWorkspace(window)
  const { config } = await seedArtifact(window, workspace, 'doc')
  await openArtifactPage(window, config.id)
  const viewer = window.getByTestId('artifact-view')
  await viewer.getByRole('tab', { name: 'Checks' }).click()
  const empty = viewer.getByTestId('artifact-checks-empty')
  await expect(empty).toBeVisible()

  for (const size of [{ width: 1400, height: 900 }, { width: 900, height: 660 }]) {
    await app.evaluate(({ BrowserWindow }, { width, height }) => {
      BrowserWindow.getAllWindows()[0]!.setSize(width, height)
    }, size)
    await expect.poll(() => empty.evaluate(el => {
      const view = el.closest('[data-testid="artifact-view"]')!
      const pane = view.getBoundingClientRect()
      const toolbar = view.querySelector('[role="tablist"]')!.parentElement!.getBoundingClientRect()
      const icon = el.querySelector('svg')!.getBoundingClientRect()
      const description = el.lastElementChild!.getBoundingClientRect()
      return Math.max(
        Math.abs((icon.top + description.bottom - toolbar.bottom - pane.bottom) / 2),
        Math.abs((icon.left + icon.right - pane.left - pane.right) / 2),
      )
    })).toBeLessThanOrEqual(2)
  }

  await viewer.getByRole('tab', { name: 'History' }).click()
  await expect(viewer.getByTestId('artifact-history')).toBeVisible()
  await viewer.getByRole('tab', { name: 'Preview' }).click()
  await viewer.getByTestId('artifact-comments-toggle').click()
  // All comments opens from ⌄ → Show all comments, as the Coding Agent's
  await viewer.getByTestId('artifact-comments-options').click()
  await window.getByTestId('artifact-comments-show-all').click()
  const list = viewer.getByTestId('artifact-comments-list').locator('ol')
  await expect(list.locator('li')).toBeVisible()
  await expect.poll(() => list.evaluate(el => {
    const range = document.createRange()
    range.selectNodeContents(el.querySelector('li')!)
    const text = range.getBoundingClientRect()
    const pane = el.getBoundingClientRect()
    return Math.max(
      Math.abs((text.top + text.bottom - pane.top - pane.bottom) / 2),
      Math.abs((text.left + text.right - pane.left - pane.right) / 2),
    )
  })).toBeLessThanOrEqual(2)
})

test('Workstreams and Toolkit center empty content within their own panes', async ({ launch }) => {
  const { window } = await launch()
  await enterWithoutConnection(window)
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  const archived = window.getByRole('tab', { name: 'Archived' })
  await archived.click()
  const message = window.getByText('No archived workstreams', { exact: true })
  await expect(message).toBeVisible()
  const offsets = await message.evaluate(el => {
    const text = document.createRange()
    text.selectNodeContents(el)
    const rect = text.getBoundingClientRect()
    const pane = el.closest('[data-panel-route="projects"]')!.getBoundingClientRect()
    const toolbar = el.closest('[data-panel-route="projects"]')!.querySelector('[role="tablist"]')!.parentElement!.getBoundingClientRect()
    return [rect.left + rect.width / 2 - (pane.left + pane.width / 2), rect.top + rect.height / 2 - (toolbar.bottom + pane.bottom) / 2]
  })
  expect(Math.max(...offsets.map(Math.abs))).toBeLessThanOrEqual(2)
  await openCustomizeEntry(window, 'Sources')
  const empty = window.locator('[data-slot="empty"]').filter({ hasText: 'No sources configured' }).first()
  await expect(empty).toBeVisible()
  const paddingDifference = await empty.evaluate(el => {
    const area = el.getBoundingClientRect()
    const top = el.firstElementChild!.getBoundingClientRect()
    const bottom = el.lastElementChild!.getBoundingClientRect()
    return Math.abs((top.top - area.top) - (area.bottom - bottom.bottom))
  })
  expect(paddingDifference).toBeLessThanOrEqual(2)
})
