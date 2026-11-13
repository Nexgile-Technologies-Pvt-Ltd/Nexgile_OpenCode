/**
 * BRW-04 (issue #130): Pause, Step and Resume in the Browser panel's session bar.
 *
 * The agent opens a page; the user presses Pause while its next call is on the way. That call waits
 * and the session bar names it ("Paused. The agent waits to read the page in the browser."). Step
 * runs exactly it, and the call after it waits again; Resume lets it go. Each result says why it
 * waited.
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

function sessionBar(window: Page) {
  return window.locator('[data-browser-session-bar]')
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(r => { resolve = r })
  return { promise, resolve }
}

test('Pause holds the next browser call and names it; Step runs one and holds the next; Resume releases (BRW-04)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const home = `${site.allowedOrigin}/home`
  const atNextCall = deferred()
  const goOn = deferred()
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', home] } },
      {
        toolPattern: /browser_tool$/,
        arguments: { command: ['snapshot'] },
        // The user presses Pause before this call reaches the app
        before: async () => { atNextCall.resolve(); await goOn.promise },
      },
      { toolPattern: /browser_tool$/, arguments: { command: ['find', 'Allowed'] } },
    ],
    finalReply: 'All done.',
  })

  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  // An instruction: a question's turn asks before each browser step outside a testing mode (smart intent detection)
  await sendMessage(window, 'Open the home page')

  await atNextCall.promise
  const bar = sessionBar(window)
  if (!(await bar.isVisible({ timeout: 5_000 }).catch(() => false))) {
    await window.getByRole('button', { name: 'Browser', exact: true }).click()
  }
  await expect(bar).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => llm!.toolResult(1), { timeout: 30_000 }).toBeDefined()
  await expect(bar.getByRole('button', { name: 'Pause' })).toHaveAttribute('title', "Hold the agent's next browser action until you press Step or Resume. The action under way finishes first.")
  await bar.getByRole('button', { name: 'Pause' }).click()
  await expect(bar).toHaveAttribute('data-paused', 'true')
  await expect(bar.getByRole('status')).toHaveText("Paused. The agent's next action waits here for Step or Resume.")
  goOn.resolve()

  // The snapshot call waits, and the bar says what it would do
  await expect(bar.getByRole('status')).toHaveText('Paused. The agent waits to read the page in the browser.', { timeout: 30_000 })
  await window.waitForTimeout(1_500)
  expect(llm.toolResult(2)).toBeUndefined()

  // Step: exactly that call runs; the next (find) waits again
  await bar.getByRole('button', { name: 'Step' }).click()
  await expect.poll(() => llm!.toolResult(2), { timeout: 30_000 }).toBeDefined()
  expect(llm.toolResult(2)?.startsWith('The user is stepping through your browser actions on session "main" in the Browser panel: this call ran when they pressed Step')).toBe(true)
  expect(llm.toolResult(2)).toContain('Allowed home')
  await expect(bar.getByRole('status')).toHaveText('Paused. The agent waits to find text in the page (Allowed).', { timeout: 30_000 })
  await window.waitForTimeout(1_000)
  expect(llm.toolResult(3)).toBeUndefined()

  // Resume: it runs, and the pause is over
  await bar.getByRole('button', { name: 'Resume' }).click()
  await expect.poll(() => llm!.toolResult(3), { timeout: 30_000 }).toBeDefined()
  expect(llm.toolResult(3)?.startsWith('The user had paused your browser actions on session "main" in the Browser panel and pressed Resume')).toBe(true)
  await expect(window.getByText('All done.').first()).toBeVisible({ timeout: 60_000 })
  await expect(bar.getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect(bar).not.toHaveAttribute('data-paused', 'true')
  expect(pageErrors).toEqual([])
})
