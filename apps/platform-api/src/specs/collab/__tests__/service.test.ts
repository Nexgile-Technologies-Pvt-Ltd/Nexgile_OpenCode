/**
 * SPC-02: the co-editing service never stops platform-api from starting when the database refuses LISTEN, a
 * rights check never closes a person who joined a room while it read the rights (the lock race of #415 in Cloud CI),
 * and nobody comes in with rights that they had only when their ticket was given.
 */
import { describe, expect, test } from 'bun:test'
import { SPECS_COLLAB_CLOSE_CODES as CLOSE } from '@nexgile/platform-client'
import * as Y from 'yjs'
import { fakeDb } from '../../../../test/helpers/fake-db.ts'
import { testConfig } from '../../../config.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import type { RoomRights } from '../room.ts'
import { CollabService, RIGHTS_READS_PER_CHECK, SERVER_CHANGE_CONCURRENCY } from '../service.ts'
import { conn, DOC, loaded, MemoryStorage, ORG, PROJECT, syncMsg, tick, updateOf, type TestConn } from './room-helpers.ts'

test('start() with a database that refuses LISTEN logs specs.collab.listen_failed and resolves', async () => {
  const { logger, entries } = createCapturingLogger({ env: 'test', version: 'test' })
  const service = new CollabService({ db: fakeDb(), config: testConfig().specsCollab, events: { audit: { record: async () => undefined } as never }, logger })
  await service.start()
  expect(
    entries()
      .filter((e) => e.event === 'specs.collab.listen_failed')
      .map((e) => e.channel)
      .sort(),
  ).toEqual(['membership_changed', 'session_revoked', 'spec_collab', 'spec_collab_awareness', 'spec_collab_rights'])
  await service.close()
})

async function until(check: () => boolean, what: string, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await tick(2)
  }
}

/** The people of `userIds` may all do `access`. */
const everybody = (access: 'write' | 'read' | 'none') => async (_orgId: string, _documentId: string, userIds: readonly string[]): Promise<RoomRights> => ({ gone: false, lock: 'none', access: new Map(userIds.map((id) => [id, access])) })
/** Who comes in may write, and is signed in. */
const welcome = { rights: everybody('write'), signedIn: async () => true, hasToSignIn: async () => false }

/** A service on storage in memory whose checks of a room's rights wait until the test answers them; who comes in with `open` may do what their ticket says. */
function rightsWorld() {
  const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
  const reads: Array<{ userIds: string[]; answer: (r: RoomRights) => void }> = []
  let entering: 'write' | 'read' | null = null
  const service = new CollabService({
    db: fakeDb(),
    config: { ...testConfig().specsCollab, groupCommitMs: 5, roomUnloadMs: 50 },
    events: { audit: { record: async () => undefined } as never },
    logger,
    storage: new MemoryStorage(),
    load: async () => loaded(),
    // `open` reads the rights of the one who comes in at once, before it returns
    rights: (orgId, documentId, userIds) => (entering ? everybody(entering)(orgId, documentId, userIds) : new Promise<RoomRights>((answer) => reads.push({ userIds: [...userIds], answer }))),
    signedIn: async () => true,
    hasToSignIn: async () => false,
  })
  const open = (c: TestConn) => {
    entering = c.access
    service.open(ORG, DOC, c)
    entering = null
  }
  const rights = (access: Array<[string, 'write' | 'read' | 'none']>): RoomRights => ({ gone: false, lock: 'none', access: new Map(access) })
  return { service, open, reads, rights }
}

test('a person who joins while the rights are read is not closed with 4403: the rights are read again with them', async () => {
  const { service, open, reads, rights } = rightsWorld()
  const a = conn('a')
  open(a)
  await until(() => a.accessFrames.length > 0, 'a joined')
  const checking = service.checkRights(PROJECT)
  await until(() => reads.length === 1, 'the first read')
  expect(reads[0]!.userIds).toEqual(['a'])
  // b opens the document while the rights of a are read
  const b = conn('b')
  open(b)
  await until(() => b.accessFrames.length > 0, 'b joined')
  reads[0]!.answer(rights([['a', 'write']]))
  await until(() => reads.length === 2, 'the second read')
  expect(b.closedWith).toBeNull()
  expect(b.access).toBe('write')
  expect(reads[1]!.userIds).toEqual(['a', 'b'])
  reads[1]!.answer(rights([['a', 'write'], ['b', 'none']]))
  await checking
  // what the second read says decides: b has no access now
  expect(b.closedWith?.code).toBe(CLOSE.accessLost)
  expect(a.closedWith).toBeNull()
  expect(reads).toHaveLength(2)
  await service.close()
})

test(`people joining during every read: ${RIGHTS_READS_PER_CHECK} reads, then the check runs again later; nobody is closed meanwhile`, async () => {
  const { service, open, reads, rights } = rightsWorld()
  const first = conn('p0')
  open(first)
  await until(() => first.accessFrames.length > 0, 'p0 joined')
  void service.checkRights(PROJECT)
  const joined = [first]
  for (let i = 0; i < RIGHTS_READS_PER_CHECK; i++) {
    await until(() => reads.length === i + 1, `read ${i + 1}`)
    const c = conn(`p${i + 1}`)
    open(c)
    await until(() => c.accessFrames.length > 0, `p${i + 1} joined`)
    joined.push(c)
    reads[i]!.answer(rights(reads[i]!.userIds.map((id) => [id, 'write'])))
  }
  await tick(20)
  expect(reads).toHaveLength(RIGHTS_READS_PER_CHECK)
  expect(joined.map((c) => c.closedWith)).toEqual(joined.map(() => null))
  // the next check (1 s later, after the notifications settle) covers everyone
  await until(() => reads.length === RIGHTS_READS_PER_CHECK + 1, 'the check again', 3000)
  expect(reads.at(-1)!.userIds.sort()).toEqual(joined.map((c) => c.userId).sort())
  reads.at(-1)!.answer(rights(joined.map((c) => [c.userId, 'write'])))
  await service.close()
})

/** A service whose reads of the rights, the sign-in and the document each wait until the test answers them. */
function comingIn() {
  const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
  const reads: Array<{ userIds: string[]; answer: (access: 'write' | 'read' | 'none' | 'gone') => void; fail: (e: Error) => void }> = []
  const rooms: number[] = []
  const given = { signedIn: true, coediting: true }
  let letLoad: () => void = () => undefined
  const isLoaded = new Promise<void>((done) => (letLoad = done))
  const service = new CollabService({
    db: fakeDb(),
    config: { ...testConfig().specsCollab, groupCommitMs: 5, roomUnloadMs: 30 },
    events: { audit: { record: async () => undefined } as never },
    logger,
    metrics: { rooms: (n) => void rooms.push(n) },
    storage: new MemoryStorage(),
    load: async () => (await isLoaded, loaded()),
    signedIn: async () => given.signedIn,
    hasToSignIn: async () => false,
    coediting: () => given.coediting,
    rights: (_orgId, _documentId, userIds) =>
      new Promise((answer, fail) => reads.push({ userIds: [...userIds], fail, answer: (access) => answer({ gone: access === 'gone', lock: 'none', access: new Map(access === 'gone' ? [] : userIds.map((id) => [id, access])) }) })),
  })
  return { service, reads, rooms, given, letLoad: () => letLoad() }
}

describe('the rights of now, not those of the ticket', () => {
  test('taken out of the project since the ticket: closed with 4403, and not one word of the document was sent', async () => {
    const { service, reads, rooms, letLoad } = comingIn()
    letLoad()
    const a = conn('a')
    service.open(ORG, DOC, a)
    await until(() => reads.length === 1, 'the read')
    expect(reads[0]!.userIds).toEqual(['a'])
    // what the page already wrote waits for the answer too
    service.receive(a, syncMsg(2, updateOf(new Y.Doc(), () => undefined)))
    await tick(20)
    expect(a.frames).toHaveLength(0)
    reads[0]!.answer('none')
    await until(() => a.closedWith !== null, 'a closed')
    expect(a.closedWith?.code).toBe(CLOSE.accessLost)
    expect(a.frames).toHaveLength(0)
    // the document does not stay loaded for somebody who may not come in
    await until(() => rooms.at(-1) === 0, 'the document unloaded')
    await service.close()
  })

  test('another role since the ticket: a write ticket only reads now, and one for reading writes', async () => {
    const { service, reads, letLoad } = comingIn()
    letLoad()
    const [less, more] = [conn('less', 'write'), conn('more', 'read')]
    service.open(ORG, DOC, less)
    service.open(ORG, DOC, more)
    await until(() => reads.length === 2, 'both reads')
    reads[0]!.answer('read')
    reads[1]!.answer('write')
    await until(() => less.accessFrames.length > 0 && more.accessFrames.length > 0, 'both joined')
    expect(less.accessFrames).toEqual(['read-only:role'])
    expect(more.accessFrames).toEqual(['write:granted'])
    await service.close()
  })

  test('live editing switched off for the person: who may write only reads, whatever the ticket and the rights say', async () => {
    const { service, reads, given, letLoad } = comingIn()
    letLoad()
    given.coediting = false
    const a = conn('a', 'read')
    service.open(ORG, DOC, a)
    await until(() => reads.length === 1, 'the read')
    reads[0]!.answer('write')
    await until(() => a.accessFrames.length > 0, 'a joined')
    expect(a.accessFrames).toEqual(['read-only:feature_disabled'])
    await service.close()
  })

  test('taken out while the rights are read, or while the document is loaded: they are read again before anything is sent', async () => {
    const { service, reads, letLoad } = comingIn()
    const a = conn('a')
    service.open(ORG, DOC, a)
    await until(() => reads.length === 1, 'the first read')
    reads[0]!.answer('write')
    await tick(5)
    // the document still loads: a check of its room would not find this connection
    service.rightsChanged(PROJECT)
    letLoad()
    await until(() => reads.some((r, i) => i > 0 && r.userIds.includes('a')), 'the second read')
    expect(a.frames).toHaveLength(0)
    // and once more, during that read, by a change across the organisation
    service.rightsChanged(`org:${ORG}`)
    reads.find((r, i) => i > 0 && r.userIds.includes('a'))!.answer('write')
    await until(() => reads.filter((r) => r.userIds.includes('a')).length === 3, 'the third read')
    expect(a.frames).toHaveLength(0)
    reads.filter((r) => r.userIds.includes('a'))[2]!.answer('none')
    await until(() => a.closedWith !== null, 'a closed')
    expect(a.closedWith?.code).toBe(CLOSE.accessLost)
    expect(a.frames).toHaveLength(0)
    for (const r of reads) r.answer('write')
    await service.close()
  })

  test(`rights that change during every read: after ${RIGHTS_READS_PER_CHECK} the person comes in, and the room is checked with them in it`, async () => {
    const { service, reads, letLoad } = comingIn()
    letLoad()
    const a = conn('a')
    service.open(ORG, DOC, a)
    for (let i = 0; i < RIGHTS_READS_PER_CHECK; i++) {
      await until(() => reads.length === i + 1, `read ${i + 1}`)
      // of another project: it settles without a read of its own
      service.rightsChanged('0b000000-0000-4000-8000-000000000002')
      reads[i]!.answer('write')
    }
    await until(() => a.accessFrames.length > 0, 'a joined')
    await until(() => reads.length === RIGHTS_READS_PER_CHECK + 1, 'the check of the room')
    expect(reads.at(-1)!.userIds).toEqual(['a'])
    reads.at(-1)!.answer('none')
    await until(() => a.closedWith !== null, 'a closed')
    expect(a.closedWith?.code).toBe(CLOSE.accessLost)
    await service.close()
  })

  test('signed out since the ticket: 4401; the document deleted since: 4404; the rights cannot be read: 4503, to be tried again', async () => {
    const { service, reads, rooms, given, letLoad } = comingIn()
    letLoad()
    given.signedIn = false
    const [out, gone, failed] = [conn('out'), conn('gone'), conn('failed')]
    service.open(ORG, DOC, out)
    await until(() => reads.length === 1, 'the first read')
    reads[0]!.answer('write')
    await until(() => out.closedWith !== null, 'closed')
    expect(out.closedWith?.code).toBe(CLOSE.ticket)
    given.signedIn = true
    service.open(ORG, DOC, gone)
    await until(() => reads.length === 2, 'the second read')
    reads[1]!.answer('gone')
    await until(() => gone.closedWith !== null, 'closed')
    expect(gone.closedWith?.code).toBe(CLOSE.documentGone)
    service.open(ORG, DOC, failed)
    await until(() => reads.length === 3, 'the third read')
    reads[2]!.fail(new Error('no database'))
    await until(() => failed.closedWith !== null, 'closed')
    expect(failed.closedWith?.code).toBe(CLOSE.unavailable)
    expect([out, gone, failed].flatMap((c) => c.frames)).toHaveLength(0)
    await until(() => rooms.at(-1) === 0, 'the document unloaded')
    await service.close()
  })

  test('the page went away before the answer: nothing is sent, nothing fails', async () => {
    const { service, reads, rooms, letLoad } = comingIn()
    letLoad()
    const a = conn('a')
    service.open(ORG, DOC, a)
    await until(() => reads.length === 1, 'the read')
    service.detach(a)
    reads[0]!.answer('write')
    await until(() => rooms.at(-1) === 0, 'the document unloaded')
    expect(a.frames).toHaveLength(0)
    expect(service.openConnections).toBe(0)
    await service.close()
  })

  test('the listener was away and is back: a change of rights may have been lost, so every open room is checked', async () => {
    const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
    let access: 'write' | 'none' = 'write'
    const again: Array<() => void> = []
    const db = fakeDb()
    db.listen = (async (channel: string, _onPayload: (payload: string) => void, opts?: { onListen?: () => void }) => {
      if (channel === 'spec_collab_rights' && opts?.onListen) again.push(opts.onListen)
      opts?.onListen?.()
      return { unlisten: async () => undefined }
    }) as typeof db.listen
    const service = new CollabService({
      db,
      config: { ...testConfig().specsCollab, groupCommitMs: 5, roomUnloadMs: 50 },
      events: { audit: { record: async () => undefined } as never },
      logger,
      storage: new MemoryStorage(),
      load: async () => loaded(),
      latestIds: async () => new Map(),
      signedIn: async () => true,
      hasToSignIn: async () => false,
      rights: (orgId, documentId, userIds) => everybody(access)(orgId, documentId, userIds),
    })
    await service.start()
    const a = conn('a')
    service.open(ORG, DOC, a)
    await until(() => a.accessFrames.length > 0, 'a joined')
    access = 'none'
    await tick(200)
    expect(a.closedWith).toBeNull()
    again[0]!()
    await until(() => a.closedWith !== null, 'a closed')
    expect(a.closedWith?.code).toBe(CLOSE.accessLost)
    await service.close()
  })
})

/** A service whose loads wait until the test answers them. */
function loadWorld() {
  const { logger, entries } = createCapturingLogger({ env: 'test', version: 'test' })
  const loads: Array<{ answer: (l: ReturnType<typeof loaded> | null) => void; fail: (e: Error) => void }> = []
  const rooms: number[] = []
  const service = new CollabService({
    db: fakeDb(),
    config: { ...testConfig().specsCollab, groupCommitMs: 5, roomUnloadMs: 30 },
    events: { audit: { record: async () => undefined } as never },
    logger,
    metrics: { rooms: (n) => void rooms.push(n) },
    storage: new MemoryStorage(),
    load: () => new Promise((answer, fail) => loads.push({ answer, fail })),
    ...welcome,
  })
  return { service, loads, rooms, warnings: () => entries().filter((e) => String(e.event).startsWith('specs.collab.')).map((e) => e.event) }
}

test('a document that a ticket was given for is loaded once, before the connection comes, which gets it at once', async () => {
  const { service, loads } = loadWorld()
  service.expect(ORG, DOC)
  service.expect(ORG, DOC)
  await until(() => loads.length === 1, 'the load')
  // the connection may come before the load is through: it waits for the same one
  const early = conn('early')
  service.open(ORG, DOC, early)
  loads[0]!.answer(loaded())
  await until(() => early.accessFrames.length > 0, 'the first connection joined')
  const late = conn('late')
  service.open(ORG, DOC, late)
  service.expect(ORG, DOC)
  await until(() => late.accessFrames.length > 0, 'the second connection joined')
  expect(loads).toHaveLength(1)
  await service.close()
})

test('a connection that never comes: the document is unloaded again, and one that comes later is served from a new load', async () => {
  const { service, loads, rooms } = loadWorld()
  service.expect(ORG, DOC)
  loads[0]!.answer(loaded())
  await until(() => rooms.at(-1) === 1, 'the document loaded')
  await until(() => rooms.at(-1) === 0, 'the document unloaded')
  const a = conn('a')
  service.open(ORG, DOC, a)
  await until(() => loads.length === 2, 'the second load')
  loads[1]!.answer(loaded())
  await until(() => a.accessFrames.length > 0, 'a joined')
  // with a connection it stays
  await tick(60)
  expect(rooms.at(-1)).toBe(1)
  expect(a.closedWith).toBeNull()
  await service.close()
})

test('a load for a ticket that fails, or finds the document gone, says nothing: the connection loads again; after the close nothing loads', async () => {
  const { service, loads, warnings } = loadWorld()
  service.expect(ORG, DOC)
  loads[0]!.fail(new Error('no database'))
  await tick(5)
  service.expect(ORG, DOC)
  loads[1]!.answer(null)
  await tick(5)
  expect(warnings()).toEqual([])
  const a = conn('a')
  service.open(ORG, DOC, a)
  loads[2]!.answer(loaded())
  await until(() => a.accessFrames.length > 0, 'a joined')
  await service.close()
  service.expect(ORG, DOC)
  expect(loads).toHaveLength(3)
})

test('a stored state Yjs cannot read closes with 4500 (do not retry) and logs specs.collab.state_unreadable; a load that fails otherwise is 4503', async () => {
  const { logger, entries } = createCapturingLogger({ env: 'test', version: 'test' })
  let load: () => Promise<ReturnType<typeof loaded>> = async () => loaded({ updates: [{ id: 1n, update: new Uint8Array([0xff, 0x13, 0x00, 0x7f, 0x01, 0x02]), actorUserId: null, source: 'server' } as never] })
  const service = new CollabService({
    db: fakeDb(),
    config: { ...testConfig().specsCollab, groupCommitMs: 5, roomUnloadMs: 50 },
    events: { audit: { record: async () => undefined } as never },
    logger,
    storage: new MemoryStorage(),
    load: () => load(),
    ...welcome,
  })
  const a = conn('a')
  service.open(ORG, DOC, a)
  await until(() => a.closedWith !== null, 'a closed')
  expect(a.closedWith?.code).toBe(CLOSE.unreadable)
  expect(entries().filter((e) => e.event === 'specs.collab.state_unreadable').map((e) => [e.level, e.document_id])).toEqual([['error', DOC]])
  // the next connection tries to load again: a database error is worth a retry
  load = async () => {
    throw new Error('connection terminated')
  }
  const b = conn('b')
  service.open(ORG, DOC, b)
  await until(() => b.closedWith !== null, 'b closed')
  expect(b.closedWith?.code).toBe(CLOSE.unavailable)
  await service.close()
})

/**
 * A service whose transactions take `txMs` each and count how many are open at once, overall and per document (read
 * from the advisory lock's key), as the pool sees them.
 */
function serverChangeWorld(serverChangeConcurrency?: number, txMs = 3) {
  const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
  const open = { now: 0, max: 0, perDoc: new Map<string, number>(), maxPerDoc: 0 }
  const db = fakeDb()
  db.withOrg = (async (orgId: string, fn: (tx: never) => Promise<unknown>) => {
    open.now++
    open.max = Math.max(open.max, open.now)
    let doc: string | null = null
    const named = () => async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const key = values.find((v) => typeof v === 'string' && v.startsWith('specs.collab.server-change:'))
      if (typeof key === 'string') {
        doc = key
        const n = (open.perDoc.get(doc) ?? 0) + 1
        open.perDoc.set(doc, n)
        open.maxPerDoc = Math.max(open.maxPerDoc, n)
      }
      void strings
      return []
    }
    try {
      await Bun.sleep(txMs)
      return await fn({ orgId, named, sql: named(), fragment: named() } as never)
    } finally {
      open.now--
      if (doc) open.perDoc.set(doc, (open.perDoc.get(doc) ?? 1) - 1)
    }
  }) as typeof db.withOrg
  const service = new CollabService({
    db,
    config: { ...testConfig().specsCollab, groupCommitMs: 1, roomUnloadMs: 50 },
    events: { audit: { record: async () => undefined } as never },
    logger,
    storage: new MemoryStorage(),
    load: async (_orgId, documentId) => loaded({ documentId }),
    ...(serverChangeConcurrency ? { serverChangeConcurrency } : {}),
  })
  return { service, open }
}

const appendLineChange = (line: string) => ({ doc: d, adapter, kind }: { doc: never; adapter: { toMarkdown(d: never, k: never): string; applyMarkdown(d: never, m: string, k: never, o: 'server'): void }; kind: never }) =>
  adapter.applyMarkdown(d, `${adapter.toMarkdown(d, kind)}\n${line}\n`, kind, 'server')

test('25 server changes of one document at once: one transaction at a time, each change kept, none refused', async () => {
  const { service, open } = serverChangeWorld()
  const outs = await Promise.all(Array.from({ length: 25 }, (_, i) => service.applyServerChange(ORG, DOC, { kind: 'import', ref: `c${i}` }, appendLineChange(`Line ${i}.`) as never)))
  // the 25 queued without a connection: never two transactions of the document open at once
  expect(open.maxPerDoc).toBe(1)
  expect(open.max).toBe(1)
  expect(new Set(outs.map((o) => o.revision)).size).toBe(outs.length)
  const text = await service.readLiveDocument(ORG, DOC, ({ doc, adapter, kind }) => adapter.toMarkdown(doc, kind))
  for (let i = 0; i < 25; i++) expect(text).toContain(`Line ${i}.`)
  await service.close()
})

test('server changes of many documents at once: at most the cap run, the rest wait without a connection', async () => {
  expect(SERVER_CHANGE_CONCURRENCY).toBeLessThanOrEqual(10)
  const { service, open } = serverChangeWorld(3)
  const docs = Array.from({ length: 12 }, (_, i) => `0d000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`)
  const outs = await Promise.all(docs.flatMap((doc) => [0, 1].map((k) => service.applyServerChange(ORG, doc, { kind: 'import', ref: `${doc}-${k}` }, appendLineChange(`Change ${k}.`) as never))))
  expect(outs).toHaveLength(24)
  expect(open.max).toBe(3)
  expect(open.maxPerDoc).toBe(1)
  // a later change runs once the queue is empty
  await service.applyServerChange(ORG, docs[0]!, { kind: 'import', ref: 'after' }, appendLineChange('After.') as never)
  expect(open.now).toBe(0)
  await service.close()
})

test('a failed server change does not hold up the next change of its document', async () => {
  const { service } = serverChangeWorld()
  const failing = service.applyServerChange(ORG, DOC, { kind: 'import', ref: 'bad' }, () => {
    throw new Error('the change cannot be made')
  })
  const next = service.applyServerChange(ORG, DOC, { kind: 'import', ref: 'good' }, appendLineChange('Still made.') as never)
  await expect(failing).rejects.toThrow('the change cannot be made')
  await next
  const text = await service.readLiveDocument(ORG, DOC, ({ doc, adapter, kind }) => adapter.toMarkdown(doc, kind))
  expect(text).toContain('Still made.')
  await service.close()
})
