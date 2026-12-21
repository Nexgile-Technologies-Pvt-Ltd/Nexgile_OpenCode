/**
 * SPC-02: the co-editing service never stops platform-api from starting when the database refuses LISTEN, and a
 * rights check never closes a person who joined a room while it read the rights (the lock race of #415 in Cloud CI).
 */
import { expect, test } from 'bun:test'
import { SPECS_COLLAB_CLOSE_CODES as CLOSE } from '@nexgile/platform-client'
import { fakeDb } from '../../../../test/helpers/fake-db.ts'
import { testConfig } from '../../../config.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import type { RoomRights } from '../room.ts'
import { CollabService, RIGHTS_READS_PER_CHECK } from '../service.ts'
import { conn, DOC, loaded, MemoryStorage, ORG, PROJECT, tick } from './room-helpers.ts'

test('start() with a database that refuses LISTEN logs specs.collab.listen_failed and resolves', async () => {
  const { logger, entries } = createCapturingLogger({ env: 'test', version: 'test' })
  const service = new CollabService({ db: fakeDb(), config: testConfig().specsCollab, events: { audit: { record: async () => undefined } as never }, logger })
  await service.start()
  expect(
    entries()
      .filter((e) => e.event === 'specs.collab.listen_failed')
      .map((e) => e.channel)
      .sort(),
  ).toEqual(['session_revoked', 'spec_collab', 'spec_collab_awareness', 'spec_collab_rights'])
  await service.close()
})

async function until(check: () => boolean, what: string, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await tick(2)
  }
}

/** A service on storage in memory whose rights reads wait until the test answers them. */
function rightsWorld() {
  const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
  const reads: Array<{ userIds: string[]; answer: (r: RoomRights) => void }> = []
  const service = new CollabService({
    db: fakeDb(),
    config: { ...testConfig().specsCollab, groupCommitMs: 5, roomUnloadMs: 50 },
    events: { audit: { record: async () => undefined } as never },
    logger,
    storage: new MemoryStorage(),
    load: async () => loaded(),
    rights: (_orgId, _documentId, userIds) => new Promise<RoomRights>((answer) => reads.push({ userIds: [...userIds], answer })),
  })
  const rights = (access: Array<[string, 'write' | 'read' | 'none']>): RoomRights => ({ gone: false, lock: 'none', access: new Map(access) })
  return { service, reads, rights }
}

test('a person who joins while the rights are read is not closed with 4403: the rights are read again with them', async () => {
  const { service, reads, rights } = rightsWorld()
  const a = conn('a')
  service.open(ORG, DOC, a)
  await until(() => a.accessFrames.length > 0, 'a joined')
  const checking = service.checkRights(PROJECT)
  await until(() => reads.length === 1, 'the first read')
  expect(reads[0]!.userIds).toEqual(['a'])
  // b opens the document while the rights of a are read
  const b = conn('b')
  service.open(ORG, DOC, b)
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
  const { service, reads, rights } = rightsWorld()
  const first = conn('p0')
  service.open(ORG, DOC, first)
  await until(() => first.accessFrames.length > 0, 'p0 joined')
  void service.checkRights(PROJECT)
  const joined = [first]
  for (let i = 0; i < RIGHTS_READS_PER_CHECK; i++) {
    await until(() => reads.length === i + 1, `read ${i + 1}`)
    const c = conn(`p${i + 1}`)
    service.open(ORG, DOC, c)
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
