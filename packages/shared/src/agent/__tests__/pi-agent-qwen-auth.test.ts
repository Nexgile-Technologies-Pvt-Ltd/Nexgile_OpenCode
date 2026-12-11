/**
 * RUN-23 (#584): a Qwen Code connection's credential for the Pi subprocess. On the desktop the agent reads the Qwen
 * client's sign-in file; in the cloud (a key broker is set) the runner reads and refreshes that file itself, so the
 * agent's side reads nothing and only says that a credential exists: the subprocess gets the key proxy's token.
 */
import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PiAgent } from '../pi-agent.ts'
import type { BackendConfig } from '../backend/types.ts'
import { setAgentKeyBroker, type AgentKeyBroker } from '../key-broker.ts'
import { addLlmConnection } from '../../config/storage/llm-connections.ts'
import { loadStoredConfig, saveConfig } from '../../config/storage.ts'
import { CONFIG_DIR } from '../../config/paths.ts'

// Put config.json back: the connections added here would be a later test file's defaults (DSK-13)
const configFile = join(CONFIG_DIR, 'config.json')
const savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
const dir = mkdtempSync(join(tmpdir(), 'run23-qwen-auth-'))
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
  rmSync(dir, { recursive: true, force: true })
})
afterEach(() => setAgentKeyBroker(null))

const ACCESS = 'qwenATdesktopSignInAccessToken'

function config(slug: string): BackendConfig {
  return {
    provider: 'pi',
    connectionSlug: slug,
    authType: 'none',
    runtime: { piAuthProvider: 'openai' },
    workspace: { id: 'ws-test', name: 'Test Workspace', rootPath: '/tmp/craft-agent-test' } as any,
    session: { id: 'session-test', workspaceRootPath: '/tmp/craft-agent-test', createdAt: Date.now(), lastUsedAt: Date.now() } as any,
    isHeadless: true,
  } as BackendConfig
}

function storeQwenConnection(slug: string, credentialsPath: string) {
  if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  addLlmConnection({
    slug, name: slug, providerType: 'pi_compat', piAuthProvider: 'openai', authType: 'none',
    baseUrl: 'https://portal.qwen.ai/v1', customEndpoint: { api: 'openai-completions' },
    credentialsPath, providerPreset: 'qwen-code', createdAt: Date.now(),
  } as never)
}

const broker: AgentKeyBroker = { grant: async () => null }

describe('Qwen Code credential for the Pi subprocess', () => {
  it('on the desktop, reads the access token from the Qwen client\'s sign-in file', async () => {
    const file = join(dir, 'desktop.json')
    writeFileSync(file, JSON.stringify({ access_token: ACCESS, refresh_token: 'qwenRTdesktop', expiry_date: Date.now() + 3600_000, resource_url: 'portal.qwen.ai' }))
    storeQwenConnection('run23-qwen-desktop', file)
    const agent = new PiAgent(config('run23-qwen-desktop'))
    const auth = await agent.getPiAuth()
    expect(auth).toEqual({ provider: 'openai', credential: { type: 'api_key', key: ACCESS } })
    agent.destroy()
  })

  it('in the cloud, reads and refreshes nothing: an empty key the key proxy\'s token replaces', async () => {
    // A sign-in that is due for a refresh: the desktop path would refresh it (and write the file); the cloud must not
    const file = join(dir, 'cloud.json')
    const contents = JSON.stringify({ access_token: ACCESS, refresh_token: 'qwenRTcloud', expiry_date: Date.now() - 1000, resource_url: 'portal.qwen.ai' })
    writeFileSync(file, contents)
    const before = statSync(file).mtimeMs
    storeQwenConnection('run23-qwen-cloud', file)
    setAgentKeyBroker(broker)
    const agent = new PiAgent(config('run23-qwen-cloud'))
    const auth = await agent.getPiAuth()
    expect(auth).toEqual({ provider: 'openai', credential: { type: 'api_key', key: '' } })
    expect(readFileSync(file, 'utf-8')).toBe(contents)
    expect(statSync(file).mtimeMs).toBe(before)
    agent.destroy()
  })

  it('in the cloud, a missing sign-in file is the runner\'s to refuse (with its reason), not a silent no-credential', async () => {
    storeQwenConnection('run23-qwen-missing', join(dir, 'no-such-file.json'))
    setAgentKeyBroker(broker)
    const agent = new PiAgent(config('run23-qwen-missing'))
    expect(await agent.getPiAuth()).toEqual({ provider: 'openai', credential: { type: 'api_key', key: '' } })
    agent.destroy()
  })
})
