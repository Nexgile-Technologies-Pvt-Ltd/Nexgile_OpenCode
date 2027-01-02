/**
 * Somebody does not belong to an organisation any longer and stays signed in for the others (END-5): what the browser kept of it goes, and
 * what it kept of the others, with what is not sent yet, stays. The features write it here themselves.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { IDBFactory, IDBKeyRange as KeyRange } from 'fake-indexeddb'
import { clearOfflineCopiesOf } from '@nexgile/spec-editor'
import { uploadKeeper } from '../../host/files/kept-uploads'
import { chatTabsKey } from '../../specs/agent/chat/history'
import { recentKey } from '../../specs/home/recent'
import { draftKeeper } from '../../studio/code/kept-drafts'
import { CHATS_DATABASE, KEPT_ANSWERS_PREFIX } from '../clear-browser-data'
import { forgetOrganisation, type ForgetDeps } from '../left-organisation'
import { Places, PLACES_PREFIX } from '../places'

const OLIVIA = '11111111-0000-4000-8000-000000000001'
const EDDIE = '11111111-0000-4000-8000-000000000002'
const ACME = '22222222-0000-4000-8000-00000000000a'
const GLOBEX = '22222222-0000-4000-8000-00000000000b'

const before = { range: globalThis.IDBKeyRange, databases: globalThis.indexedDB }
afterEach(() => { Object.assign(globalThis, { IDBKeyRange: before.range, indexedDB: before.databases }) })

function storage(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries))
  return {
    map,
    get length() { return map.size },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  }
}

function browser(over: Partial<ForgetDeps> = {}) {
  const databases = new IDBFactory()
  Object.assign(globalThis, { IDBKeyRange: KeyRange, indexedDB: databases })
  const deps = { local: storage(), session: storage(), databases, copies: clearOfflineCopiesOf, ...over }
  return { databases, deps }
}

const chats = (databases: IDBFactory, write?: [string, string][]) =>
  new Promise<string[]>((resolve, reject) => {
    const opening = databases.open(CHATS_DATABASE, 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore('threads')
    opening.onerror = () => reject(opening.error)
    opening.onsuccess = () => {
      const transaction = opening.result.transaction('threads', 'readwrite')
      const threads = transaction.objectStore('threads')
      for (const [owner, id] of write ?? []) threads.put({ id, turns: [{ question: 'What does Acme pay?', answer: '' }] }, [owner, id])
      const keys = threads.getAllKeys()
      transaction.oncomplete = () => {
        opening.result.close()
        resolve((keys.result as [string, string][]).map((key) => key.join(' ')))
      }
    }
  })

describe('what goes with an organisation', () => {
  test('chats, drafts and files on their way: its own, of this person; what is of another organisation or of somebody else stays', async () => {
    const { databases, deps } = browser()
    const all = [[OLIVIA, ACME], [OLIVIA, GLOBEX], [EDDIE, ACME]] as const
    await chats(databases, all.map(([userId, orgId]) => [`${userId}/${orgId}`, 'chat']))
    const uploads = all.map(([userId, orgId]) => uploadKeeper({ userId, orgId, workspaceId: 'refunds' }, { databases }))
    const drafts = all.map(([userId, orgId]) => draftKeeper({ userId, orgId, projectId: 'claims' }, { databases }))
    for (const [index, [, orgId]] of all.entries()) {
      await uploads[index]!.put({ id: `file-${index}`, folder: 'data', name: 'prices.csv', type: '', size: 9, lastModified: 1, job: { key: 'k', sha256: 'x' }, at: Date.now() } as never)
      await uploads[index]!.putFile(`file-${index}`, orgId as unknown as Blob)
      await drafts[index]!.keep({ id: `draft-${index}`, base: 1, changes: [['agent.yaml', 'typed']], at: Date.now() })
    }

    expect(await forgetOrganisation(OLIVIA, ACME, deps)).toBe(true)
    expect(await chats(databases)).toEqual([`${OLIVIA}/${GLOBEX} chat`, `${EDDIE}/${ACME} chat`])
    expect(await Promise.all(uploads.map(async (keeper) => (await keeper.list()).length))).toEqual([0, 1, 1])
    expect(await Promise.all(uploads.map((keeper, index) => keeper.file(`file-${index}`)))).toEqual([null, GLOBEX, ACME] as never)
    expect(await Promise.all(drafts.map(async (keeper) => (await keeper.list()).length))).toEqual([0, 1, 1])
  })

  test('the keys that name it, and in a list that names it only that part', async () => {
    const { deps } = browser()
    const project = 'p1'
    const local = storage({
      [recentKey({ userId: OLIVIA, orgId: ACME, projectId: project })]: '[{"title":"Prices of Acme"}]',
      [recentKey({ userId: OLIVIA, orgId: GLOBEX, projectId: project })]: '[{"title":"Prices of Globex"}]',
      [chatTabsKey({ userId: OLIVIA, orgId: ACME, projectId: project })]: '["c1"]',
      [`craft-workbench-layout:cloud/${ACME}/m/w/refunds`]: '{"tabs":["prices.csv"]}',
      [`${KEPT_ANSWERS_PREFIX}${OLIVIA}`]: JSON.stringify({ m1: { at: 1, orgId: ACME, draft: { text: 'We pay 20' } }, m2: { at: 1, orgId: GLOBEX, draft: { text: 'Not sent yet' } } }),
      'nexgile.list': JSON.stringify([ACME, GLOBEX]),
      'nexgile.only': JSON.stringify([{ orgId: ACME }]),
      'nexgile.words': `last ${ACME}`,
      'craft-theme': '"dark"',
      broken: '{',
    })
    const session = storage({ [`cowork-active/${OLIVIA}/${ACME}`]: 'chat', [`cowork-active/${OLIVIA}/${GLOBEX}`]: 'chat', 'nexgile.studio.places': `[["/o/acme",1,"${ACME}"]]` })
    expect(await forgetOrganisation(OLIVIA, ACME, { ...deps, local, session })).toBe(true)
    expect(Object.fromEntries(local.map)).toEqual({
      [recentKey({ userId: OLIVIA, orgId: GLOBEX, projectId: project })]: '[{"title":"Prices of Globex"}]',
      [`${KEPT_ANSWERS_PREFIX}${OLIVIA}`]: JSON.stringify({ m2: { at: 1, orgId: GLOBEX, draft: { text: 'Not sent yet' } } }),
      'nexgile.list': JSON.stringify([GLOBEX]),
      'craft-theme': '"dark"',
      broken: '{',
    })
    expect([...session.map.keys()]).toEqual([`cowork-active/${OLIVIA}/${GLOBEX}`, 'nexgile.studio.places'])
  })

  test('a browser that has none of the databases gets none, so the features make theirs as ever', async () => {
    const { databases, deps } = browser()
    expect(await forgetOrganisation(OLIVIA, ACME, deps)).toBe(true)
    expect(await databases.databases()).toEqual([])
    expect(await chats(databases, [[`${OLIVIA}/${GLOBEX}`, 'chat']])).toHaveLength(1)
  })

  test('what the browser refuses stops nothing else, and is said', async () => {
    const { databases, deps } = browser()
    await chats(databases, [[`${OLIVIA}/${ACME}`, 'chat']])
    const refused = { ...storage({ [`x.${ACME}`]: '1' }), removeItem: () => { throw new DOMException('denied', 'SecurityError') } }
    expect(await forgetOrganisation(OLIVIA, ACME, { ...deps, local: refused })).toBe(false)
    expect(await chats(databases)).toEqual([])
    expect(await forgetOrganisation(OLIVIA, ACME, { local: null, session: null, databases: null, copies: async () => { throw new Error('not asked') } })).toBe(true)
  })
})

function world() {
  const listeners = new Set<() => void>()
  let session: unknown = { state: 'loading', session: null, error: null }
  let guests: { status: string; items: { orgId: string }[] } = { status: 'unknown', items: [] }
  const calls: string[] = []
  const w = {
    kept: storage(),
    calls,
    /** What the service would answer about guest stays now. */
    guestOf: [] as string[],
    isAway: false,
    isForgotten: true,
    tell: async () => { for (const listener of listeners) listener(); await places.look() },
    me: (orgs: string[], userId = OLIVIA) => { session = { state: 'signed-in', session: { user: { id: userId }, memberships: orgs.map((orgId) => ({ orgId })) }, error: null }; return w.tell() },
    /** The page is loaded again: it has asked for no guest stays yet. */
    load: (orgs: string[]) => { guests = { status: 'unknown', items: [] }; return w.me(orgs) },
    out: () => { session = { state: 'signed-out', session: null, error: null }; return w.tell() },
    known: (userId = OLIVIA) => JSON.parse(w.kept.getItem(PLACES_PREFIX + userId) ?? '[]') as string[],
  }
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener) }
  const places = new Places({
    session: { snapshot: () => session, subscribe } as never,
    guests: {
      subscribe,
      snapshot: () => guests,
      refresh: async () => {
        calls.push('guests?')
        guests = w.isAway ? { status: 'error', items: guests.items } : { status: 'ready', items: w.guestOf.map((orgId) => ({ orgId })) }
        // as the store does: whoever listens hears of each answer, also of one that failed
        for (const listener of listeners) listener()
        return guests
      },
    } as never,
    storage: w.kept,
    forget: async (userId, orgId) => { calls.push(`forget ${userId === OLIVIA ? 'Olivia' : 'Eddie'} ${orgId === ACME ? 'Acme' : 'Globex'}`); return w.isForgotten },
  })
  places.watch()
  return w
}

describe('when it goes', () => {
  test('with the first answer that lacks an organisation that the browser knew, and only once', async () => {
    const w = world()
    await w.me([ACME, GLOBEX])
    expect([w.known(), w.calls]).toEqual([[ACME, GLOBEX], []])
    await w.me([GLOBEX])
    await w.me([GLOBEX])
    expect([w.known(), w.calls]).toEqual([[GLOBEX], ['guests?', 'forget Olivia Acme']])
  })

  test('also the last one, and after a sign-out with the next sign-in', async () => {
    const w = world()
    await w.me([ACME])
    await w.out()
    expect(w.known()).toEqual([ACME])
    await w.me([])
    expect([w.known(), w.calls]).toEqual([[], ['guests?', 'forget Olivia Acme']])
  })

  test('not for whoever is a guest there now, and when that ends too', async () => {
    const w = world()
    await w.me([ACME, GLOBEX])
    w.guestOf = [ACME]
    await w.me([GLOBEX])
    expect([w.known().sort(), w.calls]).toEqual([[ACME, GLOBEX], ['guests?']])
    w.guestOf = []
    await w.load([GLOBEX])
    expect([w.known(), w.calls.slice(1)]).toEqual([[GLOBEX], ['guests?', 'forget Olivia Acme']])
  })

  test('not while nobody can say it, and again when something was left', async () => {
    const w = world()
    await w.me([ACME, GLOBEX])
    w.isAway = true
    await w.me([GLOBEX])
    expect([w.known(), w.calls]).toEqual([[ACME, GLOBEX], ['guests?']])
    w.isAway = false
    w.isForgotten = false
    await w.me([GLOBEX])
    expect([w.known().sort(), w.calls.slice(1)]).toEqual([[ACME, GLOBEX], ['guests?', 'forget Olivia Acme']])
    w.isForgotten = true
    await w.load([GLOBEX])
    expect([w.known(), w.calls.slice(3)]).toEqual([[GLOBEX], ['guests?', 'forget Olivia Acme']])
  })

  test('one person’s organisations say nothing about those of another one at the same computer', async () => {
    const w = world()
    await w.me([ACME])
    await w.out()
    await w.me([GLOBEX], EDDIE)
    expect([w.known(), w.known(EDDIE), w.calls]).toEqual([[ACME], [GLOBEX], []])
  })
})
