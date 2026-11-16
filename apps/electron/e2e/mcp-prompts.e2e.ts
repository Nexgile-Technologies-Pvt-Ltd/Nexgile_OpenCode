/**
 * MCP-08 (#173): MCP prompts in the `/` menu.
 *
 * A stdio MCP server offers two prompts: `standup` (no arguments) and `review(pr, focus?)`.
 * - Both are listed in `/` under "MCP · <server>", after the app's commands and modes (MSH-18 order).
 * - Choosing `review` asks for its arguments; Run sends the prompt, and the model gets the
 *   messages the server returned (one `[role]` block per message).
 * - Sending a typed `/mcp__…__review` without its required argument asks for it and keeps
 *   the draft; Cancel leaves the command in the composer.
 * - Choosing `standup` asks nothing: its command is typed and sent as it is.
 */
import { chmodSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, transcriptMessage } from './support/setup'

let llm: FakeLlmServer
let respond: ((body: any) => FakeTurn | undefined) | undefined

test.beforeEach(async () => {
  respond = undefined
  llm = await startFakeLlmServer({ reply: 'Sure.', respond: body => respond?.(body) })
})

test.afterEach(async () => {
  await llm.close()
})

const shots = process.env.MCP08_SCREENSHOTS

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

/** A stdio MCP server with two prompts; `review` returns a user and an assistant message */
function writePromptServer(dir: string): string {
  const script = join(dir, 'prompts-mcp.mjs')
  write(script, `
import { createInterface } from 'node:readline'
const prompts = [
  { name: 'standup', description: 'Write a standup update' },
  { name: 'review', description: 'Review a pull request', arguments: [{ name: 'pr', description: 'Pull request number', required: true }, { name: 'focus', description: 'What to look at first' }] },
]
const send = msg => process.stdout.write(JSON.stringify(msg) + '\\n')
createInterface({ input: process.stdin }).on('line', line => {
  let msg
  try { msg = JSON.parse(line) } catch { return }
  if (msg.id === undefined) return
  if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {}, prompts: {} }, serverInfo: { name: 'prompt-server', version: '1.0.0' } } })
  else if (msg.method === 'tools/list') send({ jsonrpc: '2.0', id: msg.id, result: { tools: [] } })
  else if (msg.method === 'prompts/list') send({ jsonrpc: '2.0', id: msg.id, result: { prompts } })
  else if (msg.method === 'prompts/get') {
    const args = msg.params?.arguments ?? {}
    if (msg.params?.name === 'standup') send({ jsonrpc: '2.0', id: msg.id, result: { messages: [{ role: 'user', content: { type: 'text', text: 'STANDUP-BODY-91' } }] } })
    else send({ jsonrpc: '2.0', id: msg.id, result: { description: 'Review', messages: [
      { role: 'user', content: { type: 'text', text: 'REVIEW-BODY-5d pr=' + args.pr + ' focus=' + (args.focus ?? 'none') } },
      { role: 'assistant', content: { type: 'text', text: 'REVIEW-ASSISTANT-PART' } },
    ] } })
  }
  else send({ jsonrpc: '2.0', id: msg.id, result: {} })
})
`)
  chmodSync(script, 0o755)
  return script
}

async function clearComposer(window: Page): Promise<void> {
  await composer(window).click()
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await expect(composer(window)).toHaveText('')
}

const turns = () => llm.requests.filter(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0)
const turnWith = (marker: string) => turns().filter(r => lastUserText(r.body).includes(marker)).pop()
const idle = (window: Page) => expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 60_000 })

test('MCP prompts: listed in / under their server, arguments asked for, the prompt\'s messages sent', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  respond = (body) => {
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    const user = lastUserText(body)
    if (user.includes('REVIEW-BODY-5d pr=42')) return { content: 'REVIEW-42-DONE' }
    if (user.includes('REVIEW-BODY-5d pr=7')) return { content: 'REVIEW-7-DONE' }
    if (user.includes('STANDUP-BODY-91')) return { content: 'STANDUP-DONE' }
    return undefined
  }

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  write(join(workspacesDir, workspaceSlug!, '.nexgile', 'sources', 'promptsrv', 'config.json'), JSON.stringify({
    id: 'promptsrv_1', slug: 'promptsrv', name: 'Prompt server', type: 'mcp', provider: 'fake', enabled: true,
    mcp: { transport: 'stdio', command: 'node', args: [writePromptServer(profile.home)], authType: 'none' },
    connectionStatus: 'connected',
  }, null, 2))

  // The source on in a chat (a turn connects it)
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Choose Sources' }).click()
  await window.getByText('Prompt server', { exact: true }).click()
  await window.getByRole('textbox', { name: 'Search sources...' }).press('Escape')
  await clearComposer(window)
  await window.keyboard.type('hello with the source')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(transcriptMessage(window, 'Sure.')).toBeVisible({ timeout: 60_000 })
  await idle(window)

  // AC: a server with two prompts shows them in `/` under "MCP · <server>", after Commands, Modes
  // and More commands and before Permissions (the Coding Agent's order, MSH-18)
  await clearComposer(window)
  await window.keyboard.type('/')
  const menu = window.getByRole('listbox', { name: 'Slash commands' })
  const review = menu.locator('[data-slash-command="mcp:promptsrv:review"]')
  const standup = menu.locator('[data-slash-command="mcp:promptsrv:standup"]')
  await expect(review).toBeVisible({ timeout: 30_000 })
  await expect(standup).toBeVisible()
  await expect(review).toHaveAttribute('aria-label', '/mcp__promptsrv__review <pr> [focus]')
  await expect(standup).toContainText('Write a standup update')
  await expect(menu.getByText('MCP · Prompt server', { exact: true })).toBeVisible()
  const ids = await menu.locator('[data-slash-command]').evaluateAll(rows => rows.map(row => row.getAttribute('data-slash-command')))
  expect(ids.filter(id => id?.startsWith('mcp:'))).toEqual(['mcp:promptsrv:standup', 'mcp:promptsrv:review'])
  const sectionIds = await menu.locator('[data-slash-section]').evaluateAll(rows => rows.map(row => row.getAttribute('data-slash-section')))
  // After Commands and Modes (the `/` menu no longer has a Permissions section)
  expect(sectionIds).not.toContain('modes')
  expect(sectionIds.indexOf('mcp:promptsrv')).toBeGreaterThan(sectionIds.indexOf('commands'))
  expect(sectionIds.indexOf('mcp:promptsrv')).toBeGreaterThan(sectionIds.indexOf('session-modes'))
  await window.keyboard.type('mcp__promptsrv')
  if (shots) await window.screenshot({ path: join(shots, 'mcp08-slash-menu.png') })

  // AC: choosing one with arguments asks for them…
  await review.click()
  const dialog = window.getByTestId('mcp-prompt-arguments-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('/mcp__promptsrv__review')
  await expect(dialog).toContainText('Review a pull request · A prompt from the MCP server Prompt server')
  await expect(dialog).toContainText('Pull request number')
  const run = dialog.getByRole('button', { name: 'Run prompt' })
  await expect(run).toBeDisabled()
  await expect(dialog.getByTestId('mcp-prompt-missing')).toHaveText('Still needed: pr')
  await expect(dialog.getByLabel(/^pr/)).toBeFocused()
  await dialog.getByLabel(/^pr/).fill('42')
  await dialog.getByLabel(/^focus/).fill('error handling')
  if (shots) await window.screenshot({ path: join(shots, 'mcp08-arguments-dialog.png') })
  // …and sends the prompt's messages
  await run.click()
  await expect(dialog).toHaveCount(0)
  await expect(composer(window)).toHaveText('')
  await expect(transcriptMessage(window, 'REVIEW-42-DONE')).toBeVisible({ timeout: 60_000 })
  await expect(transcriptMessage(window, '/mcp__promptsrv__review pr=42 focus="error handling"')).toBeVisible()
  const sent = lastUserText(turnWith('REVIEW-BODY-5d pr=42')!.body)
  expect(sent).toContain('[user]\nREVIEW-BODY-5d pr=42 focus=error handling')
  expect(sent).toContain('[assistant]\nREVIEW-ASSISTANT-PART')
  if (shots) await window.screenshot({ path: join(shots, 'mcp08-sent.png') })
  await idle(window)

  // Cancel keeps the command in the composer
  await clearComposer(window)
  await window.keyboard.type('/mcp__promptsrv__rev')
  await review.click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(composer(window)).toHaveText('/mcp__promptsrv__review')

  // A typed command without its required argument asks for it; the draft stays until Run
  await clearComposer(window)
  await window.keyboard.type('/mcp__promptsrv__review focus=tests')
  await window.keyboard.press('Escape')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel(/^focus/)).toHaveValue('tests')
  await expect(composer(window)).toHaveText('/mcp__promptsrv__review focus=tests')
  await dialog.getByLabel(/^pr/).fill('7')
  await dialog.getByRole('button', { name: 'Run prompt' }).click()
  await expect(transcriptMessage(window, 'REVIEW-7-DONE')).toBeVisible({ timeout: 60_000 })
  expect(lastUserText(turnWith('REVIEW-BODY-5d pr=7')!.body)).toContain('REVIEW-BODY-5d pr=7 focus=tests')
  await idle(window)

  // A prompt without arguments asks nothing: its command is typed and sent
  await clearComposer(window)
  await window.keyboard.type('/standup')
  await standup.click()
  await expect(dialog).toHaveCount(0)
  await expect(composer(window)).toHaveText('/mcp__promptsrv__standup')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(transcriptMessage(window, 'STANDUP-DONE')).toBeVisible({ timeout: 60_000 })
  expect(lastUserText(turnWith('STANDUP-BODY-91')!.body)).toContain('[user]\nSTANDUP-BODY-91')

  expect(pageErrors).toEqual([])
})
