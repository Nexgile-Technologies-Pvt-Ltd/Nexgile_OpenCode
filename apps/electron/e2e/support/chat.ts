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

/** The focused panel's place, as the window's address keeps it (`allSessions/session/<id>` for a chat). */
const currentRoute = (window: Page): Promise<string> =>
  window.evaluate(() => new URLSearchParams(location.search).get('route') ?? '')

/**
 * Starts a new session and waits until the window shows it. The new chat is made in the background (half a
 * second on GitHub's Windows runner) while the chat on screen keeps its composer: a prompt typed at once went
 * to the old chat, and the window then moved to the new, empty one (editor.e2e.ts, Tests run 48861475829).
 */
export async function startNewSession(window: Page): Promise<void> {
  const before = await currentRoute(window)
  // The sidebar's "New" row (the app also opens on a new session after onboarding).
  await window.locator('[data-tutorial="new-chat-button"]').first().click()
  await expect.poll(async () => {
    const route = await currentRoute(window)
    return route !== before && /(^|\/)session\/[^/]+$/.test(route)
  }, { timeout: 30_000 }).toBe(true)
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
}

/** Types a prompt into the composer and sends it. */
export async function sendPrompt(window: Page, prompt: string): Promise<void> {
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(prompt)
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(transcriptMessage(window, prompt)).toBeVisible()
}

/**
 * Closes the Session details panel, as a person would before clicking what it covers. Open by default
 * (6aa5a55) and one choice for every chat, it is drawn on top of the transcript's right side while a
 * side pane is open (the artifact panel, the plan preview), over an artifact card's buttons or Accept
 * Plan; a new plan opens it again. (browser-sessions, composer-media and specialist-modes close it so.)
 */
export async function closeSessionDetails(window: Page): Promise<void> {
  const details = window.locator('[data-session-details]')
  if (await details.isVisible()) await details.getByRole('button', { name: 'Close session details', exact: true }).click()
  await expect(details).toBeHidden()
}
