/**
 * An error's Retry re-sends the message before it. Once the person has written after the error
 * (Retry itself, or any new message), the old error card offers Retry no longer: it would re-send an
 * old message. Also after the chat is opened again.
 */
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { transcriptMessage } from './support/setup'

let llm: FakeLlmServer

test.afterEach(async () => {
  await llm?.close()
})

test('an error keeps Retry only until the person writes after it', async ({ launch }) => {
  test.setTimeout(240_000)
  let failing = false
  llm = await startFakeLlmServer({
    reply: 'All good now.',
    respond: () => (failing ? { error: { status: 503, message: 'E2E provider down' } } : undefined),
  })
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  // Down only once set up (setup's connection check asks the model too)
  failing = true
  await sendMessage(window, 'Hello there')

  // The provider is down: after the agent's own retries, the error card offers Retry
  const retry = visible(window.getByRole('button', { name: 'Retry', exact: true }))
  await expect(retry).toHaveCount(1, { timeout: 150_000 })
  await window.screenshot({ path: test.info().outputPath('error-retry-offered.png') })

  // Back up: Retry re-sends "Hello there" and the answer comes; the old card has no Retry now
  failing = false
  await retry.first().click()
  await expect(transcriptMessage(window, 'All good now.')).toBeVisible({ timeout: 60_000 })
  await expect(retry).toHaveCount(0)
  await window.screenshot({ path: test.info().outputPath('error-retry-gone.png') })

  // Opened again: still none
  await window.reload()
  await expect(transcriptMessage(window, 'All good now.')).toBeVisible({ timeout: 30_000 })
  await expect(retry).toHaveCount(0)
  expect(pageErrors).toEqual([])
})
