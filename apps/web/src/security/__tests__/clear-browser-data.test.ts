/**
 * What sign-out removes from the browser (WEB-10 step 11, src/security/clear-browser-data.ts), with
 * stub storages: the shared app's keys go except the theme, the web app's own choices stay, the
 * tab's storage goes except a pending invitation, and every cache goes.
 */
import { describe, expect, test } from 'bun:test'
import { PENDING_INVITATION_KEY } from '../../shell/invite-token'
import { offlineDatabaseName } from '@nexgile/spec-editor'
import { recentKey } from '../../specs/home/recent'
import { clearWorkspaceDataFromBrowser, COMMENT_DRAFT_PREFIX, KEPT_ANSWERS_PREFIX, KEPT_CHAT_KEY, KEPT_TYPING_PREFIX, OFFLINE_PERSON_KEY, STUDIO_DRAFTS_DATABASE, STUDIO_UNSENT_PREFIX, UPLOADS_DATABASE } from '../clear-browser-data'

/** A Map behind the Storage interface. */
function storage(entries: Record<string, string>, options: { refuse?: boolean } = {}) {
  const map = new Map(Object.entries(entries))
  const check = () => { if (options.refuse) throw new DOMException('denied', 'SecurityError') }
  return {
    map,
    get length() { check(); return map.size },
    key: (index: number) => { check(); return [...map.keys()][index] ?? null },
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
  }
}

function cacheStorage(names: string[], options: { refuse?: boolean } = {}) {
  const left = new Set(names)
  return {
    left,
    keys: async () => { if (options.refuse) throw new DOMException('denied', 'SecurityError'); return [...left] },
    delete: async (name: string) => left.delete(name),
  }
}

describe('clearWorkspaceDataFromBrowser', () => {
  test('local: every craft- key but craft-theme; the web app\'s own choices and other keys stay', async () => {
    const local = storage({
      'craft-theme': 'dark',
      'craft-pages': '[...]',
      'craft-editor-position': '{}',
      'craft-sidebar-position': '1',
      'craft-draft:ws1:session9': 'half a message',
      'nexgile.web.notifications.v1': '"granted"',
      'nexgile.web.crashReporting.v1': '"denied"',
      i18nextLng: 'en',
    })
    const cleared = await clearWorkspaceDataFromBrowser({ local: local, session: null, caches: null })
    expect([...local.map.keys()].sort()).toEqual(['craft-theme', 'i18nextLng', 'nexgile.web.crashReporting.v1', 'nexgile.web.notifications.v1'])
    expect(cleared).toEqual({ localKeys: 4, sessionKeys: 0, caches: 0 })
  })

  test('local: answers to an agent\'s questions that were not sent go when the person signs out, not when a session ends', async () => {
    const key = `${KEPT_ANSWERS_PREFIX}u1`
    const ended = storage({ [key]: '{}' })
    await clearWorkspaceDataFromBrowser({ local: ended, session: null, caches: null, keepsUnsent: true })
    expect([...ended.map.keys()]).toEqual([key])
    await clearWorkspaceDataFromBrowser({ local: ended, session: null, caches: null })
    expect([...ended.map.keys()]).toEqual([])
  })

  test('session: everything but a pending invitation', async () => {
    const session = storage({ [PENDING_INVITATION_KEY]: '{"token":"t","savedAt":1}', 'artifacts-gallery:ws1': '{}', other: 'x' })
    const cleared = await clearWorkspaceDataFromBrowser({ local: null, session: session, caches: null })
    expect([...session.map.keys()]).toEqual([PENDING_INVITATION_KEY])
    expect(cleared.sessionKeys).toBe(2)
  })

  test("IndexedDB: only what Studio's code editor kept and the files that are on their way, and nobody waits for another tab that still has it open", async () => {
    const asked: string[] = []
    const databases = (answer: 'onsuccess' | 'onblocked' | 'onerror') => ({
      deleteDatabase(name: string) {
        asked.push(name)
        const request = {} as IDBOpenDBRequest
        queueMicrotask(() => (request[answer] as unknown as () => void)())
        return request
      },
    })
    for (const answer of ['onsuccess', 'onblocked', 'onerror'] as const) await clearWorkspaceDataFromBrowser({ local: null, session: null, caches: null, drafts: databases(answer) })
    expect(asked).toEqual([1, 2, 3].flatMap(() => [STUDIO_DRAFTS_DATABASE, UPLOADS_DATABASE]))
    await clearWorkspaceDataFromBrowser({ local: null, session: null, caches: null, drafts: { deleteDatabase: () => { throw new DOMException('denied', 'SecurityError') } } })
  })

  test('IndexedDB: signing out deletes the offline copy of every spec document, whichever page the person is on', async () => {
    const left = new Set([offlineDatabaseName('u1', 'd1'), offlineDatabaseName('u1', 'd2'), STUDIO_DRAFTS_DATABASE, 'another-app'])
    const databases = {
      databases: async () => [...left].map(name => ({ name, version: 1 })),
      deleteDatabase(name: string) {
        const request = {} as IDBOpenDBRequest
        queueMicrotask(() => { left.delete(name); (request.onsuccess as unknown as () => void)() })
        return request
      },
    }
    // The session ended by itself: the session store passes no databases, so that the person's unsent words stay
    await clearWorkspaceDataFromBrowser({ local: null, session: null, caches: null, drafts: null, keepsUnsent: true })
    expect(left.size).toBe(4)
    await clearWorkspaceDataFromBrowser({ local: null, session: null, caches: null, drafts: databases })
    expect([...left]).toEqual(['another-app'])
    // A browser that cannot list them, or refuses to, still loses the drafts
    const asked: string[] = []
    const refusing = { ...databases, databases: async () => { throw new DOMException('denied', 'SecurityError') }, deleteDatabase: (name: string) => { asked.push(name); return databases.deleteDatabase(name) } }
    await clearWorkspaceDataFromBrowser({ local: null, session: null, caches: null, drafts: refusing })
    expect(asked).toEqual([STUDIO_DRAFTS_DATABASE, UPLOADS_DATABASE])
  })

  test('local: the titles of what somebody opened last go when they sign out, and stay when the session ended by itself', async () => {
    const recent = recentKey({ userId: 'u1', orgId: 'o1', projectId: 'p1' })
    const entries = { [recent]: '[{"label":"A new price list: Requirements"}]', [OFFLINE_PERSON_KEY]: 'u1', 'nexgile.specs.agentDrawer': '{"open":true}' }
    const ended = storage(entries)
    await clearWorkspaceDataFromBrowser({ local: ended, session: null, caches: null, drafts: null, keepsUnsent: true })
    expect([...ended.map.keys()]).toEqual(Object.keys(entries))
    const signedOut = storage(entries)
    await clearWorkspaceDataFromBrowser({ local: signedOut, session: null, caches: null, drafts: null })
    expect([...signedOut.map.keys()]).toEqual(['nexgile.specs.agentDrawer'])
  })

  test('session: what somebody typed and did not send goes when they sign out, and stays when the session ended by itself', async () => {
    const unsent = { [`${KEPT_TYPING_PREFIX}u1`]: '{}', [KEPT_CHAT_KEY]: '{}', [`${STUDIO_UNSENT_PREFIX}u1.rules`]: '"x"' }
    const entries = { ...unsent, [`${COMMENT_DRAFT_PREFIX}d1.new`]: 'of nobody', other: 'x' }
    const ended = storage(entries)
    await clearWorkspaceDataFromBrowser({ local: null, session: ended, caches: null, drafts: null, keepsUnsent: true })
    expect(Object.fromEntries(ended.map)).toEqual(unsent)
    const signedOut = storage(entries)
    await clearWorkspaceDataFromBrowser({ local: null, session: signedOut, caches: null, drafts: null })
    expect(signedOut.map.size).toBe(0)
  })

  test('Cache Storage: every cache', async () => {
    const caches = cacheStorage(['workbox-precache', 'images'])
    const cleared = await clearWorkspaceDataFromBrowser({ local: null, session: null, caches })
    expect(caches.left.size).toBe(0)
    expect(cleared.caches).toBe(2)
  })

  test('messages (EVR-1): a sign-out takes them off the screen and gives the address up; a session that ended by itself leaves both', async () => {
    const world = (unsubscribe: () => Promise<unknown> = async () => true) => {
      const did: string[] = []
      const worker = { getNotifications: async () => [{ close: () => void did.push('closed') }], pushManager: { getSubscription: async () => ({ unsubscribe: () => (did.push('given up'), unsubscribe()) }) } }
      return { did, clear: (keepsUnsent: boolean) => clearWorkspaceDataFromBrowser({ local: null, session: null, caches: null, drafts: null, worker, keepsUnsent }) }
    }
    const out = world()
    await out.clear(false)
    expect(out.did).toEqual(['closed', 'given up'])
    const ended = world()
    await ended.clear(true)
    expect(ended.did).toEqual([])
    // a push service that refuses, one that never answers, a worker without either, and none
    await world(async () => Promise.reject(new Error('no'))).clear(false)
    const began = Date.now()
    await world(() => new Promise(() => undefined)).clear(false)
    expect(Date.now() - began).toBeLessThan(3_000)
    for (const worker of [{}, null, { getNotifications: async () => Promise.reject(new Error('no')) }]) await clearWorkspaceDataFromBrowser({ local: null, session: null, caches: null, drafts: null, worker })
  })

  test('a storage that refuses does not stop the others, and nothing throws', async () => {
    const session = storage({ a: '1' })
    const caches = cacheStorage(['c'])
    const cleared = await clearWorkspaceDataFromBrowser({ local: storage({ 'craft-pages': 'x' }, { refuse: true }), session: session, caches })
    expect(cleared).toEqual({ localKeys: 0, sessionKeys: 1, caches: 1 })
    expect(await clearWorkspaceDataFromBrowser({ local: null, session: null, caches: cacheStorage(['c'], { refuse: true }) })).toEqual({ localKeys: 0, sessionKeys: 0, caches: 0 })
  })

  test('without a window (a test, a worker) it does nothing', async () => {
    expect(await clearWorkspaceDataFromBrowser()).toEqual({ localKeys: 0, sessionKeys: 0, caches: 0 })
  })
})
