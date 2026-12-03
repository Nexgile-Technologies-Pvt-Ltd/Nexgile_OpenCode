import type { Locator } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { agentTurnRequests, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'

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

test('a long model list uses the same single-line rows in the active connection and another API key', async ({ launch }) => {
  const { window } = await launch()
  await setUpFakeModel(window, llm, STRONG)
  const slug = await window.evaluate(async () => {
    const api = globalThis.window.electronAPI
    const [connection] = await api.listLlmConnections()
    if (!connection) throw new Error('Missing test connection')
    const models = Array.from({ length: 50 }, (_, index) => ({
      id: `model-${index}`, name: `Model ${index}`, shortName: `Model ${index}`,
      description: 'Provided by the test API connection', provider: 'pi' as const, contextWindow: 128_000,
    }))
    await api.saveLlmConnection({ ...connection, models, defaultModel: models[0]!.id })
    await api.setModelChoice({ llmConnection: connection.slug, model: models[0]!.id, thinkingLevel: 'medium' })
    return connection.slug
  })
  await window.reload()
  await startNewSession(window)
  const chip = window.getByRole('button', { name: /^Model 0\b/i })
  const first = window.getByRole('menuitem', { name: /^Model 0\b/ })
  const last = window.getByRole('menuitem', { name: /^Model 49\b/ })
  // The menu slides in as it opens: positions are read once that has ended
  const opened = (item: Locator) => item.locator('xpath=ancestor::*[@role="menu"][1]')
    .evaluate(menu => Promise.all(menu.getAnimations().map(animation => animation.finished.catch(() => undefined))))
  const checkList = async () => {
    await expect(first).toBeVisible()
    await opened(first)
    await expect(first).toHaveText('Model 0')
    await expect(window.getByText('Provided by the test API connection')).toHaveCount(0)
    const second = window.getByRole('menuitem', { name: /^Model 1\b/ })
    const firstBox = (await first.boundingBox())!
    const secondBox = (await second.boundingBox())!
    expect(secondBox.y).toBeGreaterThanOrEqual(firstBox.y + firstBox.height - 1)
    const auto = window.getByRole('menuitem', { name: /^Auto Picks a model/ })
    const autoBox = (await auto.boundingBox())!
    await last.scrollIntoViewIfNeeded()
    await expect(last).toBeInViewport()
    await expect(first).not.toBeInViewport()
    await expect(auto).toBeInViewport()
    expect((await auto.boundingBox())!.y).toBeCloseTo(autoBox.y, 0)
    return first.evaluate(row => {
      if (!(row instanceof HTMLElement)) throw new Error('Expected an HTML menu item')
      return row.offsetHeight
    })
  }
  await chip.click()
  await first.locator('xpath=ancestor::*[@role="menu"][1]').screenshot({ path: test.info().outputPath('model-list.png') })
  const rowHeight = await checkList()
  await window.keyboard.press('Escape')

  await window.evaluate(async (slug) => {
    const copy = await globalThis.window.electronAPI.duplicateLlmConnection(slug, 'Second API key')
    if (!copy.success) throw new Error(copy.error)
  }, slug)
  await window.reload()
  await startNewSession(window)
  await chip.click()
  await window.getByRole('menuitem', { name: /Second API key/ }).hover()
  expect(await checkList()).toBe(rowHeight)
  await last.click()
  const selectedChip = window.getByRole('button', { name: /^Model 49\b/i })
  await expect(selectedChip).toBeVisible()
  await sendPrompt(window, 'Check the active connection')
  await expect(transcriptMessage(window, REPLY)).toBeVisible()
  await selectedChip.click()
  const heading = window.getByText('Using Second API key', { exact: true })
  await expect(heading).toBeVisible()
  await opened(heading)
  const headingBox = (await heading.boundingBox())!
  await checkList()
  expect((await heading.boundingBox())!.y).toBeCloseTo(headingBox.y, 0)
})

test('KR-127: Auto routes a simple question to the fast model and coding work to the strongest, and shows each pick', async ({ launch }) => {
  const { window, pageErrors } = await launch()

  // Onboarding: a custom OpenAI-compatible endpoint with two models (the first is the default).
  await window.getByTestId('api-provider').click()
  await window.getByRole('menuitem', { name: 'Custom', exact: true }).click()
  await window.locator('#api-key').fill(API_KEY)
  await window.locator('#base-url').fill(llm.baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill(`${STRONG}, ${FAST}`)
  await window.getByTestId('provider-finish').click()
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
