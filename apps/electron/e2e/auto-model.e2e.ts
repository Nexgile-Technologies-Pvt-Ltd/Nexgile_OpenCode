import { expect, test } from './support/fixtures'
import { agentTurnRequests, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'

// KR-127 (issue #61): an "Auto" choice in the model picker picks the model for each request
// from the models of the session's connection, and the transcript shows which one it picked.

const API_KEY = 'sk-e2e-test-key'
const STRONG = 'fake-pro'
const FAST = 'fake-mini'
const REPLY = 'Done from the fake model.'
const SIMPLE = 'Hi there!'
const CODING = 'Refactor src/parser.ts and add unit tests for the tokenizer'

const transcriptMessage = (window: import('@playwright/test').Page, text: string) =>
  window.getByRole('paragraph').filter({ hasText: text })

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY, models: [STRONG, FAST] })
})

test.afterEach(async () => {
  await llm.close()
})

test('KR-127: Auto routes a simple question to the fast model and coding work to the strongest, and shows each pick', async ({ launch }) => {
  const { window, pageErrors } = await launch()

  // Onboarding: a custom OpenAI-compatible endpoint with two models (the first is the default).
  await window.getByText('I use other provider').click()
  await window.getByRole('button', { name: 'Anthropic' }).click()
  await window.getByRole('menuitem', { name: 'Custom', exact: true }).click()
  await window.locator('#api-key').fill(API_KEY)
  await window.locator('#base-url').fill(llm.baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill(`${STRONG}, ${FAST}`)
  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByText("You're all set!")).toBeVisible()
  await window.getByRole('button', { name: 'Get Started' }).click()

  // Setup opens a new chat: pick "Auto" in the composer's model picker.
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await window.getByRole('button', { name: new RegExp(`^${STRONG}`) }).click()
  await window.getByRole('menuitem', { name: /^Auto/ }).click()
  await expect(window.getByRole('button', { name: /^Auto/ })).toBeVisible()

  const send = async (text: string) => {
    await window.locator('[contenteditable="true"]').first().click()
    await window.keyboard.type(text)
    await window.getByRole('button', { name: 'Send message' }).click()
  }

  // A simple greeting runs on the fast model.
  await send(SIMPLE)
  await expect(transcriptMessage(window, REPLY)).toHaveCount(1, { timeout: 90_000 })
  await expect(window.getByRole('note', { name: `Auto picked ${FAST} for this request` })).toBeVisible()
  await expect(window.getByText(`Auto: ${FAST}`)).toBeVisible()
  const simpleRequests = agentTurnRequests(llm.requests, SIMPLE)
  expect(simpleRequests.length).toBeGreaterThan(0)
  expect(simpleRequests.map(r => r.body?.model)).toEqual(simpleRequests.map(() => FAST))

  // An agentic coding request in the same session runs on the strongest model.
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 30_000 })
  await send(CODING)
  await expect(transcriptMessage(window, REPLY)).toHaveCount(2, { timeout: 90_000 })
  await expect(window.getByRole('note', { name: `Auto picked ${STRONG} for this request` })).toBeVisible()
  const codingRequests = agentTurnRequests(llm.requests, CODING)
  expect(codingRequests.length).toBeGreaterThan(0)
  expect(codingRequests.map(r => r.body?.model)).toEqual(codingRequests.map(() => STRONG))

  // The picks are kept with the conversation, and the session stays on Auto.
  await expect(window.getByRole('note', { name: `Auto picked ${FAST} for this request` })).toBeVisible()
  await expect(window.getByRole('button', { name: /^Auto/ })).toBeVisible()
  expect(pageErrors).toEqual([])
})
