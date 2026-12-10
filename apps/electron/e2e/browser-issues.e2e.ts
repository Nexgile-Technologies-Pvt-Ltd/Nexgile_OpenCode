/**
 * BRW-06 (issue #132): the Browser panel's issues list and the page-health line.
 *
 * The agent opens a page that logs a console error, loads a missing script (404) and throws on
 * load. Its result ends with the page-health line naming them, the next result starts the count
 * again, and the Browser panel lists them grouped, with details; Send to chat puts a "Browser
 * issues" block in the composer, and Clear all empties the list.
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

function issuesList(window: Page) {
  return window.locator('[data-browser-issues]')
}

test('a 404 and a page exception reach the page-health line and the issues list; Send to chat puts them in the composer (BRW-06)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const broken = `${site.allowedOrigin}/broken`
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', broken] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['snapshot'] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['windows'] } },
    ],
    finalReply: 'The page has problems.',
  })

  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await sendMessage(window, 'Open the broken page in the browser')
  // (The chat's title is the same text: wait for the last browser call's result instead)
  await expect.poll(() => llm!.toolResult(3), { timeout: 90_000 }).toBeDefined()

  // The navigate result ends with the line: the console error, the uncaught error and the 404, each once
  const navigated = llm.toolResult(1)!
  expect(navigated).toContain(broken)
  expect(navigated.split('\n').at(-1)).toBe('Page health since the last step: 1 console error, 1 page error, 1 failed request (GET /missing.js 404).')
  // The next result starts the count again; one that reaches no page has no line
  expect(llm.toolResult(2)!.split('\n').at(-1)).toBe('Page health since the last step: no errors.')
  expect(llm.toolResult(3)).not.toContain('Page health')

  // The Browser panel's issues list
  const list = issuesList(window)
  if (!(await list.isVisible())) await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(list).toBeVisible({ timeout: 30_000 })
  await expect(list.getByRole('button', { name: 'Browser issues: 3' })).toBeVisible()
  await list.getByRole('button', { name: 'Browser issues: 3' }).click()
  const request = list.locator('li[data-kind="request"]')
  await expect(request).toHaveCount(1)
  await expect(request).toContainText('Failed request')
  await expect(request).toContainText('404')
  await expect(request).toContainText('GET /missing.js')
  const exception = list.locator('li[data-kind="page-error"]')
  await expect(exception).toContainText('Uncaught exception')
  await expect(exception).toContainText('Fixture: uncaught error on load')
  // The page's console can also hold Electron's own "Insecure Content-Security-Policy" warning, which the unpackaged
  // app gets (it did on Windows, run 46661711155): the fixture's line is the error
  await expect(list.locator('li[data-kind="console"][data-level="error"]')).toContainText('Console error')

  // A row opens to its details
  await request.getByRole('button').first().click()
  await expect(request.getByText(`${site.allowedOrigin}/missing.js`, { exact: true })).toBeVisible()
  await expect(request.getByText('Once, at', { exact: false })).toBeVisible()

  // Send to chat puts a "Browser issues" block in the composer
  await list.getByRole('button', { name: 'Send all issues to chat' }).click()
  const composer = window.locator('[contenteditable="true"]').first()
  await expect(composer).toContainText('## Browser issues')
  await expect(composer).toContainText(`Failed request: GET ${site.allowedOrigin}/missing.js → 404`)
  await expect(composer).toContainText('Uncaught exception, once, at')
  await expect(composer).toContainText('Fixture: uncaught error on load')

  // Clear all empties the list
  await list.getByRole('button', { name: 'Clear all issues' }).click()
  await expect(list).toHaveCount(0)
  expect(pageErrors).toEqual([])
})
