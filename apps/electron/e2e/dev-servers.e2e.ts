/**
 * Agent dev servers in named terminals (#30, Kiro KR-45): the agent's `dev_server` tool runs a
 * long-running command in a terminal named "Nexgile: <command>" in the session's terminal panel,
 * reuses it when the command already runs, and both the agent and the user can list the dev
 * servers, check their output and stop them.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { startFakeLlmServer, toolCallsOnPrompt, toolResultTexts, type FakeLlmServer } from './support/fake-llm-server'

const REPLY = 'Hello from the fake model.'
const TOOL = 'mcp__session__dev_server'
/** A "dev server": prints a marker that differs from its own text, then keeps running */
const COMMAND = `node -e "console.log('devsrv-'+6*7);setInterval(()=>0,1e3)"`
const MARKER = 'devsrv-42'
const NAME = `Nexgile: ${COMMAND}`

const call = (args: Record<string, unknown>) => [{ name: TOOL, arguments: args }]

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: REPLY,
    respond: toolCallsOnPrompt({
      'Start the dev server again': call({ action: 'start', command: COMMAND }),
      'Start the dev server': call({ action: 'start', command: COMMAND }),
      'List the dev servers': call({ action: 'list' }),
      'Show the dev server output': call({ action: 'output', command: COMMAND }),
      'Stop the dev server': call({ action: 'stop', command: COMMAND }),
    }),
  })
})

test.afterEach(async () => {
  await llm.close()
})

/** The tool result the model got for the latest turn */
const lastToolResult = () => {
  const withResults = llm.requests.filter(r => toolResultTexts(r.body).length > 0)
  return toolResultTexts(withResults[withResults.length - 1]?.body).at(-1) ?? ''
}

async function ask(window: Page, prompt: string, expected: string | RegExp): Promise<string> {
  const before = llm.requests.length
  await sendPrompt(window, prompt)
  await expect.poll(() => llm.requests.slice(before).some(r => toolResultTexts(r.body).length > 0), { timeout: 90_000 }).toBe(true)
  await expect.poll(lastToolResult, { timeout: 30_000 }).toMatch(expected)
  return lastToolResult()
}

test('KR-45: the agent runs a dev server in a named terminal, reuses it, and both sides can list, read and stop it', async ({ launch, profile }) => {
  mkdirSync(profile.home, { recursive: true })
  writeFileSync(join(profile.home, '.zshrc'), '')

  const running = await launch()
  const { window } = running
  await setUpFakeModel(window, llm)
  await sendPrompt(window, 'Say hello please')
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 90_000 })

  // Execute mode, so the agent may run commands
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()

  // The agent offers the tool
  expect(llm.requests.some(r => Array.isArray(r.body?.tools) && r.body.tools.some((t: any) => (t?.function?.name ?? t?.name) === TOOL))).toBe(true)

  // Start: the terminal panel opens on a tab named "Nexgile: <command>" showing the server's output
  const started = await ask(window, 'Start the dev server', /Started "Nexgile: node -e/)
  expect(started).toContain(MARKER)
  expect(started).toContain('terminal panel')
  const tab = window.getByRole('tab', { name: NAME })
  await expect(tab).toBeVisible({ timeout: 30_000 })
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(tab).toHaveAttribute('data-running', 'true')
  await expect(window.getByRole('tab', { name: 'Terminal', exact: true })).toBeVisible()
  const panel = window.locator('[data-terminal]')
  await expect(panel).toHaveAttribute('data-terminal-kind', 'task')
  await expect(panel).toHaveAttribute('data-terminal-state', 'running', { timeout: 30_000 })
  await expect(panel.locator('.xterm-rows')).toContainText(MARKER, { timeout: 30_000 })
  await expect(panel.getByText(NAME, { exact: true })).toBeVisible()
  const terminalId = await panel.getAttribute('data-terminal-id')
  expect(terminalId).toMatch(/:task:\d+$/)

  // Starting the same command again reuses the running terminal
  const reused = await ask(window, 'Start the dev server again', /already running/)
  expect(reused).toContain(terminalId!)
  await expect(window.getByRole('tab', { name: /^Nexgile: / })).toHaveCount(1)

  // The agent lists the dev servers and reads the output
  const listed = await ask(window, 'List the dev servers', /Dev servers in this session/)
  expect(listed).toContain(`${terminalId}: "${NAME}" · running`)
  const output = await ask(window, 'Show the dev server output', new RegExp(MARKER))
  expect(output).toContain('· running')

  // Under the now long transcript the panel is still all on screen (the chat gives way to it)
  await expect(panel).toBeInViewport({ ratio: 1 })

  // The user stops it from the panel; the tab and its output stay
  await panel.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(tab).toHaveAttribute('data-running', 'false', { timeout: 15_000 })
  await expect(panel).toHaveAttribute('data-terminal-state', 'exited')
  await expect(panel.locator('.xterm-rows')).toContainText('press Enter to run it again')
  const afterStop = await ask(window, 'List the dev servers', /Dev servers in this session/)
  expect(afterStop).toContain(`${terminalId}: "${NAME}" · stopped`)

  // "Run again" starts the same command in the same tab; the agent stops it
  await panel.getByRole('button', { name: 'Run again' }).click()
  await expect(tab).toHaveAttribute('data-running', 'true', { timeout: 15_000 })
  await expect(panel).toHaveAttribute('data-terminal-state', 'running')
  await expect(panel.locator('.xterm-rows')).toContainText(MARKER, { timeout: 30_000 })
  const stopped = await ask(window, 'Stop the dev server', /Stopped "Nexgile: node -e/)
  expect(stopped).toContain(terminalId!)
  await expect(tab).toHaveAttribute('data-running', 'false', { timeout: 15_000 })

  // The shell is one tab away, and closing the dev server's terminal removes its tab
  await window.getByRole('tab', { name: 'Terminal', exact: true }).click()
  await expect(panel).toHaveAttribute('data-terminal-kind', 'shell')
  await expect(panel).toHaveAttribute('data-terminal-state', 'running', { timeout: 30_000 })
  await tab.click()
  await expect(panel).toHaveAttribute('data-terminal-kind', 'task')
  await panel.getByRole('button', { name: 'Close terminal' }).click()
  await expect(window.getByRole('tab', { name: /^Nexgile: / })).toHaveCount(0)
  await expect(panel).toHaveAttribute('data-terminal-kind', 'shell')

  expect(running.pageErrors).toEqual([])
})
