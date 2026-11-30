/**
 * RUN-12 step 2: every value the engine reads from or saves to the credential store is kept out of the log lines.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { registerCredentialValues } from '../credential-values.ts'
import { clearSecretValues, redactText } from '../redact.ts'

afterEach(() => clearSecretValues())

class FakeManager {
  store = new Map<string, unknown>()
  async get(id: { type: string }) { return this.store.get(id.type) ?? null }
  async set(id: { type: string }, credential: unknown) { this.store.set(id.type, credential) }
  /** A helper that goes through `get`, as getLlmApiKey does. */
  async getLlmApiKey() { return ((await this.get({ type: 'llm_api_key' })) as { value: string } | null)?.value ?? null }
}

describe('registerCredentialValues', () => {
  it('registers the value, refresh token, client secret and id token of every credential read or saved, once wrapped', async () => {
    const manager = new FakeManager()
    manager.store.set('llm_api_key', { value: 'key-without-any-known-shape-1' })
    registerCredentialValues(manager as never)
    registerCredentialValues(manager as never) // twice: still one wrapper
    expect(await manager.getLlmApiKey()).toBe('key-without-any-known-shape-1')
    await manager.set({ type: 'llm_oauth' }, { value: 'access-value-2', refreshToken: 'refresh-value-3', clientSecret: 'client-secret-4', idToken: 'id-token-5', expiresAt: 123 })
    const line = redactText('key-without-any-known-shape-1 access-value-2 refresh-value-3 client-secret-4 id-token-5 123')
    expect(line).toBe('[redacted:registered] [redacted:registered] [redacted:registered] [redacted:registered] [redacted:registered] 123')
    expect((await manager.get({ type: 'llm_oauth' }) as { value: string }).value).toBe('access-value-2')
  })

  it('a missing credential or a value of another type is passed through untouched', async () => {
    const manager = new FakeManager()
    registerCredentialValues(manager as never)
    expect(await manager.get({ type: 'nothing' })).toBeNull()
    await manager.set({ type: 'odd' }, { value: 42 })
    expect(redactText('42')).toBe('42')
  })
})
