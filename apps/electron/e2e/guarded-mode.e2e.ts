/**
 * Guarded mode (issue #14): generally available, the default for new sessions,
 * and it screens each action without the AI decision model (CW-38, CW-39).
 */
import { expect, test } from './support/fixtures'
import { sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { startToolCallLlmServer, type ToolCallLlmServer } from './support/tool-call-llm-server'

let llm: ToolCallLlmServer

test.beforeEach(async () => {
  llm = await startToolCallLlmServer({
    rules: [
      // Not a deletion: deletions always ask (#12) with their own prompt, in every mode
      { match: 'reset the last commit', tool: 'bash', arguments: { command: 'git reset --hard HEAD~1' } },
      { match: 'say hello', tool: 'bash', arguments: { command: 'echo hello-from-guarded' } },
    ],
  })
})

test.afterEach(async () => {
  await llm.close()
})

test('new sessions start in Guarded mode, which runs safe commands and asks before unsafe ones (CW-38, CW-39)', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)

  // New sessions start in Guarded, and the picker still offers all four modes (CW-38).
  const modeButton = window.getByRole('button', { name: 'Permissions: Auto' })
  await expect(modeButton).toBeVisible()
  await modeButton.click()
  for (const mode of ['Plan', 'Manual', 'Auto', 'Bypass permissions']) {
    await expect(window.getByRole('option', { name: new RegExp(`^${mode}(?![a-z])`) })).toBeVisible()
  }
  await window.keyboard.press('Escape')

  // A safe command runs without a prompt, with the AI decision model off.
  await sendMessage(window, 'please say hello')
  await expect(window.getByText(/TOOL RESULT: hello-from-guarded/).first()).toBeVisible({ timeout: 60_000 })
  await expect(window.getByText('Permission required')).toBeHidden()

  // An unsafe one goes to Auto's reviewer and is stopped until the user answers (CW-39): this
  // stand-in model gives the reviewer no verdict, so Auto leaves the command with the person.
  await sendMessage(window, 'please reset the last commit')
  await expect(visible(window.getByText('Permission required'))).toBeVisible({ timeout: 60_000 })
  // The card says why it asks, and shows the command once, below the reason.
  await expect(visible(window.getByText('Auto (could not be checked: the check gave no answer)', { exact: true }))).toBeVisible()
  await expect(visible(window.getByText('git reset --hard HEAD~1', { exact: true }))).toBeVisible()
  // Guarded prompts cannot be remembered.
  await expect(window.getByTestId('permission-always-allow')).toBeHidden()
  await visible(window.getByRole('button', { name: 'No', exact: true })).click()
  await expect(window.getByText(/TOOL RESULT: .*denied/i).first()).toBeVisible({ timeout: 60_000 })

  expect(llm.toolResults.some(result => result.includes('hello-from-guarded'))).toBe(true)
  expect(pageErrors).toEqual([])
})
