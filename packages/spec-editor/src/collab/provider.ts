/**
 * The browser side of live co-editing (SPC-02 step 12): connects a Yjs document to the collaboration socket of
 * platform-api, keeps an offline copy in IndexedDB and reports a status the editor turns into words (SPC-03).
 *
 * - Each connection asks `getTicket()` for a new single-use ticket. Reconnects back off from 1 s to 30 s, with
 *   jitter; a 401 from the ticket request is `signed-out` (the offline copy stays and is sent once the same person
 *   signs in again).
 * - While offline, edits stay in the document and in IndexedDB (`nexgile-spec-<userId>-<documentId>`) and go out
 *   after the next sync. `pendingUpdates()` counts local edits the server has not been sent yet.
 * - Rights lost with edits unsent (`read-only` while edits are pending, or close 4409): `unsentText()` keeps the
 *   Markdown of the local document as the person last saw it; the provider then starts again from the server's
 *   copy on a new document (`doc()`, `onDocReplaced`) and stops resending. 4403 and 4404 (and a 403 or 404 from the
 *   ticket request) are `denied` and delete the offline copy; edits the server never got are kept as `unsentText()`
 *   for this page only (never stored), so the person can copy what they typed before the page lets the document go.
 * - Words typed while offline in a block that somebody else took away meanwhile are in no document (`typed-text.ts`):
 *   `removedText()` keeps the block's words for the person to copy.
 * - Edits that waited offline longer than the ticket's `offlineMaxDays` are not sent on their own: the status is
 *   `offline-stale` until `sendStale()` or `discardStale()`.
 * - 4500 (the server cannot read the document's stored state) is `unreadable`: the document cannot be opened, so the
 *   provider does not connect again; the offline copy stays.
 * - 4413 (the document is past its size limit, and the server refuses updates that make it larger) is `too-large`:
 *   the provider does not connect again on its own, and edits stay in the document and the offline copy. The first
 *   local edit that deletes something connects again and sends them all; the server takes them if they do not make
 *   the document larger, and closes with 4413 again if they do.
 *
 * The message types and close codes are those of `@nexgile/platform-client`'s `SPECS_COLLAB_MESSAGE` and
 * `SPECS_COLLAB_CLOSE_CODES` (a platform-api test compares them).
 */
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import { get, openDB, transact } from 'lib0/indexeddb'
import { IndexeddbPersistence, PREFERRED_TRIM_SIZE, clearDocument, storeState } from 'y-indexeddb'
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness'
import * as Y from 'yjs'
import type { SpecDocumentKind } from '../kinds.ts'
import { yjsAdapter } from './adapter.ts'
import { backoffDelay } from './backoff.ts'
import { noteUnsent, removedText, typedBlocks, type UnsentFrom } from './typed-text.ts'

export const COLLAB_MESSAGE = { sync: 0, awareness: 1, access: 2, queryAwareness: 3, stored: 4 } as const
export const COLLAB_CLOSE = {
  ticket: 4401,
  accessLost: 4403,
  documentGone: 4404,
  idle: 4408,
  reload: 4409,
  tooLarge: 4413,
  schema: 4422,
  rateLimited: 4429,
  unreadable: 4500,
  unavailable: 4503,
} as const

const SYNC_STEP1 = 0
const SYNC_STEP2 = 1
const SYNC_UPDATE = 2

export type CollabStatus = 'connecting' | 'connected' | 'synced' | 'offline' | 'read-only' | 'denied' | 'too-large' | 'signed-out' | 'offline-stale' | 'unreadable'

/**
 * Why the server holds a connection read-only: the person's role, an approved document, OPS-16's `specs.coediting`
 * kill switch (`feature_disabled`: the editor shows `web.flags.disabled`), or a rights change.
 */
export type CollabReadOnlyReason = 'role' | 'locked' | 'feature_disabled' | 'rights_changed'
const READ_ONLY_REASONS: readonly string[] = ['role', 'locked', 'feature_disabled', 'rights_changed']

export interface CollabTicket {
  ticket: string
  url: string
  access: 'write' | 'read'
  offlineMaxDays?: number
}

/** What a WebSocket must offer (the browser's, Bun's, or a test double). */
export interface CollabSocket {
  binaryType: string
  readyState: number
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onclose: ((ev: { code: number; reason: string }) => void) | null
  onerror: ((ev: unknown) => void) | null
  send(data: Uint8Array): void
  close(code?: number, reason?: string): void
}

export interface CollabProviderOptions {
  documentId: string
  doc: Y.Doc
  getTicket: () => Promise<CollabTicket>
  /** The document's kind, for `unsentText()` (the Markdown of the local document). */
  kind?: SpecDocumentKind
  /**
   * The offline copy, per person and document; cleared on sign-out (`clearOfflineCopies`). `orgId`: the organisation that the document
   * is of, which the copy remembers, so that it goes when the person leaves that one (`clearOfflineCopiesOf`).
   */
  offline?: { storage: 'indexeddb'; userId: string; orgId?: string }
  onStatus?: (status: CollabStatus) => void
  /** The provider started again from the server's copy on a new document: bind the editor to it. */
  onDocReplaced?: (doc: Y.Doc) => void
  /** Opens a socket (default `new WebSocket(url)`); headless clients pass one that sends a cookie and an Origin. */
  createSocket?: (url: string) => CollabSocket
  /** Backoff bounds in ms (1 s to 30 s). */
  backoff?: { minMs: number; maxMs: number }
  now?: () => number
  /** How long the browser may take to open the offline copy (`OFFLINE_COPY_OPENS_WITHIN_MS`). */
  copyOpensWithinMs?: number
  /** The jitter's source (tests). */
  random?: () => number
}

export interface CollabProvider {
  destroy(): void
  /** The awareness (presence and cursors) of the current document. */
  readonly awareness: Awareness
  /** The current document (a new one after the provider started again from the server's copy). */
  doc(): Y.Doc
  status(): CollabStatus
  /** Why the server says `read-only` (null while it lets this person write, or before it said either). */
  readOnlyReason(): CollabReadOnlyReason | null
  /**
   * What the connection may do now: the ticket's `access`, then what the server says on the open socket (a document
   * opened while approved is `read`, and `write` once it is reopened, SPC-07). `read` before the first ticket.
   */
  access(): 'write' | 'read'
  pendingUpdates(): number
  /** The server has what was typed and cannot store it at the moment: it holds it, and nobody may be told that it is saved. */
  isStoredLate(): boolean
  unsentText(): string | null
  /** The blocks this person typed in while offline that somebody else took away meanwhile, as they read here. */
  removedText(): string | null
  /** When the oldest local edit not sent yet was made (epoch ms), or null: what `offline-stale` names. */
  oldestUnsentAt(): number | null
  sendStale(): void
  discardStale(): void
  /** Resolves once the offline copy is loaded (at once without one, and when the browser does not open it). */
  whenLoaded(): Promise<void>
  /** Whether what is typed now is kept on this device, should the page close before the server has it. */
  keepsCopy(): boolean
}

const OPEN = 1
const DAY_MS = 86_400_000
/** Meta key of the offline copy: when the oldest edit not sent yet was made (epoch ms). */
const OLDEST_UNSENT = 'nexgile:oldestUnsentAt'
/** Meta key of the offline copy: the first edit of each Yjs client that was not sent yet (`UnsentFrom`'s entries as JSON). */
const UNSENT_FROM = 'nexgile:unsentFrom'
/** Of which organisation the document is. */
const COPY_ORG = 'nexgile:org'

/** While the document keeps changing, its offline copy is merged into one record once it holds 500 (y-indexeddb's
 * PREFERRED_TRIM_SIZE), at most this often. */
export const OFFLINE_MERGE_EVERY_MS = 10_000

/** A browser that has not opened the offline copy by then never will: the document opens without one. */
export const OFFLINE_COPY_OPENS_WITHIN_MS = 10_000

export { backoffDelay }

/** The IndexedDB database of one person's offline copy of a document. */
export function offlineDatabaseName(userId: string, documentId: string): string {
  return `nexgile-spec-${userId}-${documentId}`
}

/** The part of the browser's `indexedDB` that lists databases (the package builds without the DOM types). */
interface DatabaseLister {
  databases(): Promise<{ name?: string }[]>
}

/** What an open database hears when a write was given up (no room), when it was deleted, and when the browser closed it. */
const DATABASE_ENDS = ['abort', 'versionchange', 'close'] as const
interface DatabaseEvents {
  addEventListener(type: (typeof DATABASE_ENDS)[number], listener: () => void): void
}

/**
 * y-indexeddb leaves the error of a database that does not open to nobody. In this one what waits for the database goes on waiting, and
 * `opened` says the error.
 */
class OfflineCopy extends IndexeddbPersistence {
  declare opened: IndexeddbPersistence['_db']
}
const waiting = new WeakMap<OfflineCopy, IndexeddbPersistence['_db']>()
Object.defineProperty(OfflineCopy.prototype, '_db', {
  get(this: OfflineCopy) {
    return waiting.get(this)
  },
  set(this: OfflineCopy, db: IndexeddbPersistence['_db']) {
    this.opened = db
    waiting.set(this, db.catch(() => new Promise<never>(() => undefined)))
  },
})

/** Deletes every offline copy of a person (the web app calls this on sign-out). */
export async function clearOfflineCopies(userId: string): Promise<number> {
  const names = await offlineCopies(userId)
  for (const name of names) await clearDocument(name)
  return names.length
}

/** Deletes a person's offline copies of the documents of one organisation (the web app calls this when they do not belong to it any longer). */
export async function clearOfflineCopiesOf(userId: string, orgId: string): Promise<number> {
  let cleared = 0
  for (const name of await offlineCopies(userId)) {
    if (!(await isCopyOf(name, orgId))) continue
    await clearDocument(name)
    cleared++
  }
  return cleared
}

async function offlineCopies(userId: string): Promise<string[]> {
  const idb = (globalThis as { indexedDB?: Partial<DatabaseLister> }).indexedDB
  if (!idb || typeof idb.databases !== 'function') return []
  return (await idb.databases()).map((d) => d.name ?? '').filter((n) => n.startsWith(`nexgile-spec-${userId}-`))
}

async function isCopyOf(name: string, orgId: string): Promise<boolean> {
  const db = await openDB(name, () => undefined)
  try {
    // Deleted in another tab meanwhile: opening it made an empty one
    if (!db.objectStoreNames.contains('custom')) return true
    const [custom] = transact(db, ['custom'], 'readonly')
    if (!custom) return true
    const [org, unsentAt] = await Promise.all([get(custom, COPY_ORG), get(custom, OLDEST_UNSENT)])
    // A copy from before they said whose document it is: it goes, unless it has words that the server never got. Another organisation's
    // comes from the server again
    return org === undefined ? unsentAt === undefined : org === orgId
  } finally {
    db.close()
  }
}

function frame(write: (e: encoding.Encoder) => void): Uint8Array {
  const e = encoding.createEncoder()
  write(e)
  return encoding.toUint8Array(e)
}

const syncFrame = (kind: number, payload: Uint8Array) =>
  frame((e) => {
    encoding.writeVarUint(e, COLLAB_MESSAGE.sync)
    encoding.writeVarUint(e, kind)
    encoding.writeVarUint8Array(e, payload)
  })

const awarenessFrame = (update: Uint8Array) =>
  frame((e) => {
    encoding.writeVarUint(e, COLLAB_MESSAGE.awareness)
    encoding.writeVarUint8Array(e, update)
  })

/** Whether a Yjs update deletes something (its delete set names a client). */
function deletesContent(update: Uint8Array): boolean {
  try {
    return Y.decodeUpdate(update).ds.clients.size > 0
  } catch {
    return false
  }
}

export function createCollabProvider(opts: CollabProviderOptions): CollabProvider {
  const now = opts.now ?? Date.now
  const minMs = opts.backoff?.minMs ?? 1000
  const maxMs = opts.backoff?.maxMs ?? 30_000
  const createSocket = opts.createSocket ?? ((url: string) => new WebSocket(url) as unknown as CollabSocket)

  let doc = opts.doc
  let awareness = new Awareness(doc)
  let persistence: IndexeddbPersistence | null = null
  /** The offline copy is in the document (or given up). */
  let loaded: Promise<void> = Promise.resolve()
  let isLoaded = true
  /** False without an offline copy, and once the browser refused to write into it (its disk or its share of it is full). */
  let isCopyKept = false
  let copyTimer: ReturnType<typeof setTimeout> | undefined
  let status: CollabStatus = 'connecting'
  let socket: CollabSocket | null = null
  let access: 'write' | 'read' = 'read'
  let readReason: CollabReadOnlyReason | null = null
  let synced = false
  /** The server holds what was typed here and cannot store it yet. */
  let storedLate = false
  /** Step 2 went out on this connection: later edits go as updates. */
  let ready = false
  let pending = 0
  let unsent: string | null = null
  let attempt = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let destroyed = false
  let stopped = false
  let staleHold = false
  /** 4413: no connection until the person deletes something (`onDocUpdate`). */
  let sizeHold = false
  let offlineMaxDays = 14
  let oldestUnsentAt: number | null = null
  let unsentFrom: UnsentFrom = new Map()
  let removed: string | null = null

  const setStatus = (s: CollabStatus) => {
    if (s === status) return
    status = s
    opts.onStatus?.(s)
  }

  /**
   * The browser refused to write into the offline copy, or took it away: nothing more goes into it, and the page says so. A copy that
   * was closed because the page left the document is no loss.
   */
  const loseCopy = (copy: IndexeddbPersistence) => {
    if (copy._destroyed || persistence !== copy || !isCopyKept) return
    isCopyKept = false
    copy.doc.off('update', copy._storeUpdate)
    opts.onStatus?.(status)
  }
  const inCopy = (use: (copy: IndexeddbPersistence) => Promise<unknown>) => {
    const copy = persistence
    if (copy) void use(copy).catch(() => loseCopy(copy))
  }

  const markUnsent = (update: Uint8Array) => {
    if (noteUnsent(unsentFrom, update)) inCopy((copy) => copy.set(UNSENT_FROM, JSON.stringify([...unsentFrom])))
    if (oldestUnsentAt !== null) return
    const at = (oldestUnsentAt = now())
    inCopy((copy) => copy.set(OLDEST_UNSENT, at))
  }

  const markAllSent = () => {
    pending = 0
    oldestUnsentAt = null
    inCopy((copy) => copy.del(OLDEST_UNSENT))
  }

  const canSend = () => socket !== null && socket.readyState === OPEN && ready && access === 'write'

  // y-indexeddb stores a record per update and merges them into one a second after the last: while people keep
  // typing that second never comes, and the copy (and the next load from it) grows until the document goes quiet
  let mergedAt = Number.NEGATIVE_INFINITY
  const mergeOfflineCopy = () => {
    const p = persistence
    if (!p || !isCopyKept || p._dbsize < PREFERRED_TRIM_SIZE || now() - mergedAt < OFFLINE_MERGE_EVERY_MS) return
    mergedAt = now()
    try {
      void storeState(p, false).catch(() => undefined)
    } catch {
      // the database closed meanwhile: the next load merges it
    }
  }

  const onDocUpdate = (update: Uint8Array, origin: unknown) => {
    mergeOfflineCopy()
    // `persistence` is null without an offline copy: an edit with no origin (a script, Y.transact without one) is
    // still the person's and is sent
    if (origin === provider || (persistence !== null && origin === persistence)) return
    if (canSend()) socket?.send(syncFrame(SYNC_UPDATE, update))
    else {
      pending++
      markUnsent(update)
      if (sizeHold && deletesContent(update)) {
        sizeHold = false
        void connect()
      }
    }
  }

  const onAwarenessUpdate = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === provider) return
    const changed = [...added, ...updated, ...removed]
    // while the copy is read nothing is said on the connection: who is here goes out with the first word
    if (socket && socket.readyState === OPEN && isLoaded && changed.length > 0) socket.send(awarenessFrame(encodeAwarenessUpdate(awareness, changed)))
  }

  const attach = (d: Y.Doc) => {
    d.on('update', onDocUpdate)
    awareness.on('update', onAwarenessUpdate)
    if (opts.offline) openCopy(offlineDatabaseName(opts.offline.userId, opts.documentId), d)
  }

  /**
   * Reads the offline copy, and keeps it from then on. y-indexeddb says nothing when the browser does not open its storage (a broken
   * profile, a full disk, a policy; Safari sometimes answers nothing at all): the document opens without a copy then. One that is only
   * slow stays where it is, for the next visit.
   */
  const openCopy = (name: string, d: Y.Doc) => {
    const p = new OfflineCopy(name, d)
    persistence = p
    isCopyKept = true
    isLoaded = false
    const orgId = opts.offline?.orgId
    const edits = Promise.all([p.get(OLDEST_UNSENT), p.get(UNSENT_FROM), orgId && p.get(COPY_ORG)]).then(([at, from, org]) => {
      if (persistence !== p) return
      if (orgId && org !== orgId) inCopy((copy) => copy.set(COPY_ORG, orgId))
      if (typeof at === 'number') {
        oldestUnsentAt = at
        pending = Math.max(pending, 1)
      }
      if (typeof from === 'string') unsentFrom = new Map([...(JSON.parse(from) as [number, number][]), ...unsentFrom])
    })
    const read = Promise.all([p.whenSynced, edits])
    loaded = new Promise<void>((resolve) => {
      const goOnWithout = () => {
        clearTimeout(copyTimer)
        if (persistence === p && !destroyed) {
          loseCopy(p)
          persistence = null
          void p.destroy()
        }
        resolve()
      }
      copyTimer = setTimeout(goOnWithout, opts.copyOpensWithinMs ?? OFFLINE_COPY_OPENS_WITHIN_MS)
      read.then(() => {
        clearTimeout(copyTimer)
        resolve()
      }, goOnWithout)
      p.opened.then((db) => {
        for (const end of DATABASE_ENDS) (db as unknown as DatabaseEvents).addEventListener(end, () => loseCopy(p))
      }, goOnWithout)
    }).then(() => {
      if (persistence === p || persistence === null) isLoaded = true
    })
  }

  const detach = (d: Y.Doc) => {
    d.off('update', onDocUpdate)
    awareness.off('update', onAwarenessUpdate)
  }

  const provider = {} as CollabProvider

  const closeSocket = () => {
    const s = socket
    socket = null
    storedLate = false
    synced = false
    ready = false
    if (s) {
      s.onopen = s.onmessage = s.onclose = s.onerror = null
      try {
        s.close(1000, 'client')
      } catch {
        // already closed
      }
    }
  }

  const schedule = () => {
    if (destroyed || stopped || sizeHold || timer) return
    const delay = backoffDelay(attempt, minMs, maxMs, opts.random)
    attempt++
    timer = setTimeout(() => {
      timer = null
      void connect()
    }, delay)
  }

  /** Access lost: the Markdown of the local document when it holds edits the server never got, in memory only. */
  const keepUnsentOnDenial = () => {
    if (pending === 0 || !opts.kind) return
    try {
      unsent = yjsAdapter.toMarkdown(doc, opts.kind)
    } catch {
      unsent = null
    }
  }

  /** Starts again from the server's copy: keeps what the person saw, drops the local state and the offline copy. */
  const restartFromServer = async () => {
    if (opts.kind) {
      try {
        unsent = yjsAdapter.toMarkdown(doc, opts.kind)
      } catch {
        unsent = null
      }
    }
    closeSocket()
    detach(doc)
    removeAwarenessStates(awareness, [awareness.clientID], 'restart')
    const old = persistence
    persistence = null
    if (old) {
      await old.clearData().catch(() => undefined)
    }
    pending = 0
    oldestUnsentAt = null
    unsentFrom = new Map()
    const fresh = new Y.Doc()
    const state = awareness.getLocalState()
    awareness.destroy()
    doc = fresh
    awareness = new Awareness(fresh)
    if (state) awareness.setLocalState(state)
    attach(fresh)
    opts.onDocReplaced?.(fresh)
  }

  const handleMessage = (data: Uint8Array) => {
    const d = decoding.createDecoder(data)
    const type = decoding.readVarUint(d)
    if (type === COLLAB_MESSAGE.sync) {
      const kind = decoding.readVarUint(d)
      const payload = decoding.readVarUint8Array(d)
      if (kind === SYNC_STEP1) {
        // The server's state vector: send what it lacks (only with write access; a read connection sends nothing).
        if (access === 'write') {
          socket?.send(syncFrame(SYNC_STEP2, Y.encodeStateAsUpdate(doc, payload)))
          ready = true
          markAllSent()
        }
        return
      }
      const typed = kind === SYNC_STEP2 && unsentFrom.size > 0 ? typedBlocks(doc, unsentFrom) : []
      Y.applyUpdate(doc, payload, provider)
      if (kind === SYNC_STEP2 && !synced) {
        if (access === 'write' && unsentFrom.size > 0) {
          removed = removedText(doc, typed) ?? removed
          unsentFrom = new Map()
          inCopy((copy) => copy.del(UNSENT_FROM))
        }
        synced = true
        attempt = 0
        setStatus(access === 'write' ? 'synced' : 'read-only')
      }
      return
    }
    if (type === COLLAB_MESSAGE.awareness) {
      applyAwarenessUpdate(awareness, decoding.readVarUint8Array(d), provider)
      return
    }
    if (type === COLLAB_MESSAGE.stored) {
      const isLate = decoding.readVarUint(d) === 0
      if (isLate === storedLate) return
      storedLate = isLate
      opts.onStatus?.(status)
      return
    }
    if (type === COLLAB_MESSAGE.access) {
      const value = decoding.readVarString(d)
      if (value === 'write') {
        const was = access
        access = 'write'
        readReason = null
        if (synced && was === 'read') {
          // write again on an open connection: what changed here meanwhile goes as one update (the server drops
          // what it already holds)
          if (pending > 0) socket?.send(syncFrame(SYNC_UPDATE, Y.encodeStateAsUpdate(doc)))
          ready = true
          markAllSent()
        }
        if (synced) setStatus('synced')
        return
      }
      // `read-only`: offline edits the server will never take are kept as text, then the provider starts again
      // from the server's copy (edits it dropped after a lock arrive as close 4409 instead).
      access = 'read'
      const reason = decoding.hasContent(d) ? decoding.readVarString(d) : 'role'
      const before = readReason
      readReason = (READ_ONLY_REASONS.includes(reason) ? reason : 'role') as CollabReadOnlyReason
      if (pending > 0) {
        closeSocket()
        void restartFromServer().then(() => connect())
        return
      }
      // whoever only reads stays `read-only` when the document is approved or reopened: the reason is the news then
      if (status === 'read-only' && readReason !== before) opts.onStatus?.(status)
      else setStatus('read-only')
    }
  }

  /** The oldest edit that the server never got is too old to go out by itself: the person decides, and until then nothing connects. */
  const waitsForPerson = (): boolean => {
    if (oldestUnsentAt !== null && now() - oldestUnsentAt > offlineMaxDays * DAY_MS) staleHold = true
    if (staleHold) setStatus('offline-stale')
    return staleHold
  }

  const connect = async (): Promise<void> => {
    if (destroyed || stopped || sizeHold) return
    if (isLoaded && waitsForPerson()) return
    setStatus('connecting')
    let ticket: CollabTicket
    try {
      ticket = await opts.getTicket()
    } catch (err) {
      // what the page then says, and the words that it keeps for the person, are of the whole text
      await loaded
      if (destroyed || waitsForPerson()) return
      const code = (err as { status?: number; code?: string } | null) ?? {}
      if (code.status === 401 || code.code === 'unauthenticated') setStatus('signed-out')
      else if (code.status === 403 || code.status === 404 || code.code === 'not_found' || code.code === 'forbidden') {
        stopped = true
        keepUnsentOnDenial()
        setStatus('denied')
        await persistence?.clearData().catch(() => undefined)
        return
      } else setStatus('offline')
      schedule()
      return
    }
    if (destroyed || stopped) return
    if (typeof ticket.offlineMaxDays === 'number') offlineMaxDays = ticket.offlineMaxDays
    if (isLoaded && waitsForPerson()) return
    access = ticket.access
    // the server says why at once when it holds the connection read-only
    readReason = null
    const sep = ticket.url.includes('?') ? '&' : '?'
    const s = createSocket(`${ticket.url}${sep}ticket=${encodeURIComponent(ticket.ticket)}&documentId=${encodeURIComponent(opts.documentId)}`)
    s.binaryType = 'arraybuffer'
    socket = s
    // The connection is made while the offline copy is still read, which takes a second for a long document. What it says waits for that
    // text, in its order: the server hears what is here only when all of it is here, and nothing at all when the person has to decide first
    let held: (() => void)[] | null = isLoaded ? null : []
    if (held) {
      void loaded.then(() => {
        const waiting = held ?? []
        held = null
        if (socket === s && waitsForPerson()) return closeSocket()
        for (const go of waiting) if (socket === s) go()
      })
    }
    const inTurn = (go: () => void) => (held ? void held.push(go) : go())
    s.onopen = () =>
      inTurn(() => {
        if (s.readyState !== OPEN) return
        setStatus('connected')
        s.send(syncFrame(SYNC_STEP1, Y.encodeStateVector(doc)))
        if (awareness.getLocalState() !== null) s.send(awarenessFrame(encodeAwarenessUpdate(awareness, [awareness.clientID])))
      })
    s.onmessage = (ev) => {
      const raw = ev.data
      const bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw instanceof Uint8Array ? raw : null
      if (!bytes) return
      const isHeld = held !== null
      inTurn(() => {
        // The connection went while the text was read: an answer would go nowhere, and the words in it would count as sent. The next
        // connection says all of it again
        if (isHeld && s.readyState !== OPEN) return
        try {
          handleMessage(bytes)
        } catch {
          // a frame we cannot read: the server never sends one; ignore it
        }
      })
    }
    s.onerror = () => undefined
    s.onclose = (ev) => inTurn(() => {
      if (socket !== s) return
      socket = null
      storedLate = false
      synced = false
      ready = false
      // remote cursors go with the connection
      const others = [...awareness.getStates().keys()].filter((id) => id !== awareness.clientID)
      if (others.length > 0) removeAwarenessStates(awareness, others, provider)
      onClose(ev.code)
    })
  }

  const onClose = (code: number) => {
    if (destroyed) return
    switch (code) {
      case COLLAB_CLOSE.accessLost:
      case COLLAB_CLOSE.documentGone:
        stopped = true
        keepUnsentOnDenial()
        setStatus('denied')
        void persistence?.clearData().catch(() => undefined)
        return
      case COLLAB_CLOSE.reload:
        void restartFromServer().then(() => {
          setStatus('connecting')
          void connect()
        })
        return
      case COLLAB_CLOSE.tooLarge:
        sizeHold = true
        setStatus('too-large')
        return
      case COLLAB_CLOSE.schema:
        stopped = true
        setStatus('denied')
        return
      case COLLAB_CLOSE.unreadable:
        // the server cannot read the document's stored state: trying again would get the same answer. The offline
        // copy stays (edits typed meanwhile are not lost).
        stopped = true
        setStatus('unreadable')
        return
      default:
        setStatus('offline')
        schedule()
    }
  }

  Object.assign(provider, {
    destroy() {
      destroyed = true
      clearTimeout(copyTimer)
      if (timer) clearTimeout(timer)
      timer = null
      closeSocket()
      detach(doc)
      awareness.destroy()
      void persistence?.destroy()
    },
    get awareness() {
      return awareness
    },
    doc: () => doc,
    status: () => status,
    readOnlyReason: () => readReason,
    access: () => access,
    pendingUpdates: () => pending,
    isStoredLate: () => storedLate,
    unsentText: () => unsent,
    removedText: () => removed,
    oldestUnsentAt: () => oldestUnsentAt,
    sendStale() {
      if (!staleHold) return
      staleHold = false
      const at = (oldestUnsentAt = now())
      inCopy((copy) => copy.set(OLDEST_UNSENT, at))
      void connect()
    },
    discardStale() {
      if (!staleHold) return
      staleHold = false
      void restartFromServer().then(() => {
        unsent = null
        void connect()
      })
    },
    whenLoaded: () => loaded,
    keepsCopy: () => isCopyKept,
  })

  attach(doc)
  void connect()
  return provider
}
