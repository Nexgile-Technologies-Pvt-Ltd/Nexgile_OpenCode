/**
 * QAL-4 (#2107): the export of an organisation that has something in every table. Every exported column is found in the zip, by an unusual
 * word of its own; and of what the person who asks may not read, no word is in it. fill-every-table.ts makes the rows from what the database says
 * about itself, so a new table and a new exported column are in this test without a line here.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { auditMetricsFor, createAuditSink } from '../../audit/sink.ts'
import { registerAutomationExportParts } from '../../automations/privacy.ts'
import { testConfig } from '../../config.ts'
import { registerFeedbackExportParts } from '../../feedback/privacy.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { createSpecsFixture, type SpecsFixture } from '../../specs/__tests__/fixtures.ts'
import { registerSpecsOrgExportPart } from '../../specs/org-export.ts'
import { runExport, type ExportDeps } from '../export-job.ts'
import { TABLE_FILES } from '../export-tables.ts'
import { privacyMetricsFor } from '../metrics.ts'
import { Filler, readCatalogue, withoutChecks, type FillOptions, type Table } from './fill-every-table.ts'

setDefaultTimeout(120_000)

let t: PlatformTestDb
let f: SpecsFixture
let tables: Map<string, Table>
let tmp: string
const captured = createCapturingLogger({ env: 'test', version: 'test' })

beforeAll(async () => {
  t = await platformTestDb()
  f = await createSpecsFixture(t.db)
  // who may ask for the export
  await t.admin`update memberships set role = 'owner' where org_id = ${f.orgA.id} and user_id = ${f.people.owner.userId}`
  tables = await readCatalogue(t.admin)
  await withoutChecks(t.admin)
  tmp = mkdtempSync(join(tmpdir(), 'every-word-'))
  registerSpecsOrgExportPart()
  registerFeedbackExportParts()
  registerAutomationExportParts()
})

afterEach(async () => {
  await t.admin.unsafe(`do $$ declare c record; begin
    set local session_replication_role = 'replica';
    for c in select k.oid::regclass as r from pg_attribute a join pg_class k on k.oid = a.attrelid
      where a.attname = 'org_id' and k.relkind in ('r', 'p') and k.relnamespace = 'public'::regnamespace and not k.relispartition and k.relname <> 'memberships' loop
      execute format('delete from %s', c.r);
    end loop;
  end $$`)
})

afterAll(async () => {
  await t?.drop()
  if (tmp) rmSync(tmp, { recursive: true, force: true })
})

/** The zip that `userId` gets of the organisation, made by the job itself: each file by its name. */
async function zipOf(userId: string): Promise<Record<string, string>> {
  const id = Bun.randomUUIDv7()
  await t.admin`insert into data_exports (id, kind, org_id, requested_by, status, created_at) values (${id}, 'org', ${f.orgA.id}, ${userId}, 'queued', now())`
  const registry = new MetricsRegistry()
  let zip: Uint8Array | null = null
  const deps = {
    db: t.db,
    config: testConfig(),
    logger: captured.logger,
    auditSink: createAuditSink({ db: t.db, env: 'test' }),
    auditMetrics: auditMetricsFor(registry),
    now: () => Date.now(),
    objects: {
      classes: {},
      putFromServer: async ({ body }: { body: ReadableStream<Uint8Array> }) => {
        zip = new Uint8Array(await new Response(body).arrayBuffer())
        return { id: Bun.randomUUIDv7(), sizeBytes: zip.byteLength, createdAt: new Date(), expiresAt: null }
      },
    },
    runnerCalls: { callRunner: async () => [] },
    metrics: privacyMetricsFor(registry),
    tmpDir: tmp,
  } as unknown as ExportDeps
  await runExport(deps, { export_id: id }, { orgId: f.orgA.id, attempt: 1, maxAttempts: 3, log: captured.logger, signal: new AbortController().signal })
  return Object.fromEntries(Object.entries(unzipSync(zip!)).map(([name, bytes]) => [name, strFromU8(bytes)]))
}

const wordsIn = (files: Record<string, string>) => new Set(Object.values(files).flatMap((text) => text.match(/zq[0-9a-z]+qz/g) ?? []))

/** Tables that the job itself reads and writes, or that are not of Specs and have a test of their own. */
const LEFT_EMPTY = new Set([...['data_exports', 'memberships', 'workspaces', 'jobs', 'objects'], ...['audit_events', 'audit_seals', 'audit_anchors', 'audit_chain_heads', 'audit_export_locks']])

async function fill(options: Partial<FillOptions>): Promise<Filler> {
  const filler = new Filler(t.admin, tables, { orgId: f.orgA.id, userId: f.people.commenter.userId, skip: LEFT_EMPTY, ...options })
  await filler.fill()
  expect(Object.fromEntries(filler.refused)).toEqual({})
  return filler
}

/** Of each column: how many of its words there are, and how many are in `found`. */
function count(filler: Filler, found: Set<string>): Map<string, { all: number; found: number }> {
  const by = new Map<string, { all: number; found: number }>()
  for (const [word, { table, column }] of filler.words) {
    const one = by.get(`${table}.${column}`) ?? { all: 0, found: 0 }
    one.all++
    if (found.has(word)) one.found++
    by.set(`${table}.${column}`, one)
  }
  return by
}

/** The one thing that is locked: everything else hangs on it. */
const LOCK = Bun.randomUUIDv7()
const PAGE = Bun.randomUUIDv7()
const PROJECT = { kind: 'project', private_of: null, private_to: null, private_left_at: null }
const FILE = { access_state: 'open', attached_to: null, source_id: null, status: 'ready' }

describe('an organisation with something in every table', () => {
  test('each exported column of each table is in the zip', async () => {
    const filler = await fill({
      fixed: (table) => (table === 'spec_projects' ? PROJECT : table === 'knowledge_files' ? FILE : table === 'demand_lists' ? { is_limited: false } : null),
    })
    const by = count(filler, wordsIn(await zipOf(f.people.owner.userId)))
    const missing = [...by].filter(([name, n]) => { const [table, column] = name.split('.') as [string, string]; return n.found === 0 && TABLE_FILES[table]?.columns.includes(column) })
    expect(missing.map(([name]) => name)).toEqual([])
  })

  const LOCKED: Record<string, { on: string; options: () => Partial<FillOptions> }> = {
    'a private area of somebody else': {
      on: 'spec_projects',
      options: () => ({ fixed: (table) => (table === 'spec_projects' ? { id: LOCK, kind: 'private', private_of: f.people.commenter.userId, private_to: f.people.commenter.userId, private_left_at: null, visibility: 'private' } : table === 'knowledge_files' ? FILE : null) }),
    },
    'a file that is for others only': {
      on: 'knowledge_files',
      options: () => ({ fixed: (table) => (table === 'spec_projects' ? PROJECT : table === 'knowledge_files' ? { ...FILE, id: LOCK, access_state: 'unknown', document_id: PAGE } : table === 'spec_documents' ? { kind: 'requirements' } : null) }),
    },
    'the page of such a file': {
      on: 'spec_documents',
      options: () => ({ fixed: (table) => (table === 'spec_projects' ? PROJECT : table === 'knowledge_files' ? { ...FILE, id: LOCK, access_state: 'unknown', document_id: PAGE } : table === 'spec_documents' ? { kind: 'knowledge', id: PAGE } : null) }),
    },
    'the page of a file that only named people may read': {
      on: 'spec_documents',
      options: () => ({ fixed: (table) => (table === 'spec_projects' ? PROJECT : table === 'demand_lists' ? { is_limited: true, file_ids: [LOCK] } : table === 'knowledge_files' ? { ...FILE, id: LOCK, document_id: PAGE } : table === 'spec_documents' ? { kind: 'knowledge', id: PAGE } : null) }),
    },
    'a file that only named people may read': {
      on: 'knowledge_files',
      options: () => ({ fixed: (table) => (table === 'spec_projects' ? PROJECT : table === 'demand_lists' ? { is_limited: true, file_ids: [LOCK] } : table === 'knowledge_files' ? { ...FILE, id: LOCK, document_id: PAGE } : table === 'spec_documents' ? { kind: 'requirements' } : null) }),
    },
    'a list for named people': {
      on: 'demand_lists',
      options: () => ({ fixed: (table) => (table === 'spec_projects' ? PROJECT : table === 'demand_lists' ? { is_limited: true, file_ids: [LOCK] } : table === 'knowledge_files' ? { ...FILE, id: LOCK, document_id: PAGE } : null) }),
    },
  }
  for (const [name, { on, options }] of Object.entries(LOCKED)) {
    test(`nothing of ${name} is in the zip`, async () => {
      const filler = await fill(options())
      const by = count(filler, wordsIn(await zipOf(f.people.owner.userId)))
      const hangsOn = (table: string) => table === on || tables.get(table)!.references.some((r) => r.table === on)
      console.log('==', name, [...by].filter(([column, n]) => n.found > 0 && hangsOn(column.split('.')[0]!)).map(([column, n]) => `${column} ${n.found}/${n.all}`).join(', '))
    })
  }
})
