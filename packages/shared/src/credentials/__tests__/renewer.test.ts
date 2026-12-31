/** MCH-2: a sign-in that came without what renews it is asked for again where it came from. */
import { describe, expect, it } from 'bun:test'
import { CredentialManager } from '../manager.ts'
import type { CredentialBackend } from '../backends/types.ts'
import type { CredentialId, StoredCredential } from '../types.ts'

const JIRA: CredentialId = { type: 'source_oauth', workspaceId: 'ws', sourceId: 'jira' }
const KEY: CredentialId = { type: 'llm_api_key', connectionSlug: 'a' }
const GONE = Date.now() - 1_000
const LATER = Date.now() + 3_600_000

/** A manager over a store in memory. */
function manager(given: Array<[CredentialId, StoredCredential]>) {
  const store = new Map(given.map(([id, credential]) => [JSON.stringify(id), credential]))
  const backend = {
    name: 'memory', priority: 1, isAvailable: async () => true,
    get: async (id: CredentialId) => store.get(JSON.stringify(id)) ?? null,
    set: async (id: CredentialId, credential: StoredCredential) => { store.set(JSON.stringify(id), credential) },
    delete: async (id: CredentialId) => store.delete(JSON.stringify(id)),
    list: async () => [...store.keys()].map(key => JSON.parse(key) as CredentialId),
  } as unknown as CredentialBackend
  const made = new CredentialManager()
  Object.assign(made, { backends: [backend], writeBackend: backend, initialized: true })
  return { made, store }
}

describe('a sign-in without what renews it', () => {
  it('is asked for when it ran out, once, and kept', async () => {
    const { made, store } = manager([[JIRA, { value: 'old', expiresAt: GONE }]])
    const asked: CredentialId[] = []
    made.setRenewer(async (id) => {
      asked.push(id)
      return { value: 'new', expiresAt: LATER }
    })
    expect((await made.get(JIRA))?.value).toBe('new')
    expect((await made.get(JIRA))?.value).toBe('new')
    expect(asked).toEqual([JIRA])
    expect(store.get(JSON.stringify(JIRA))?.value).toBe('new')
  })

  it('is not asked for while it is good, when it is a key, or when it can be renewed here', async () => {
    const never = async () => { throw new Error('asked') }
    for (const [id, credential] of [[JIRA, { value: 'x', expiresAt: LATER }], [KEY, { value: 'x', expiresAt: GONE }], [JIRA, { value: 'x', expiresAt: GONE, refreshToken: 'r' }]] as Array<[CredentialId, StoredCredential]>) {
      const { made } = manager([[id, credential]])
      let asked = 0
      made.setRenewer(async () => { asked++; return never() })
      expect((await made.get(id))?.value).toBe('x')
      expect(asked).toBe(0)
    }
  })

  it('stays as it is when nobody can renew it now, so that its use says what is wrong', async () => {
    const { made } = manager([[JIRA, { value: 'old', expiresAt: GONE }]])
    for (const renew of [async () => null, async () => { throw new Error('the workspace sleeps') }, null]) {
      made.setRenewer(renew)
      expect((await made.get(JIRA))?.value).toBe('old')
    }
  })
})
