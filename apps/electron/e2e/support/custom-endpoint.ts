/**
 * Shared steps for tests that chat with a local model server: set the app up
 * against an OpenAI-compatible endpoint through the normal onboarding screens,
 * and send a message in the open chat.
 */
import { expect, type Locator, type Page } from '@playwright/test'
import { chooseApiProvider } from './setup'

/** Onboarding: "Choose your provider" -> API Provider "Custom", OpenAI protocol. Ends in a new, empty chat. */
export async function setUpCustomEndpoint(window: Page, baseUrl: string, model = 'fake-model', apiKey = 'sk-e2e-test-key'): Promise<void> {
  await chooseApiProvider(window, 'Custom')
  await window.locator('#api-key').fill(apiKey)
  await window.locator('#base-url').fill(baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill(model)
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText("You're all set!")).toBeVisible()
  await window.getByRole('button', { name: 'Get Started' }).click()
  await expect(window.getByRole('button', { name: /^Permissions:/ })).toBeVisible()
}

/** Type a message into the open chat and send it. */
export async function sendMessage(window: Page, text: string): Promise<void> {
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(text)
  await window.getByRole('button', { name: 'Send message' }).click()
}

/**
 * Pick the chat's mode by its slug in the composer's mode picker. The mouse at a point and
 * request mocking are only in the modes that test an app (Tester), as in the Coding Agent.
 */
export async function pickMode(window: Page, slug: string): Promise<void> {
  const chip = window.getByRole('button', { name: /^Mode: / })
  if ((await chip.getAttribute('data-mode')) === slug) return
  await chip.click()
  await window.getByRole('listbox', { name: 'Mode' }).locator(`[data-mode-option="${slug}"]`).click()
  await expect(chip).toHaveAttribute('data-mode', slug)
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
