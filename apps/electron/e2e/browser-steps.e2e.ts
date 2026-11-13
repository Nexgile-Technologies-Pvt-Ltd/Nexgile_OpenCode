/**
 * BRW-05 (issue #131): the Browser panel's step rail.
 *
 * The agent opens a page, takes a screenshot and clicks an element that does not exist. The Steps
 * button opens the rail: each command is a step with its words, Done or Failed, a picture of the
 * page after it, and the screenshot's step links its file. Take over and Give back add notes.
 */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { startScriptedLlmServer, type ScriptedLlmServer } from './support/scripted-llm-server'
import { startSiteServer, type SiteServer } from './support/site-server'

const MODEL = 'fake-model'
let llm: ScriptedLlmServer | undefined
let site: SiteServer | undefined

test.afterEach(async () => {
  await llm?.close()
  await site?.close()
  llm = undefined
  site = undefined
})

function rail(window: Page) {
  return window.locator('[data-browser-steps]')
}

test('every browser command is a step with its status and a picture; links open the file; notes for take over (BRW-05)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const home = `${site.allowedOrigin}/home`
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', home] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['screenshot'] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['click', '@e99'] } },
    ],
    finalReply: 'Done looking.',
  })

  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  // An instruction: a question's turn asks before each browser step outside a testing mode (smart intent detection)
  await sendMessage(window, 'Open the home page')
  await expect.poll(() => llm!.toolResult(3), { timeout: 90_000 }).toBeDefined()
  expect(llm.toolResult(3)).toContain('@e99')

  // Open the Browser panel and its Steps
  const stepsButton = window.getByRole('button', { name: 'Steps: what the agent did in this session' })
  if (!(await stepsButton.isVisible().catch(() => false))) await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(stepsButton).toBeVisible({ timeout: 30_000 })
  await stepsButton.click()
  await expect(stepsButton).toHaveAttribute('aria-pressed', 'true')
  const steps = rail(window)
  await expect(steps).toBeVisible()
  await expect(window.getByRole('complementary', { name: 'Steps' })).toContainText('Steps3')

  const host = new URL(home).host
  const opened = steps.locator('li', { hasText: `Open ${host}/home` })
  await expect(opened).toHaveAttribute('data-step-status', 'ok')
  await expect(opened.getByRole('img', { name: 'Done' })).toBeVisible()
  await expect(opened.getByRole('img', { name: 'The page after step 1' })).toBeVisible()
  await expect(opened).toContainText(host)

  const shot = steps.locator('li', { hasText: 'Take a screenshot' })
  await expect(shot).toHaveAttribute('data-step-status', 'ok')
  await expect(shot.getByRole('img', { name: 'The page after step 2' })).toBeVisible()
  const link = shot.getByRole('button', { name: 'Open the screenshot' })
  await expect(link).toBeVisible()
  const file = await link.getAttribute('title')
  expect(file).toContain(join('browser', 'artifacts'))
  expect(file).toMatch(/\.(png|jpg)$/)

  // The link opens that file (the system's opener is stubbed: nothing leaves the test)
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as { __openedPaths?: string[] }).__openedPaths = opened
    shell.openPath = async (path: string) => { opened.push(path); return '' }
  })
  await link.click()
  await expect.poll(() => app.evaluate(() => (globalThis as { __openedPaths?: string[] }).__openedPaths ?? [])).toEqual([file])

  const failed = steps.locator('li', { hasText: 'Click @e99' })
  await expect(failed).toHaveAttribute('data-step-status', 'error')
  await expect(failed.getByRole('img', { name: 'Failed' })).toBeVisible()
  await expect(failed).toContainText('not found')

  // Take over and Give back are notes of the session
  const bar = window.locator('[data-browser-session-bar]')
  await bar.getByRole('button', { name: 'Take over' }).click()
  await expect(steps.locator('li', { hasText: 'You took over the session' })).toHaveAttribute('data-step-status', 'note')
  await bar.getByRole('button', { name: 'Give back' }).click()
  await expect(steps.locator('li', { hasText: 'You gave the session back' })).toHaveAttribute('data-step-status', 'note')

  // Hide the steps
  await steps.getByRole('button', { name: 'Hide the steps' }).click()
  await expect(steps).toHaveCount(0)
  expect(pageErrors).toEqual([])
})
