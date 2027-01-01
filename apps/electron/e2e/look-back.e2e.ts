/**
 * The look back at a chat in the desktop app (WIS-6, docs/cloud/look-back.md): there it needs no switch and no organisation. Where the time of a plain chat
 * went, the command that failed again and again, what the person corrected, and a proposal that is taken over with one press and taken back with Undo.
 * The cloud's side, with its roles, its limits and its audit log, is in apps/web/e2e/look-back.e2e.ts.
 */
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { expectAccessible } from './support/axe'
import { lastUserText, startFakeLlmServer, toolResultTexts, type FakeLlmServer } from './support/fake-llm-server'
import { startNewSession } from './support/chat'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'

/** It only reads, so no mode asks before it. */
const FAILS = 'ls nowhere-to-be-found'
const CORRECTION = 'No, that is not what I meant: always run the tests with pnpm.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const bash = body?.tools?.map((tool: { function?: { name?: string } }) => tool.function?.name).find((name?: string) => /^bash$/i.test(name ?? ''))
      if (!bash) return undefined
      if (lastUserText(body).includes('now?')) return { content: 'With pnpm, as you said.' }
      if (lastUserText(body).includes(CORRECTION)) return { content: 'With pnpm from now on.' }
      return toolResultTexts(body).length < 3 ? { toolCalls: [{ name: bash, arguments: { command: FAILS } }] } : { content: 'The folder is not there.' }
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

/** With E2E_SCREENSHOT_DIR set: the window in the light theme and in the dark one, back to light after. */
async function screenshot(app: ElectronApplication, window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (!dir) return
  for (const theme of ['light', 'dark'] as const) {
    await app.evaluate(({ nativeTheme }, theme) => { nativeTheme.themeSource = theme }, theme)
    await window.waitForTimeout(300)
    await window.screenshot({ path: join(dir, `${name}-${theme}.png`) })
  }
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })
}

async function openLookBack(window: Page): Promise<void> {
  await window.getByRole('button', { name: /^Actions for / }).last().click()
  await window.getByTestId('session-menu-look-back').click()
}

/** Starts a chat with this message and says what the model was given for it. */
async function heardInANewChat(window: Page, message: string): Promise<string> {
  await startNewSession(window)
  await sendPrompt(window, message)
  await expect(transcriptMessage(window, 'With pnpm, as you said.')).toBeVisible({ timeout: 60_000 })
  return JSON.stringify(llm.requests.filter(({ body }) => lastUserText(body).includes(message) && body?.tools?.length > 0).at(-1)!.body.messages)
}

test('a chat is looked back at: where the time went, the detour, the correction, and a line that is taken over and taken back', async ({ launch }) => {
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await sendPrompt(window, 'List the folder, please')
  await expect(transcriptMessage(window, 'The folder is not there.')).toBeVisible({ timeout: 90_000 })
  await sendPrompt(window, CORRECTION)
  await expect(transcriptMessage(window, 'With pnpm from now on.')).toBeVisible({ timeout: 90_000 })

  await openLookBack(window)
  const panel = window.getByTestId('look-back')
  await expect(panel).toBeVisible()
  await expect(panel.getByTestId('look-back-legend')).toContainText('the same failed command')
  await expect(panel.getByTestId('look-back-detour')).toContainText('Tried ls nowhere-to-be-found 3 times without success.')
  await expect(panel.getByTestId('look-back-corrections')).toContainText('always run the tests with pnpm')
  await expectAccessible(window)
  await screenshot(app, window, 'look-back')

  const proposals = panel.getByTestId('look-back-proposals')
  await proposals.getByRole('button', { name: /^Take it over/ }).first().click()
  const taken = panel.getByRole('button', { name: /^Undo/ })
  await expect(taken).toBeVisible()
  // The next chat in that folder hears the line with its first message
  expect(await heardInANewChat(window, 'And now?')).toContain(CORRECTION)
  await window.getByRole('button', { name: 'Back', exact: true }).first().click()
  await openLookBack(window)
  await taken.click()
  // The line is gone, and nobody is asked about it again
  await expect(taken).toHaveCount(0)
  await expect(panel.getByRole('button', { name: /^Take it over/ })).toHaveCount(0)
  expect(await heardInANewChat(window, 'And what now?')).not.toContain(CORRECTION)
  expect(pageErrors).toEqual([])
})
