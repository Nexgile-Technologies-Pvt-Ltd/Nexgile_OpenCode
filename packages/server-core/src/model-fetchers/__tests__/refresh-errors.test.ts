/**
 * PRV-04-16: Refresh Models reports a failed fetch instead of "refreshed".
 * The stored list is still kept when the provider cannot be reached.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addLlmConnection, getLlmConnection } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { ModelRefreshService } from '../index'

// Put config.json back: the connections added here would be a later test file's defaults (DSK-13)
const configFile = join(CONFIG_DIR, 'config.json')
const savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
})

beforeAll(() => {
  // Only the run's throwaway config dir (scripts/test-preload.ts, loaded by `bun test` from the repo root)
  if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
})

function connection(slug: string) {
  addLlmConnection({
    slug,
    name: slug,
    providerType: 'anthropic',
    authType: 'api_key',
    defaultModel: 'old-model',
    models: [{ id: 'old-model', name: 'Old model', shortName: 'Old', description: '', provider: 'anthropic', contextWindow: 200_000 }],
    createdAt: Date.now(),
  } as never)
}

const noCredentials = async () => ({})

describe('ModelRefreshService.refreshNow (PRV-04-16)', () => {
  it('resolves to the provider error and keeps the stored list when the fetch fails', async () => {
    connection('refresh-fails')
    const service = new ModelRefreshService({ anthropic: { refreshIntervalMs: 0, fetchModels: async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:9') } } } as never, noCredentials)
    expect(await service.refreshNow('refresh-fails')).toBe('connect ECONNREFUSED 127.0.0.1:9')
    expect(getLlmConnection('refresh-fails')?.models?.map(m => typeof m === 'string' ? m : m.id)).toEqual(['old-model'])
  })

  it('resolves to undefined and stores the new list when the fetch works', async () => {
    connection('refresh-works')
    const fresh = { id: 'new-model', name: 'New model', shortName: 'New', description: '', provider: 'anthropic', contextWindow: 200_000 }
    const service = new ModelRefreshService({ anthropic: { refreshIntervalMs: 0, fetchModels: async () => ({ models: [fresh] }) } } as never, noCredentials)
    expect(await service.refreshNow('refresh-works')).toBeUndefined()
    expect(getLlmConnection('refresh-works')?.models?.map(m => typeof m === 'string' ? m : m.id)).toEqual(['new-model'])
  })
})
