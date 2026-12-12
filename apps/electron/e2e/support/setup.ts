/**
 * Shared steps for end-to-end tests: finish onboarding against the fake model
 * server, open a new chat and send a prompt.
 */
import { expect, type Locator, type Page } from '@playwright/test'
import type { FakeLlmServer } from './fake-llm-server'

export const E2E_API_KEY = 'sk-e2e-test-key'
export const E2E_MODEL = 'fake-model'

/** The first-run / Add Connection form's title. */
export const PROVIDER_FORM_TITLE = 'Choose your provider'

/**
 * "Choose your provider" (first run, and Settings → AI → Add Connection): pick one entry of its
 * API Provider list, by its label ('Custom', 'Anthropic', 'LM Studio', 'Claude Pro / Max', 'Local model', …).
 * An API-key provider shows its key form right there, submitted with Finish (`provider-finish`).
 */
export async function chooseApiProvider(window: Page, label: string): Promise<void> {
  await window.getByTestId('api-provider').click()
  await window.getByRole('menuitem', { name: label, exact: true }).click()
}

/**
 * Onboarding: "Choose your provider" -> API Provider "Custom", OpenAI protocol, pointed at `llm`.
 * Ends on the app's new-chat view (the composer is ready).
 */
export async function completeOnboardingWithFakeLlm(window: Page, llm: FakeLlmServer, model = E2E_MODEL): Promise<void> {
  await expect(window.getByRole('heading', { name: PROVIDER_FORM_TITLE })).toBeVisible()
  await chooseApiProvider(window, 'Custom')
  await window.locator('#api-key').fill(E2E_API_KEY)
  await window.locator('#base-url').fill(llm.baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill(model)
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText("You're all set!")).toBeVisible()
  await window.getByRole('button', { name: 'Get Started' }).click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
}

/**
 * Opens the app with no connection, for tests about the app itself (what "Setup later" did).
 *
 * The app has no "Setup later" any more: it needs a connection to work. Only end-to-end runs
 * (NEXGILE_E2E=1, which support/app.ts sets) still count a deferred setup (`isSetupDeferred` in
 * packages/shared/src/config/storage/app-state.ts). So this defers it through the renderer API the
 * old link used and reloads the window: on mount the app asks the main process for its setup needs
 * again (App.tsx `initialize` → `getSetupNeeds`), which now count as configured, and it opens the
 * window's workspace ("My Workspace" on a fresh profile). The choice is saved in config.json, so later
 * launches on the same profile skip onboarding too.
 */
export async function enterWithoutConnection(window: Page): Promise<void> {
  await expect(window.getByRole('heading', { name: PROVIDER_FORM_TITLE })).toBeVisible()
  // Saved only once config.json exists (setSetupDeferred): retry until the main process counts it.
  await expect.poll(() => window.evaluate(async () => {
    const api = (globalThis as unknown as {
      electronAPI: { deferSetup(): Promise<unknown>; getSetupNeeds(): Promise<{ isFullyConfigured: boolean }> }
    }).electronAPI
    await api.deferSetup()
    return (await api.getSetupNeeds()).isFullyConfigured
  })).toBe(true)
  await window.reload()
  await expect(window.getByRole('heading', { name: PROVIDER_FORM_TITLE })).toBeHidden()
  // includeHidden: a modal the app opens at start (e.g. the crash report question) hides the rest from
  // the accessibility tree, though the workspace button is on screen.
  await expect(window.getByRole('button', { name: 'Select Workspace', includeHidden: true })).toBeVisible()
  // The reloaded window puts back its place once the sessions have loaded, and a page opened before then is
  // replaced by it: on GitHub's macOS runner ART-45 and ART-60 opened an artifact page and found the new chat
  // there instead (Tests run 48861475829). The restore leaves its mark in `history.state` (as waitForRestoredPlace).
  await expect.poll(() => window.evaluate(() => typeof (history.state as { seq?: unknown } | null)?.seq === 'number'), { timeout: 60_000 }).toBe(true)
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

/** Open one entry of the sidebar's "Toolkit" menu (Sources, Skills, Automations, …). */
export async function openCustomizeEntry(window: Page, entry: string | RegExp): Promise<void> {
  await window.getByRole('button', { name: 'Toolkit' }).click()
  await window.getByRole('menuitem', { name: entry }).click()
}

/**
 * Presses Escape to close `layer` (a dialog or palette). One Escape sometimes left a dialog open for good: on GitHub's
 * macOS runner (project-chat-commands' Project settings and nam04's command palette in run 48704482588; both closed
 * with one Escape in the run before it on the same runner image), and on Ubuntu too (project-chat-commands' Rename
 * workstream dialog, its text field focused, in run 48861475829). So a second Escape follows on every system. What
 * was open and focused just before the first one is written to the output then, to find what took it.
 */
export async function closeWithEscape(window: Page, layer: Locator): Promise<void> {
  const before = await window.evaluate(() => ({
    focused: `${document.activeElement?.tagName.toLowerCase()} ${document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.getAttribute('role') ?? ''}`,
    open: [...document.querySelectorAll('[data-state="open"], [role="tooltip"], [data-radix-popper-content-wrapper]')]
      .map(e => `${e.tagName.toLowerCase()} ${e.getAttribute('role') ?? ''} ${e.getAttribute('data-testid') ?? e.getAttribute('data-slot') ?? ''}`.trim()),
  }))
  await window.keyboard.press('Escape')
  const closed = await expect(layer).toHaveCount(0, { timeout: 5_000 }).then(() => true, () => false)
  if (closed) return
  console.log(`[closeWithEscape] one Escape left it open; before it: ${JSON.stringify(before)}`)
  await window.keyboard.press('Escape')
  await expect(layer).toHaveCount(0)
}
