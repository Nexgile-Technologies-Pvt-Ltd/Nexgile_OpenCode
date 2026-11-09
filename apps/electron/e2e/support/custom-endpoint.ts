/**
 * Shared steps for tests that chat with a local model server: set the app up
 * against an OpenAI-compatible endpoint through the normal onboarding screens,
 * and send a message in the open chat.
 */
import { expect, type Locator, type Page } from '@playwright/test'

/** Onboarding: "I use other provider" -> Custom endpoint, OpenAI protocol. Ends in a new, empty chat. */
export async function setUpCustomEndpoint(window: Page, baseUrl: string, model = 'fake-model', apiKey = 'sk-e2e-test-key'): Promise<void> {
  await window.getByText('I use other provider').click()
  await window.getByRole('button', { name: 'Anthropic' }).click()
  await window.getByRole('menuitem', { name: 'Custom', exact: true }).click()
  await window.locator('#api-key').fill(apiKey)
  await window.locator('#base-url').fill(baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill(model)
  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByText("You're all set!")).toBeVisible()
  await window.getByRole('button', { name: 'Get Started' }).click()
  await expect(window.getByRole('button', { name: /^Permission Mode:/ })).toBeVisible()
}

/** Type a message into the open chat and send it. */
export async function sendMessage(window: Page, text: string): Promise<void> {
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(text)
  await window.getByRole('button', { name: 'Send message' }).click()
}

/** Start a new chat (Ctrl/Cmd+N) and wait for its composer. */
export async function newChat(window: Page): Promise<void> {
  await window.getByRole('button', { name: /^New\b/ }).first().click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
}

/** The visible match of a locator (the composer keeps hidden copies of decision cards while animating). */
export function visible(locator: Locator): Locator {
  return locator.filter({ visible: true }).first()
}
