/**
 * A tool call's overlay (opened from its row in the chat): a header with the call's name and kind,
 * then the cards from the top. The Input card shows the parameters as a table of names and values,
 * with a count, Copy command and Copy JSON in its title bar; the Output card shows the result once,
 * with the exit code beside its title, and Failed when the call failed.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, toolCallsOnPrompt, type FakeLlmServer } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { transcriptMessage } from './support/setup'

let llm: FakeLlmServer

/** Opens the overlay of the step that ran `command`, from its "Ran a command" row (as overlay-full-width does). */
async function openStep(window: Page, command: string): Promise<void> {
  await window.getByRole('button', { name: /^Ran a command/ }).last().click()
  await visible(window.getByText(command)).first().click()
  await expect(window.getByRole('dialog')).toBeVisible()
}

test.afterEach(async () => {
  await llm?.close()
})

test("a tool call's overlay shows its parameters as a table and its output once, from the top", async ({ launch }) => {
  test.setTimeout(180_000)
  llm = await startFakeLlmServer({
    reply: 'Done.',
    respond: toolCallsOnPrompt({
      RUN_OK: [{ name: 'bash', arguments: { command: 'echo activity-ok' } }],
      RUN_FAIL: [{ name: 'bash', arguments: { command: 'ls /no-such-folder-activity' } }],
    }),
  })
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setUpCustomEndpoint(window, llm.baseUrl)

  // A call that worked
  await sendMessage(window, 'RUN_OK please')
  await expect(transcriptMessage(window, 'Tool result: activity-ok')).toBeVisible({ timeout: 60_000 })
  await openStep(window, 'echo activity-ok')
  const overlay = window.getByRole('dialog')
  const card = (name: string) => overlay.locator('[data-content-frame]').filter({ has: window.locator('[data-content-frame-title]', { hasText: new RegExp(`^${name}$`) }) })
  const input = card('Input')
  const output = card('Output')
  await expect(input).toBeVisible()
  // The parameters once, as names and values; a count, Copy command and Copy JSON in the title bar
  await expect(input.locator('dl dt', { hasText: 'command' })).toBeVisible()
  await expect(input.locator('dl dd', { hasText: 'echo activity-ok' })).toBeVisible()
  await expect(input.getByText('1 field', { exact: true })).toBeVisible()
  await expect(input.getByRole('button', { name: 'Copy command' })).toBeVisible()
  await expect(input.getByRole('button', { name: 'Copy JSON' })).toBeVisible()
  await expect(input.getByText('echo activity-ok')).toHaveCount(1)
  // The result once (the exit code beside the title when the call reports one)
  await expect(output).toContainText('activity-ok')
  await expect(output.getByText('echo activity-ok')).toHaveCount(0)
  await expect(output.getByText('Failed', { exact: true })).toHaveCount(0)
  // The cards start under the header, not halfway down an empty overlay; the input card fits its content
  const header = (await overlay.getByRole('button', { name: 'Close (Esc)' }).boundingBox())!
  const inputBox = (await input.boundingBox())!
  expect(inputBox.y - (header.y + header.height)).toBeLessThan(60)
  expect(inputBox.height).toBeLessThan(260)
  await window.screenshot({ path: test.info().outputPath('activity-overlay-light.png') })
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await window.waitForTimeout(500)
  await window.screenshot({ path: test.info().outputPath('activity-overlay-dark.png') })
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })
  await window.keyboard.press('Escape')
  await expect(overlay).toHaveCount(0)

  // A call that failed: Failed and its exit code beside the Output title
  await sendMessage(window, 'RUN_FAIL please')
  await expect(transcriptMessage(window, 'Tool result: ls:')).toBeVisible({ timeout: 60_000 })
  await openStep(window, 'ls /no-such-folder-activity')
  await expect(output).toBeVisible()
  await expect(output.getByText(/Failed/)).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('activity-overlay-failed.png') })
  expect(pageErrors).toEqual([])
})
