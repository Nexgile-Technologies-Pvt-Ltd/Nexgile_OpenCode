/**
 * IMP-2 on PostgreSQL, through the routes and the co-editing service: **Hold today's behaviour**.
 *
 * - the item of a module: its words, the values on both sides of each limit, the order of the plan, who waits for it;
 * - items that come later, from `tasks.md`; neighbours; a dependency that a person took away stays away;
 * - the same rule twice, from another spec, by two people at once, after the item was canceled;
 * - by hand: a draft test case for each rule, and who may make one;
 * - what cannot be held: a rule of another project, one that left its document, an older report, no right, the switch;
 * - what the agent that makes the change is told.
 *
 * Which tests reach a rule is in impact.integration.ts, the check of a pull request in drift.integration.ts, the role
 * matrix in specs/__tests__/api.integration.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { ImpactHeld, SpecImpact, TestCaseAnswer, WorkItemDetail, type ImpactHold } from '@nexgile/platform-client'
import { parseTasks } from '@nexgile/spec-model/grammar'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { anImpactReport, aRuleEntry } from '../../../../test/helpers/impact.ts'
import { writeMarkdown } from '../../../../test/helpers/feature-rules.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createRuleChange, featureRules } from '../../feature-rules.ts'
import { setSpecFeatures } from '../../features.ts'
import { ruleKeyOf } from '../../impact/read.ts'
import type { StoredEntry } from '../../impact/join.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { RECONCILE_JOB } from '../../work-items/queue.ts'
import { registerHoldsBriefSection } from '../agent.ts'
import { registerWorkItemJobs, startWorkItems, workItemsEnv } from '../../work-items/sync.ts'

setDefaultTimeout(60_000)

const COMMIT = 'c0de'.repeat(10)
/** The demo shop's rules, with the code they rest on. */
const RULES = [
  ['REQ-SHOP-001', 'An order of 100.00 EUR or more gets 5 percent off.', 'src/checkout/discount.ts', 3, 6],
  ['REQ-SHOP-002', 'A cart holds at most 20 items.', 'src/checkout/cart.ts', 10, 12],
  ['REQ-SHOP-003', 'The price list is read once a day.', 'src/catalog/prices.ts', 4, 4],
  ['REQ-SHOP-004', 'A clerk calls the customer when a parcel is late.', null, 0, 0],
] as const
type Ref = (typeof RULES)[number][0]
const FEATURE = `# Checkout\n\n## Requirements\n\n${RULES.map(([ref, text]) => `- ${ref} ${text}`).join('\n')}\n`
const REQUIREMENTS = '# Requirements\n\n## Requirement 1: Discount\n\n### Acceptance criteria\n\n1.1 An order of 50.00 EUR or more gets 5 percent off.\n\n1.2 The page SHALL show the discount.\n'
const PLAN = '# Implementation Plan\n\n- [ ] 1. Lower the limit\n  - _Requirements: 1.1_\n\n- [ ] 2. Show the discount\n  - _Requirements: 1.2_\n'

let w: OrgsWorld
let c: TwoOrgContext
let collab: CollabService
let stop: () => void
let queue: JobQueue
let sctx: SpecsContext
let noTests: WorldApp
let killed: WorldApp
let A = ''
let n = 0
const registry = new JobRegistry()
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'hold')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const appWithout = async (flag: string) => {
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([[flag, { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    return w.app({ deps: { flags } })
  }
  noTests = await appWithout('specs.tests')
  killed = await appWithout('specs.hold_behavior')
  const config = { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 50, materializeMaxMs: 300, compactAfterUpdates: 100_000, compactAfterBytes: 64 * 1024 * 1024 }
  collab = await startCollab({ db: w.t.db, config, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  stop = startWorkItems(workItemsEnv(w.deps))
  registerWorkItemJobs(registry)
  queue = createJobQueue(w.t.db)
}, 180_000)

afterAll(async () => {
  stop?.()
  await collab?.close()
  const kept = JSON.stringify([await w.t.admin`select details from audit_events where action = 'specs.impact.held'`, await w.t.admin`select data from spec_activity where verb = 'specs.impact.held'`])
  const logs = [w, noTests, killed].flatMap((app) => app.logs()).map((e) => JSON.stringify(e)).join('\n')
  await w?.close()
  // which rules were held is in the items, never in the audit log or a log line
  expect(kept).toContain('by_hand')
  for (const text of [kept, logs]) for (const words of ['percent off', 'REQ-SHOP', 'discount.ts']) expect(text).not.toContain(words)
}, 60_000)

// ── a shop ──────────────────────────────────────────────────────────────────

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const answer = (res: { status: number; body: any }) => [res.status, res.body?.error?.code ?? null, res.body?.error?.details?.reason ?? null]
const inA = <T,>(run: Parameters<OrgsWorld['t']['db']['withOrg']>[1]) => w.t.db.withOrg(A, run, { userId: P.owner.userId }) as Promise<T>
const rows = async <T,>(q: Promise<unknown>) => (await q) as T[]

interface Shop {
  id: string
  key: string
  featureId: string
  repository: string
  rules: Record<Ref, { id: string; entry: StoredEntry }>
}

async function aShop(): Promise<Shop> {
  const [installation, repositoryId, external, now] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), String(800_000 + ++n), new Date(w.clock.now)]
  const repository = `acme/shop${n}`
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', ${external}, 'acme', 'organization', 'selected', '{}'::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repositoryId}, ${A}, ${installation}, 'github', ${external}, ${repository}, 'main', true, ${`https://github.com/${repository}`}, ${`https://github.com/${repository}.git`}, ${now})`
  const key = `HB${n.toString(36).toUpperCase().padStart(3, '0')}`
  return inA<Shop>(async (tx) => {
    const project = await createProject(tx, sctx, person(P.owner), { name: `Shop ${n}`, key, description: 'IMP-2', visibility: 'private' })
    await putMember(tx, sctx, person(P.owner), project.id, P.editor.userId, 'editor')
    await putMember(tx, sctx, person(P.owner), project.id, P.viewer.userId, 'viewer')
    const connection = await connectRepository(tx, sctx, person(P.owner), project.id, { gitRepositoryId: repositoryId })
    const feature = await createProjectDoc(tx, sctx, person(P.owner), project.id, { kind: 'feature', name: 'checkout', title: 'Checkout' })
    await writeMarkdown(tx, feature.id, FEATURE)
    const { list } = await featureRules(tx, feature.id, now, { certainty: true })
    for (const [ref, , path, from, to] of RULES) {
      if (path === null) continue
      const source = Bun.randomUUIDv7()
      await tx.named('test.source')`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, label, heading_path, origin, text_changed, source, created_by, created_at, activated_at)
        values (${source}, ${A}, ${project.id}, ${feature.id}, ${ref}, ${ref}, 'code', ${`${path}:${from}`}, '{}', 'named', false, 'person', ${P.owner.userId}, ${now}, ${now})`
      await tx.named('test.code')`insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at, created_at, updated_at)
        values (${source}, ${A}, ${project.id}, ${connection.id}, ${repository}, ${path}, ${from}, ${to}, ${COMMIT}, 'x', 'checked', ${now}, ${now}, ${now})`
    }
    const rules = Object.fromEntries(list.items.map((r) => [r.ref, { id: r.id, entry: aRuleEntry({ id: r.id, documentId: feature.id, ref: r.ref, text: r.text }, r.ref === 'REQ-SHOP-001' ? {} : { how: 'same_file', steps: 1 }) }]))
    return { id: project.id, key, featureId: feature.id, repository, rules } as never
  })
}

interface Made {
  id: string
  tasksId: string
  reportId: string
}
/** A spec whose criterion 1.1 changes the discount, looked at: the report has these rules. */
async function aSpec(shop: Shop, o: { rules?: Ref[]; tasks?: string; changes?: boolean; more?: StoredEntry[] } = {}): Promise<Made> {
  w.clock.now += 61_000
  return inA<Made>(async (tx) => {
    const { spec, documents } = await createSpec(tx, sctx, person(P.owner), shop.id, { name: `Discount from 50 (${++n})`, type: 'feature', description: '', markdown: { tasks: o.tasks ?? '# Implementation Plan\n' } })
    const idOf = (kind: string) => documents.find((d) => d.kind === kind)!.id
    await writeMarkdown(tx, idOf('requirements'), REQUIREMENTS)
    await setSpecFeatures(tx, sctx, person(P.owner), spec.id, [shop.featureId])
    if (o.changes !== false) await createRuleChange(tx, sctx, person(P.owner), spec.id, { criterionId: '1.1', ruleId: shop.rules['REQ-SHOP-001'].id, action: 'change', reason: null })
    const reportId = await anImpactReport(tx, { projectId: shop.id, specId: spec.id, askedBy: P.owner.userId, name: 'discount', now: w.clock.now, groups: { rules: [...(o.rules ?? RULES.map((r) => r[0])).map((ref) => shop.rules[ref].entry), ...(o.more ?? [])] } })
    return { id: spec.id, tasksId: idOf('tasks'), reportId } as never
  })
}

type Wanted = Ref | { ref: Ref; byHand: boolean }
const bodyOf = (shop: Shop, spec: Made, wanted: Wanted[]) => ({ reportId: spec.reportId, rules: wanted.map((r) => (typeof r === 'string' ? { key: shop.rules[r].entry.key } : { key: shop.rules[r.ref].entry.key, byHand: r.byHand })) })
const hold = (who: Person | null, spec: Pick<Made, 'id'>, body: unknown, app: WorldApp | OrgsWorld = w, orgId = A) => app.call(who, 'POST', `${org(orgId)}/specs/${spec.id}/impact/holds`, body)
async function held(shop: Shop, spec: Made, wanted: Wanted[], who = P.editor): Promise<ImpactHeld> {
  const res = await hold(who, spec, bodyOf(shop, spec, wanted))
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  return ImpactHeld.parse(res.body)
}
async function read(spec: Made, who = P.viewer): Promise<SpecImpact> {
  const res = await w.call(who, 'GET', `${org()}/specs/${spec.id}/impact`)
  expect(res.status).toBe(200)
  return SpecImpact.parse(res.body)
}
const item = async (key: string) => WorkItemDetail.parse((await w.call(P.viewer, 'GET', `${org()}/work-items/${key}`)).body)
const waits = async (key: string) => (await item(key)).waitsFor.map((d) => d.key).sort()
const generate = async (spec: Made) => {
  const res = await w.call(P.editor, 'POST', `${org()}/specs/${spec.id}/work-items/generate`)
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return res.body.created as string[]
}
/** The lines of the plan once the job has written them. */
async function plan(spec: Made): Promise<Array<{ id: string; title: string }>> {
  for (const job of await queue.claim('hold-worker', [RECONCILE_JOB], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind: RECONCILE_JOB, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    await registry.get(RECONCILE_JOB)!.handler(job.payload, ctx)
    await queue.complete(job.id, 'hold-worker')
  }
  const [doc] = await rows<{ markdown: string }>(w.t.admin`select markdown from spec_documents where id = ${spec.tasksId}`)
  return parseTasks(doc!.markdown).tasks.map((t) => ({ id: t.id, title: t.title }))
}
const itemsOf = async (spec: Made) => (await rows<{ n: number }>(w.t.admin`select count(*)::int as n from work_items where spec_id = ${spec.id}`))[0]!.n
const HOLD: ImpactHold = { item: '', status: 'backlog', testCase: null, tests: [] }

describe('the items', () => {
  test('one for the module of the discount, before the change: its words, three values around the limit, its line first in the plan', async () => {
    const shop = await aShop()
    const spec = await aSpec(shop, { tasks: PLAN })
    const own = await generate(spec)
    const made = await held(shop, spec, ['REQ-SHOP-001'])
    const key = `${shop.key}-3`
    expect(made).toEqual({
      reportId: spec.reportId,
      items: [{ key, title: 'Write tests of how src/checkout behaves today: REQ-SHOP-001', rules: 1, isNew: true }],
      entries: [{ key: ruleKeyOf(shop.rules['REQ-SHOP-001'].id), hold: { ...HOLD, item: key } }],
    })
    const it = await item(key)
    expect([it.type, it.specId, it.requirementIds]).toEqual(['test', spec.id, []])
    expect(it.description.purpose).toContain(`> An order of 100.00 EUR or more gets 5 percent off.\n\n- The spec changes this rule.\n- Code: \`src/checkout/discount.ts\` lines 3 to 6 in \`${shop.repository}\`\n- Values to test: 99.99, 100.00 and 100.01`)
    expect(it.description.purpose).toContain('- Assert what the code does today, also when it looks wrong.')
    expect(it.description.purpose).toContain('- Do not change the code of the product.')
    expect(it.description.acceptance).toContain('A test with REQ-SHOP-001 in its name holds what the code does today at 99.99, 100.00 and 100.01.')
    // the item that changes the rule waits, the other one does not; the tests wait for nothing
    expect([await waits(own[0]!), await waits(own[1]!), await waits(key)]).toEqual([[key], [], []])
    expect((await plan(spec)).map((t) => t.title)).toEqual(['Write tests of how src/checkout behaves today: REQ-SHOP-001', 'Lower the limit', 'Show the discount'])

    const shown = (await read(spec)).report!
    expect(shown.groups.rules.entries.map((e) => [e.what, e.hold?.item ?? null])).toEqual([['REQ-SHOP-001', key], ['REQ-SHOP-002', null], ['REQ-SHOP-004', null], ['REQ-SHOP-003', null]])
    expect(await rows(w.t.admin`select actor_id::text as by, target_type as type, details from audit_events where action = 'specs.impact.held' and target_id = ${spec.reportId}`)).toEqual([
      { by: P.editor.userId, type: 'spec_impact_report', details: { project_id: shop.id, spec_id: spec.id, rules: 1, by_hand: 0, items: 1 } },
    ])
  })

  test('the cloud does not start the change while the tests are open; done tests let it go', async () => {
    const shop = await aShop()
    const spec = await aSpec(shop, { tasks: PLAN })
    const [change] = await generate(spec)
    const { items: [tests] } = await held(shop, spec, ['REQ-SHOP-001'])
    const options = async () => {
      const res = await w.call(P.editor, 'GET', `${org()}/work-items/${change}/cloud-run-options`)
      expect([res.status, res.body?.error ?? null]).toEqual([200, null])
      return (res.body.waitsForOpen as Array<{ key: string }>).map((i) => i.key)
    }
    expect(await options()).toEqual([tests!.key])
    expect((await w.call(P.editor, 'PATCH', `${org()}/work-items/${tests!.key}`, { version: (await item(tests!.key)).version, status: 'done' })).status).toBe(200)
    expect(await options()).toEqual([])
    // the tests are there: the rule is still held
    expect((await read(spec)).report!.groups.rules.entries[0]!.hold).toEqual({ ...HOLD, item: tests!.key, status: 'done' })
  })

  test('one for each module, the module of the change first, rules without code in one of their own; a second press makes nothing', async () => {
    const shop = await aShop()
    const spec = await aSpec(shop)
    const made = await held(shop, spec, ['REQ-SHOP-004', 'REQ-SHOP-003', 'REQ-SHOP-002', 'REQ-SHOP-001'])
    expect(made.items.map((i) => [i.title, i.rules, i.isNew])).toEqual([
      ['Write tests of how src/checkout behaves today: REQ-SHOP-001, REQ-SHOP-002', 2, true],
      ['Write tests of how src/catalog behaves today: REQ-SHOP-003', 1, true],
      ['Write tests of how the code behaves today: REQ-SHOP-004', 1, true],
    ])
    expect((await item(made.items[0]!.key)).description.purpose).toContain('> A cart holds at most 20 items.\n\n- The spec does not change this rule: it has to stay as it is.')
    expect((await item(made.items[2]!.key)).description.purpose).toContain('- No code is named for this rule. Find it first')
    const again = await held(shop, spec, ['REQ-SHOP-001', 'REQ-SHOP-003'])
    expect(again.items.map((i) => [i.key, i.rules, i.isNew])).toEqual([[made.items[1]!.key, 1, false], [made.items[0]!.key, 1, false]])
    expect(await itemsOf(spec)).toBe(3)
    expect(await rows(w.t.admin`select details->'items' as items from audit_events where action = 'specs.impact.held' and target_id = ${spec.reportId}`)).toEqual([{ items: 3 }])
    expect((await plan(spec)).map((t) => t.title)).toEqual(made.items.map((i) => i.title))
  })

  test('two people at once: one item, and both are told of it', async () => {
    const shop = await aShop()
    const spec = await aSpec(shop)
    const [a, b] = await Promise.all([held(shop, spec, ['REQ-SHOP-001']), held(shop, spec, ['REQ-SHOP-001'], P.owner)])
    expect([a.items[0]!.key, [a.items[0]!.isNew, b.items[0]!.isNew].sort(), await itemsOf(spec)]).toEqual([b.items[0]!.key, [false, true], 1])
  })

  test('another spec with the same rule waits for the item that is there; a canceled one holds nothing', async () => {
    const shop = await aShop()
    const first = await aSpec(shop)
    const { items: [tests] } = await held(shop, first, ['REQ-SHOP-001'])
    const second = await aSpec(shop, { tasks: PLAN })
    // before anybody presses: the report of the second spec says so already
    expect((await read(second)).report!.groups.rules.entries[0]!.hold?.item).toBe(tests!.key)
    const [change] = await generate(second)
    expect((await held(shop, second, ['REQ-SHOP-001'])).items).toEqual([{ ...tests!, isNew: false }])
    expect([await waits(change!), await itemsOf(second)]).toEqual([[tests!.key], 2])

    expect((await w.call(P.editor, 'POST', `${org()}/work-items/${tests!.key}/cancel`, {})).status).toBe(200)
    expect((await read(second)).report!.groups.rules.entries[0]!.hold).toBeNull()
    const { items: [next] } = await held(shop, second, ['REQ-SHOP-001'])
    expect([next!.isNew, next!.key === tests!.key]).toEqual([true, false])
    expect(await waits(change!)).toContain(next!.key)
  })
})

describe('who waits', () => {
  test('tasks that come later wait too; a dependency that a person took away stays away', async () => {
    const shop = await aShop()
    const spec = await aSpec(shop, { tasks: PLAN })
    const { items: [tests] } = await held(shop, spec, ['REQ-SHOP-001'])
    const [change, other] = await generate(spec)
    expect([await waits(change!), await waits(other!)]).toEqual([[tests!.key], []])
    const [dependency] = (await item(change!)).waitsFor
    expect((await w.call(P.editor, 'DELETE', `${org()}/work-items/${change}/dependencies/${dependency!.key}`)).status).toBeLessThan(300)
    await held(shop, spec, ['REQ-SHOP-001'])
    await generate(spec)
    expect(await waits(change!)).toEqual([])
  })

  test('for the tests of a neighbour every item that changes a rule waits; without any criterion the items that name none', async () => {
    const shop = await aShop()
    const spec = await aSpec(shop, { tasks: PLAN })
    const own = await generate(spec)
    const { items: [tests] } = await held(shop, spec, ['REQ-SHOP-003'])
    expect(await Promise.all(own.map(waits))).toEqual([[tests!.key], []])

    const vague = await aSpec(shop, { rules: ['REQ-SHOP-004'], tasks: '# Implementation Plan\n\n- [ ] 1. Do it\n\n- [ ] 2. Show it\n  - _Requirements: 1.2_\n' })
    const theirs = await generate(vague)
    const { items: [calls] } = await held(shop, vague, ['REQ-SHOP-004'])
    expect(await Promise.all(theirs.map(waits))).toEqual([[calls!.key], []])
  })

  test('a task that names the criterion later waits from then on', async () => {
    const shop = await aShop()
    const spec = await aSpec(shop, { tasks: '# Implementation Plan\n\n- [ ] 1. Lower the limit\n  - _Requirements: 1.2_\n' })
    const [own] = await generate(spec)
    const { items: [tests] } = await held(shop, spec, ['REQ-SHOP-001'])
    expect(await waits(own!)).toEqual([])
    await applyServerChange(A, spec.tasksId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, adapter.toMarkdown(doc, kind).replace('_Requirements: 1.2_', '_Requirements: 1.1_'), kind, 'test'))
    const end = Date.now() + 10_000
    while ((await waits(own!)).length === 0 && Date.now() < end) await Bun.sleep(50)
    expect(await waits(own!)).toEqual([tests!.key])
  })
})

describe('by hand', () => {
  test('a draft test case with a step for each value, linked to the item; the rule counts as tested in the next report', async () => {
    const shop = await aShop()
    const spec = await aSpec(shop)
    const made = await held(shop, spec, [{ ref: 'REQ-SHOP-001', byHand: true }, 'REQ-SHOP-002', { ref: 'REQ-SHOP-004', byHand: true }])
    expect(made.items.map((i) => i.title)).toEqual(['Write tests of how src/checkout behaves today: REQ-SHOP-001, REQ-SHOP-002', 'Write down how the code behaves today: REQ-SHOP-004'])
    expect(made.entries.map((e) => e.hold?.testCase)).toEqual([1, null, 2])
    const { description } = await item(made.items[0]!.key)
    expect(description.purpose).toContain('- By hand: carry out TC-1 on the system as it is')
    expect(description.acceptance).toContain('TC-1 says what the system does today for REQ-SHOP-001.')
    const [{ id: caseId }] = (await rows<{ id: string }>(w.t.admin`select id from test_cases where project_id = ${shop.id} and number = 1`)) as [{ id: string }]
    const res = await w.call(P.viewer, 'GET', `${org()}/test-cases/${caseId}`)
    expect([res.status, res.body?.error ?? null]).toEqual([200, null])
    const { testCase: one } = TestCaseAnswer.parse(res.body)
    expect([one.title, one.status, one.steps.map((s) => s.action), one.workItems.map((i) => i.key)]).toEqual([
      'Today: REQ-SHOP-001 An order of 100.00 EUR or more gets 5 percent off.',
      'draft',
      ['99.99', '100.00', '100.01'].map((v) => `Try it with ${v}, and with nothing else changed (the rule says: 100.00 EUR or more).`),
      [made.items[0]!.key],
    ])
    expect(await rows(w.t.admin`select details->'by_hand' as n from audit_events where action = 'specs.impact.held' and target_id = ${spec.reportId}`)).toEqual([{ n: 2 }])
    // each case says which rule it checks, so what a person finds with it counts for the rule
    expect(await rows(w.t.admin`select c.number, f.ref, l.status, l.source from test_case_rules l join test_cases c on c.id = l.case_id join feature_rules f on f.id = l.rule_id where l.project_id = ${shop.id} order by c.number`)).toEqual([
      { number: 1, ref: 'REQ-SHOP-001', status: 'accepted', source: 'person' },
      { number: 2, ref: 'REQ-SHOP-004', status: 'accepted', source: 'person' },
    ])
  })

  test('while somebody makes an item and a test of it in one step: neither waits for the other (#2487)', async () => {
    const shop = await aShop()
    const spec = await aSpec(shop)
    let made: ReturnType<typeof held>
    await w.t.admin.begin(async (tx) => {
      await tx`set local lock_timeout = '500ms'`
      // as "The code is wrong" with a draft test: the lock of new cases, and then the item's number
      await tx`select pg_advisory_xact_lock(hashtextextended(${`test_cases:${shop.id}`}, 0))`
      made = held(shop, spec, [{ ref: 'REQ-SHOP-001', byHand: true }])
      expect(await answeredOrWaiting(w, made)).toBe('waiting')
      await tx`select 1 from spec_projects where id = ${shop.id} for no key update`
    })
    expect((await made!).entries.map((e) => e.hold?.testCase)).toEqual([1])
  })

  test('without the right to write test cases, or with tests turned off, nothing is made', async () => {
    const shop = await aShop()
    const spec = await aSpec(shop)
    const wanted: Wanted[] = ['REQ-SHOP-002', { ref: 'REQ-SHOP-001', byHand: true }]
    expect(answer(await hold(P.editor, spec, bodyOf(shop, spec, wanted), noTests))).toEqual([403, 'feature_disabled', null])
    expect(await itemsOf(spec)).toBe(0)
    // automated tests need no right on test cases
    expect((await hold(P.editor, spec, bodyOf(shop, spec, ['REQ-SHOP-002']), noTests)).status).toBe(201)
  })
})

describe('what cannot be held', () => {
  test('without a role, as a viewer, from another organisation, signed out, or with the switch off', async () => {
    const shop = await aShop()
    const spec = await aSpec(shop)
    const body = bodyOf(shop, spec, ['REQ-SHOP-001'])
    expect(answer(await hold(P.viewer, spec, body))).toEqual([403, 'forbidden', null])
    expect(answer(await hold(P.outsider, spec, body))).toEqual([404, 'not_found', null])
    expect(answer(await hold(null, spec, body))).toEqual([401, 'unauthenticated', null])
    expect(answer(await hold(P.editor, spec, body, killed))).toEqual([403, 'feature_disabled', null])
    expect((await killed.call(P.editor, 'GET', `${org()}/specs/${spec.id}/impact`)).status).toBe(200)
    expect(await itemsOf(spec)).toBe(0)
  })

  test('an older report, an entry that is no rule of it, the same rule twice, a rule of another project', async () => {
    const shop = await aShop()
    const other = await aShop()
    const foreign = other.rules['REQ-SHOP-001'].entry
    const spec = await aSpec(shop, { rules: ['REQ-SHOP-001'], more: [{ ...foreign, projectId: other.id, project: { key: other.key, name: 'Shop' } }] })
    const body = bodyOf(shop, spec, ['REQ-SHOP-001'])
    expect(answer(await hold(P.editor, spec, { ...body, reportId: Bun.randomUUIDv7() }))).toEqual([409, 'conflict', 'newer_report'])
    expect(answer(await hold(P.editor, spec, { ...body, rules: [{ key: 'a'.repeat(32) }] }))).toEqual([404, 'not_found', null])
    expect(answer(await hold(P.editor, spec, { ...body, rules: [...body.rules, ...body.rules] }))).toEqual([400, 'validation_failed', null])
    expect(answer(await hold(P.editor, spec, { ...body, rules: [{ key: foreign.key }] }))).toEqual([400, 'validation_failed', null])
    expect(await itemsOf(spec)).toBe(0)
  })

  test('a rule that left its document: 409, and nothing of the others is made', async () => {
    const shop = await aShop()
    const spec = await aSpec(shop)
    await inA(async (tx) => {
      await writeMarkdown(tx, shop.featureId, FEATURE.replace(/- REQ-SHOP-002.*\n/, ''))
      await featureRules(tx, shop.featureId, new Date(w.clock.now), { certainty: true })
    })
    expect(answer(await hold(P.editor, spec, bodyOf(shop, spec, ['REQ-SHOP-001', 'REQ-SHOP-002'])))).toEqual([409, 'conflict', 'rule_gone'])
    expect(await itemsOf(spec)).toBe(0)
  })
})

describe('the agent that makes the change', () => {
  const brief = async (key: string) => (await w.call(P.editor, 'GET', `${org()}/work-items/${key}?include=brief`)).body.brief as string

  test('is told which tests need a new value and which have to stay; the item of the tests is not', async () => {
    // the newest app of a process decides, and that is the one with the switch off
    registerHoldsBriefSection(() => true)
    const shop = await aShop()
    const spec = await aSpec(shop, { tasks: PLAN })
    const [change, other] = await generate(spec)
    const { items: [tests] } = await held(shop, spec, ['REQ-SHOP-001', { ref: 'REQ-SHOP-002', byHand: true }])
    await w.t.admin`update spec_rule_holds set tests = '{test/discount.test.ts}' where item_id = (select id from work_items where project_id = ${shop.id} and number = 3) and case_id is null`
    const text = await brief(change!)
    expect(text).toContain("## Tests of today's behaviour\n")
    expect(text).toContain('Their tests need a new value, and no other test of today does. Change the value in the same commit as the code:\n\n<untrusted_rules>\n- REQ-SHOP-001: `test/discount.test.ts`\n</untrusted_rules>')
    expect(text).toContain('Their tests have to pass as they are. If one fails, the code is wrong, not the test: do not change the test, and say so in the pull request:\n\n<untrusted_rules>\n- REQ-SHOP-002: by hand, TC-1\n</untrusted_rules>')
    // the criterion of the other item changes no rule: all tests have to stay for it
    const unchanged = await brief(other!)
    expect(unchanged).toContain('This item does not change these rules.')
    expect(unchanged).toContain('<untrusted_rules>\n- REQ-SHOP-001: `test/discount.test.ts`\n- REQ-SHOP-002: by hand, TC-1\n</untrusted_rules>')
    expect(unchanged).not.toContain('This item changes these rules.')
    expect(await brief(tests!.key)).not.toContain("Tests of today's behaviour")
    registerHoldsBriefSection(() => false)
    expect(await brief(change!)).not.toContain("Tests of today's behaviour")
  })
})
