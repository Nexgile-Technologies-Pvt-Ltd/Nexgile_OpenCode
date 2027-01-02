/**
 * A session kept apart from the others of its workspace (`setSessionKeptApart`, the Specs agent's): the process with its
 * tools is told so, starts in the session's own folder when it has no other, and the Claude SDK's sandbox does not open
 * the workspace's folder, which holds the sessions of everybody who works there.
 */
import { afterAll, afterEach, beforeAll, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureConfigDir } from '../../config/storage/config-file.ts'
import { CHATS_PORTS_ENV, chatPortsFolder, SANDBOX_CHAT_PORTS_ENV } from '../../sandbox/chat-ports.ts'
import { SessionSandbox } from '../../sandbox/session-sandbox.ts'
import { ClaudeAgent } from '../claude-agent.ts'
import { cliEnvOverrides } from '../claude-agent/cli-env.ts'
import { PiAgent } from '../pi-agent.ts'
import { setSessionKeptApart } from '../session-scoped-tool-callback-registry.ts'
import type { BackendConfig } from '../backend/types.ts'

const dir = mkdtempSync(join(tmpdir(), 'kept-apart-'))
const own = join(dir, 'sessions', 'chat')
mkdirSync(own, { recursive: true })
beforeAll(() => ensureConfigDir())
afterEach(() => setSessionKeptApart('chat', false))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Writes what each start is told, and ends every turn at once. */
const SERVER = `
  const { appendFileSync } = require('node:fs')
  const say = message => process.stdout.write(JSON.stringify(message) + '\\n')
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const message = JSON.parse(line)
    if (message.type === 'init') { appendFileSync(process.env.STARTS, JSON.stringify({ keptApart: message.keptApart, cwd: message.cwd, workingDirectory: message.workingDirectory }) + '\\n'); say({ type: 'ready' }) }
    if (message.type === 'set_auto_compaction') say({ type: 'set_auto_compaction_result', id: message.id, success: true, enabled: true })
    if (message.type === 'prompt') { say({ type: 'event', event: { type: 'agent_start' } }); say({ type: 'event', event: { type: 'agent_end', messages: [] } }) }
    if (message.type === 'shutdown') process.exit(0)
  })
`

const config = (provider: 'pi' | 'anthropic', more: Record<string, unknown> = {}) => ({
  provider,
  workspace: { id: 'ws-test', name: 'Test', rootPath: dir },
  session: { id: 'chat', workspaceRootPath: dir, createdAt: 0, lastUsedAt: 0 },
  isHeadless: true,
  ...more,
}) as unknown as BackendConfig

it('tells the process with the tools, which starts in the session\'s own folder when the session has no other', async () => {
  const server = join(dir, 'server.cjs')
  const starts = join(dir, 'starts')
  writeFileSync(server, SERVER.replace('process.env.STARTS', JSON.stringify(starts)))
  const start = async (keptApart: boolean) => {
    rmSync(starts, { force: true })
    setSessionKeptApart('chat', keptApart)
    const agent = new PiAgent(config('pi', {
      providerType: 'pi_compat',
      authType: 'none',
      runtime: { paths: { piServer: server, node: process.execPath }, baseUrl: 'http://127.0.0.1:9/v1', customEndpoint: { api: 'openai-completions' } },
    }))
    try {
      for await (const _event of agent.chat('Hello')) { /* the turn ends at once */ }
      return existsSync(starts) ? JSON.parse(readFileSync(starts, 'utf8').trim().split('\n')[0]!) : null
    } finally {
      agent.dispose()
    }
  }
  expect(await start(true)).toEqual({ keptApart: true, cwd: own, workingDirectory: own })
  expect(await start(false)).toEqual({ keptApart: false, cwd: dir, workingDirectory: dir })
}, 60_000)

it('leaves the workspace\'s folder out of what the sandbox of a Claude session opens', () => {
  const opened = (keptApart: boolean) => {
    setSessionKeptApart('chat', keptApart)
    const agent = new ClaudeAgent(config('anthropic'))
    try {
      const sandbox = agent.getSessionSandbox('chat')
      expect(sandbox).toBeInstanceOf(SessionSandbox)
      return (sandbox as unknown as { options: { workspaceRootPath?: string; sessionPath?: string } }).options
    } finally {
      agent.dispose()
    }
  }
  expect(opened(true)).toMatchObject({ sessionPath: own })
  expect(opened(true).workspaceRootPath).toBeUndefined()
  expect(opened(false)).toMatchObject({ sessionPath: own, workspaceRootPath: dir })
})

it('tells the Claude CLI in the cloud that its commands get no system folders and no Docker of the workspace', () => {
  const before = process.env.NEXGILE_SANDBOX_REQUIRED
  try {
    const told = (required: string, keptApart: boolean) => {
      process.env.NEXGILE_SANDBOX_REQUIRED = required
      setSessionKeptApart('chat', keptApart)
      return cliEnvOverrides('chat', '/data/workspace', { A: 'b' })
    }
    const temp = { CLAUDE_CODE_TMPDIR: join(tmpdir(), '.nexgile-claude', 'chat') }
    expect([told('1', true), told('1', false), told('', true)]).toEqual([{ A: 'b', ...temp, NEXGILE_SANDBOX_APART: '1' }, { A: 'b', ...temp }, { A: 'b' }])
    // The ports of the chat's servers, where a runner keeps them: in a folder that is there from then on
    const root = process.env[CHATS_PORTS_ENV] = join(dir, 'chats-ports')
    expect(told('1', false)).toEqual({ A: 'b', ...temp })
    mkdirSync(root)
    expect(told('1', true)).toEqual({ A: 'b', ...temp, NEXGILE_SANDBOX_APART: '1' })
    const ports = told('1', false)![SANDBOX_CHAT_PORTS_ENV]!
    expect(ports).toBe(chatPortsFolder(root, { chat: 'chat' }))
    expect(existsSync(ports)).toBe(true)
  } finally {
    delete process.env[CHATS_PORTS_ENV]
    if (before === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
    else process.env.NEXGILE_SANDBOX_REQUIRED = before
  }
})
