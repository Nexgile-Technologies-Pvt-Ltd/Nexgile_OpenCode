import { afterEach, beforeEach, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { basename, join } from 'path'
import type { Message } from '@nexgile/core/types'
import type { AuthRequest } from '@nexgile/shared/agent'
import { createSource, getSourceCredentialManager, loadSource } from '@nexgile/shared/sources'
import { WORKSPACE_DATA_DIR } from '@nexgile/shared/utils/workspace-slug'
import { SessionManager, createManagedSession } from './SessionManager.ts'

// Found in #1116: a key entered on the agent's card said "Connected", and each call of the source went out without it.
// It was stored under the last part of the workspace's path, which is `.nexgile` in each workspace made today.

let folder: string

beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'credential-card-')) })
afterEach(() => { rmSync(folder, { recursive: true, force: true }) })

async function enterOnCard(rootPath: string, mode: 'bearer' | 'header' | 'basic', response: { value?: string; username?: string; password?: string }) {
  const source = await createSource(rootPath, {
    name: `Search ${mode}`, provider: 'lighthouse', type: 'api',
    api: { baseUrl: 'http://127.0.0.1:9/api/', authType: mode, ...(mode === 'header' ? { headerName: 'X-Key' } : {}) },
  })
  const events: Array<{ type: string; error?: string }> = []
  const sm = new SessionManager()
  Object.assign(sm as unknown as Record<string, unknown>, {
    decisionFeatureActive: () => false, persistSession: () => {}, sendEvent: (event: { type: string; error?: string }) => { events.push(event) }, sendMessage: async () => {},
  })
  const managed = createManagedSession({ id: 's1', name: 's1' }, { id: 'ws-1', name: 'Night', rootPath, createdAt: Date.now() } as never, { messagesLoaded: true })
  managed.pendingAuthRequest = { type: 'credential', requestId: 'cred-1', sessionId: 's1', sourceSlug: source.slug, sourceName: source.name, mode } as AuthRequest
  managed.pendingAuthRequestId = 'cred-1'
  ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set('s1', managed)
  expect(await sm.respondToCredential('s1', 'cred-1', { type: 'credential', cancelled: false, ...response })).toBe(true)
  const error = events.find(e => e.type === 'auth_completed')?.error
  return error ?? getSourceCredentialManager().getApiCredential(loadSource(rootPath, source.slug)!)
}

it('a key entered on the card is the one the source sends, in either layout of a workspace', async () => {
  // Made today: the data in `.nexgile` inside the folder. Older ones keep it in the folder itself.
  for (const root of [join(folder, 'night', WORKSPACE_DATA_DIR), join(folder, 'old')]) {
    expect(await enterOnCard(root, 'bearer', { value: `key-of-${basename(root)}` })).toBe(`key-of-${basename(root)}`)
    expect(await enterOnCard(root, 'header', { value: 'k2' })).toBe('k2')
    expect(await enterOnCard(root, 'basic', { username: 'night', password: 'p' })).toEqual({ username: 'night', password: 'p' })
  }
})

it('a key that no header can hold is refused where it was entered, and is not saved', async () => {
  const root = join(folder, 'late', WORKSPACE_DATA_DIR)
  const refused = 'Character 7 of this key cannot be sent: a key has no line breaks, curly quotes or letters of other alphabets. Copy it again from where you got it.'
  expect(await enterOnCard(root, 'bearer', { value: 'token-夜' })).toBe(refused)
  expect(await enterOnCard(root, 'header', { value: 'token-\u201d' })).toBe(refused)
  expect(await getSourceCredentialManager().getApiCredential(loadSource(root, 'search-bearer')!)).toBeNull()
  // A name and password are encoded before they are sent
  expect(await enterOnCard(root, 'basic', { username: 'nacht', password: '夜' })).toEqual({ username: 'nacht', password: '夜' })
})

// Found in #1112: a cloud workspace stops after five idle minutes, for example while the person looks for the key. The
// card was still in the chat afterwards, and said "Saving..." for good: the request was only known in memory.
it('a card still takes the key after the workspace was stopped, or after the agent asked again', async () => {
  const root = join(folder, 'woken', WORKSPACE_DATA_DIR)
  const card = async (name: string) => {
    const source = await createSource(root, {
      name, provider: 'stock', type: 'api', api: { baseUrl: 'http://127.0.0.1:9/', authType: 'header', headerName: 'X-Key' },
    })
    return {
      source,
      message: {
        id: `m-${source.slug}`, role: 'auth-request', content: '', timestamp: 1, authRequestId: `cred-${source.slug}`, authRequestType: 'credential',
        authSourceSlug: source.slug, authSourceName: name, authStatus: 'pending', authCredentialMode: 'header', authHeaderName: 'X-Key',
      } as Message,
    }
  }
  const [first, second] = [await card('First'), await card('Second')]
  const told: string[] = []
  const sm = new SessionManager()
  Object.assign(sm as unknown as Record<string, unknown>, {
    decisionFeatureActive: () => false, persistSession: () => {}, sendEvent: () => {}, sendMessage: async (_id: string, text: string) => { told.push(text) },
  })
  const managed = createManagedSession({ id: 's1', name: 's1' }, { id: 'ws-1', name: 'Night', rootPath: root, createdAt: Date.now() } as never, { messagesLoaded: true })
  managed.messages = [first.message, second.message]
  ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set('s1', managed)
  // The agent asks for another source's sign-in meanwhile, which only the memory knows
  const signIn = { type: 'oauth', requestId: 'oauth-1', sessionId: 's1', sourceSlug: 'other', sourceName: 'Other' } as AuthRequest
  managed.pendingAuthRequest = signIn
  managed.pendingAuthRequestId = 'oauth-1'

  expect(await sm.respondToCredential('s1', 'cred-first', { type: 'credential', cancelled: false, value: 'k1' })).toBe(true)
  expect(await getSourceCredentialManager().getApiCredential(loadSource(root, 'first')!)).toBe('k1')
  expect(first.message.authStatus).toBe('completed')
  expect(managed.pendingAuthRequest).toBe(signIn)

  expect(await sm.respondToCredential('s1', 'cred-second', { type: 'credential', cancelled: true })).toBe(true)
  expect(second.message.authStatus).toBe('cancelled')
  expect(told).toEqual(['Authentication completed for first. Credentials have been saved.', 'Authentication cancelled for second.'])

  // Answered already: a second window's answer changes nothing
  expect(await sm.respondToCredential('s1', 'cred-first', { type: 'credential', cancelled: false, value: 'k2' })).toBe(false)
  expect(await getSourceCredentialManager().getApiCredential(loadSource(root, 'first')!)).toBe('k1')
})
