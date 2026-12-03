/**
 * A plan offers Accept Plan only while it waits on the person: once accepted ("Plan approved, please
 * execute." in the chat), or answered with any message, the plan card no longer has the button,
 * also after more turns and after the chat is opened again.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, toolCallsOnPrompt, type FakeLlmServer } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { transcriptMessage } from './support/setup'
import { closeSessionDetails } from './support/chat'

let llm: FakeLlmServer

test.afterEach(async () => {
  await llm?.close()
})

test('Accept Plan goes away once the plan is accepted, and stays away', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const planPath = join(profile.home, 'calculator-plan.md')
  writeFileSync(planPath, '# Calculator plan\n\n1. Build the engine\n2. Build the UI\n3. Run the tests\n')
  llm = await startFakeLlmServer({ reply: 'Done.', respond: toolCallsOnPrompt({ PLAN_IT: [{ name: 'SubmitPlan', arguments: { planPath } }] }) })
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  await sendMessage(window, 'PLAN_IT please')

  // The plan waits on the person: Accept Plan
  const accept = visible(window.getByRole('button', { name: 'Accept Plan' }))
  await expect(accept.first()).toBeVisible({ timeout: 60_000 })
  await expect(window.getByText('Build the engine').first()).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('plan-waiting.png') })

  // Accepted (Accept Plan → Yes, and use auto mode: execute the plan now): the approval is in the chat and the plan
  // has no Accept Plan any more. The new plan opened Session details, drawn over the transcript's
  // right side while the plan's preview is beside the chat: close it first, as a person would.
  await closeSessionDetails(window)
  await accept.first().click()
  await window.getByRole('menuitem', { name: /^Yes, and use auto mode/ }).click()
  await expect(transcriptMessage(window, 'Plan approved, please execute.')).toBeVisible({ timeout: 30_000 })
  await expect(transcriptMessage(window, 'Done.')).toBeVisible({ timeout: 60_000 })
  await expect(visible(window.getByRole('button', { name: 'Accept Plan' }))).toHaveCount(0)
  await window.screenshot({ path: test.info().outputPath('plan-accepted.png') })

  // More turns, and the chat opened again: still none
  await sendMessage(window, 'Thanks, what next?')
  await expect(transcriptMessage(window, 'Thanks, what next?')).toBeVisible()
  await expect(visible(window.getByRole('button', { name: 'Accept Plan' }))).toHaveCount(0)
  await window.reload()
  await expect(window.getByText('Build the engine').first()).toBeVisible({ timeout: 30_000 })
  await expect(visible(window.getByRole('button', { name: 'Accept Plan' }))).toHaveCount(0)
  expect(pageErrors).toEqual([])
})
