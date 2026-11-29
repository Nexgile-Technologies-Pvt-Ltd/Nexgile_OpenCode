import { afterAll, describe, expect, it } from 'bun:test'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PiAgent } from '../pi-agent.ts'
import type { BackendConfig } from '../backend/types.ts'
import { addLlmConnection } from '../../config/storage/llm-connections.ts'
import { loadStoredConfig, saveConfig } from '../../config/storage.ts'
import { CONFIG_DIR } from '../../config/paths.ts'

function createConfig(): BackendConfig {
  return {
    provider: 'pi',
    workspace: {
      id: 'ws-test',
      name: 'Test Workspace',
      rootPath: '/tmp/craft-agent-test',
    } as any,
    session: {
      id: 'session-test',
      workspaceRootPath: '/tmp/craft-agent-test',
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
    } as any,
    isHeadless: true,
  }
}

// Put config.json back: the connections added here would be a later test file's defaults (DSK-13)
const configFile = join(CONFIG_DIR, 'config.json')
const savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
})

describe('PiAgent Bedrock env handling', () => {
  it('buildAwsEnv uses AWS env only and never sets CLAUDE_CODE_USE_BEDROCK', () => {
    const agent = new PiAgent(createConfig())

    const env = (agent as any).buildAwsEnv(
      {
        credential: {
          type: 'iam',
          accessKeyId: 'AKIA_TEST',
          secretAccessKey: 'secret',
          sessionToken: 'session',
          region: 'eu-central-1',
        },
      },
      { piAuthProvider: 'amazon-bedrock' },
    ) as Record<string, string>

    expect(env.AWS_ACCESS_KEY_ID).toBe('AKIA_TEST')
    expect(env.AWS_SECRET_ACCESS_KEY).toBe('secret')
    expect(env.AWS_SESSION_TOKEN).toBe('session')
    expect(env.AWS_REGION).toBe('eu-central-1')
    expect(env.AWS_BEDROCK_FORCE_HTTP1).toBe('1')
    expect(env.CLAUDE_CODE_USE_BEDROCK).toBeUndefined()

    agent.destroy()
  })

  it('buildAwsEnv returns empty env for non-Bedrock Pi providers', () => {
    const agent = new PiAgent(createConfig())

    const env = (agent as any).buildAwsEnv(
      {
        credential: {
          type: 'iam',
          accessKeyId: 'AKIA_TEST',
          secretAccessKey: 'secret',
          region: 'eu-central-1',
        },
      },
      { piAuthProvider: 'anthropic' },
    ) as Record<string, string>

    expect(env).toEqual({})

    agent.destroy()
  })

  // PRV-02: the connection's Bedrock options reach the AWS SDK through the env
  function storeBedrockConnection(slug: string, authType: 'environment' | 'api_key', bedrock: Record<string, unknown>) {
    if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
    if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
    addLlmConnection({
      slug, name: slug, providerType: 'pi', piAuthProvider: 'amazon-bedrock', authType,
      providerOptions: { bedrock }, createdAt: Date.now(),
    } as never)
  }

  it('buildAwsEnv sets AWS_PROFILE and AWS_REGION for a profile connection', () => {
    storeBedrockConnection('prv02-env-profile', 'environment', { region: 'eu-west-1', profile: 'team-dev' })
    const agent = new PiAgent({ ...createConfig(), connectionSlug: 'prv02-env-profile' })
    const env = (agent as any).buildAwsEnv(null, { piAuthProvider: 'amazon-bedrock' }) as Record<string, string>
    expect(env.AWS_PROFILE).toBe('team-dev')
    expect(env.AWS_REGION).toBe('eu-west-1')
    expect(env.AWS_BEARER_TOKEN_BEDROCK).toBeUndefined()
    agent.destroy()
  })

  it('buildAwsEnv sends a Bedrock API key as AWS_BEARER_TOKEN_BEDROCK', () => {
    storeBedrockConnection('prv02-env-api-key', 'api_key', { region: 'us-west-2' })
    const agent = new PiAgent({ ...createConfig(), connectionSlug: 'prv02-env-api-key' })
    const env = (agent as any).buildAwsEnv(
      { credential: { type: 'api_key', key: 'bedrock-key' } },
      { piAuthProvider: 'amazon-bedrock' },
    ) as Record<string, string>
    expect(env.AWS_BEARER_TOKEN_BEDROCK).toBe('bedrock-key')
    expect(env.AWS_REGION).toBe('us-west-2')
    expect(env.AWS_PROFILE).toBeUndefined()
    agent.destroy()
  })
})
