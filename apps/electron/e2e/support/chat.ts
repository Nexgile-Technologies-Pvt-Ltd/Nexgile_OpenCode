/**
 * Shared steps for tests that chat with the fake model: onboarding against a
 * custom OpenAI-compatible endpoint, starting a session and sending a prompt.
 */
import { expect, type Locator, type Page } from '@playwright/test'
import type { FakeLlmServer } from './fake-llm-server'
import { completeOnboardingWithFakeLlm } from './setup'

export { E2E_API_KEY, E2E_MODEL } from './setup'

/** A message in the open chat transcript (not the session title or list row with the same text). */
export const transcriptMessage = (window: Page | Locator, text: string | RegExp) =>
  window.getByRole('paragraph').filter({ hasText: text }).first()

/** Finishes onboarding with the fake model as a custom OpenAI-compatible endpoint. */
export const setUpFakeModel = (window: Page, llm: FakeLlmServer, model?: string): Promise<void> =>
  completeOnboardingWithFakeLlm(window, llm, model)

/** Starts a new session and waits for its composer. */
export async function startNewSession(window: Page): Promise<void> {
  // The sidebar's "New" row (the app also opens on a new session after onboarding).
  await window.locator('[data-tutorial="new-chat-button"]').first().click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
}

/** Types a prompt into the composer and sends it. */
export async function sendPrompt(window: Page, prompt: string): Promise<void> {
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(prompt)
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(transcriptMessage(window, prompt)).toBeVisible()
}
