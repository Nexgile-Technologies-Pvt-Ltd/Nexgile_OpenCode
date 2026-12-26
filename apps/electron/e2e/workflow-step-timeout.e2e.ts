/**
 * A workflow step's `timeout: <seconds>` is a per-attempt deadline (QA 2026-11-10, F9): past it
 * the step's turn is stopped and the step fails with a reason the Workflows view shows. Before,
 * the field was parsed and never applied, and a stuck step stayed "running".
 */
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer } from './support/setup'
import { useFolderForNewChats } from './support/artifacts'
import { trustFolder } from './support/trust'

let llm: FakeLlmServer
let respond: ((body: any) => FakeTurn | undefined) | undefined

test.beforeEach(async () => {
  respond = undefined
  llm = await startFakeLlmServer({ reply: 'OK.', respond: body => respond?.(body) })
})

test.afterEach(async () => {
  await llm.close()
})

async function openWorkflows(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'More', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Workflows' }).click()
  await expect(window.getByRole('textbox', { name: 'Search runs' })).toBeVisible()
}

test('a step past its timeout is stopped and fails with the reason', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // The step's model keeps the stream open (it is "working") well past the step's 3 s timeout
  respond = (body) => lastUserText(body).includes('SLOW STEP') ? { content: 'Working on it ', delayMs: 60_000 } : undefined

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspace] = readdirSync(workspacesDir)
  const taskDir = join(workspacesDir, workspace!, '.nexgile', 'tasks', 'timeout-check')
  mkdirSync(taskDir, { recursive: true })
  writeFileSync(join(taskDir, 'task.yaml'), [
    'id: timeout-check',
    'title: Timeout check',
    'goal: Check the step timeout',
    'nodes:',
    '  - id: slow',
    '    title: Slow step',
    '    prompt: SLOW STEP, take your time',
    '    timeout: 3',
    '',
  ].join('\n'))
  // A workflow run from a chat works in its task.yaml's cwd or the chat's folder, and refuses to start
  // with neither: new chats start in this (trusted) folder
  const folder = join(profile.home, 'code', 'app')
  mkdirSync(folder, { recursive: true })
  useFolderForNewChats(profile.configDir, folder)
  await trustFolder(window, folder)

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await composer(window).click()
  await window.keyboard.type('/')
  await window.getByText('Run workflow', { exact: true }).click()
  await composer(window).click()
  await window.keyboard.press('End')
  await window.keyboard.type('timeout-check')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByText(/Started workflow "Timeout check"/)).toBeVisible({ timeout: 30_000 })

  await openWorkflows(window)
  // A run is listed by its state and when it started
  await window.getByRole('button', { name: /^Timeout check (Running|Failed) \d+:\d\d/ }).click()
  const steps = window.getByRole('region', { name: 'Run steps' }).getByRole('list', { name: 'Steps' })
  await expect(steps.getByRole('listitem', { name: 'Step Slow step: failed' })).toBeVisible({ timeout: 30_000 })
  await expect(steps.getByText("timed out: still running after 3 s (the step's timeout), so its turn was stopped")).toBeVisible()
  // The step's model request was the slow one, and it was not answered before the deadline
  expect(llm.requests.some(r => lastUserText(r.body).includes('SLOW STEP'))).toBe(true)

  expect(pageErrors).toEqual([])
})
