/**
 * `/btw` side questions (MSH-19).
 *
 * - `/btw <question>` opens the side pane and streams an answer from the chat's content; the
 *   transcript, its token count and its session file are unchanged.
 * - It works while the main session runs a tool call, without interrupting or queueing it.
 * - `/btw` alone reopens the pane with earlier exchanges after a restart; Clear side history
 *   empties it.
 * - The side call has no tools. Stop shows "Side answer stopped."; a timeout shows an error.
 * - Its cost shows in the chat's usage as "/btw side questions".
 * - A command file or steering file named `btw` does not replace the command.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, messageText, startFakeLlmServer, systemPromptText, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, transcriptMessage } from './support/setup'

const REPLY = 'Sure, on it.'
const SIDE_MARKER = 'You answer side questions independently of the main coding conversation.'

let llm: FakeLlmServer
let respond: ((body: any) => FakeTurn | undefined) | undefined

test.beforeEach(async () => {
  respond = undefined
  llm = await startFakeLlmServer({ reply: REPLY, respond: body => respond?.(body) })
})

test.afterEach(async () => {
  await llm.close()
})

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

async function clearComposer(window: Page): Promise<void> {
  await composer(window).click()
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await expect(composer(window)).toHaveText('')
}

/** Type a command and press Enter (Enter also works while a turn is running). */
async function typeAndEnter(window: Page, text: string): Promise<void> {
  await clearComposer(window)
  await window.keyboard.type(text)
  await window.keyboard.press('Escape')
  await composer(window).press('Enter')
}

/** The session file that holds `text` (the chat's JSONL). */
function sessionFileWith(root: string, text: string): string {
  const files = (readdirSync(root, { recursive: true }) as string[]).map(String).filter(f => f.endsWith('.jsonl'))
  const match = files.map(f => join(root, f)).find(f => readFileSync(f, 'utf-8').includes(text))
  if (!match) throw new Error(`No session file contains ${text}`)
  return match
}

const sideRequests = () => llm.requests.filter(r => r.body?.stream === true && systemPromptText(r.body).includes(SIDE_MARKER))
const agentTurns = () => llm.requests.filter(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0)

test('/btw: streams a side answer, leaves the chat alone, keeps history, stops, times out and is counted in usage', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'shop')
  // Files named btw must not replace the command
  write(join(project, '.nexgile', 'steering', 'btw.md'), '---\ninclusion: manual\ndescription: Not the btw command\n---\nSTEERING-BTW-RULES\n')
  write(join(project, '.nexgile', 'commands', 'btw.md'), '---\ndescription: Not the btw command\n---\nCOMMAND-FILE-BTW\n')

  respond = (body) => {
    const system = systemPromptText(body)
    if (system.includes(SIDE_MARKER)) {
      const question = lastUserText(body).split('Current side question: ').pop() ?? ''
      if (question.includes('SLOW')) return { content: 'PARTIAL-SIDE-ANSWER streaming slowly', delayMs: 30_000 }
      if (question.includes('HANG')) return { delayMs: 30_000 }
      return { content: `SIDE-ANSWER-91c: you changed auth/session.ts (${question.trim()})` }
    }
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    if (lastMessageRole(body) === 'tool') return { content: 'MAIN-TURN-DONE after the tool.' }
    if (lastUserText(body).includes('TOOL_TURN')) return { toolCalls: [{ name: 'bash', arguments: { command: 'sleep 8; echo SLEPT' } }] }
    if (lastUserText(body).includes('FIRST_TURN')) return { content: 'I moved login into auth/session.ts.' }
    return undefined
  }

  const first = await launch({ env: { NEXGILE_BTW_TIMEOUT_MS: '4000' } })
  let window = first.window
  await completeOnboardingWithFakeLlm(window, llm)
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()

  // The menu offers the built-in /btw once (the files named btw are left out)
  await clearComposer(window)
  await window.keyboard.type('/btw')
  const menu = window.getByRole('listbox', { name: 'Slash commands' })
  await expect(menu.locator('[data-slash-command="editor:btw"]')).toBeVisible()
  await expect(menu.locator('[role="option"]:not([aria-disabled="true"])').filter({ hasText: /btw/ })).toHaveCount(1)
  // The command file is only listed as not used (MSH-10)
  await expect(menu.locator('[data-slash-command^="file:btw@"]')).toHaveAttribute('aria-disabled', 'true')
  await window.keyboard.press('Escape')

  await typeAndEnter(window, 'refactor auth please FIRST_TURN')
  await expect(transcriptMessage(window, 'I moved login into auth/session.ts.')).toBeVisible({ timeout: 90_000 })
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 30_000 })
  await window.waitForTimeout(1_000)

  // The chat as it is before the side question
  const sessionFile = sessionFileWith(workspacesDir, 'FIRST_TURN')
  const fileBefore = readFileSync(sessionFile, 'utf-8')
  const turnsBefore = agentTurns().length

  // `/btw what did we change in auth?` opens the pane and streams an answer from the chat
  await typeAndEnter(window, '/btw what did we change in auth?')
  const pane = window.getByRole('region', { name: 'Side question' })
  await expect(pane).toBeVisible()
  await expect(pane.getByTestId('btw-answer')).toContainText('SIDE-ANSWER-91c')
  const side = sideRequests()[0]!
  // No tool definitions on the side call, and it saw the chat's content
  expect(side.body.tools).toBeUndefined()
  expect(JSON.stringify(side.body)).toContain('I moved login into auth/session.ts.')
  expect(JSON.stringify(side.body)).not.toContain('STEERING-BTW-RULES')
  expect(JSON.stringify(side.body)).not.toContain('COMMAND-FILE-BTW')
  // Nothing reached the agent, the session file and the transcript are unchanged
  expect(agentTurns().length).toBe(turnsBefore)
  await window.waitForTimeout(1_000)
  expect(readFileSync(sessionFile, 'utf-8')).toBe(fileBefore)
  await window.screenshot({ path: test.info().outputPath('btw-answer.png') })

  // While the main session runs a tool call, a side question is answered and the run goes on
  await typeAndEnter(window, 'run the slow check TOOL_TURN')
  await expect.poll(() => agentTurns().some(r => lastUserText(r.body).includes('TOOL_TURN'))).toBe(true)
  await expect(window.getByRole('button', { name: /Stop/ }).first()).toBeVisible()
  await window.waitForTimeout(1_500)
  await pane.getByRole('textbox', { name: 'Ask a side question' }).fill('is the check running?')
  await pane.getByRole('button', { name: 'Send side question (Enter)' }).click()
  await expect(pane.getByTestId('btw-answer').filter({ hasText: 'is the check running?' })).toBeVisible({ timeout: 10_000 })
  // …while the main turn is still running its tool
  expect(llm.requests.some(r => lastMessageRole(r.body) === 'tool')).toBe(false)
  // The main run was not interrupted: its tool finished and the agent replied
  await expect(transcriptMessage(window, 'MAIN-TURN-DONE after the tool.')).toBeVisible({ timeout: 60_000 })
  const toolResult = agentTurns().map(r => (r.body.messages as any[]).filter(m => m?.role === 'tool').map(messageText).join('\n')).join('\n')
  expect(toolResult).toContain('SLEPT')
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 30_000 })

  // Stop ends a streaming answer with "Side answer stopped."
  await pane.getByRole('textbox', { name: 'Ask a side question' }).fill('a SLOW one')
  await pane.getByRole('textbox', { name: 'Ask a side question' }).press('Enter')
  const slow = pane.locator('[data-btw-exchange]').last()
  await expect(slow.getByTestId('btw-answer')).toContainText('PARTIAL-SIDE-ANSWER')
  await slow.getByRole('button', { name: 'Stop side answer' }).click()
  await expect(slow.getByText('Side answer stopped.')).toBeVisible()
  await expect(slow).toHaveAttribute('data-btw-exchange', 'stopped')

  // A call past the (shortened) timeout shows an error instead of hanging
  await pane.getByRole('textbox', { name: 'Ask a side question' }).fill('HANG forever')
  await pane.getByRole('textbox', { name: 'Ask a side question' }).press('Enter')
  const hang = pane.locator('[data-btw-exchange]').last()
  await expect(hang.getByRole('alert')).toHaveText('The side question timed out after 4 s.', { timeout: 15_000 })
  await window.screenshot({ path: test.info().outputPath('btw-stop-timeout.png') })

  // The pane can be resized from its edge
  const width = Number(await pane.getAttribute('data-btw-width'))
  const handle = pane.getByRole('separator', { name: 'Resize side question' })
  await handle.focus()
  await window.keyboard.press('ArrowLeft')
  await expect(pane).toHaveAttribute('data-btw-width', String(width + 16))

  // The cost is in the chat's usage as "/btw side questions"
  await pane.getByRole('button', { name: 'Close side question (Escape)' }).click()
  await window.getByRole('button', { name: 'Session info' }).first().click()
  const usage = window.getByRole('table', { name: 'Usage' })
  await expect(usage.locator('[data-usage-row="btw"]')).toContainText('/btw side questions')
  // The fake model reports 10 prompt and 5 completion tokens per call; two side calls finished
  await expect(usage.locator('[data-usage-row="btw"]')).toContainText('20 in · 10 out')
  await window.screenshot({ path: test.info().outputPath('btw-usage.png') })
  await window.keyboard.press('Escape')

  // After a restart, `/btw` alone reopens the pane with the earlier exchanges
  await first.app.close()
  const second = await launch({ env: { NEXGILE_BTW_TIMEOUT_MS: '4000' } })
  window = second.window
  await window.locator('[data-session-id] > button').first().click()
  await expect(transcriptMessage(window, 'I moved login into auth/session.ts.')).toBeVisible({ timeout: 30_000 })
  await typeAndEnter(window, '/btw')
  const reopened = window.getByRole('region', { name: 'Side question' })
  await expect(reopened.locator('[data-btw-exchange]')).toHaveCount(4)
  await expect(reopened.getByText('what did we change in auth?', { exact: true })).toBeVisible()
  await expect(reopened.locator('[data-btw-exchange="stopped"]').getByText('Side answer stopped.')).toBeVisible()

  // Clear side history empties it, also after a reopen
  await reopened.getByRole('button', { name: 'Clear side history' }).click()
  await expect(reopened.getByText('Ask a quick question below without interrupting the conversation.')).toBeVisible()
  await reopened.getByRole('button', { name: 'Close side question (Escape)' }).click()
  await typeAndEnter(window, '/btw')
  await expect(window.getByRole('region', { name: 'Side question' }).getByText('Ask a quick question below without interrupting the conversation.')).toBeVisible()

  expect(second.pageErrors).toEqual([])
})
