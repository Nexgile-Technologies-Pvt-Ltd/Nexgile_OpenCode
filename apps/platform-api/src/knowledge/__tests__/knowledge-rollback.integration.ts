/**
 * Withdrawing SAG-02 (src/knowledge/rollback.ts, `scripts/knowledge-rollback.ts`) against PostgreSQL, through PLT-17's
 * objects service on the in-memory store, with SPC-01's two organisations:
 *
 * - Notes in both organisations, one with two versions: the count names every object and both organisations; the
 *   removal deletes and purges each (no `knowledge` object row, no stored key under either organisation's
 *   `knowledge/` prefix, no `knowledge_versions` row), audits `object.deleted` in each organisation, lowers its storage
 *   usage, and leaves another class's object alone.
 * - A second run finds nothing and changes nothing; a store that refuses a purge counts it as failed, and the next
 *   run purges it.
 * - The script's arguments: nothing (count), `--apply`, anything else a usage error.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { createJobQueue } from '@nexgile/db'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { parseKnowledgeRollbackArgs } from '../../../scripts/knowledge-rollback.ts'
import { createAuditSink } from '../../audit/sink.ts'
import { OBJECT_CLASSES } from '../../modules/storage/classes.ts'
import { orgPrefix } from '../../modules/storage/keys.ts'
import { createMemoryStore } from '../../modules/storage/local-stores.ts'
import { createObjectsService, type ObjectsService } from '../../modules/storage/objects-service.ts'
import { createSpecsFixture, type SpecsFixture } from '../../specs/__tests__/fixtures.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import { createNote, type KnowledgeContext } from '../files.ts'
import { withKnowledgeLimits } from '../object-class.ts'
import { countKnowledgeObjects, removeKnowledgeObjects } from '../rollback.ts'

let t: PlatformTestDb
let f: SpecsFixture
let objects: ObjectsService
const store = createMemoryStore({ baseUrl: 'http://127.0.0.1:4100' })

beforeAll(async () => {
  t = await platformTestDb()
  f = await createSpecsFixture(t.db)
  objects = createObjectsService({
    db: t.db,
    store,
    env: 'test',
    queue: createJobQueue(t.db),
    classes: withKnowledgeLimits(OBJECT_CLASSES, DEFAULT_KNOWLEDGE_CONFIG.fileMaxBytes),
    auditSink: createAuditSink({ db: t.db, env: 'test' }),
  })
})
afterAll(async () => {
  await t?.drop()
})

const ctx = (): KnowledgeContext => ({ audit: createAuditSink({ db: t.db, env: 'test' }), config: DEFAULT_KNOWLEDGE_CONFIG })

async function note(orgId: string, userId: string, projectId: string | null, name: string, markdown: string) {
  return createNote(t.db, ctx(), objects, { userId }, { orgId, projectId, name, markdown })
}

/** A `dev_demo` object of org A, which the rollback leaves alone. */
async function demoObject(): Promise<string> {
  const body = new TextEncoder().encode('not knowledge')
  const sha256 = createHash('sha256').update(body).digest('hex')
  const orgId = f.orgA.id
  const created = await t.db.withOrg(orgId, (tx) =>
    objects.createUpload(tx, { orgId, class: 'dev_demo', fileName: 'demo.txt', contentType: 'text/plain', sizeBytes: body.length, sha256, createdBy: f.people.owner.userId }),
  )
  const put = await store.handleSigned(new Request(created.upload.url, { method: 'PUT', headers: created.upload.headers, body }))
  expect(put.ok).toBe(true)
  await t.db.withOrg(orgId, (tx) => objects.complete(tx, created.object.id, f.people.owner.userId))
  await objects.verify(orgId, created.object.id)
  return created.object.id
}

const knowledgeRows = async () => (await t.admin`select count(*)::int as n from objects where class = 'knowledge'`)[0].n as number
const storedUnder = async (orgId: string) => (await store.list('objects', `${orgPrefix(orgId)}knowledge/`)).length

describe('knowledge rollback (SAG-02)', () => {
  test('counts, then deletes and purges every knowledge object of every organisation, and nothing else', async () => {
    const A = f.orgA.id
    const B = f.orgB.id
    const ownerA = f.people.owner.userId
    const ownerB = f.people.outsider.userId
    await note(A, ownerA, f.project.id, 'decisions.md', '# Decisions\n\nVersion one.\n')
    await note(A, ownerA, f.project.id, 'decisions.md', '# Decisions\n\nVersion two.\n')
    await note(A, ownerA, null, 'glossary.md', '# Glossary\n\nA ledger.\n')
    await note(B, ownerB, null, 'b-notes.md', '# B\n\nOrganisation B.\n')
    const demo = await demoObject()

    expect(await countKnowledgeObjects(t.db)).toEqual({ organisations: 2, objects: 4 })
    expect(await storedUnder(A)).toBe(3)
    expect(await storedUnder(B)).toBe(1)
    const usageBefore = (await t.admin`select bytes::int as bytes from storage_usage where org_id = ${A}`)[0]?.bytes as number

    const rounds: number[] = []
    const done = await removeKnowledgeObjects({ db: t.db, objects }, { batch: 3, onBatch: (s) => rounds.push(s.objects) })
    expect(done).toEqual({ organisations: 2, objects: 4, versions: 4, failed: 0 })
    expect(rounds).toEqual([3, 4])

    expect(await knowledgeRows()).toBe(0)
    expect(await storedUnder(A)).toBe(0)
    expect(await storedUnder(B)).toBe(0)
    expect((await t.admin`select count(*)::int as n from knowledge_versions`)[0].n).toBe(0)
    const audited = (await t.admin`select org_id, count(*)::int as n from audit_events where action = 'object.deleted' group by org_id order by n desc`) as Array<{ org_id: string; n: number }>
    expect(Object.fromEntries(audited.map((r) => [r.org_id, r.n]))).toEqual({ [A]: 3, [B]: 1 })
    const usageAfter = (await t.admin`select bytes::int as bytes from storage_usage where org_id = ${A}`)[0]?.bytes as number
    expect(usageAfter).toBeLessThan(usageBefore)
    // Another class is untouched
    expect((await t.admin`select state from objects where id = ${demo}`)[0].state).toBe('ready')

    // A second run finds nothing
    expect(await countKnowledgeObjects(t.db)).toEqual({ organisations: 0, objects: 0 })
    expect(await removeKnowledgeObjects({ db: t.db, objects })).toEqual({ organisations: 0, objects: 0, versions: 0, failed: 0 })
  })

  test('a purge the store refuses is counted as failed, and the next run purges it', async () => {
    const A = f.orgA.id
    await note(A, f.people.owner.userId, f.project.id, 'retry.md', '# Retry\n\nOnce more.\n')
    let refuse = true
    const flaky: Pick<ObjectsService, 'delete' | 'purge'> = {
      delete: (tx, orgId, id) => objects.delete(tx, orgId, id),
      purge: async (orgId, id) => {
        if (refuse) throw new Error('store refused')
        return objects.purge(orgId, id)
      },
    }
    expect(await removeKnowledgeObjects({ db: t.db, objects: flaky })).toEqual({ organisations: 1, objects: 0, versions: 0, failed: 1 })
    expect((await t.admin`select state from objects where class = 'knowledge'`).map((r: { state: string }) => r.state)).toEqual(['deleting'])
    refuse = false
    expect(await removeKnowledgeObjects({ db: t.db, objects: flaky })).toEqual({ organisations: 1, objects: 1, versions: 1, failed: 0 })
    expect(await knowledgeRows()).toBe(0)
  })

  test("the script's arguments", () => {
    expect(parseKnowledgeRollbackArgs([])).toEqual({ apply: false })
    expect(parseKnowledgeRollbackArgs(['--apply'])).toEqual({ apply: true })
    expect(parseKnowledgeRollbackArgs(['--yes'])).toBeNull()
    expect(parseKnowledgeRollbackArgs(['--apply', '--apply'])).toBeNull()
  })
})
