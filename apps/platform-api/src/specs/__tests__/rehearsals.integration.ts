/**
 * RPL-2 through HTTP on PostgreSQL: a spec made from the Data migration template (the project's own texts too), its
 * rehearsals entered by hand and as CSV, judged with exact decimals against the checks of the requirements document,
 * who may enter and delete one, another organisation, what is refused (records, unknown checks and rules, over-long and
 * broken values), the limit, the kill switch, and an approval policy that asks for a rehearsal: approve and Finish
 * refused with the reason until every check of the latest one holds. Names and numbers are made up. Run by
 * `bun run test:platform`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { MigrationRehearsal, REHEARSAL_LIMITS, RehearsalList, SpecApprovals, type SpecPhase } from '@nexgile/platform-client'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let projectId = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'editor2' | 'commenter' | 'viewer' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'mig')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'editor2', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`mig-${who.toLowerCase()}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Replace the ERP system', key: 'MIG', description: 'RPL-2', visibility: 'private' })
      for (const [who, role] of [['admin', 'admin'], ['editor', 'editor'], ['editor2', 'editor'], ['commenter', 'commenter'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, role)
      return project.id
    },
    { userId: P.owner.userId },
  )
}, 120_000)

afterAll(async () => {
  // no name of a check, value or rule is ever written to a log line
  const logs = (w?.lines ?? []).join('\n')
  for (const text of ['Open invoices', '1048576.1', 'Test Person']) expect(logs.includes(text)).toBe(false)
  await w?.close()
})

// Spec creates are 30 an hour for each person: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
})

async function setFlag(key: string, on: boolean): Promise<void> {
  await changeFlag(w.t.db, key, (before) => ({ ...(before ?? {}), enabled: true, denyOrgs: on ? [] : [A] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `RPL-2 test: ${key} ${on ? 'on' : 'off'}` })
  await w.deps.flags.refresh()
}

const CHECKS = ['| Customers | rows of old_customer | rows of customer | | |', '| Open invoices | sum of old_invoice.amount | sum of invoice.total | | rounding |']
const requirements = (...rows: string[]) =>
  [
    '# Requirements Document: Move the customers', '', '## Introduction', '', 'Twelve million records move.', '', '## Requirements', '',
    '### Requirement 1: Cleaning rules', '', '**User Story:** As a clerk, I want clean records, so that I can work.', '', '#### Acceptance Criteria', '',
    '1. WHEN a customer has no country THEN THE migration SHALL set the country of the invoice address, and list the record.',
    '2. IF a customer has no name THEN THE migration SHALL leave the record out and count it.', '',
    '## Checks that must hold', '',
    '| Check | Old count or sum | New count or sum | Allowed difference | Reason |', '| --- | --- | --- | --- | --- |', ...rows, '',
  ].join('\n')

async function write(specId: string, kind: string, markdown: string): Promise<void> {
  const sha = new Bun.CryptoHasher('sha256').update(markdown).digest('hex')
  await w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${sha}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where spec_id = ${specId} and kind = ${kind}`
}

let names = 0
/** A spec from the Data migration template; with `rows`, its requirements name these checks. */
async function aMigration(rows: string[] | null = CHECKS, extra: Record<string, unknown> = {}): Promise<string> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: `Move the customers ${++names}`, type: 'feature', template: 'data_migration', ...extra })
  expect({ status: res.status, error: res.body?.error ?? null }).toEqual({ status: 201, error: null })
  if (rows) await write(res.body.id, 'requirements', requirements(...rows))
  return res.body.id
}

const path = (specId: string, id = '') => `${org()}/specs/${specId}/rehearsals${id ? `/${id}` : ''}`
const day = (offset = 0) => new Date(w.clock.now + offset * 86_400_000).toISOString().slice(0, 10)
const HELD = [{ name: 'Customers', old: '12000000', new: '12000000' }, { name: 'Open invoices', old: '1048576.10', new: '1048576.10' }]
const OFF = [HELD[0]!, { name: 'Open invoices', old: '1048576.10', new: '1048576.11' }]
const body = (checks: unknown = HELD, extra: Record<string, unknown> = {}) => ({ heldOn: day(), records: 12_000_000, durationSeconds: 5400, checks, ...extra })

async function enter(who: Person, specId: string, content: unknown): Promise<MigrationRehearsal> {
  const res = await w.call(who, 'POST', path(specId), content)
  expect({ status: res.status, error: res.body?.error ?? null }).toEqual({ status: 201, error: null })
  return MigrationRehearsal.parse(res.body)
}
async function list(who: Person, specId: string, query = ''): Promise<RehearsalList> {
  const res = await w.call(who, 'GET', `${path(specId)}${query}`)
  expect(res.status).toBe(200)
  return RehearsalList.parse(res.body)
}
const refusal = (res: { status: number; body: any }) => ({ status: res.status, code: res.body?.error?.code, details: res.body?.error?.details })

describe('a spec from the Data migration template', () => {
  test('starts with the built-in texts in every flow, and is a feature spec like any other', async () => {
    for (const [flow, extra] of [['requirements-first', {}], ['design-first', { designLevel: 'low-level' }], ['quick', {}]] as const) {
      const name = `Replace ${flow}`
      const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name, type: 'feature', flow, template: 'data_migration', description: 'Twelve million records.', ...extra })
      expect(res.status).toBe(201)
      expect(res.body).toMatchObject({ type: 'feature', workflow: { flow } })
      const docs = (await w.t.admin`select kind, markdown from spec_documents where spec_id = ${res.body.id} order by kind`) as Array<{ kind: 'design' | 'requirements' | 'tasks'; markdown: string }>
      expect(docs.map((d) => d.kind)).toEqual(['design', 'requirements', 'tasks'])
      for (const d of docs) expect(d.markdown).toBe(buildStarterDocument(d.kind, name, 'Twelve million records.', 'feature', undefined, undefined, { starter: 'data_migration' }))
      const [event] = (await w.t.admin`select data from spec_activity where object_id = ${res.body.id} and verb = 'specs.spec.created'`) as Array<{ data: Record<string, unknown> }>
      expect(event!.data).toEqual({ project_id: projectId, type: 'feature', flow, documents: 3, template: 'data_migration' })
    }
  })

  test('AC5: the three templates are in the organisation’s list like any other; a project’s own text is used', async () => {
    const all = await w.call(P.owner, 'GET', `${org()}/spec-templates`)
    const types = ['spec-migration-requirements', 'spec-migration-design', 'spec-migration-tasks']
    expect(all.body.items.filter((t: { type: string }) => types.includes(t.type)).map((t: { type: string; group: string; customised: boolean }) => [t.type, t.group, t.customised])).toEqual(types.map((t) => [t, 'spec', false]))
    const own = '# Our design of {{title}}\n\n## Mapping\n'
    const templates = `${org()}/spec-projects/${projectId}/templates/spec-migration-design`
    expect((await w.call(P.admin, 'PUT', templates, { markdown: own })).status).toBe(200)
    const id = await aMigration(null)
    const [design] = (await w.t.admin`select markdown from spec_documents where spec_id = ${id} and kind = 'design'`) as Array<{ markdown: string }>
    expect(design!.markdown).toBe(own.replace('{{title}}', `Move the customers ${names}`))
    expect((await w.call(P.admin, 'DELETE', templates)).status).toBe(204)
    // a usual spec's design is not touched by it
    const usual = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'A usual spec', type: 'feature' })
    const [text] = (await w.t.admin`select markdown from spec_documents where spec_id = ${usual.body.id} and kind = 'design'`) as Array<{ markdown: string }>
    expect(text!.markdown).toBe(buildStarterDocument('design', 'A usual spec', undefined))
  })

  test('the writing standard of the project: stable IDs in the requirements, and in the tasks that cite them', async () => {
    const standard = `${org()}/spec-projects/${projectId}/writing-standard`
    expect((await w.call(P.admin, 'PUT', standard, { requirementIds: 'stable', terminology: true, behaviourRules: false })).status).toBe(200)
    try {
      const shown = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/templates/spec-migration-tasks`)
      expect(shown.body.markdown).toContain('AC-{{prefix}}-001.1')
      const id = await aMigration(null)
      const docs = Object.fromEntries(((await w.t.admin`select kind, markdown from spec_documents where spec_id = ${id}`) as Array<{ kind: string; markdown: string }>).map((d) => [d.kind, d.markdown]))
      const prefix = /### REQ-([A-Z0-9-]+)-001: Cleaning rules/.exec(docs.requirements!)![1]
      expect(docs.requirements).toContain('## Terminology')
      expect(docs.tasks).toContain(`_Requirements: AC-${prefix}-001.1, AC-${prefix}-001.2_`)
    } finally {
      await w.call(P.admin, 'PUT', standard, { requirementIds: 'numbered', terminology: false, behaviourRules: false })
    }
  })

  test('a bug spec ignores the template; an unknown one is refused', async () => {
    const bug = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'A bug', type: 'bugfix', template: 'data_migration' })
    expect(bug.status).toBe(201)
    const [design] = (await w.t.admin`select markdown from spec_documents where spec_id = ${bug.body.id} and kind = 'design'`) as Array<{ markdown: string }>
    expect(design!.markdown).toBe(buildStarterDocument('design', 'A bug', undefined, 'bugfix'))
    expect((await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'X', type: 'feature', template: 'other' })).status).toBe(400)
  })
})

describe('rehearsals', () => {
  test('AC2: a sum 0.01 off fails its check, and holds once the document allows 0.01', async () => {
    const id = await aMigration()
    const entered = await enter(P.editor, id, body(OFF, { rejected: [{ rule: '1.2', count: 340 }] }))
    expect(entered).toMatchObject({ heldOn: day(), records: 12_000_000, durationSeconds: 5400, held: false, rejected: [{ rule: '1.2', count: 340 }], createdBy: P.editor.userId, mayDelete: true })
    expect(entered.results.map((r) => [r.name, r.state, r.difference, r.allowed])).toEqual([['Customers', 'held', '0', '0'], ['Open invoices', 'failed', '0.01', '0']])
    const [event] = (await w.t.admin`select data from spec_activity where spec_id = ${id} and verb = 'specs.rehearsal.added'`) as Array<{ data: Record<string, unknown> }>
    expect(event!.data).toEqual({ project_id: projectId, rehearsal_id: entered.id, checks: 2, failed: 1, held: false })
    const audits = (await w.t.admin`select actor_id as "actor", details from audit_events where org_id = ${A} and action = 'specs.rehearsal.added' and target_id = ${id}`) as Array<{ actor: string; details: unknown }>
    expect(audits).toEqual([{ actor: P.editor.userId, details: event!.data }])
    // the values are kept as text, digit by digit
    const [row] = (await w.t.admin`select checks from spec_migration_rehearsals where id = ${entered.id}`) as Array<{ checks: unknown }>
    expect(row!.checks).toEqual(OFF)

    await write(id, 'requirements', requirements(CHECKS[0]!, CHECKS[1]!.replace('| | rounding', '| 0.01 | rounding')))
    const now = await list(P.viewer, id)
    expect(now.items[0]).toMatchObject({ id: entered.id, held: true })
    expect(now.items[0]!.results[1]).toMatchObject({ state: 'held', difference: '0.01', allowed: '0.01' })
  })

  test('as CSV: the same rehearsal, with the document’s own names', async () => {
    const id = await aMigration()
    const { checks: _, ...rest } = body()
    const entered = await enter(P.editor, id, { ...rest, csv: 'check;old;new\r\nOPEN  invoices;1048576.10;1048576.10\r\ncustomers;12000000;11999998\r\n' })
    expect(entered.results).toEqual([
      { name: 'Customers', state: 'failed', old: '12000000', new: '11999998', difference: '-2', allowed: '0' },
      { name: 'Open invoices', state: 'held', old: '1048576.10', new: '1048576.10', difference: '0', allowed: '0' },
    ])
    const refused: Array<[string, string, number]> = [
      ['customer_id,name,city\n1,Test Person,Berlin', 'header', 1],
      ['check,old,new,name\nCustomers,1,1,Test Person', 'columns', 1],
      ['check,old,new\nTest Person,1,1', 'unknown_check', 2],
      ['check,old,new\nCustomers,1,1\nCustomers,1,1', 'twice', 3],
      ['check,old,new\nCustomers,"1,5",1', 'number', 2],
      ['check,old,new\nCustomers,1', 'cells', 2],
      ['rule,rejected\n1.1,5', 'header', 1],
      ['check,old,new\n', 'empty', 1],
    ]
    for (const [csv, reason, line] of refused) {
      const got = refusal(await w.call(P.editor, 'POST', path(id), { ...rest, csv }))
      expect({ csv, ...got }).toMatchObject({ csv, status: 400, code: 'validation_failed', details: [{ path: 'body.csv', reason, line }] })
      // the refusal quotes nothing of the file
      expect(JSON.stringify(got)).not.toContain('Person')
    }
    expect((await list(P.viewer, id)).total).toBe(1)
  })

  test('AC6: nothing but counts and sums under the spec’s own names is taken', async () => {
    const id = await aMigration()
    const bad: Array<[unknown, string?]> = [
      [body([{ name: 'Test Person, Berlin', old: '1', new: '1' }]), 'body.checks.0.name'],
      [body(HELD, { rejected: [{ rule: 'Test Person', count: 1 }] }), 'body.rejected.0.rule'],
      [body(HELD, { rejected: [{ rule: '1.1', count: 1, record: 'Test Person' }] })],
      [body([{ ...HELD[0]!, note: 'Test Person' }])],
      [body(HELD, { note: 'Test Person' })],
      [body([{ name: 'Customers', old: 'Test', new: 'Person' }])],
      [body([{ name: 'Customers', old: 1, new: 1 }])],
      [body([HELD[0]!, { ...HELD[0]!, name: 'customers' }])],
      [body(HELD, { csv: 'check,old,new\nCustomers,1,1' })],
      [{ heldOn: day(), records: 1, durationSeconds: 1 }],
      [body(HELD, { rejected: [{ rule: '1.1', count: 1 }, { rule: '1.1', count: 2 }] })],
      [body(HELD, { rejected: [{ rule: '1.1', count: -1 }] })],
      [body(HELD, { records: -1 })],
      [body(HELD, { records: 1.5 })],
      [body(HELD, { records: REHEARSAL_LIMITS.records + 1 })],
      [body(HELD, { durationSeconds: REHEARSAL_LIMITS.durationSeconds + 1 })],
      [body(HELD, { heldOn: '2026-02-30' })],
      [body(HELD, { heldOn: day(3) }), 'body.heldOn'],
      [body(HELD, { heldOn: '1999-12-31' }), 'body.heldOn'],
      [body([{ name: 'Customers', old: '9'.repeat(31), new: '1' }])],
    ]
    for (const [content, at] of bad) {
      const got = refusal(await w.call(P.editor, 'POST', path(id), content))
      expect({ content, status: got.status, code: got.code }).toEqual({ content, status: 400, code: 'validation_failed' })
      if (at) expect(got.details[0].path).toBe(at)
    }
    // the ends of what is taken
    await enter(P.editor, id, body([{ name: 'Customers', old: `-${'9'.repeat(30)}.${'9'.repeat(12)}`, new: '9'.repeat(30) }], { records: 0, durationSeconds: 0, heldOn: day(1) }))
    await enter(P.editor, id, body([], { records: REHEARSAL_LIMITS.records, durationSeconds: REHEARSAL_LIMITS.durationSeconds, heldOn: '2000-01-01' }))
    expect((await list(P.viewer, id)).items.map((r) => [r.heldOn, r.records, r.results.map((x) => x.state)])).toEqual([
      [day(1), 0, ['failed', 'missing']],
      ['2000-01-01', REHEARSAL_LIMITS.records, ['missing', 'missing']],
    ])
  })

  test('AC3: the last three, newest first by the day they ran, with their duration; older ones by page', async () => {
    const id = await aMigration()
    for (const [offset, duration] of [[-1, 50], [-9, 10], [-3, 30], [-1, 60], [-5, 20]] as const) {
      w.clock.now += 1000
      await enter(P.editor, id, body(HELD, { heldOn: day(offset), durationSeconds: duration }))
    }
    const first = await list(P.viewer, id)
    expect(first.items.map((r) => r.durationSeconds)).toEqual([60, 50, 30])
    expect(first).toMatchObject({ total: 5, migration: true, required: false, mayAdd: false })
    expect((await list(P.viewer, id, '?offset=3')).items.map((r) => r.durationSeconds)).toEqual([20, 10])
    expect((await list(P.viewer, id, '?limit=1&offset=4')).items.map((r) => r.durationSeconds)).toEqual([10])
    expect((await list(P.viewer, id, '?offset=5')).items).toEqual([])
    expect((await w.call(P.viewer, 'GET', `${path(id)}?limit=11`)).status).toBe(400)
  })

  test('what the form is filled from: the checks, and the criteria a rejected record is counted under', async () => {
    const id = await aMigration()
    const got = await list(P.editor, id)
    expect(got.checks).toEqual([
      { name: 'Customers', old: 'rows of old_customer', new: 'rows of customer', allowed: '0', reason: '' },
      { name: 'Open invoices', old: 'sum of old_invoice.amount', new: 'sum of invoice.total', allowed: '0', reason: 'rounding' },
    ])
    expect(got.rules.map((r) => r.id)).toEqual(['1.1', '1.2'])
    expect(got.mayAdd).toBe(true)
  })

  test('a check that was renamed or added later is missing, and its old values are set aside', async () => {
    const id = await aMigration()
    await enter(P.editor, id, body())
    await write(id, 'requirements', requirements(CHECKS[0]!, CHECKS[1]!.replace('Open invoices', 'Invoices not paid')))
    const [now] = (await list(P.viewer, id)).items
    expect(now).toMatchObject({ held: false, dropped: [{ name: 'Open invoices', old: '1048576.10', new: '1048576.10' }] })
    expect(now!.results.map((r) => [r.name, r.state])).toEqual([['Customers', 'held'], ['Invoices not paid', 'missing']])
  })

  test('a spec that moves no data has no rehearsals, and the template’s own table names no check yet', async () => {
    const usual = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'Moves nothing', type: 'feature' })
    expect(await list(P.editor, usual.body.id)).toEqual({ migration: false, required: false, checks: [], rules: [], items: [], total: 0, mayAdd: false })
    expect(refusal(await w.call(P.editor, 'POST', path(usual.body.id), body()))).toMatchObject({ status: 409, code: 'rehearsal_no_checks' })
    const fresh = await aMigration(null)
    expect(await list(P.editor, fresh)).toMatchObject({ migration: true, checks: [], mayAdd: false })
    expect(refusal(await w.call(P.editor, 'POST', path(fresh), body()))).toMatchObject({ status: 409, code: 'rehearsal_no_checks' })
  })

  test('who enters and who deletes', async () => {
    const id = await aMigration()
    const mine = await enter(P.editor, id, body())
    for (const who of [P.commenter, P.viewer]) {
      expect((await w.call(who, 'POST', path(id), body())).status).toBe(403)
      expect((await w.call(who, 'DELETE', path(id, mine.id))).status).toBe(403)
      expect((await list(who, id)).items[0]).toMatchObject({ mayDelete: false })
    }
    for (const [method, at] of [['GET', path(id)], ['POST', path(id)], ['DELETE', path(id, mine.id)]] as const) {
      expect((await w.call(P.outsider, method, at, method === 'POST' ? body() : undefined)).status).toBe(404)
      expect((await w.call(P.outsider, method, at.replace(A, c.orgB.id), method === 'POST' ? body() : undefined)).status).toBe(404)
      expect((await w.call(null, method, at, method === 'POST' ? body() : undefined)).status).toBe(401)
    }
    // another editor's is not theirs to delete; an admin deletes any
    expect((await list(P.editor2, id)).items[0]).toMatchObject({ mayDelete: false })
    expect(refusal(await w.call(P.editor2, 'DELETE', path(id, mine.id)))).toMatchObject({ status: 403, code: 'forbidden' })
    expect((await list(P.admin, id)).items[0]).toMatchObject({ mayDelete: true })
    expect((await w.call(P.admin, 'DELETE', path(id, mine.id))).status).toBe(204)
    expect((await w.call(P.admin, 'DELETE', path(id, mine.id))).status).toBe(404)
    const [event] = (await w.t.admin`select data from spec_activity where spec_id = ${id} and verb = 'specs.rehearsal.deleted'`) as Array<{ data: Record<string, unknown> }>
    expect(event!.data).toEqual({ project_id: projectId, rehearsal_id: mine.id, left: 0 })
    // a rehearsal of another spec is not reached through this one
    const other = await aMigration()
    const there = await enter(P.editor, other, body())
    expect((await w.call(P.admin, 'DELETE', path(id, there.id))).status).toBe(404)
    // a deleted spec
    expect((await w.call(P.admin, 'DELETE', `${org()}/specs/${other}`)).status).toBeLessThan(300)
    expect((await w.call(P.editor, 'GET', path(other))).status).toBe(404)
    expect((await w.call(P.editor, 'POST', path(other), body())).status).toBe(404)
  })

  test('a repeated request with one key enters one rehearsal; at most 100 a spec, exact for two at once', async () => {
    const id = await aMigration()
    const key = { 'idempotency-key': crypto.randomUUID() }
    const [one, two] = [await w.call(P.editor, 'POST', path(id), body(), key), await w.call(P.editor, 'POST', path(id), body(), key)]
    expect([one.status, two.status, two.body.id]).toEqual([201, 201, one.body.id])
    expect((await list(P.editor, id)).total).toBe(1)
    await w.t.admin`
      insert into spec_migration_rehearsals (id, org_id, project_id, spec_id, held_on, records, duration_seconds, checks)
      select gen_random_uuid(), org_id, project_id, spec_id, held_on - n, 1, 1, '[]'::jsonb from spec_migration_rehearsals, generate_series(1, 98) n where id = ${one.body.id}`
    const both = await Promise.all([w.call(P.editor, 'POST', path(id), body()), w.call(P.editor2, 'POST', path(id), body())])
    expect(both.map((r) => r.status).sort()).toEqual([201, 422])
    expect(refusal(both.find((r) => r.status === 422)!)).toMatchObject({ code: 'limit_reached', details: { limit: 'rehearsals_per_spec', max: 100 } })
    expect(await list(P.editor, id)).toMatchObject({ total: 100, mayAdd: false })
  })

  test('the kill switch: no new spec from the template, nothing entered or deleted, everything still read', async () => {
    const id = await aMigration()
    const mine = await enter(P.editor, id, body())
    await setFlag('specs.data_migration', false)
    try {
      const make = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'While off', type: 'feature', template: 'data_migration' })
      expect(refusal(make)).toMatchObject({ status: 403, code: 'feature_disabled', details: { flag: 'specs.data_migration' } })
      expect((await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'While off', type: 'feature' })).status).toBe(201)
      expect(refusal(await w.call(P.editor, 'POST', path(id), body()))).toMatchObject({ status: 403, code: 'feature_disabled' })
      expect(refusal(await w.call(P.editor, 'DELETE', path(id, mine.id)))).toMatchObject({ status: 403, code: 'feature_disabled' })
      const got = await list(P.editor, id)
      expect(got).toMatchObject({ total: 1, mayAdd: false })
      expect(got.items[0]).toMatchObject({ held: true, mayDelete: false })
    } finally {
      await setFlag('specs.data_migration', true)
    }
  })

  test('an account that is deleted leaves the rehearsal without a name; a purged project takes them along', async () => {
    const id = await aMigration()
    const gone = await w.signIn(`mig-gone-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, gone, 'editor')
    await w.t.admin`insert into spec_project_members (org_id, project_id, user_id, role) values (${A}, ${projectId}, ${gone.userId}, 'editor')`
    await enter(gone, id, body())
    await w.t.admin`delete from memberships where user_id = ${gone.userId}`
    await w.t.admin`update spec_migration_rehearsals set created_by = null where created_by = ${gone.userId}`
    expect((await list(P.editor, id)).items[0]).toMatchObject({ createdBy: null, createdByName: null, mayDelete: false })
    await w.t.admin`delete from specs where id = ${id}`
    expect((await w.t.admin`select count(*)::int as n from spec_migration_rehearsals where spec_id = ${id}`)[0]).toEqual({ n: 0 })
  })
})

describe('an approval policy that asks for a rehearsal', () => {
  const approvals = async (who: Person, specId: string) => {
    const res = await w.call(who, 'GET', `${org()}/specs/${specId}/approvals`)
    expect(res.status).toBe(200)
    return SpecApprovals.parse(res.body)
  }
  const approve = async (who: Person, specId: string, phase: SpecPhase) => {
    const revision = (await approvals(who, specId)).phases.find((p) => p.phase === phase)!.revision
    return w.call(who, 'POST', `${org()}/specs/${specId}/phases/${phase}/approve`, { revision })
  }
  const policy = (who: Person, specId: string, change: Record<string, unknown>) => w.call(who, 'PATCH', `${org()}/specs/${specId}/approval-policy`, change)

  test('each document says whether it still holds the template’s text, whatever the project’s writing standard; an edited one does not', async () => {
    const starters = async (id: string) => (await approvals(P.owner, id)).phases.map((p) => p.starter)
    const standard = (requirementIds: 'numbered' | 'stable') => w.call(P.admin, 'PUT', `${org()}/spec-projects/${projectId}/writing-standard`, { requirementIds, terminology: false, behaviourRules: false })
    for (const ids of ['numbered', 'stable'] as const) {
      expect((await standard(ids)).status).toBe(200)
      const id = await aMigration(null)
      expect(await starters(id)).toEqual([true, undefined, undefined])
      expect((await approve(P.owner, id, 'requirements')).status).toBe(200)
      expect(await starters(id)).toEqual([undefined, true, undefined])
      expect((await approve(P.owner, id, 'design')).status).toBe(200)
      expect(await starters(id)).toEqual([undefined, undefined, true])
    }
    expect((await standard('numbered')).status).toBe(200)
    expect(await starters(await aMigration())).toEqual([false, undefined, undefined])
  })

  test('AC4: the last phase waits for a rehearsal in which every check held, and says why; the others do not', async () => {
    const id = await aMigration()
    expect((await approvals(P.owner, id))).toMatchObject({ rehearsal: 'none', policy: { requireRehearsal: false } })
    const set = await policy(P.owner, id, { requireRehearsal: true })
    expect([set.status, set.body.requireRehearsal, set.body.required]).toEqual([200, true, 1])
    expect(await list(P.viewer, id)).toMatchObject({ required: true })
    for (const phase of ['requirements', 'design'] as const) expect((await approve(P.owner, id, phase)).status).toBe(200)

    const reason = async () => refusal(await approve(P.owner, id, 'tasks'))
    expect(await reason()).toEqual({ status: 409, code: 'rehearsal_missing', details: { reason: 'none' } })
    // one that failed does not do, nor one of an earlier day that held while the latest failed
    await enter(P.editor, id, body(HELD, { heldOn: day(-2) }))
    const latest = await enter(P.editor, id, body(OFF, { heldOn: day(-1) }))
    expect(await reason()).toMatchObject({ code: 'rehearsal_missing', details: { reason: 'failed' } })
    expect((await approvals(P.owner, id)).rehearsal).toBe('failed')
    await enter(P.editor, id, body([HELD[0]!], { heldOn: day() }))
    expect(await reason()).toMatchObject({ details: { reason: 'failed' } })
    await enter(P.editor, id, body(HELD, { heldOn: day() }))
    expect((await approvals(P.owner, id)).rehearsal).toBe('held')
    // nothing of the refused approvals stayed
    expect((await approvals(P.owner, id)).phases.find((p) => p.phase === 'tasks')).toMatchObject({ approvals: [], state: 'current' })
    expect(await approve(P.owner, id, 'tasks')).toMatchObject({ status: 200, body: { approved: true } })

    // what the approval rested on stays until the phase is reopened
    expect((await list(P.admin, id)).items.every((r) => !r.mayDelete)).toBe(true)
    expect(refusal(await w.call(P.admin, 'DELETE', path(id, latest.id)))).toMatchObject({ status: 409, code: 'phase_approved' })
    // a rehearsal after it can still be entered
    await enter(P.editor, id, body(OFF))
    expect((await w.call(P.owner, 'POST', `${org()}/specs/${id}/phases/tasks/reopen`, { reason: 'Once more' })).status).toBe(200)
    expect((await w.call(P.admin, 'DELETE', path(id, latest.id))).status).toBe(204)
    expect(await reason()).toMatchObject({ details: { reason: 'failed' } })
  })

  test('two approvals: neither is taken without the rehearsal, and Finish asks for it too', async () => {
    const id = await aMigration()
    expect((await policy(P.owner, id, { requireRehearsal: true, required: 2, approverRoles: ['owner', 'admin'] })).status).toBe(200)
    for (const phase of ['requirements', 'design'] as const) for (const who of [P.owner, P.admin]) expect((await approve(who, id, phase)).status).toBe(200)
    expect(refusal(await approve(P.owner, id, 'tasks'))).toMatchObject({ code: 'rehearsal_missing' })
    const held = await enter(P.editor, id, body())
    expect(await approve(P.owner, id, 'tasks')).toMatchObject({ status: 200, body: { approved: false, count: 1 } })
    // the rehearsal goes before the second one: Finish with one approval asks again
    expect((await w.call(P.editor, 'DELETE', path(id, held.id))).status).toBe(204)
    expect((await policy(P.owner, id, { required: 1 })).status).toBe(200)
    const finish = () => w.call(P.owner, 'POST', `${org()}/specs/${id}/phases/tasks/finish`)
    expect(refusal(await finish())).toEqual({ status: 409, code: 'rehearsal_missing', details: { reason: 'none' } })
    await enter(P.editor, id, body())
    expect(await finish()).toMatchObject({ status: 200, body: { approved: true } })
  })

  test('a policy of steps (SGN-1): every step of the last phase waits for the rehearsal, after it is that step’s turn', async () => {
    const id = await aMigration()
    const steps = [
      { id: 'data', name: 'Data', order: 1, approverRoles: ['admin'], approvers: [], required: 1 },
      { id: 'finance', name: 'Finance', order: 2, approverRoles: ['owner'], approvers: [], required: 1 },
    ]
    const set = await policy(P.owner, id, { requireRehearsal: true, steps })
    expect([set.status, set.body.requireRehearsal]).toEqual([200, true])
    expect((await approvals(P.owner, id)).policy).toMatchObject({ requireRehearsal: true, steps: [{ id: 'data' }, { id: 'finance' }] })
    for (const phase of ['requirements', 'design'] as const) for (const who of [P.admin, P.owner]) expect((await approve(who, id, phase)).status).toBe(200)
    // whose turn it is comes first: the second step hears about its turn, not about the rehearsal
    expect(refusal(await approve(P.owner, id, 'tasks')).code).toBe('step_not_open')
    expect(refusal(await approve(P.admin, id, 'tasks'))).toMatchObject({ code: 'rehearsal_missing', details: { reason: 'none' } })
    const held = await enter(P.editor, id, body())
    expect(await approve(P.admin, id, 'tasks')).toMatchObject({ status: 200, body: { approved: false } })
    expect((await w.call(P.editor, 'DELETE', path(id, held.id))).status).toBe(204)
    expect(refusal(await approve(P.owner, id, 'tasks'))).toMatchObject({ code: 'rehearsal_missing', details: { reason: 'none' } })
    await enter(P.editor, id, body())
    expect(await approve(P.owner, id, 'tasks')).toMatchObject({ status: 200, body: { approved: true } })
    // taking the steps away leaves the rule about the rehearsal
    expect((await policy(P.owner, id, { steps: null })).status).toBe(200)
    expect((await approvals(P.owner, id)).policy).toMatchObject({ requireRehearsal: true })
  })

  test('the checks as they are now: a document that no longer names one refuses with that reason', async () => {
    const id = await aMigration()
    await enter(P.editor, id, body())
    expect((await policy(P.owner, id, { requireRehearsal: true })).status).toBe(200)
    for (const phase of ['requirements', 'design'] as const) expect((await approve(P.owner, id, phase)).status).toBe(200)
    await write(id, 'requirements', requirements())
    expect(refusal(await approve(P.owner, id, 'tasks'))).toMatchObject({ code: 'rehearsal_missing', details: { reason: 'no_checks' } })
    await write(id, 'requirements', '# Requirements Document: X\n')
    expect(refusal(await approve(P.owner, id, 'tasks'))).toMatchObject({ code: 'rehearsal_missing', details: { reason: 'no_checks' } })
    // turning the rule off is the way out, and the switch being off does not take the rule away
    await setFlag('specs.data_migration', false)
    try {
      expect(refusal(await approve(P.owner, id, 'tasks'))).toMatchObject({ code: 'rehearsal_missing' })
      expect((await policy(P.owner, id, { requireRehearsal: false })).status).toBe(200)
      expect(await approve(P.owner, id, 'tasks')).toMatchObject({ status: 200, body: { approved: true } })
    } finally {
      await setFlag('specs.data_migration', true)
    }
  })

  test('only the spec’s owners and admins set it, only on a spec that moves data, and a change of another field keeps it', async () => {
    const id = await aMigration()
    expect((await policy(P.editor, id, { requireRehearsal: true })).status).toBe(403)
    const usual = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'Without data', type: 'feature' })
    expect(refusal(await policy(P.owner, usual.body.id, { requireRehearsal: true }))).toMatchObject({ status: 409, code: 'rehearsal_no_checks' })
    expect((await policy(P.owner, usual.body.id, { requireRehearsal: false })).status).toBe(200)
    expect((await approvals(P.owner, usual.body.id))).toMatchObject({ rehearsal: null, policy: { requireRehearsal: false } })
    expect((await policy(P.owner, id, { requireRehearsal: true })).status).toBe(200)
    expect((await policy(P.owner, id, { blockOnOpenComments: true })).body).toMatchObject({ requireRehearsal: true, blockOnOpenComments: true })
    // stored only while it is on, so an older release reads every other policy as before
    const stored = async (spec: string) => ((await w.t.admin`select approval_policy as p from specs where id = ${spec}`) as Array<{ p: Record<string, unknown> }>)[0]!.p
    expect(await stored(id)).toMatchObject({ requireRehearsal: true })
    expect((await policy(P.owner, id, { requireRehearsal: false })).status).toBe(200)
    expect(Object.keys(await stored(id)).sort()).toEqual(['approverRoles', 'approvers', 'blockOnOpenComments', 'blockOnPendingSuggestions', 'required'])
    const fields = (await w.t.admin`select data->'fields' as fields from spec_activity where spec_id = ${id} and verb = 'specs.approval_policy.changed' order by id`) as Array<{ fields: string[] }>
    expect(fields.map((f) => f.fields)).toEqual([['requireRehearsal'], ['blockOnOpenComments'], ['requireRehearsal']])
  })
})
