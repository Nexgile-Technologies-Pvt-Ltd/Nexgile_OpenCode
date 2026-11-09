/**
 * Shared steps for end-to-end tests: finish onboarding against the fake model
 * server, open a new chat and send a prompt.
 */
import { expect, type Page } from '@playwright/test'
import type { FakeLlmServer } from './fake-llm-server'

export const E2E_API_KEY = 'sk-e2e-test-key'
export const E2E_MODEL = 'fake-model'

/**
 * Onboarding: "I use other provider" -> Custom endpoint, OpenAI protocol, pointed at `llm`.
 * Ends on the app's new-chat view (the composer is ready).
 */
export async function completeOnboardingWithFakeLlm(window: Page, llm: FakeLlmServer, model = E2E_MODEL): Promise<void> {
  await window.getByText('I use other provider').click()
  await expect(window.getByText('API Configuration')).toBeVisible()
  await window.getByRole('button', { name: 'Anthropic' }).click()
  await window.getByRole('menuitem', { name: 'Custom', exact: true }).click()
  await window.locator('#api-key').fill(E2E_API_KEY)
  await window.locator('#base-url').fill(llm.baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill(model)
  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByText("You're all set!")).toBeVisible()
  await window.getByRole('button', { name: 'Get Started' }).click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
}

/** The composer's editable area. */
export function composer(window: Page) {
  return window.locator('[contenteditable="true"]').first()
}

/** Type `text` into the composer and send it. */
export async function sendPrompt(window: Page, text: string): Promise<void> {
  await composer(window).click()
  await window.keyboard.type(text)
  await window.getByRole('button', { name: 'Send message' }).click()
}

/** A message in the open chat transcript (not the session title or list row with the same text). */
export function transcriptMessage(window: Page, text: string) {
  return window.getByRole('paragraph').filter({ hasText: text }).first()
}

/** Open one entry of the sidebar's "Customize" menu (Sources, Skills, Automations, …). */
export async function openCustomizeEntry(window: Page, entry: string | RegExp): Promise<void> {
  await window.getByRole('button', { name: 'Customize' }).click()
  await window.getByRole('menuitem', { name: entry }).click()
}
