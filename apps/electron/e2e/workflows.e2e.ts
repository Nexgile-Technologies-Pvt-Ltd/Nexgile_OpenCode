/**
 * Workflows end to end: a bundled recipe is added from the Workflows view, `/workflow-run` in a
 * chat starts it server-side, the run's step tree is driven with Pause / Resume and Approve, runs
 * are searchable, and the "Use workflows" switch hides the view and the slash command.
 *
 * Rows: KR-50 (/workflow-run starts a workflow), KR-124 (bundled recipes + "Use workflows"),
 * KR-125 (Workflows view: step tree, Pause/Resume/Stop, Approve/Reject, run search).
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer } from './support/setup'
import { useFolderForNewChats } from './support/artifacts'
import { trustFolder } from './support/trust'

const RECIPE_TITLE = 'Plan, approve, implement'
const REPLY = '1. Add README.md with a short project description.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

async function openWorkflows(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'More', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Workflows' }).click()
  await expect(window.getByRole('textbox', { name: 'Search runs' })).toBeVisible()
}

test('runs a bundled workflow recipe from /workflow-run and drives it in the Workflows view', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // KR-124: the bundled recipes ship with the app; add one to the workspace.
  await openWorkflows(window)
  const useRecipe = window.getByRole('button', { name: `Use recipe: ${RECIPE_TITLE}` })
  await expect(useRecipe).toBeVisible()
  await useRecipe.click()
  await expect(useRecipe).toHaveText(/Added/)
  await expect(window.getByRole('button', { name: `Run: ${RECIPE_TITLE}` })).toBeVisible()

  // A workflow run from a chat works in its task.yaml's cwd or the chat's folder, and refuses to start
  // with neither: new chats start in this (trusted) folder
  const folder = join(profile.home, 'code', 'app')
  mkdirSync(folder, { recursive: true })
  useFolderForNewChats(profile.configDir, folder)
  await trustFolder(window, folder)

  // KR-50: "/workflow-run <id> key=value" in a chat starts the workflow on the server.
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await composer(window).click()
  await window.keyboard.type('/')
  await window.getByText('Run workflow', { exact: true }).click()
  await composer(window).click()
  await window.keyboard.press('End')
  await window.keyboard.type('plan-approve-implement change="Add a README"')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByText(/Started workflow "Plan, approve, implement" \(plan-approve-implement, run /)).toBeVisible({ timeout: 30_000 })

  // KR-125: the run shows in the Workflows view with its step tree.
  await openWorkflows(window)
  // A run is listed by its state and when it started
  const runRow = window.getByRole('button', { name: new RegExp(`^${RECIPE_TITLE} Running \\d+:\\d\\d`) })
  await expect(runRow).toHaveCount(1)
  await runRow.click()
  const detail = window.getByRole('region', { name: 'Run steps' })
  const steps = detail.getByRole('list', { name: 'Steps' })
  await expect(steps.getByRole('listitem', { name: 'Step Plan the change: done' })).toBeVisible({ timeout: 90_000 })
  await expect(steps.getByRole('listitem', { name: 'Step Approve the plan: waiting' })).toBeVisible()
  await expect(steps.getByRole('listitem', { name: /^Step Implement the plan: / })).toBeVisible()

  // Pause holds new steps back; Resume continues. Stop is offered while the run is live.
  await expect(detail.getByRole('button', { name: 'Stop' })).toBeEnabled()
  await detail.getByRole('button', { name: 'Pause' }).click()
  await expect(detail.getByRole('button', { name: 'Resume' })).toBeEnabled()
  await expect(detail.getByRole('button', { name: 'Pause' })).toBeDisabled()
  await detail.getByRole('button', { name: 'Resume' }).click()
  await expect(detail.getByRole('button', { name: 'Pause' })).toBeEnabled()

  // Run search: by param value and by a status that matches nothing yet.
  const search = window.getByRole('textbox', { name: 'Search runs' })
  await search.fill('README')
  await expect(runRow).toHaveCount(1)
  await search.fill('stopped')
  await expect(runRow).toHaveCount(0)
  await search.fill('')
  await expect(runRow).toHaveCount(1)

  // Approve the waiting step: the implementation runs and the run completes.
  await expect(steps.getByRole('button', { name: 'Reject' })).toBeVisible()
  await steps.getByRole('button', { name: 'Approve' }).click()
  await expect(steps.getByRole('listitem', { name: 'Step Approve the plan: done' })).toBeVisible()
  await expect(steps.getByRole('listitem', { name: 'Step Implement the plan: done' })).toBeVisible({ timeout: 90_000 })
  await expect(detail.getByText('Completed', { exact: true })).toBeVisible()
  await expect(detail.getByRole('button', { name: 'Stop' })).toBeDisabled()

  // KR-124: "Use workflows" off hides the view's entry and the slash command.
  await window.getByRole('button', { name: 'Settings', exact: true }).click()
  await window.getByText('Workspace', { exact: true }).first().click()
  const toggle = window.getByRole('switch', { name: /Use workflows/ })
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await window.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(window.getByText(/Workflows are turned off for this workspace/)).toBeVisible()
  await window.getByRole('button', { name: 'More', exact: true }).click()
  await expect(window.getByRole('menuitem', { name: 'Board', exact: true })).toBeVisible()
  await expect(window.getByRole('menuitem', { name: 'Workflows' })).toHaveCount(0)
  await window.keyboard.press('Escape')
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await composer(window).click()
  await window.keyboard.type('/')
  await expect(window.getByText('Compact Context', { exact: true })).toBeVisible()
  await expect(window.getByText('Run workflow', { exact: true })).toHaveCount(0)

  expect(pageErrors).toEqual([])
})
