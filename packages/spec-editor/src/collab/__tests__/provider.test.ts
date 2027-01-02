/**
 * SPC-02 step 12: the browser provider against an in-memory server that speaks the socket's protocol (the real
 * server's tests are in apps/platform-api/src/specs/collab/__tests__). IndexedDB is fake-indexeddb.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb'
import { PREFERRED_TRIM_SIZE } from 'y-indexeddb'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import * as Y from 'yjs'
import type { SpecDocumentKind } from '../../kinds.ts'
import { SPEC_COLLAB_FIELD, yjsAdapter } from '../adapter.ts'
import {
  COLLAB_CLOSE,
  COLLAB_MESSAGE,
  OFFLINE_MERGE_EVERY_MS,
  backoffDelay,
  clearOfflineCopies,
  clearOfflineCopiesOf,
  createCollabProvider,
  offlineDatabaseName,
  type CollabProvider,
  type CollabProviderOptions,
  type CollabSocket,
  type CollabStatus,
  type CollabTicket,
} from '../provider.ts'

const KIND: SpecDocumentKind = 'design'
const SEED = '# Design\n\nThe first line.\n'
const DOC_ID = '0b8f7a64-3c1e-4d2a-9f00-1a2b3c4d5e6f'
const USER = 'c1d2e3f4-0000-4000-8000-000000000001'

const g = globalThis as Record<string, unknown>
const saved = { indexedDB: g['indexedDB'], IDBKeyRange: g['IDBKeyRange'] }
beforeAll(() => {
  g['indexedDB'] = new IDBFactory()
  g['IDBKeyRange'] = IDBKeyRange
})
afterAll(() => {
  g['indexedDB'] = saved.indexedDB
  g['IDBKeyRange'] = saved.IDBKeyRange
})

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

async function until(check: () => boolean, what: string, ms = 3000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await tick(2)
  }
}

const md = (doc: Y.Doc) => yjsAdapter.toMarkdown(doc, KIND)
const append = (doc: Y.Doc, line: string) => yjsAdapter.applyMarkdown(doc, `${md(doc)}\n${line}\n`, KIND, 'editor')

function frame(write: (e: encoding.Encoder) => void): ArrayBuffer {
  const e = encoding.createEncoder()
  write(e)
  return encoding.toUint8Array(e).slice().buffer
}

/** The server side of the socket, in memory: one document, its access and the protocol of room.ts. */
class FakeServer {
  doc = yjsAdapter.fromMarkdown(SEED, KIND)
  access: 'write' | 'read' = 'write'
  ticketError: unknown = null
  tickets = 0
  /** Updates applied from clients. */
  applied = 0
  /** Updates from clients are dropped (a lock, SPC-02 step 5). */
  dropUpdates = false
  /** Why a read connection is read-only: room.ts sends it after `read-only`. `null` sends none (an older server). */
  readReason: string | null = 'role'
  sockets: FakeSocket[] = []
  /** The room refuses the next connections with this close code before they sync (rights lost meanwhile). */
  closeOnOpen: number | null = null
  constructor() {
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      for (const s of this.sockets) if (s !== origin && s.readyState === 1) s.deliver(frame((e) => (encoding.writeVarUint(e, COLLAB_MESSAGE.sync), encoding.writeVarUint(e, 2), encoding.writeVarUint8Array(e, update))))
    })
  }
  getTicket = async (): Promise<CollabTicket> => {
    this.tickets++
    if (this.ticketError) throw this.ticketError
    return { ticket: 't'.repeat(43), url: 'ws://localhost:5180/api/v1/orgs/o/collab', access: this.access, offlineMaxDays: 14 }
  }
  createSocket = (url: string): CollabSocket => {
    const s = new FakeSocket(this, url)
    this.sockets.push(s)
    const refuse = this.closeOnOpen
    setTimeout(() => (refuse === null ? s.accept() : s.serverClose(refuse)), 1)
    return s
  }
  open(): FakeSocket[] {
    return this.sockets.filter((s) => s.readyState === 1)
  }
  /** The server closes every open socket with `code`. */
  closeAll(code: number): void {
    for (const s of this.open()) s.serverClose(code)
  }
  /** The server changes the access of every open socket, as room.ts does on a role change or OPS-16's kill switch. */
  setAccess(access: 'write' | 'read', reason: string | null = 'role'): void {
    this.access = access
    this.readReason = reason
    for (const s of this.open()) {
      s.access = access
      s.deliver(accessFrame(access, reason))
    }
  }
}

function accessFrame(access: 'write' | 'read', reason: string | null): ArrayBuffer {
  return frame((e) => {
    encoding.writeVarUint(e, COLLAB_MESSAGE.access)
    encoding.writeVarString(e, access === 'write' ? 'write' : 'read-only')
    if (access === 'write') encoding.writeVarString(e, 'granted')
    else if (reason !== null) encoding.writeVarString(e, reason)
  })
}

class FakeSocket implements CollabSocket {
  binaryType = 'blob'
  readyState = 0
  onopen: CollabSocket['onopen'] = null
  onmessage: CollabSocket['onmessage'] = null
  onclose: CollabSocket['onclose'] = null
  onerror: CollabSocket['onerror'] = null
  access: 'write' | 'read'
  constructor(
    readonly server: FakeServer,
    readonly url: string,
  ) {
    this.access = server.access
  }
  accept(): void {
    if (this.readyState !== 0) return
    this.readyState = 1
    // room.join: access, then the server's state vector
    this.deliver(accessFrame(this.access, this.server.readReason))
    this.deliver(frame((e) => (encoding.writeVarUint(e, COLLAB_MESSAGE.sync), encoding.writeVarUint(e, 0), encoding.writeVarUint8Array(e, Y.encodeStateVector(this.server.doc)))))
    this.onopen?.({})
  }
  deliver(data: ArrayBuffer): void {
    setTimeout(() => {
      if (this.readyState === 1) this.onmessage?.({ data })
    }, 0)
  }
  /** What the page said, in its order: `sync` with its step, or `awareness`. */
  readonly heard: string[] = []
  /** How often the page spoke on a connection that was gone. */
  intoNothing = 0
  send(data: Uint8Array): void {
    if (this.readyState === 0) throw new Error('send on a socket that is not open yet')
    // a browser drops it and writes a line into the console: the page is told nothing
    if (this.readyState !== 1) return void this.intoNothing++
    const d = decoding.createDecoder(data)
    const type = decoding.readVarUint(d)
    this.heard.push(type === COLLAB_MESSAGE.sync ? `sync ${decoding.peekVarUint(d)}` : 'awareness')
    if (type !== COLLAB_MESSAGE.sync) return
    const kind = decoding.readVarUint(d)
    const payload = decoding.readVarUint8Array(d)
    if (kind === 0) {
      const update = Y.encodeStateAsUpdate(this.server.doc, payload)
      this.deliver(frame((e) => (encoding.writeVarUint(e, COLLAB_MESSAGE.sync), encoding.writeVarUint(e, 1), encoding.writeVarUint8Array(e, update))))
      return
    }
    if (this.access !== 'write') throw new Error('a read connection sent an update')
    if (this.server.dropUpdates) return
    this.server.applied++
    Y.applyUpdate(this.server.doc, payload, this)
  }
  close(): void {
    this.readyState = 3
  }
  serverClose(code: number): void {
    this.readyState = 3
    setTimeout(() => this.onclose?.({ code, reason: '' }), 0)
  }
}

const providers: CollabProvider[] = []
afterEach(() => {
  for (const p of providers.splice(0)) p.destroy()
})

function start(server: FakeServer, extra: Partial<CollabProviderOptions> = {}) {
  const statuses: CollabStatus[] = []
  const replaced: Y.Doc[] = []
  const provider = createCollabProvider({
    documentId: DOC_ID,
    doc: extra.doc ?? new Y.Doc(),
    getTicket: server.getTicket,
    createSocket: server.createSocket,
    kind: KIND,
    backoff: { minMs: 5, maxMs: 20 },
    onStatus: (s) => statuses.push(s),
    onDocReplaced: (d) => replaced.push(d),
    ...extra,
  })
  providers.push(provider)
  return { provider, statuses, replaced }
}

/** The first text of a document's fragment (a paragraph's or a heading's), where typing goes. */
function firstText(doc: Y.Doc): Y.XmlText {
  const walk = (node: Y.XmlFragment | Y.XmlElement): Y.XmlText | null => {
    for (const child of node.toArray()) {
      if (child instanceof Y.XmlText) return child
      const found = child instanceof Y.XmlElement ? walk(child) : null
      if (found) return found
    }
    return null
  }
  const found = walk(doc.getXmlFragment(SPEC_COLLAB_FIELD))
  if (!found) throw new Error('no text in the document')
  return found
}

/** Records in an offline copy's update store (y-indexeddb keeps one per update until it merges them). */
function storedRecords(name: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const open = (g['indexedDB'] as InstanceType<typeof IDBFactory>).open(name)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const count = db.transaction('updates', 'readonly').objectStore('updates').count()
      count.onsuccess = () => {
        db.close()
        resolve(count.result)
      }
      count.onerror = () => {
        db.close()
        reject(count.error)
      }
    }
  })
}

async function databases(): Promise<string[]> {
  const idb = g['indexedDB'] as { databases(): Promise<{ name?: string }[]> }
  return (await idb.databases()).map((d) => d.name ?? '').sort()
}

describe('backoff', () => {
  it('doubles from 1 s up to 30 s, in the upper half of each step, never under 1 s', () => {
    const low = [0, 1, 2, 3, 4, 5, 6, 7].map((a) => backoffDelay(a, 1000, 30_000, () => 0))
    const high = [0, 1, 2, 3, 4, 5, 6, 7].map((a) => backoffDelay(a, 1000, 30_000, () => 1))
    expect(low).toEqual([1000, 1000, 2000, 4000, 8000, 15000, 15000, 15000])
    expect(high).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000])
    expect(backoffDelay(500, 1000, 30_000, () => 1)).toBe(30_000)
  })

  it('asks for a new ticket on every attempt while the server cannot be reached', async () => {
    const server = new FakeServer()
    server.ticketError = new TypeError('fetch failed')
    const { provider, statuses } = start(server)
    await until(() => server.tickets >= 4, 'four ticket requests')
    expect(provider.status()).toBe('offline')
    expect(statuses[0]).toBe('offline')
    server.ticketError = null
    await until(() => provider.status() === 'synced', 'synced')
    expect(md(provider.doc())).toBe(SEED)
  })
})

describe('sync', () => {
  it('connecting, connected, synced: the server copy arrives', async () => {
    const server = new FakeServer()
    const { provider, statuses } = start(server)
    expect(provider.status()).toBe('connecting')
    await until(() => provider.status() === 'synced', 'synced')
    expect(statuses).toEqual(['connected', 'synced'])
    expect(md(provider.doc())).toBe(SEED)
    expect(provider.pendingUpdates()).toBe(0)
    expect(server.sockets[0]!.url).toBe(`ws://localhost:5180/api/v1/orgs/o/collab?ticket=${'t'.repeat(43)}&documentId=${DOC_ID}`)
  })

  it('an edit with no origin (a script rather than the editor), without an offline copy, is sent too', async () => {
    const server = new FakeServer()
    const { provider } = start(server)
    await until(() => provider.status() === 'synced', 'synced')
    const p = new Y.XmlElement('paragraph')
    p.insert(0, [new Y.XmlText('Typed by a script.')])
    provider.doc().getXmlFragment(SPEC_COLLAB_FIELD).push([p])
    await until(() => md(server.doc).includes('Typed by a script.'), 'on the server')
    expect(provider.pendingUpdates()).toBe(0)
  })

  it('what the server holds and cannot store is not called stored, until it is, or until the connection is a new one', async () => {
    const server = new FakeServer()
    const { provider, statuses } = start(server)
    await until(() => provider.status() === 'synced', 'synced')
    expect(provider.isStoredLate()).toBe(false)
    const say = (isStored: boolean) => server.open()[0]!.deliver(frame((e) => (encoding.writeVarUint(e, COLLAB_MESSAGE.stored), encoding.writeVarUint(e, isStored ? 1 : 0))))
    const heard = statuses.length
    say(false)
    await until(() => provider.isStoredLate(), 'late')
    say(false)
    say(true)
    await until(() => !provider.isStoredLate(), 'stored')
    // the page hears of both, and of nothing twice
    expect(statuses.slice(heard)).toEqual(['synced', 'synced'])
    say(false)
    await until(() => provider.isStoredLate(), 'late again')
    server.closeAll(4503)
    await until(() => !provider.isStoredLate(), 'the connection is gone')
    await until(() => provider.status() === 'synced', 'synced again')
    expect(provider.isStoredLate()).toBe(false)
    // a message that a later server knows is left out
    server.open()[0]!.deliver(frame((e) => encoding.writeVarUint(e, 77)))
    append(provider.doc(), 'After it.')
    await until(() => md(server.doc).includes('After it.'), 'on the server')
  })

  it('two writers through the server reach the same text', async () => {
    const server = new FakeServer()
    const a = start(server).provider
    const b = start(server).provider
    await until(() => a.status() === 'synced' && b.status() === 'synced', 'both synced')
    append(a.doc(), 'From A.')
    append(b.doc(), 'From B.')
    await until(() => md(a.doc()) === md(b.doc()) && md(a.doc()).includes('From A.') && md(a.doc()).includes('From B.'), 'the same text')
    expect(md(server.doc)).toBe(md(a.doc()))
  })

  it('offline: edits wait, count as pending and go out after the reconnect', async () => {
    const server = new FakeServer()
    const { provider, statuses } = start(server)
    await until(() => provider.status() === 'synced', 'synced')
    server.closeAll(1006)
    await until(() => provider.status() === 'offline', 'offline')
    // the next connect is refused for a while
    server.ticketError = new TypeError('fetch failed')
    append(provider.doc(), 'Written offline.')
    append(provider.doc(), 'And again.')
    expect(provider.pendingUpdates()).toBe(2)
    expect(md(server.doc)).not.toContain('Written offline.')
    server.ticketError = null
    // the edits can reach the server before its answer to the state vector turns the provider synced
    await until(() => md(server.doc).includes('And again.') && provider.status() === 'synced', 'the edits on the server')
    expect(provider.pendingUpdates()).toBe(0)
    expect(statuses.filter((s) => s === 'synced').length).toBe(2)
  })

  it('who is here is said after a reconnect too when somebody wrote under the number of this page', async () => {
    const server = new FakeServer()
    const { provider, statuses } = start(server)
    provider.awareness.setLocalState({ user: { name: 'Ana' } })
    await until(() => provider.status() === 'synced', 'synced')
    const mine = provider.doc().clientID
    const other = new Y.Doc()
    other.clientID = mine
    Y.applyUpdate(other, Y.encodeStateAsUpdate(server.doc))
    append(other, 'Under a number of somebody else.')
    Y.applyUpdate(server.doc, Y.encodeStateAsUpdate(other))
    await until(() => md(provider.doc()).includes('somebody else'), 'the text')
    // Yjs gives this page another number, so its own words are never taken for theirs
    expect(provider.doc().clientID).not.toBe(mine)
    server.closeAll(1006)
    await until(() => statuses.filter((status) => status === 'synced').length === 2, 'synced again')
    expect(server.open()[0]!.heard).toContain('awareness')
    append(provider.doc(), 'And my own.')
    await until(() => md(server.doc).includes('And my own.'), 'the server has it')
  })

  it('a read connection sends nothing and reports read-only', async () => {
    const server = new FakeServer()
    server.access = 'read'
    const { provider } = start(server)
    await until(() => provider.status() === 'read-only', 'read-only')
    expect(md(provider.doc())).toBe(SEED)
    append(server.doc, 'From the server.')
    await until(() => md(provider.doc()).includes('From the server.'), 'the server edit')
    expect(server.applied).toBe(0)
  })
})

describe('offline copy', () => {
  it('keeps edits across a reload and a 401 (signed-out), then sends them for the same person', async () => {
    const server = new FakeServer()
    const offline = { storage: 'indexeddb' as const, userId: USER }
    const first = start(server, { offline }).provider
    await until(() => first.status() === 'synced', 'synced')
    server.closeAll(1006)
    server.ticketError = Object.assign(new Error('signed out'), { status: 401 })
    await until(() => first.status() === 'signed-out', 'signed-out')
    append(first.doc(), 'Kept on this device.')
    await tick(20)
    first.destroy()
    expect(await databases()).toContain(offlineDatabaseName(USER, DOC_ID))

    // signed in again (the same person), a new page load
    server.ticketError = null
    const second = start(server, { offline }).provider
    await second.whenLoaded()
    expect(md(second.doc())).toContain('Kept on this device.')
    expect(second.pendingUpdates()).toBeGreaterThan(0)
    await until(() => md(server.doc).includes('Kept on this device.'), 'the edit on the server')
    await until(() => second.pendingUpdates() === 0, 'nothing pending')
  })

  /** The last text of the document: the paragraph of the seed. */
  const lastText = (doc: Y.Doc): Y.XmlText => (doc.getXmlFragment(SPEC_COLLAB_FIELD).toArray().at(-1) as Y.XmlElement).get(0) as Y.XmlText
  const restored = (server: FakeServer) => yjsAdapter.applyMarkdown(server.doc, '# Design\n\n- A list instead\n', KIND, 'restore')

  it('#1116: words typed offline in a block that somebody took away meanwhile are kept for the person', async () => {
    const server = new FakeServer()
    const { provider } = start(server)
    await until(() => provider.status() === 'synced', 'synced')
    expect(provider.removedText()).toBeNull()
    server.closeAll(1006)
    await until(() => provider.status() === 'offline', 'offline')
    const text = lastText(provider.doc())
    text.insert(4, 'very ', { bold: {} })
    text.insert(text.length, ' Typed on the train.')
    restored(server)
    await until(() => provider.status() === 'synced' && provider.removedText() !== null, 'what is gone')
    expect(provider.removedText()).toBe('The very first line. Typed on the train.')
    await until(() => provider.pendingUpdates() === 0 && md(provider.doc()) === md(server.doc), 'the same text on both sides')
    expect(md(server.doc)).toBe('# Design\n\n- A list instead\n')

    // the next time nothing of it is said again
    server.closeAll(1006)
    await until(() => provider.status() === 'offline', 'offline again')
    firstText(provider.doc()).insert(0, 'New ')
    await until(() => provider.status() === 'synced' && md(server.doc).includes('New Design'), 'synced again')
    expect(provider.removedText()).toBe('The very first line. Typed on the train.')
  })

  it('#1116: also after the page was closed, and never for words that are still there or that the person took away', async () => {
    const server = new FakeServer()
    const documentId = '4b8f7a64-3c1e-4d2a-9f00-1a2b3c4d5e6f'
    const offline = { storage: 'indexeddb' as const, userId: USER }
    const first = start(server, { offline, documentId }).provider
    await until(() => first.status() === 'synced', 'synced')
    server.closeAll(1006)
    server.ticketError = new Error('no network')
    await until(() => first.status() === 'offline', 'offline')
    lastText(first.doc()).insert(0, 'Typed offline. ')
    firstText(first.doc()).insert(0, 'Our ')
    await tick(20)
    first.destroy()
    restored(server)

    server.ticketError = null
    const second = start(server, { offline, documentId }).provider
    await until(() => second.status() === 'synced' && md(server.doc).includes('Our Design'), 'synced')
    expect(second.removedText()).toBe('Typed offline. The first line.')

    const other = new FakeServer()
    const third = start(other).provider
    await until(() => third.status() === 'synced', 'synced')
    other.closeAll(1006)
    await until(() => third.status() === 'offline', 'offline')
    const text = lastText(third.doc())
    text.insert(0, 'Oh. ')
    text.delete(0, 4)
    firstText(third.doc()).insert(0, 'Our ')
    restored(other)
    await until(() => third.status() === 'synced' && md(other.doc).includes('Our Design'), 'synced')
    expect(third.removedText()).toBeNull()
  })

  it('merges the offline copy while edits keep coming (y-indexeddb alone waits for a quiet second)', async () => {
    let clock = Date.parse('2026-11-01T09:00:00Z')
    const server = new FakeServer()
    const documentId = '3b8f7a64-3c1e-4d2a-9f00-1a2b3c4d5e6f'
    const provider = start(server, { offline: { storage: 'indexeddb', userId: USER }, documentId, now: () => clock }).provider
    await provider.whenLoaded()
    await until(() => provider.status() === 'synced', 'synced')
    const paragraph = new Y.XmlElement('paragraph')
    const text = new Y.XmlText('Typed ')
    paragraph.insert(0, [text])
    provider.doc().getXmlFragment(SPEC_COLLAB_FIELD).push([paragraph])
    // 1700 keystrokes, 20 ms apart by the provider's clock (34 s) and never a second apart in real time. A merge
    // needs 500 records by y-indexeddb's count and 10 s since the last. That count is read from the database when a
    // merge ends, which leaves out the keystrokes stored while it was read, so the third merge can come some
    // keystrokes after the 1500th. With exactly 1500 macOS left 502 records once (DSK-12): 200 more keep it inside.
    const keystrokes = 3 * PREFERRED_TRIM_SIZE + 200
    for (let i = 0; i < keystrokes; i++) {
      clock += OFFLINE_MERGE_EVERY_MS / 500
      text.insert(text.length, 'x')
      if (i % 100 === 99) await tick(40)
    }
    await tick(100)
    // merged twice or more: what is left is the updates since the last merge
    expect(await storedRecords(offlineDatabaseName(USER, documentId))).toBeLessThan(PREFERRED_TRIM_SIZE)
    expect(md(server.doc)).toContain(`Typed ${'x'.repeat(keystrokes)}`)
  })

  it('a document that is left while its copy is still being read, or written, is no error', async () => {
    const errors: string[] = []
    const heard = (error: unknown) => void errors.push(String(error))
    // this package's types know Bun's own events of a process only
    const events = process as unknown as Record<'on' | 'off', (name: string, listener: typeof heard) => void>
    events.on('unhandledRejection', heard)
    try {
      for (let turns = 0; turns < 60; turns++) {
        const server = new FakeServer()
        const documentId = `0b8f7a64-3c1e-4d2a-9f00-${String(turns).padStart(12, '0')}`
        const { provider } = start(server, { offline: { storage: 'indexeddb', userId: USER }, documentId })
        append(provider.doc(), 'Typed at once.')
        // fake-indexeddb answers one step for each turn, so this leaves after each step of the load
        for (let turn = 0; turn < turns; turn++) await new Promise((resolve) => setImmediate(resolve))
        append(provider.doc(), 'Typed last.')
        provider.destroy()
      }
      await tick(50)
    } finally {
      events.off('unhandledRejection', heard)
    }
    expect(errors).toEqual([])
  })

  describe('a browser that does not keep the copy', () => {
    const offline = { storage: 'indexeddb', userId: USER } as const
    const answers = {
      'says no at once': () => { throw new Error('SecurityError') },
      'cannot open its storage': () => {
        const request = { error: new Error('Internal error opening backing store') } as { error: Error; onerror?: (event: unknown) => void }
        setTimeout(() => request.onerror?.({ target: request }), 1)
        return request
      },
      'never answers': () => ({}),
    }
    afterEach(() => void (g['indexedDB'] = new IDBFactory()))

    for (const [what, open] of Object.entries(answers))
      it(`${what}: the document opens, what is typed is sent, and the page knows that nothing is kept`, async () => {
        g['indexedDB'] = { open, deleteDatabase: open }
        const server = new FakeServer()
        const { provider } = start(server, { offline, copyOpensWithinMs: 30 })
        await until(() => provider.status() === 'synced', 'synced')
        await provider.whenLoaded()
        expect(provider.keepsCopy()).toBe(false)
        append(provider.doc(), 'Typed without a copy.')
        await until(() => md(server.doc).includes('Typed without a copy.'), 'the server has it')
      })

    it('has no room left: the page hears of it, and typing goes on', async () => {
      const server = new FakeServer()
      const { provider, statuses } = start(server, { offline, documentId: '4b8f7a64-3c1e-4d2a-9f00-1a2b3c4d5e6f' })
      await until(() => provider.status() === 'synced', 'synced')
      expect(provider.keepsCopy()).toBe(true)
      const { put, add } = IDBObjectStore.prototype
      const said = statuses.length
      const refuse = function (this: InstanceType<typeof IDBObjectStore>) {
        const request = this.count()
        request.addEventListener('success', () => this.transaction.abort())
        return request
      }
      Object.assign(IDBObjectStore.prototype, { put: refuse, add: refuse })
      try {
        append(provider.doc(), 'Typed on a full disk.')
        await until(() => !provider.keepsCopy(), 'the copy is lost')
      } finally {
        Object.assign(IDBObjectStore.prototype, { put, add })
      }
      expect(statuses.length).toBe(said + 1)
      append(provider.doc(), 'And after it.')
      await until(() => md(server.doc).includes('And after it.'), 'the server has it')
      expect(md(server.doc)).toContain('Typed on a full disk.')
    })

    it('a copy that another tab deleted is no longer promised', async () => {
      const server = new FakeServer()
      const documentId = '5b8f7a64-3c1e-4d2a-9f00-1a2b3c4d5e6f'
      const { provider } = start(server, { offline, documentId })
      await until(() => provider.status() === 'synced', 'synced')
      await clearOfflineCopies(USER)
      await until(() => !provider.keepsCopy(), 'the copy is gone')
      append(provider.doc(), 'Typed afterwards.')
      await until(() => md(server.doc).includes('Typed afterwards.'), 'the server has it')
    })

    it('a slow browser is waited for', async () => {
      const factory = new IDBFactory()
      g['indexedDB'] = {
        open(name: string) {
          const asked: Partial<Record<'onupgradeneeded' | 'onsuccess' | 'onerror', (event: unknown) => void>> = {}
          setTimeout(() => void Object.assign(factory.open(name), asked), 25)
          return asked
        },
      }
      const { provider } = start(new FakeServer(), { offline, documentId: '6b8f7a64-3c1e-4d2a-9f00-1a2b3c4d5e6f' })
      await until(() => provider.status() === 'synced', 'synced')
      expect(provider.keepsCopy()).toBe(true)
    })
  })

  describe('while the copy is still read', () => {
    const offline = { storage: 'indexeddb', userId: USER } as const
    let made = 0

    /**
     * A copy with a line that the server does not have, whose text the browser gives only at `give()`: a long document takes a second.
     * `meanwhile`: what changed at the server before the page opens again.
     */
    async function slowCopy(server: FakeServer, meanwhile?: (server: FakeServer) => void, extra: Partial<CollabProviderOptions> = {}) {
      const documentId = `8b8f7a64-3c1e-4d2a-9f00-${String(++made).padStart(12, '0')}`
      const before = start(server, { offline, documentId }).provider
      await until(() => before.status() === 'synced', 'synced')
      server.ticketError = new Error('no network')
      server.closeAll(1006)
      await until(() => before.status() === 'offline', 'offline')
      append(before.doc(), 'Typed on the train.')
      await tick(20)
      before.destroy()
      server.ticketError = null
      server.sockets = []
      meanwhile?.(server)

      const { getAll } = IDBObjectStore.prototype
      let isGiven = false
      Object.assign(IDBObjectStore.prototype, {
        getAll(this: InstanceType<typeof IDBObjectStore>, ...asked: Parameters<typeof getAll>) {
          const read = getAll.apply(this, asked)
          const late: { onsuccess?: (event: unknown) => void } = {}
          // a transaction ends when nothing is asked of it: it is kept open as a slow read keeps it
          const wait = () => {
            if (isGiven) return late.onsuccess?.({ target: read })
            this.count().onsuccess = wait
          }
          read.onsuccess = wait
          return late
        },
      })
      const page = start(server, { offline, documentId, ...extra })
      return {
        ...page,
        give() {
          isGiven = true
          Object.assign(IDBObjectStore.prototype, { getAll })
        },
      }
    }

    it('the connection is made, and says nothing before all of the text is here', async () => {
      const server = new FakeServer()
      const { provider, statuses, give } = await slowCopy(server)
      try {
        await until(() => server.open().length === 1, 'the connection')
        provider.awareness.setLocalState({ user: { name: 'Ana' } })
        await tick(20)
        expect(server.open()[0]!.heard).toEqual([])
        expect([provider.status(), statuses]).toEqual(['connecting', []])
        // the edits that the server does not have are known before their text
        expect(provider.pendingUpdates()).toBeGreaterThan(0)
        expect(md(provider.doc())).not.toContain('train')
      } finally {
        give()
      }
      await until(() => provider.status() === 'synced', 'synced')
      expect(statuses).toEqual(['connected', 'synced'])
      expect(server.open()[0]!.heard.slice(0, 2)).toEqual(['sync 0', 'awareness'])
      await until(() => md(server.doc).includes('Typed on the train.'), 'the server has it')
      expect(md(server.doc).match(/Typed on the train/g)).toHaveLength(1)
      expect(md(provider.doc())).toBe(md(server.doc))
      expect([provider.pendingUpdates(), server.sockets.length]).toEqual([0, 1])
    })

    it('what others write meanwhile comes after it, and nothing is lost', async () => {
      const server = new FakeServer()
      const { provider, give } = await slowCopy(server)
      try {
        await until(() => server.open().length === 1, 'the connection')
        append(server.doc, 'Written by Ben.')
        await tick(20)
      } finally {
        give()
      }
      await until(() => provider.status() === 'synced' && md(server.doc).includes('train'), 'synced')
      for (const line of ['Typed on the train.', 'Written by Ben.']) expect(md(provider.doc()).split(line)).toHaveLength(2)
      expect(md(provider.doc())).toBe(md(server.doc))
    })

    it('the connection breaks: it is made again, and the text arrives once', async () => {
      const server = new FakeServer()
      const { provider, statuses, give } = await slowCopy(server)
      try {
        await until(() => server.open().length === 1, 'the connection')
        server.closeAll(1006)
        await tick(20)
        expect(statuses).toEqual([])
      } finally {
        give()
      }
      await provider.whenLoaded()
      await until(() => provider.status() === 'synced', 'synced')
      expect(server.sockets.map((s) => s.intoNothing)).toEqual([0, 0])
      expect(statuses).toEqual(['offline', 'connecting', 'connected', 'synced'])
      await until(() => md(server.doc).includes('Typed on the train.'), 'the server has it')
      expect(md(server.doc).match(/Typed on the train/g)).toHaveLength(1)
    })

    it('the connection breaks, and the person may not write or open it any more: the words are kept for them', async () => {
      const changes: [CollabStatus, (server: FakeServer) => void][] = [
        ['read-only', (server) => void (server.access = 'read')],
        ['denied', (server) => void (server.ticketError = Object.assign(new Error('no'), { status: 403 }))],
      ]
      for (const [status, change] of changes) {
        const server = new FakeServer()
        const { provider, give } = await slowCopy(server)
        try {
          await until(() => server.open().length === 1, 'the connection')
          await tick(20)
          server.closeAll(1006)
          change(server)
        } finally {
          give()
        }
        await until(() => provider.status() === status, status)
        expect(provider.unsentText()).toContain('Typed on the train.')
        expect(server.sockets[0]!.intoNothing).toBe(0)
        expect(md(server.doc)).not.toContain('train')
        provider.destroy()
      }
    })

    it('whoever may not open it any more keeps the words that the server never got', async () => {
      for (const refuse of [(server: FakeServer) => void (server.ticketError = Object.assign(new Error('no'), { status: 403 })), (server: FakeServer) => void (server.closeOnOpen = COLLAB_CLOSE.accessLost)]) {
        const server = new FakeServer()
        const { provider, statuses, give } = await slowCopy(server, refuse)
        try {
          await tick(30)
          expect([provider.unsentText(), statuses]).toEqual([null, []])
        } finally {
          give()
        }
        await until(() => provider.status() === 'denied', 'denied')
        expect(provider.unsentText()).toContain('Typed on the train.')
        provider.destroy()
      }
    })

    it('without a network the page says so once the text is here', async () => {
      const server = new FakeServer()
      const { provider, statuses, give } = await slowCopy(server, () => void (server.ticketError = new Error('no network')))
      try {
        await tick(20)
        expect(statuses).toEqual([])
      } finally {
        give()
      }
      await provider.whenLoaded()
      expect(md(provider.doc())).toContain('Typed on the train.')
      server.ticketError = null
      await until(() => provider.status() === 'synced', 'synced')
      expect(statuses.at(-1)).toBe('synced')
    })

    it('edits that are too old wait for the person: nothing is said, and the connection goes again', async () => {
      const server = new FakeServer()
      const later = { now: () => Date.now() + 15 * 24 * 60 * 60_000 }
      const { provider, statuses, give } = await slowCopy(server, undefined, later)
      try {
        await until(() => server.open().length === 1, 'the connection')
        await tick(20)
      } finally {
        give()
      }
      await until(() => provider.status() === 'offline-stale', 'offline-stale')
      await tick(20)
      expect([statuses, server.open(), server.sockets[0]!.heard]).toEqual([['offline-stale'], [], []])
      expect(md(provider.doc())).toContain('Typed on the train.')
      expect(md(server.doc)).not.toContain('train')
      provider.sendStale()
      await until(() => md(server.doc).includes('Typed on the train.'), 'the server has it')
      expect(server.sockets).toHaveLength(2)
    })

    it('the page is left: the connection goes, and nothing is said on it', async () => {
      const server = new FakeServer()
      const { provider, statuses, give } = await slowCopy(server)
      try {
        await until(() => server.open().length === 1, 'the connection')
        provider.destroy()
      } finally {
        give()
      }
      await tick(20)
      expect([server.open(), server.sockets[0]!.heard, statuses]).toEqual([[], [], []])
    })
  })

  it('clearOfflineCopies deletes that person’s copies only', async () => {
    const server = new FakeServer()
    const other = 'c1d2e3f4-0000-4000-8000-000000000002'
    const mine = start(server, { offline: { storage: 'indexeddb', userId: USER }, documentId: '1b8f7a64-3c1e-4d2a-9f00-1a2b3c4d5e6f' }).provider
    const theirs = start(server, { offline: { storage: 'indexeddb', userId: other }, documentId: '2b8f7a64-3c1e-4d2a-9f00-1a2b3c4d5e6f' }).provider
    await Promise.all([mine.whenLoaded(), theirs.whenLoaded()])
    await until(() => mine.status() === 'synced' && theirs.status() === 'synced', 'synced')
    mine.destroy()
    theirs.destroy()
    await tick(10)
    expect(await clearOfflineCopies(USER)).toBeGreaterThanOrEqual(1)
    const left = await databases()
    expect(left.some((n) => n.startsWith(`nexgile-spec-${USER}-`))).toBe(false)
    expect(left).toContain(offlineDatabaseName(other, '2b8f7a64-3c1e-4d2a-9f00-1a2b3c4d5e6f'))
    await clearOfflineCopies(other)
  })

  it('clearOfflineCopiesOf deletes what the copies of one organisation hold, and one without a name only when the server has all of it', async () => {
    const [LEFT, STAYS] = ['a1d2e3f4-0000-4000-8000-00000000000a', 'a1d2e3f4-0000-4000-8000-00000000000b']
    const other = 'c1d2e3f4-0000-4000-8000-000000000003'
    const documentOf = (n: number) => `3b8f7a64-3c1e-4d2a-9f00-1a2b3c4d5e${n}f`
    const open = async (n: number, offline: { userId: string; orgId?: string }, typed = false) => {
      const server = new FakeServer()
      const { provider } = start(server, { offline: { storage: 'indexeddb', ...offline }, documentId: documentOf(n) })
      await until(() => provider.status() === 'synced', 'synced')
      if (typed) {
        server.ticketError = new Error('no connection')
        server.closeAll(1006)
        append(provider.doc(), 'Typed on the train.')
      }
      await tick(20)
      provider.destroy()
      await tick(10)
    }
    await open(1, { userId: USER, orgId: LEFT })
    await open(2, { userId: USER, orgId: STAYS })
    await open(3, { userId: USER })
    await open(4, { userId: USER }, true)
    await open(5, { userId: USER }, true)
    // From before the copies said it: the next time the document is opened, its copy learns it
    await open(5, { userId: USER, orgId: LEFT })
    await open(6, { userId: other, orgId: LEFT })
    const there = async () => (await databases()).filter((n) => [1, 2, 3, 4, 5, 6].some((k) => n.endsWith(documentOf(k)))).sort()
    expect((await there()).length).toBe(6)

    expect(await clearOfflineCopiesOf(USER, LEFT)).toBe(3)
    expect(await there()).toEqual([offlineDatabaseName(USER, documentOf(2)), offlineDatabaseName(USER, documentOf(4)), offlineDatabaseName(other, documentOf(6))].sort())
    expect(await clearOfflineCopiesOf(USER, LEFT)).toBe(0)
    await clearOfflineCopies(USER)
    await clearOfflineCopies(other)
  })

  it('offline-stale: edits older than offlineMaxDays wait for sendStale()', async () => {
    let clock = Date.parse('2026-11-01T09:00:00Z')
    const now = () => clock
    const server = new FakeServer()
    const offline = { storage: 'indexeddb' as const, userId: USER }
    const first = start(server, { offline, now }).provider
    await until(() => first.status() === 'synced', 'synced')
    server.closeAll(1006)
    server.ticketError = new TypeError('fetch failed')
    await until(() => first.status() === 'offline', 'offline')
    append(first.doc(), 'Two weeks old.')
    await tick(20)
    first.destroy()

    clock += 15 * 86_400_000
    server.ticketError = null
    const second = start(server, { offline, now })
    await until(() => second.provider.status() === 'offline-stale', 'offline-stale')
    // when the oldest edit not sent was made, for the status line
    expect(second.provider.oldestUnsentAt()).toBe(Date.parse('2026-11-01T09:00:00Z'))
    await tick(30)
    expect(md(server.doc)).not.toContain('Two weeks old.')
    second.provider.sendStale()
    await until(() => md(server.doc).includes('Two weeks old.'), 'the stale edit on the server')
    await clearOfflineCopies(USER)
  })

  it('discardStale() drops the old edits and loads the server copy', async () => {
    let clock = Date.parse('2026-11-01T09:00:00Z')
    const now = () => clock
    const server = new FakeServer()
    const offline = { storage: 'indexeddb' as const, userId: USER }
    const first = start(server, { offline, now }).provider
    await until(() => first.status() === 'synced', 'synced')
    server.closeAll(1006)
    server.ticketError = new TypeError('fetch failed')
    await until(() => first.status() === 'offline', 'offline')
    append(first.doc(), 'Never sent.')
    await tick(20)
    first.destroy()

    clock += 15 * 86_400_000
    server.ticketError = null
    const second = start(server, { offline, now })
    await until(() => second.provider.status() === 'offline-stale', 'offline-stale')
    second.provider.discardStale()
    await until(() => second.provider.status() === 'synced', 'synced')
    expect(second.replaced.length).toBe(1)
    expect(md(second.provider.doc())).toBe(SEED)
    expect(second.provider.unsentText()).toBeNull()
    await tick(20)
    expect(md(server.doc)).toBe(SEED)
    await clearOfflineCopies(USER)
  })
})

describe('rights and closes', () => {
  it('4409: keeps unsentText(), starts again from the server copy and stops resending', async () => {
    const server = new FakeServer()
    const { provider, replaced } = start(server)
    await until(() => provider.status() === 'synced', 'synced')
    // the document was locked meanwhile: the server drops this edit, then closes with 4409
    server.dropUpdates = true
    const before = provider.doc()
    append(before, 'Dropped by the server.')
    await tick(10)
    server.dropUpdates = false
    server.closeAll(COLLAB_CLOSE.reload)
    await until(() => replaced.length === 1 && provider.status() === 'synced', 'restarted and synced')
    expect(provider.unsentText()).toContain('Dropped by the server.')
    expect(provider.doc()).not.toBe(before)
    expect(md(provider.doc())).toBe(SEED)
    expect(provider.pendingUpdates()).toBe(0)
    await tick(20)
    expect(md(server.doc)).toBe(SEED)
  })

  it('says why the server holds it read-only (OPS-16 kill switch), and forgets it when it may write again', async () => {
    const server = new FakeServer()
    const { provider } = start(server)
    await until(() => provider.status() === 'synced', 'synced')
    expect(provider.readOnlyReason()).toBeNull()
    // the room turns open write connections read-only while specs.coediting is off
    server.setAccess('read', 'feature_disabled')
    await until(() => provider.status() === 'read-only', 'read-only')
    expect(provider.readOnlyReason()).toBe('feature_disabled')
    // turned back on: the same connection writes again
    server.setAccess('write')
    await until(() => provider.status() === 'synced', 'writes again')
    expect(provider.readOnlyReason()).toBeNull()
    append(provider.doc(), 'Written after the switch.')
    await until(() => md(server.doc).includes('Written after the switch.'), 'the server has the edit')
  })

  it('opened while approved (a read ticket, locked), then reopened: access() turns write and the same connection writes (SPC-07)', async () => {
    const server = new FakeServer()
    server.access = 'read'
    server.readReason = 'locked'
    const { provider } = start(server)
    await until(() => provider.status() === 'read-only', 'read-only')
    expect(provider.access()).toBe('read')
    expect(provider.readOnlyReason()).toBe('locked')
    server.setAccess('write')
    await until(() => provider.status() === 'synced', 'writes after the reopen')
    expect(provider.access()).toBe('write')
    expect(provider.readOnlyReason()).toBeNull()
    append(provider.doc(), 'Written after the reopen.')
    await until(() => md(server.doc).includes('Written after the reopen.'), 'the server has the edit')
  })

  it('somebody who only reads hears that the document was approved, and reopened, though they stay read-only', async () => {
    const server = new FakeServer()
    server.access = 'read'
    const told: Array<string | null> = []
    const { provider } = start(server, { onStatus: (s) => s === 'read-only' && told.push(provider.readOnlyReason()) })
    await until(() => provider.status() === 'read-only', 'read-only')
    server.setAccess('read', 'locked')
    await until(() => told.length === 2, 'told of the approval')
    server.setAccess('read', 'locked')
    server.setAccess('read', 'role')
    await until(() => told.length === 3, 'told of the reopening')
    expect(told).toEqual(['role', 'locked', 'role'])
  })

  for (const [sent, seen] of [
    ['locked', 'locked'],
    ['role', 'role'],
    ['something-newer', 'role'],
    [null, 'role'],
  ] as const) {
    it(`a read ticket: readOnlyReason() is ${seen} when the server says ${sent ?? 'no reason'}`, async () => {
      const server = new FakeServer()
      server.access = 'read'
      server.readReason = sent
      const { provider } = start(server)
      await until(() => provider.status() === 'read-only', 'read-only')
      expect(provider.readOnlyReason()).toBe(seen)
    })
  }

  it('read-only with pending edits: keeps unsentText() and loads the server copy', async () => {
    const server = new FakeServer()
    const { provider, replaced } = start(server)
    await until(() => provider.status() === 'synced', 'synced')
    server.closeAll(1006)
    server.ticketError = new TypeError('fetch failed')
    await until(() => provider.status() === 'offline', 'offline')
    append(provider.doc(), 'Written while still an editor.')
    const applied = server.applied
    server.access = 'read'
    server.ticketError = null
    // the access message comes before the server's copy: wait for both
    await until(() => replaced.length === 1 && provider.status() === 'read-only' && md(provider.doc()) === SEED, 'restarted read-only')
    expect(provider.unsentText()).toContain('Written while still an editor.')
    expect(md(provider.doc())).toBe(SEED)
    expect(server.applied).toBe(applied)
    expect(md(server.doc)).toBe(SEED)
  })

  for (const [name, code] of [
    ['4403 access lost', COLLAB_CLOSE.accessLost],
    ['4404 document gone', COLLAB_CLOSE.documentGone],
  ] as const) {
    it(`${name}: denied, the offline copy is deleted, no reconnect`, async () => {
      const server = new FakeServer()
      const { provider } = start(server, { offline: { storage: 'indexeddb', userId: USER } })
      await until(() => provider.status() === 'synced', 'synced')
      await tick(10)
      expect(await databases()).toContain(offlineDatabaseName(USER, DOC_ID))
      server.closeAll(code)
      await until(() => provider.status() === 'denied', 'denied')
      await until(() => server.tickets === 1, 'no new ticket')
      await tick(40)
      expect(server.tickets).toBe(1)
      for (let i = 0; i < 100 && (await databases()).includes(offlineDatabaseName(USER, DOC_ID)); i++) await tick(5)
      expect(await databases()).not.toContain(offlineDatabaseName(USER, DOC_ID))
    })
  }

  for (const [name, code] of [
    ['4403 access lost', COLLAB_CLOSE.accessLost],
    ['4404 document gone', COLLAB_CLOSE.documentGone],
  ] as const) {
    it(`${name} with edits the server never got: they stay as unsentText(), in memory only`, async () => {
      const server = new FakeServer()
      const { provider } = start(server, { offline: { storage: 'indexeddb', userId: USER } })
      await until(() => provider.status() === 'synced', 'synced')
      // typed while the connection is down: the server never gets it
      server.closeAll(1006)
      server.ticketError = new TypeError('fetch failed')
      await until(() => provider.status() === 'offline', 'offline')
      append(provider.doc(), 'Typed while the project was archived.')
      expect(provider.pendingUpdates()).toBeGreaterThan(0)
      server.closeOnOpen = code
      server.ticketError = null
      await until(() => provider.status() === 'denied', 'denied')
      expect(provider.unsentText()).toContain('Typed while the project was archived.')
      expect(md(server.doc)).not.toContain('Typed while the project was archived.')
      for (let i = 0; i < 100 && (await databases()).includes(offlineDatabaseName(USER, DOC_ID)); i++) await tick(5)
      expect(await databases()).not.toContain(offlineDatabaseName(USER, DOC_ID))
    })
  }

  it('denied with every edit sent: no unsentText()', async () => {
    const server = new FakeServer()
    const { provider } = start(server)
    await until(() => provider.status() === 'synced', 'synced')
    append(provider.doc(), 'Sent before access was lost.')
    await until(() => md(server.doc).includes('Sent before access was lost.'), 'the server has the edit')
    server.closeAll(COLLAB_CLOSE.accessLost)
    await until(() => provider.status() === 'denied', 'denied')
    expect(provider.unsentText()).toBeNull()
  })

  it('a 404 from the ticket request after offline edits: denied, the edits stay as unsentText()', async () => {
    const server = new FakeServer()
    const { provider } = start(server)
    await until(() => provider.status() === 'synced', 'synced')
    server.closeAll(1006)
    server.ticketError = new TypeError('fetch failed')
    await until(() => provider.status() === 'offline', 'offline')
    append(provider.doc(), 'Typed offline, then the spec was deleted.')
    server.ticketError = Object.assign(new Error('not found'), { status: 404 })
    await until(() => provider.status() === 'denied', 'denied')
    expect(provider.unsentText()).toContain('Typed offline, then the spec was deleted.')
  })

  it('4413: too-large, no reconnect until the person deletes something, then it sends what was kept', async () => {
    const server = new FakeServer()
    const { provider } = start(server)
    await until(() => provider.status() === 'synced', 'synced')
    server.closeAll(COLLAB_CLOSE.tooLarge)
    await until(() => provider.status() === 'too-large', 'too-large')
    await tick(40)
    expect(server.tickets).toBe(1)
    // typing alone does not connect again (characters typed into a paragraph: an insert, no delete set)
    const text = firstText(provider.doc())
    text.insert(text.length, ' Typed after the limit.')
    await tick(40)
    expect(server.tickets).toBe(1)
    expect(provider.status()).toBe('too-large')
    expect(provider.pendingUpdates()).toBeGreaterThan(0)
    // a deletion does, and both reach the server
    const fragment = provider.doc().getXmlFragment(SPEC_COLLAB_FIELD)
    fragment.delete(fragment.length - 1, 1)
    await until(() => server.tickets === 2 && provider.status() === 'synced', 'synced on a second ticket')
    await until(() => md(server.doc).includes('Typed after the limit.'), 'the typing on the server')
    expect(md(server.doc)).toBe(md(provider.doc()))
  })

  for (const code of [COLLAB_CLOSE.ticket, COLLAB_CLOSE.unavailable, COLLAB_CLOSE.idle, COLLAB_CLOSE.rateLimited]) {
    it(`${code}: reconnects with a new ticket`, async () => {
      const server = new FakeServer()
      const { provider } = start(server)
      await until(() => provider.status() === 'synced', 'synced')
      server.closeAll(code)
      await until(() => server.tickets === 2 && provider.status() === 'synced', 'synced on a second ticket')
    })
  }

  it('4500: the stored document cannot be read; unreadable, and no new ticket', async () => {
    const server = new FakeServer()
    const { provider } = start(server)
    await until(() => provider.status() === 'synced', 'synced')
    server.closeAll(COLLAB_CLOSE.unreadable)
    await until(() => provider.status() === 'unreadable', 'unreadable')
    await tick(60)
    expect(server.tickets).toBe(1)
    expect(provider.status()).toBe('unreadable')
  })

  it('a 403 or 404 from the ticket request is denied', async () => {
    const server = new FakeServer()
    server.ticketError = Object.assign(new Error('not found'), { status: 404 })
    const { provider } = start(server)
    await until(() => provider.status() === 'denied', 'denied')
    await tick(40)
    expect(server.tickets).toBe(1)
  })
})
