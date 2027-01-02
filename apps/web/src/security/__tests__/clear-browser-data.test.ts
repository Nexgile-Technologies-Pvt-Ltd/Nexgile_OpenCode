/**
 * What sign-out removes from the browser (WEB-10 step 11, src/security/clear-browser-data.ts), with
 * stub storages: the shared app's keys go except the theme, the web app's own choices stay, the
 * tab's storage goes except a pending invitation, and every cache goes.
 */
import { describe, expect, test } from 'bun:test'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { PENDING_INVITATION_KEY } from '../../shell/invite-token'
import { offlineDatabaseName } from '@nexgile/spec-editor'
import { recentKey } from '../../specs/home/recent'
import { KEPT_HASH_KEY } from '../../shell/kept-hash'
import { CHATS_DATABASE, CHATS_STORE, clearWorkspaceDataFromBrowser, COMMENT_DRAFT_PREFIX, forgetChats, hasChats, keepOnlyFor, KEPT_ANSWERS_PREFIX, KEPT_CHAT_KEY, KEPT_TYPING_PREFIX, NEW_CHANGE_PREFIX, OFFLINE_PERSON_KEY, PERSON_KEY, RECENT_LIST_PREFIX, RULE_GRADE_PREFIX, SHARED_APP_WORDS, STUDIO_DRAFTS_DATABASE, STUDIO_UNSENT_PREFIX, UPLOADS_DATABASE } from '../clear-browser-data'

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

  test('local: what somebody wrote for a change, and an answer about a rule that waited for a connection, go when they sign out', async () => {
    const all = { [`${NEW_CHANGE_PREFIX}u1.p1`]: '{"text":"Orders over 500 euros wait for a yes"}', [`${RULE_GRADE_PREFIX}u1.s1`]: '{"text":"A rule"}' }
    const local = storage(all)
    await clearWorkspaceDataFromBrowser({ local, session: null, caches: null, keepsUnsent: true })
    expect([...local.map.keys()]).toEqual(Object.keys(all))
    await clearWorkspaceDataFromBrowser({ local, session: null, caches: null })
    expect([...local.map.keys()]).toEqual([])
  })

  test('local: what was written in a workspace and not sent goes as the rest of the shared app does, also when a session ends by itself: it is not kept by person', async () => {
    const all = Object.fromEntries(SHARED_APP_WORDS.map(words => [words.endsWith(':') ? `${words}notes/plan.md` : words, 'Anna wrote this']))
    const local = storage({ ...all, 'nexgile-status-bar-visible': 'false' })
    await clearWorkspaceDataFromBrowser({ local, session: null, caches: null, keepsUnsent: true })
    expect([...local.map.keys()]).toEqual(['nexgile-status-bar-visible'])
  })

  test('somebody else signs in, and no page was open when the session before ended: what carries no name goes, what carries one waits, and so does the place that their link names', () => {
    const left = { 'craft-workspace-url-acme': '?session=1', 'nexgile-project-drafts': '{"x":{"name":"A secret plan"}}', 'craft-theme': '{}', [`${RECENT_LIST_PREFIX}u1.p1`]: '[]' }
    const local = storage({ ...left })
    const session = storage({ other: 'x', [`${KEPT_TYPING_PREFIX}u1.p1`]: '{}', [KEPT_HASH_KEY]: '{"to":"/o/a"}', [PENDING_INVITATION_KEY]: '{}' })
    const deps = { local, session, caches: null, drafts: null, worker: null }
    // a browser from before this was written down, then the same person again
    keepOnlyFor('u1', deps)
    keepOnlyFor('u1', deps)
    expect([...local.map.keys()]).toEqual([...Object.keys(left), PERSON_KEY])
    expect(session.map.size).toBe(4)
    keepOnlyFor('u2', deps)
    expect(Object.fromEntries(local.map)).toEqual({ 'craft-theme': '{}', [`${RECENT_LIST_PREFIX}u1.p1`]: '[]', [PERSON_KEY]: 'u2' })
    expect([...session.map.keys()].sort()).toEqual([KEPT_HASH_KEY, PENDING_INVITATION_KEY, `${KEPT_TYPING_PREFIX}u1.p1`].sort())
    const refuses = () => { throw new Error('refused') }
    expect(() => keepOnlyFor('u3', { ...deps, local: { ...local, getItem: refuses, setItem: refuses } })).not.toThrow()
  })

  test('local: whose browser it was goes with the sign-out', async () => {
    const local = storage({ [PERSON_KEY]: 'u1' })
    await clearWorkspaceDataFromBrowser({ local, session: null, caches: null })
    expect(local.map.size).toBe(0)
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

describe('the chats that are in this browser only', () => {
  Object.assign(globalThis, { IDBKeyRange })
  const withThem = (databases: IDBFactory, chats: ReadonlyArray<[owner: string, chat: string]>) => new Promise<void>((resolve, reject) => {
    const open = databases.open(CHATS_DATABASE, 1)
    open.onupgradeneeded = () => void open.result.createObjectStore(CHATS_STORE)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const tx = open.result.transaction(CHATS_STORE, 'readwrite')
      for (const key of chats) tx.objectStore(CHATS_STORE).put({ id: key[1] }, key)
      tx.oncomplete = () => { open.result.close(); resolve() }
    }
  })

  test('a sign-out leaves them, and whoever wants it takes their own with them, out of every organisation. Those of another person stay', async () => {
    const databases = new IDBFactory()
    await withThem(databases, [['u1/shop', 'a'], ['u1/office', 'b'], ['u10/shop', 'c'], ['u2/shop', 'd']])
    await clearWorkspaceDataFromBrowser({ local: null, session: null, caches: null, drafts: databases })
    expect(await hasChats('u1', databases)).toBe(true)
    await forgetChats('u1', databases)
    expect([await hasChats('u1', databases), await hasChats('u10', databases), await hasChats('u2', databases)]).toEqual([false, true, true])
  })

  test('where there are none, no database is made to look for them, and a browser that refuses has none', async () => {
    const databases = new IDBFactory()
    expect(await hasChats('u1', databases)).toBe(false)
    await forgetChats('u1', databases)
    expect(await databases.databases()).toEqual([])
    const refuses = { databases: () => Promise.reject(new DOMException('no', 'SecurityError')) } as unknown as IDBFactory
    expect(await hasChats('u1', refuses)).toBe(false)
    await forgetChats('u1', refuses)
  })
})
