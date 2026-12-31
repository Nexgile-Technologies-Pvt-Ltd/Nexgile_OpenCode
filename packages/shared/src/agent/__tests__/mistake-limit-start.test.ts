/**
 * #2417: the process with the tools is told the error limit of a Specs agent. It holds the next request to the model back until the host's
 * stop arrives; without the number a model that fails again and again would be asked some more times.
 */
import { afterAll, afterEach, beforeAll, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addLlmConnection } from '../../config/index.ts'
import { ensureConfigDir } from '../../config/storage/config-file.ts'
import { CONFIG_DIR } from '../../config/paths.ts'
import { loadStoredConfig, saveConfig } from '../../config/storage.ts'
import { PiAgent } from '../pi-agent.ts'
import { setSessionForSpecsAgent, SPECS_AGENT_MISTAKE_LIMIT } from '../session-scoped-tool-callback-registry.ts'
import type { BackendConfig } from '../backend/types.ts'

const dir = mkdtempSync(join(tmpdir(), 'mistake-limit-'))
const configFile = join(CONFIG_DIR, 'config.json')
let before: string | null = null

beforeAll(() => {
  ensureConfigDir()
  try { before = readFileSync(configFile, 'utf8') } catch { before = null }
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  const base = { providerType: 'pi_compat', authType: 'none', createdAt: 0 }
  addLlmConnection({ ...base, slug: 'mistakes-unset', name: 'Unset', modelSettings: { rateLimitSeconds: 0 } } as never)
  addLlmConnection({ ...base, slug: 'mistakes-five', name: 'Five', modelSettings: { consecutiveMistakeLimit: 5 } } as never)
  addLlmConnection({ ...base, slug: 'mistakes-none', name: 'None', modelSettings: { consecutiveMistakeLimit: 0 } } as never)
})
afterEach(() => setSessionForSpecsAgent('chat', false))
afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
  if (before === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, before)
})

/** Writes the settings that each start is told, and ends every turn at once. */
const SERVER = `
  const { appendFileSync } = require('node:fs')
  const say = message => process.stdout.write(JSON.stringify(message) + '\\n')
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const message = JSON.parse(line)
    if (message.type === 'init') { appendFileSync(STARTS, JSON.stringify(message.modelSettings ?? null) + '\\n'); say({ type: 'ready', sessionId: 'chat' }) }
    if (message.type === 'set_auto_compaction') say({ type: 'set_auto_compaction_result', id: message.id, success: true, enabled: true })
    if (message.type === 'prompt') { say({ type: 'event', event: { type: 'agent_start' } }); say({ type: 'event', event: { type: 'agent_end', messages: [] } }) }
    if (message.type === 'shutdown') process.exit(0)
  })
`

it('is 20 for a Specs agent whose connection says nothing, what the connection says otherwise, and none for the chat of a person', async () => {
  const server = join(dir, 'server.cjs')
  const starts = join(dir, 'starts')
  writeFileSync(server, SERVER.replace('STARTS', JSON.stringify(starts)))
  const told = async (forSpecs: boolean, connectionSlug?: string) => {
    rmSync(starts, { force: true })
    setSessionForSpecsAgent('chat', forSpecs)
    const agent = new PiAgent({
      provider: 'pi',
      workspace: { id: 'ws-test', name: 'Test', rootPath: dir },
      session: { id: 'chat', workspaceRootPath: dir, createdAt: 0, lastUsedAt: 0 },
      isHeadless: true,
      providerType: 'pi_compat',
      authType: 'none',
      ...(connectionSlug ? { connectionSlug } : {}),
      runtime: { paths: { piServer: server, node: process.execPath }, baseUrl: 'http://127.0.0.1:9/v1', customEndpoint: { api: 'openai-completions' } },
    } as unknown as BackendConfig)
    try {
      for await (const _event of agent.chat('Hello')) { /* the turn ends at once */ }
      return (JSON.parse(readFileSync(starts, 'utf8').trim().split('\n')[0]!) as { consecutiveMistakeLimit?: number } | null)?.consecutiveMistakeLimit ?? null
    } finally {
      agent.dispose()
    }
  }
  expect(await told(true)).toBe(SPECS_AGENT_MISTAKE_LIMIT)
  expect(await told(true, 'mistakes-unset')).toBe(20)
  expect(await told(true, 'mistakes-five')).toBe(5)
  expect(await told(true, 'mistakes-none')).toBe(0)
  expect(await told(false, 'mistakes-unset')).toBeNull()
}, 60_000)
