/**
 * AUT-5 (#2352): the limits of a task on its page in the desktop app: a task of before says so once, a number is changed and stands in the
 * file, and the limits are there again after a restart.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection, openCustomizeEntry } from './support/setup'

test('the limits of a task of before are shown once, changed, and kept over a restart', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const first = await launch()
  await enterWithoutConnection(first.window)
  await first.app.close()

  const config = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')) as { workspaces: { rootPath: string }[] }
  const file = join(config.workspaces[0]!.rootPath, 'automations.json')
  writeFileSync(file, JSON.stringify({ version: 2, automations: { SchedulerTick: [{ id: 'a1b2c3', name: 'New Year report', cron: '0 3 1 1 *', actions: [{ type: 'prompt', prompt: 'Write the report.' }] }] } }))
  const limits = () => (JSON.parse(readFileSync(file, 'utf-8')) as { automations: { SchedulerTick: Array<{ limits?: Record<string, unknown> }> } }).automations.SchedulerTick[0]!.limits

  const openPage = async (window: Awaited<ReturnType<typeof launch>>['window']) => {
    await openCustomizeEntry(window, 'Automations')
    await window.getByText('New Year report').first().click()
    await expect(window.locator('[name="perHour"]')).toBeVisible({ timeout: 30_000 })
  }
  const second = await launch()
  await openPage(second.window)
  const note = second.window.getByText('New: this task has limits now')
  await expect(note).toBeVisible()
  await second.window.getByRole('button', { name: 'Keep these limits' }).click()
  await expect(note).toHaveCount(0)
  await second.window.locator('[name="perHour"]').fill('3')
  await second.window.getByTestId('task-limits-save').click()
  await expect.poll(() => limits()?.perHour).toBe(3)
  expect(second.pageErrors).toEqual([])
  await second.app.close()

  const third = await launch()
  await openPage(third.window)
  await expect(third.window.locator('[name="perHour"]')).toHaveValue('3')
  await expect(third.window.getByText('New: this task has limits now')).toHaveCount(0)
  expect(third.pageErrors).toEqual([])
})
