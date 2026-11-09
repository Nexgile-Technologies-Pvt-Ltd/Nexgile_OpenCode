import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'

const API_KEY = 'sk-e2e-test-key'
const MODEL = 'fake-model'
const REPLY = 'Hello from the fake model.'
const PROMPT = 'Say hello please'

/** A message in the open chat transcript (not the session title or list row with the same text). */
const transcriptMessage = (window: import('@playwright/test').Page, text: string) =>
  window.getByRole('paragraph').filter({ hasText: text }).first()

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY, model: MODEL })
})

test.afterEach(async () => {
  await llm.close()
})

test('sets up a custom OpenAI-compatible endpoint, chats with it, and keeps the chat after a restart', async ({ launch }) => {
  const first = await launch()
  const { window } = first

  // Onboarding: "I use other provider" -> Custom endpoint, OpenAI protocol.
  await window.getByText('I use other provider').click()
  await expect(window.getByText('API Configuration')).toBeVisible()
  await window.getByRole('button', { name: 'Anthropic' }).click()
  await window.getByRole('menuitem', { name: 'Custom', exact: true }).click()
  await window.locator('#api-key').fill(API_KEY)
  await window.locator('#base-url').fill(llm.baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill(MODEL)
  await window.getByRole('button', { name: 'Continue' }).click()

  // The app tests the connection against the endpoint before finishing setup.
  await expect(window.getByText("You're all set!")).toBeVisible()
  const connectionTest = llm.requests.find(r => r.method === 'POST' && r.url.endsWith('/chat/completions'))
  expect(connectionTest?.headers.authorization).toBe(`Bearer ${API_KEY}`)
  expect(connectionTest?.body?.model).toBe(MODEL)
  await window.getByRole('button', { name: 'Get Started' }).click()

  // New session, send a message, see the streamed reply.
  await window.getByRole('button', { name: /New Session/ }).first().click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await expect(window.getByRole('button', { name: MODEL })).toBeVisible()
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(PROMPT)
  await window.getByRole('button', { name: 'Send message' }).click()

  await expect(transcriptMessage(window, PROMPT)).toHaveText(PROMPT)
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })

  // The prompt reached the model through the agent, streamed, with the configured key and model.
  const chatRequest = llm.requests.find(r => r.body?.stream === true && lastUserText(r.body).includes(PROMPT))
  expect(chatRequest).toBeDefined()
  expect(chatRequest?.headers.authorization).toBe(`Bearer ${API_KEY}`)
  expect(chatRequest?.body?.model).toBe(MODEL)
  expect(first.pageErrors).toEqual([])
  await first.app.close()

  // After a restart the session is still listed and its messages load from disk.
  const second = await launch()
  await expect(second.window.getByText('No sessions yet')).toBeHidden()
  await second.window.getByRole('button', { name: /^All Sessions/ }).click()
  await second.window.locator('[id^="item-"]').first().click()
  await expect(transcriptMessage(second.window, PROMPT)).toHaveText(PROMPT)
  await expect(transcriptMessage(second.window, REPLY)).toHaveText(REPLY)
  expect(second.pageErrors).toEqual([])
})
