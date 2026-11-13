/**
 * BRW-03 (issue #129): the user takes over the agent's browser and gives it back.
 *
 * The agent calls `browser_request_takeover`: the Browser panel shows a banner with its reason and
 * the minutes left; Done returns "pressed Done" with a snapshot and the page-health line, and Skip
 * returns the skipped text. Pressing Take over in the session bar makes the agent's next call wait
 * until Give back, and that call's result says the user had the page.
 */
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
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

/** What the user does in the page while they have it: here, a script error in its console. */
async function consoleErrorInPage(app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate(async ({ webContents }, pageUrl) => {
    const wc = webContents.getAllWebContents().find(w => w.getType() === 'browserView' && w.getURL() === pageUrl)
    await wc?.executeJavaScript('console.error("the user broke something"); true')
  }, url)
}

function sessionBar(window: Page) {
  return window.locator('[data-browser-session-bar]')
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(r => { resolve = r })
  return { promise, resolve }
}

test('the agent asks the user to take over; Done, Skip, and Take over then Give back each hand it back (BRW-03)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const home = `${site.allowedOrigin}/home`
  const atNextCall = deferred()
  const goOn = deferred()
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', home] } },
      { toolPattern: /browser_request_takeover$/, arguments: { reason: 'Sign in to the test site with your own account.', timeoutMinutes: 5 } },
      { toolPattern: /browser_request_takeover$/, arguments: { reason: 'Approve the payment on your phone.', timeoutMinutes: 5 } },
      {
        toolPattern: /browser_tool$/,
        arguments: { command: ['snapshot'] },
        // The user presses Take over before this call reaches the app
        before: async () => { atNextCall.resolve(); await goOn.promise },
      },
    ],
    finalReply: 'All done.',
  })

  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  // An instruction: a question's turn asks before each browser step outside a testing mode (smart intent detection)
  await sendMessage(window, 'Open the account page')

  // The request opens the Browser panel with the banner
  const banner = window.locator('[data-browser-takeover]')
  if (!(await banner.isVisible({ timeout: 30_000 }).catch(() => false))) {
    await window.getByRole('button', { name: 'Browser', exact: true }).click()
  }
  await expect(banner).toBeVisible({ timeout: 60_000 })
  await expect(banner.getByText('The agent asks you to take over this browser')).toBeVisible()
  await expect(banner.locator('[data-takeover-reason]')).toHaveText('Sign in to the test site with your own account.')
  await expect(banner.getByRole('timer')).toHaveText('The agent waits about 5 more minutes')
  await expect(sessionBar(window).getByRole('status')).toHaveText('The agent asked you to take over. You have control.')
  // The agent's call waits while the user has the page
  await window.waitForTimeout(1_500)
  expect(llm.toolResult(2)).toBeUndefined()

  await consoleErrorInPage(app, home)
  await banner.getByRole('button', { name: 'Done' }).click()
  await expect.poll(() => llm!.toolResult(2), { timeout: 30_000 }).toBeDefined()
  const done = llm.toolResult(2)!
  expect(done.startsWith('The user took over browser session "main" and pressed Done. What you asked: Sign in to the test site with your own account.')).toBe(true)
  expect(done).toContain('Allowed home')
  expect(done.split('\n').at(-1)).toBe('Page health since the last step: 1 console error.')

  // The second request: Skip
  await expect(banner.locator('[data-takeover-reason]')).toHaveText('Approve the payment on your phone.', { timeout: 30_000 })
  await banner.getByRole('button', { name: 'Skip' }).click()
  await expect.poll(() => llm!.toolResult(3), { timeout: 30_000 }).toBeDefined()
  expect(llm.toolResult(3)?.startsWith('The user skipped your request to take over browser session "main" (Approve the payment on your phone.).')).toBe(true)
  await expect(banner).toHaveCount(0)

  // Take over from the session bar while the agent is still working: its next call waits
  await atNextCall.promise
  await sessionBar(window).getByRole('button', { name: 'Take over' }).click()
  await expect(sessionBar(window).getByRole('status')).toHaveText('You have control. The agent waits until you give it back or send it a message.')
  await expect(sessionBar(window)).toHaveAttribute('data-driver', 'user')
  goOn.resolve()
  await window.waitForTimeout(2_000)
  expect(llm.toolResult(4)).toBeUndefined()
  await expect(banner).toHaveCount(0)

  await sessionBar(window).getByRole('button', { name: 'Give back' }).click()
  await expect.poll(() => llm!.toolResult(4), { timeout: 30_000 }).toBeDefined()
  expect(llm.toolResult(4)?.startsWith('The user took over browser session "main" and gave it back. The page may have changed while they had it: take a fresh snapshot before you use earlier refs.\n\n')).toBe(true)
  expect(llm.toolResult(4)).toContain('Allowed home')
  await expect(window.getByText('All done.').first()).toBeVisible({ timeout: 60_000 })
  await expect(sessionBar(window).getByRole('button', { name: 'Take over' })).toBeVisible()
  expect(pageErrors).toEqual([])
})

test('Stop in the chat while the agent waits for a takeover ends the request and clears the banner (BRW-03)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const home = `${site.allowedOrigin}/home`
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', home] } },
      { toolPattern: /browser_request_takeover$/, arguments: { reason: 'Sign in to the test site with your own account.', timeoutMinutes: 5 } },
      { toolPattern: /browser_tool$/, arguments: { command: ['snapshot'] } },
    ],
    finalReply: 'Next turn done.',
  })

  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  // An instruction: a question's turn asks before each browser step outside a testing mode (smart intent detection)
  await sendMessage(window, 'Open the account page')
  const banner = window.locator('[data-browser-takeover]')
  if (!(await banner.isVisible({ timeout: 30_000 }).catch(() => false))) {
    await window.getByRole('button', { name: 'Browser', exact: true }).click()
  }
  await expect(banner).toBeVisible({ timeout: 60_000 })

  await window.getByRole('button', { name: /^Stop/ }).first().click()
  await expect(banner).toHaveCount(0, { timeout: 15_000 })
  await expect(sessionBar(window).getByRole('status')).toHaveText("The agent's session. Nothing is running now.")

  // The next turn starts clean: its browser call runs at once, told the request ended
  await sendMessage(window, 'Go on without it')
  await expect.poll(() => llm!.toolResult(3), { timeout: 60_000 }).toBeDefined()
  expect(llm.toolResult(3)).toContain('Allowed home')
  expect(pageErrors).toEqual([])
})
