/**
 * DSK-09 with a real model (DeepSeek through `real-model-proxy`): the install guide and the Get help page ship
 * with the app, and the agent answers install and support questions from them. Two facts only those pages give:
 * the silent uninstall command for a per-user Windows install, and the folder of the app's main log on Linux
 * (`~/.config/@nexgile/electron/logs`, which follows from the app's package name, not its product name).
 * Skipped without DEEPSEEK_API_KEY.
 */
import { expect, test } from './support/fixtures'
import { setUpFakeModel } from './support/chat'
import { allowPrompts, turnEnds } from './support/live-model'
import { DEEPSEEK_MODEL, startRealModelProxy } from './support/real-model-proxy'
import { sendPrompt } from './support/setup'

const apiKey = process.env.DEEPSEEK_API_KEY

test('a real model answers how to uninstall silently and where the logs are from the bundled install and help pages', async ({ launch }) => {
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(600_000)
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  try {
    const { window, pageErrors } = await launch()
    await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)
    let done = false
    await sendPrompt(window, [
      'Answer from the Nexgile Code documentation that ships with this app (read the pages, do not guess).',
      '1. What exact PowerShell command uninstalls Nexgile Code silently when it was installed only for me?',
      '2. If the app does not start on Linux, in which folder is its main log?',
      'Give the command and the folder exactly as the docs write them.',
    ].join(' '))
    const allowing = allowPrompts(window, () => done)
    await turnEnds(window)
    done = true
    await allowing

    const answer = window.locator('[data-message-id]').last()
    await expect(answer).toContainText('Uninstall Nexgile Code.exe')
    await expect(answer).toContainText('/S')
    await expect(answer).toContainText('@nexgile/electron/logs')
    // It read the pages rather than answering from what it already knew
    const read = JSON.stringify(proxy.toolCalls().map(call => call.arguments))
    expect(read).toMatch(/installing\.md|get-help\.md/)
    expect(pageErrors).toEqual([])
  } finally {
    await proxy.close()
  }
})
