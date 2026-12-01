/**
 * The variables an AI connection sets live in one browser-safe module (WEB-07's Secrets page warns about them) and keep
 * their old names where the CLI's env builder and the cloud runner read them: the same lists, not copies.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CLAUDE_AUTH_ENV_KEYS as fromOptions } from '../options.ts'
import { MANAGED_ANTHROPIC_AUTH_ENV_KEYS as fromConnections } from '../../config/llm-connections.ts'
import { CLAUDE_AUTH_ENV_KEYS, CONNECTION_ENV_KEYS, isConnectionEnvKey, MANAGED_ANTHROPIC_AUTH_ENV_KEYS } from '../connection-env-keys.ts'

describe('connection-env-keys', () => {
  test('options.ts and llm-connections.ts re-export the same lists', () => {
    expect(fromOptions).toBe(CLAUDE_AUTH_ENV_KEYS)
    expect(fromConnections).toBe(MANAGED_ANTHROPIC_AUTH_ENV_KEYS)
  })

  test('CONNECTION_ENV_KEYS is both lists, the names the runner never lets a workspace secret set', () => {
    expect([...CONNECTION_ENV_KEYS].sort()).toEqual([...new Set([...CLAUDE_AUTH_ENV_KEYS, ...MANAGED_ANTHROPIC_AUTH_ENV_KEYS])].sort())
    expect(isConnectionEnvKey('ANTHROPIC_API_KEY')).toBe(true)
    expect(isConnectionEnvKey('AWS_SECRET_ACCESS_KEY')).toBe(true)
    expect(isConnectionEnvKey('anthropic_api_key')).toBe(false)
    expect(isConnectionEnvKey('DEPLOY_TOKEN')).toBe(false)
  })

  test('the module imports nothing, so the browser can load it', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'connection-env-keys.ts'), 'utf8')
    expect(source).not.toMatch(/^\s*import\s/m)
    expect(source).not.toMatch(/\brequire\(/)
  })
})
