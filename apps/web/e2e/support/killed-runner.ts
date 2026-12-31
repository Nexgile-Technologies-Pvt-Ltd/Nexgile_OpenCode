/**
 * A workspace whose runner container is killed (`docker kill`, as a machine that goes away) while it works, and is opened again. Only where
 * runners are containers (`runners.ts`).
 */
import { execFileSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { expect, type TestOrg } from './fixtures.ts'
import { loadUntilShown } from './load.ts'
import { en } from './session-checks.ts'

const docker = (...args: string[]): string => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const containerOf = (workspaceId: string): string => docker('ps', '-q', '--filter', `label=nexgile.workspace=${workspaceId}`, '--filter', 'name=^nexgile-runner-')

/** Kills the runner at once, and comes back when the workspace runs in a new one and its page `route` is open. */
export async function killRunner(page: Page, org: TestOrg, workspaceId: string, route: string): Promise<void> {
  const container = containerOf(workspaceId)
  expect(container, 'the workspace runs in a container').not.toBe('')
  docker('kill', container)
  await expect.poll(() => containerOf(workspaceId), { timeout: 120_000, message: 'its container is gone' }).not.toBe(container)
  const app = page.locator('[data-workspace-app]')
  await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents/w/${workspaceId}?route=${encodeURIComponent(route)}`), app, { timeout: 120_000 })
  const start = page.getByRole('button', { name: en('cloud.agents.action.start'), exact: true })
  await expect(async () => {
    if (await start.count() > 0) await start.click()
    await expect.poll(() => containerOf(workspaceId), { timeout: 5_000 }).not.toBe('')
    await expect(page.getByTestId('project-chat-input')).toBeVisible({ timeout: 10_000 })
  }).toPass({ timeout: 180_000 })
}
