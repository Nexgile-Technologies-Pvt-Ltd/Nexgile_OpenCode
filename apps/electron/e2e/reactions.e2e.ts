/**
 * Emoji reactions on messages, as a messaging app has them, in a chat and in a workstream's chat.
 *
 * - The agent reacts to the person's message with the one emoji its utility model picks (or none):
 *   the scripted model answers the reaction prompt.
 * - The person reacts to any message from its hover actions (quick reactions, or the picker with
 *   search), sees one chip per emoji with who gave it, and takes theirs back with a click.
 * - The person's reactions reach the agent with their next message as turn context.
 * - Reactions survive a restart; the setting turns the agent's off.
 * - In a workstream, the Coordinator reacts to the person's message, the person reacts to its
 *   reply, and the Coordinator's next wake shows that reaction beside its reply.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { sendPrompt } from './support/chat'

const REACTION_PROMPT = 'Your reaction:'

/** The message the reaction prompt asks about. */
function reactionTarget(body: any): string {
  const text = lastUserText(body)
  const at = text.lastIndexOf("The user's new message:")
  return at < 0 ? '' : text.slice(at)
}

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Here you go.',
    respond: (body) => {
      const text = lastUserText(body)
      if (text.includes(REACTION_PROMPT)) {
        const target = reactionTarget(body)
        if (/thanks|thank you/i.test(target)) return { content: '🎉' }
        if (/fix the checkout/i.test(target)) return { content: '👀' }
        return { content: 'NONE' }
      }
      // The workstream's coordinator: a short reply to the person
      if (offeredToolName(body, /start_thread$/)) return { content: 'On it.' }
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

const reactionRequests = () => llm.requests.filter(r => r.method === 'POST' && lastUserText(r.body).includes(REACTION_PROMPT))

/** The person's bubble with `text`, and the reply after it. */
const personMessage = (window: Page, text: string) =>
  window.locator('.group\\/user-message').filter({ has: window.getByText(text, { exact: true }) }).first()

const chip = (scope: Locator, emoji: string) => scope.locator(`[data-testid="reaction-chip"][data-emoji="${emoji}"]`)

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

async function setTheme(window: Page, mode: 'light' | 'dark'): Promise<void> {
  await window.evaluate(value => {
    const api = (window as unknown as { electronAPI: { setColorTheme?: (v: string) => Promise<void> } }).electronAPI
    document.documentElement.classList.toggle('dark', value === 'dark')
    return api.setColorTheme?.(value)
  }, mode).catch(() => {})
}

test('the agent and the person react to messages with emoji in a chat', async ({ launch }) => {
  test.setTimeout(240_000)
  let running = await launch()
  let { window } = running
  const { pageErrors } = running
  await completeOnboardingWithFakeLlm(window, llm)

  // 1. A thank-you: the agent reacts with the emoji its model picked, under the person's bubble
  await sendPrompt(window, 'Thanks, that fixed it!')
  const thanks = personMessage(window, 'Thanks, that fixed it!')
  await expect(chip(thanks, '🎉')).toBeVisible({ timeout: 20_000 })
  await expect(chip(thanks, '🎉')).toHaveAttribute('data-by-agent', 'true')
  await expect(chip(thanks, '🎉')).toHaveAttribute('aria-pressed', 'false')
  expect(reactionRequests()).toHaveLength(1)
  await expect(window.getByText('Here you go.').first()).toBeVisible()

  // 2. A question the model gives no reaction to (NONE): no chip
  await sendPrompt(window, 'What is two plus two?')
  await expect.poll(() => reactionRequests().length).toBe(2)
  await window.waitForTimeout(500)
  await expect(personMessage(window, 'What is two plus two?').locator('[data-testid="reaction-bar"]')).toHaveCount(0)

  // 3. The person reacts to the agent's reply from its hover actions: search the picker, Enter
  const answer = window.locator('.group\\/answer').last()
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  const picker = window.getByTestId('emoji-picker')
  await expect(picker).toBeVisible()
  await expect(picker.locator('[data-emoji]').first()).toBeVisible()
  await shot(window, 'reactions-picker')
  await window.getByTestId('emoji-search').fill('rocket')
  await expect(picker.locator('[data-emoji="🚀"]')).toBeVisible()
  await window.getByTestId('emoji-search').press('Enter')
  await expect(picker).toBeHidden()
  await expect(chip(answer, '🚀')).toBeVisible()
  await expect(chip(answer, '🚀')).toHaveAttribute('aria-pressed', 'true')

  // A quick reaction from the same button, then a click on the chip takes it back
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  await window.getByTestId('quick-reaction').filter({ hasText: '👍' }).click()
  await expect(chip(answer, '👍')).toBeVisible()
  await chip(answer, '👍').click()
  await expect(chip(answer, '👍')).toHaveCount(0)
  await expect(chip(answer, '🚀')).toBeVisible()

  // Picking an emoji the person already gave leaves it (the picker adds; the chip toggles)
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  await window.getByTestId('emoji-search').fill('rocket')
  await window.getByTestId('emoji-search').press('Enter')
  await expect(chip(answer, '🚀')).toBeVisible()

  // 4. The person adds the agent's emoji on their own message: one chip, count 2, both named
  await chip(thanks, '🎉').click()
  await expect(chip(thanks, '🎉')).toHaveAttribute('aria-pressed', 'true')
  await expect(chip(thanks, '🎉')).toContainText('2')
  await expect(chip(thanks, '🎉')).toHaveAttribute('aria-label', 'You and Agent reacted with 🎉')
  await shot(window, 'reactions-chat-light')

  // 5. The next message carries the person's reactions to the agent, as turn context
  await sendPrompt(window, 'Now update the README')
  await expect.poll(() => llm.requests.some(r => allMessagesText(r.body).includes('Since your last turn the user reacted with emoji'))).toBe(true)
  const withNote = llm.requests.find(r => allMessagesText(r.body).includes('Since your last turn the user reacted with emoji'))!
  const note = allMessagesText(withNote.body)
  expect(note).toContain('🚀 on your message "Here you go."')
  expect(note).toContain('🎉 on their own message "Thanks, that fixed it!"')

  // 6. Reactions survive a restart
  await running.app.close()
  running = await launch()
  window = running.window
  // The app opens on the chat it showed last
  await expect(chip(personMessage(window, 'Thanks, that fixed it!'), '🎉')).toBeVisible({ timeout: 20_000 })
  await expect(window.locator('[data-testid="reaction-chip"][data-emoji="🚀"][aria-pressed="true"]')).toBeVisible()

  // 7. With the setting off, the agent does not react (nor ask its model)
  await window.evaluate(() => (window as unknown as { electronAPI: { setAgentReactions(v: boolean): Promise<void> } }).electronAPI.setAgentReactions(false))
  const asked = reactionRequests().length
  await sendPrompt(window, 'Thank you so much!')
  await expect(window.getByText('Here you go.').last()).toBeVisible()
  await window.waitForTimeout(1500)
  expect(reactionRequests().length).toBe(asked)
  await expect(personMessage(window, 'Thank you so much!').locator('[data-testid="reaction-bar"]')).toHaveCount(0)

  // Dark theme
  await setTheme(window, 'dark')
  await shot(window, 'reactions-chat-dark')

  expect(pageErrors).toEqual([])
  expect([...running.pageErrors]).toEqual([])
})

function repo(home: string, name: string): string {
  const dir = join(home, 'code', name)
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', dir])
  writeFileSync(join(dir, 'README.md'), `# ${name}\n`)
  return dir
}

async function createProjectWithFolder(app: ElectronApplication, window: Page, folder: string, name: string): Promise<void> {
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await app.evaluate(({ dialog: d }, filePaths) => {
    d.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof d.showOpenDialog
  }, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await expect(dialog.getByPlaceholder('Workstream name')).toHaveValue(name)
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name })).toBeVisible()
  await expect(window.getByTestId('project-chat')).toBeVisible()
}

test('the Coordinator and the person react to messages in a workstream chat', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await createProjectWithFolder(app, window, repo(profile.home, 'shop'), 'shop')

  const input = window.getByTestId('project-chat-input')
  const entries = window.getByTestId('project-chat-entries')
  await input.fill('Please fix the checkout total')
  await input.press('Enter')

  // The Coordinator's reaction on the person's message, and its reply
  const mine = entries.locator('[data-chat-kind="user"]').filter({ hasText: 'Please fix the checkout total' })
  await expect(chip(mine, '👀')).toBeVisible({ timeout: 30_000 })
  await expect(chip(mine, '👀')).toHaveAttribute('aria-label', 'Coordinator reacted with 👀')
  const reply = entries.locator('[data-chat-kind="coordinator"]').filter({ hasText: 'On it.' })
  await expect(reply).toBeVisible({ timeout: 30_000 })

  // The person reacts to the reply from its hover actions
  await reply.hover()
  await reply.getByTestId('react-button').first().click()
  await window.getByTestId('emoji-search').fill('party popper')
  await window.getByTestId('emoji-search').press('Enter')
  await expect(chip(reply, '🎉')).toBeVisible()
  await expect(chip(reply, '🎉')).toHaveAttribute('aria-pressed', 'true')
  // …and to their own message, from its hover actions
  await mine.hover()
  // The hover action (the reactions row has its own React button before it)
  await mine.getByTestId('react-button').last().click()
  await window.getByTestId('quick-reaction').filter({ hasText: '🙏' }).click()
  await expect(chip(mine, '🙏')).toBeVisible()
  await shot(window, 'reactions-workstream')

  // The Coordinator's next wake shows the person's reaction beside its reply
  await input.fill('Then the cart page')
  await input.press('Enter')
  await expect.poll(() => llm.requests.some(r => offeredToolName(r.body, /start_thread$/) && lastUserText(r.body).includes('you: On it. [reactions: the person 🎉]'))).toBe(true)

  // Taking it back
  await chip(reply, '🎉').click()
  await expect(chip(reply, '🎉')).toHaveCount(0)

  expect(pageErrors).toEqual([])
})
