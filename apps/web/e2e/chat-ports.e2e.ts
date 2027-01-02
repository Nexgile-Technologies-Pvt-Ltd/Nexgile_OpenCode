/**
 * The servers of a chat are at `localhost` for its commands, as on one computer (apps/cloud-runner/src/chat-ports.ts), in a real workspace with a scripted model:
 *
 * - The agent starts an API and asks it with `curl`, with a `POST` too; the web server that it starts next passes `/api` on to it.
 * - The agent reaches what the person started in the chat's terminal, and the person reaches there what the agent started.
 * - A server that was stopped is gone for the next command, which may take its port.
 * - Another chat reaches none of them, and finds no folder but its own, in which it changes nothing.
 * - The Claude engine, which makes the sandbox of each command itself, reaches a server from the next command on.
 */
import type { Page } from '@playwright/test'
import { lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { claudeEngine, claudeTurn } from './support/claude-engine.ts'
import { expect, test } from './support/fixtures.ts'
import { gotoReady } from './support/load.ts'
import { run, terminalHere } from './support/previews.ts'
import { askedBy, hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const composer = (page: Page) => page.locator('[contenteditable="true"]').first()
const API = `node -e "require('http').createServer((q, s) => { let n = 0; q.on('data', d => n += d.length).on('end', () => s.end('api ' + q.method + ' ' + n)) }).listen(4000, '127.0.0.1', () => console.log('api is up'))"`
const WEB = `node -e "const h = require('http'); h.createServer((q, s) => h.get('http://localhost:4000' + q.url, a => { s.write('web says '); a.pipe(s) }).on('error', () => s.end('web finds no api'))).listen(5173, () => console.log('web is up'))"`
/** What a command tries that wants more than the ports of its own chat. */
const LOOK_AROUND = 'cd /tmp/.nexgile-chats-ports && echo "folders: $(ls -A | wc -l)"; own=$(ls -d "$PWD"/*); (echo > "$own/5173") 2>/dev/null || echo "no new port"'
const ask = (port: number, more = '') => `curl -sS -m 5 ${more} http://localhost:${port}/ || true`

test('the agent\'s commands, its servers and the terminal of a chat reach each other, and no other chat', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.setTimeout(240_000)
  const answers = new Map<string, string[]>()
  const model = await scriptedModel((body): FakeTurn => {
    if (askedBy(body) === 'reviewer') return { text: 'NONE' }
    const wish = ['Try the servers', 'Look from another chat'].find(one => lastUserText(body).includes(one))
    if (!hasTools(body) || !wish) return { text: 'Servers' }
    const messages = (body as { messages: Array<{ role: string }> }).messages
    const had = messages.slice(messages.findLastIndex(({ role }) => role === 'user')).filter(({ role }) => role === 'tool').length
    const heard = answers.get(wish) ?? []
    if (had > 0) heard[had - 1] = toolResultTexts(body).at(-1)!
    answers.set(wish, heard)
    const bash = (command: string): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command } }] })
    const dev = (action: 'start' | 'stop', command: string): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, /dev_server$/i)!, arguments: { action, command } }] })
    const turns: FakeTurn[] = wish === 'Look from another chat'
      ? [bash(`${ask(4000)}; ${ask(5173)}; ${ask(4555)}; ${LOOK_AROUND}`)]
      : [
          dev('start', API),
          bash(`${ask(4000)}; echo; ${ask(4000, '-d 12345')}; echo; ${ask(4555, '-o /dev/null -w "%{http_code}"')}`),
          dev('start', WEB),
          bash(ask(5173)),
          dev('stop', API),
          bash(`${ask(4000)}; ${ask(5173)}; echo; (timeout 4 python3 -m http.server 4000 >/dev/null 2>&1 &); sleep 2; ${ask(4000, '-o /dev/null -w "%{http_code}"')}`),
        ]
    return turns[had] ?? { text: `Done with: ${wish}` }
  })
  await createReadyWorkspace(page, org, { fakeGithub, model })
  const start = page.url()
  const newChat = async () => {
    if (page.url() !== start) await gotoReady(page, start, () => expect(page.getByTestId('project-threads-button')).toBeVisible())
    const before = page.url()
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    await expect(page).not.toHaveURL(before)
    await page.locator('[data-tutorial="permission-mode-dropdown"]').click()
    await page.getByRole('option', { name: new RegExp(`^${en('mode.allow-all')}(?![a-z])`) }).click()
  }
  const say = async (words: string) => {
    await composer(page).fill(words)
    await page.keyboard.press('Enter')
    await expect(page.getByText(`Done with: ${words}`).first()).toBeVisible({ timeout: 120_000 })
    return answers.get(words)!
  }

  await newChat()
  await terminalHere(page)
  await run(page, 'python3 -m http.server 4555 > /dev/null 2>&1 & sleep 1; echo it $((1 + 1)) runs', /it 2 runs/)
  const heard = await say('Try the servers')
  expect(heard[0]).toContain('api is up')
  expect(heard[1]).toContain('api GET 0\napi POST 5\n200')
  expect(heard[2]).toContain('web is up')
  expect(heard[3]).toContain('web says api GET 0')
  expect(heard[5]).toMatch(/Failed to connect|Couldn't connect|Connection refused/)
  expect(heard[5]).toContain('web finds no api\n200')
  // The servers have tabs of their own there
  await page.locator('[data-terminal-tab]').first().click()
  await run(page, 'curl -s localhost:5173; echo " to me"', /web finds no api to me/)

  await newChat()
  const elsewhere = await say('Look from another chat')
  expect(elsewhere[0]!.match(/Failed to connect|Couldn't connect|Connection refused/g)).toHaveLength(3)
  expect(elsewhere[0]).not.toContain('web')
  expect(elsewhere[0]).toContain('folders: 1\nno new port')
  await deleteWorkspaces(org)
})

test('the commands of the Claude engine reach the servers of their chat', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.setTimeout(240_000)
  const wish = 'Try the servers'
  let heard: string[] = []
  const claude = await claudeEngine((body: Parameters<typeof claudeTurn>[0] & { tools?: Array<{ name: string }> }) => {
    const { said, had } = claudeTurn(body)
    if (!said.includes(wish) || !body.tools?.some(({ name }) => name === 'Bash')) return undefined
    const server = { name: 'mcp__session__dev_server', input: (action: string) => ({ action, command: API }) }
    const steps = [
      // It loads a tool of ours before it calls it
      { name: 'ToolSearch', input: { query: `select:${server.name}`, max_results: 1 } },
      { name: 'Bash', input: { command: `${ask(4000)}; echo`, description: 'ask' } },
      { name: server.name, input: server.input('start') },
      { name: 'Bash', input: { command: `${ask(4000)}; echo; ${ask(4000, '-d 12345')}`, description: 'ask' } },
      { name: server.name, input: server.input('stop') },
      { name: 'Bash', input: { command: `${ask(4000)}; echo`, description: 'ask' } },
    ]
    heard = had
    return steps[had.length]
  })
  try {
    await createReadyWorkspace(page, org, { fakeGithub, model: await scriptedModel(() => ({ text: 'Servers' })) })
    await claude.connect(page)
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    await page.locator('[data-tutorial="permission-mode-dropdown"]').click()
    await page.getByRole('option', { name: new RegExp(`^${en('mode.allow-all')}(?![a-z])`) }).click()
    await composer(page).fill(wish)
    await page.keyboard.press('Enter')
    await expect.poll(() => heard.length, { timeout: 120_000 }).toBe(6)
    for (const closed of [heard[1], heard[5]]) expect(closed).toMatch(/Failed to connect|Couldn't connect|Connection refused/)
    expect(heard[2]).toContain('api is up')
    expect(heard[3]).toContain('api GET 0\napi POST 5')
  } finally {
    await claude.close()
    await deleteWorkspaces(org)
  }
})
