/**
 * RPL-1 on PostgreSQL: parity plans through the real routes, between two projects of one organisation.
 *
 * - The numbers: every feature and rule of the old side has one item, also one that comes up later, and the four states
 *   always add up to all of them; what is on the new side only is counted apart.
 * - Pairs (one to several, several to one), decisions with their reason, several at once, two people at once.
 * - The second person: who may agree to a drop, who may not, a refusal, a personal space.
 * - The history, and "look again": a changed wording, a deleted feature, a moved one and a pair taken apart open the item
 *   again and keep the old decision to read; taking the change back lets it hold again; a purged document leaves its name.
 * - The rights over two projects: names and states without any word of the old project's rules, in the list, the search,
 *   the item, the history, the export and the MCP tool.
 * - The proof by a test that passed on both systems.
 * - Limits, bad input, another organisation, the kill switch, the export, `list_parity`, and 200 features with 4,000
 *   rules in pages.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { PARITY_LIMITS, SPECS_PARITY_ROUTES, type ParityCounts, type ParityItem, type ParityItemDetail, type ParityPlan } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { writeMarkdown } from '../../../test/helpers/feature-rules.ts'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { moveFeature } from '../feature-tree.ts'
import { createProjectDoc, deleteProjectDoc } from '../project-docs.ts'
import { archiveProject, createProject, DEFAULT_SPECS_LIMITS, putMember, removeMember, restoreProject, type SpecsContext } from '../store.ts'
import { sameTable } from '../../../test/helpers/spreadsheet-tables.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'admin' | 'editor' | 'second' | 'viewer' | 'newOnly' | 'outsider'

let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let sctx: SpecsContext
let A = ''
const P = {} as Record<Who, Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'par')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'second', 'viewer', 'newOnly'] as const) {
    P[who] = await w.signIn(`par-${who.toLowerCase()}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.parity', { enabled: false }]])), logger: w.deps.logger })
  await killed.start()
  off = w.app({ deps: { flags: killed } })
}, 120_000)

/** Words that must never be in a log line, an audit entry or an activity row. */
const SECRETS = ['100 euros', '500 euros', 'nobody pays by cheque', 'Kärntner Kassa', 'Old shop to new shop', 'we still need it']

afterAll(async () => {
  const kept = ((await w.t.admin`select details::text as t from audit_events where action like 'specs.parity%' union all select data::text from spec_activity where verb like 'specs.parity%'`) as Array<{ t: string }>)
    .map((r) => r.t)
    .join('\n')
  const logs = [...(w?.lines ?? []), ...(off?.lines ?? [])].join('\n')
  await w?.close()
  expect(kept.length).toBeGreaterThan(0)
  for (const secret of SECRETS) {
    expect(kept).not.toContain(secret)
    expect(logs).not.toContain(secret)
  }
}, 60_000)

// reads and writes are counted for each minute
beforeEach(() => {
  w.clock.now += 61_000
})

// ---- helpers ----

const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], orgId = A, who = P.owner) => w.t.db.withOrg(orgId, fn, { userId: who.userId })

type RouteName = keyof typeof SPECS_PARITY_ROUTES
type Params = { orgId?: string; projectId: string; planId?: string; itemId?: string; query?: Record<string, string> }
/** Calls the route and holds a good answer against its schema. */
async function call(who: Person | null, name: RouteName, params: Params, body?: unknown, via: WorldApp = w): Promise<Answer> {
  const r = SPECS_PARITY_ROUTES[name]
  const path = r.path.replace(/:(\w+)/g, (_, k: string) => (k === 'orgId' ? (params.orgId ?? A) : (params as unknown as Record<string, string>)[k]!))
  const a = await via.call(who, r.method, params.query ? `${path}?${new URLSearchParams(params.query)}` : path, body)
  if (a.status < 300 && a.status !== 204 && 'parse' in r.response) r.response.parse(a.body)
  return a
}
const good = (a: Answer, status = 200): Answer => {
  if (a.status !== status) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a
}
const reasonOf = (a: Answer): [number, string] => [a.status, a.body.error?.details?.reason ?? a.body.error?.code]

/** Runs `fn` while nobody but P.owner looks after the organisation: its other owners and admins could agree to everything. */
async function asOnlyOwner(fn: () => Promise<void>): Promise<void> {
  const others = (await w.t.admin`select user_id::text as id, role from memberships where org_id = ${A} and role in ('owner', 'admin') and user_id <> ${P.owner.userId}`) as Array<{ id: string; role: string }>
  await w.t.admin`update memberships set role = 'editor' where org_id = ${A} and role in ('owner', 'admin') and user_id <> ${P.owner.userId}`
  try {
    await fn()
  } finally {
    for (const { id, role } of others) await w.t.admin`update memberships set role = ${role} where org_id = ${A} and user_id = ${id}`
  }
}

let keys = 0
/** A private project; `owner` owns it, and each of `roles` has the role given. */
async function aProject(name: string, roles: Partial<Record<Who, 'admin' | 'editor' | 'viewer'>>): Promise<string> {
  const n = ++keys
  return inOrg(async (tx) => {
    const project = await createProject(tx, sctx, person(P.owner), { name, key: `P${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + (Math.floor(n / 26) % 26))}`, description: 'RPL-1', visibility: 'private' })
    for (const [who, role] of Object.entries(roles)) await putMember(tx, sctx, person(P.owner), project.id, P[who as Who].userId, role)
    return project.id
  })
}

const textOf = (title: string, rules: readonly string[]) => `# ${title}\n\n## Overview\n\nWhat it is for.\n\n## Requirements\n\n${rules.map((r) => `- ${r}`).join('\n')}\n`
let names = 0
async function aFeature(projectId: string, title: string, rules: readonly string[] = [], parentId?: string): Promise<string> {
  return inOrg(async (tx) => {
    const doc = await createProjectDoc(tx, sctx, person(P.owner), projectId, { kind: 'feature', name: `feature-${++names}`, title })
    await writeMarkdown(tx, doc.id, textOf(title, rules))
    if (parentId) await moveFeature(tx, sctx, person(P.owner), doc.id, { parentId })
    return doc.id
  })
}
const rewrite = (id: string, title: string, rules: readonly string[]) => inOrg((tx) => writeMarkdown(tx, id, textOf(title, rules)))
const remove = (id: string) => inOrg((tx) => deleteProjectDoc(tx, sctx, person(P.owner), id))
const move = (id: string, parentId: string | null) => inOrg((tx) => moveFeature(tx, sctx, person(P.owner), id, { parentId }))

const PAY = 'REQ-PAY-001 The system shall take cards up to 100 euros.'
const RECEIPT = 'REQ-PAY-002 The system shall send a receipt by email.'
const CHEQUE = 'REQ-PAY-003 The system shall take cheques, but nobody pays by cheque.'
const NEW_PAY = 'REQ-NPAY-001 The system shall take cards up to 100 euros.'
const NEW_RECEIPT = 'REQ-NPAY-002 The system shall send a receipt by email.'

interface Shop {
  old: string
  new: string
  /** The old side: Checkout with Payment below it, and Stock beside them; the new side: Basket, with Refunds beside it. */
  f: { checkout: string; payment: string; stock: string; basket: string; refunds: string }
}
/** Two projects: everyone but `newOnly` has a role on both, and the outsider on none. */
async function aShop(): Promise<Shop> {
  const old = await aProject('Old shop', { admin: 'admin', editor: 'editor', second: 'editor', viewer: 'viewer' })
  const now = await aProject('New shop', { admin: 'admin', editor: 'editor', second: 'editor', viewer: 'viewer', newOnly: 'editor' })
  const checkout = await aFeature(old, 'Checkout', ['REQ-CART-001 The system shall keep a cart for a day.'])
  const payment = await aFeature(old, 'Payment', [PAY, RECEIPT, CHEQUE], checkout)
  const stock = await aFeature(old, 'Stock', [])
  const basket = await aFeature(now, 'Basket', [NEW_PAY, NEW_RECEIPT])
  const refunds = await aFeature(now, 'Refunds', ['REQ-NREF-001 The system shall pay money back.'])
  return { old, new: now, f: { checkout, payment, stock, basket, refunds } }
}

async function aPlan(s: Shop, who = P.editor, body: Record<string, unknown> = {}): Promise<ParityPlan> {
  return good(await call(who, 'specs.parity.create', { projectId: s.new }, { name: 'Old shop to new shop', old: { projectId: s.old }, ...body }), 201).body as ParityPlan
}

interface At {
  projectId: string
  planId: string
}
const at = (s: Shop, plan: ParityPlan): At => ({ projectId: s.new, planId: plan.id })
async function items(p: At, query: Record<string, string> = {}, who = P.editor): Promise<ParityItem[]> {
  const out: ParityItem[] = []
  let cursor: string | null = null
  do {
    const page = good(await call(who, 'specs.parity.items', { ...p, query: { limit: '100', ...query, ...(cursor ? { cursor } : {}) } })).body as { items: ParityItem[]; nextCursor: string | null }
    out.push(...page.items)
    cursor = page.nextCursor
  } while (cursor)
  return out
}
const planOf = async (p: At, who = P.editor) => good(await call(who, 'specs.parity.get', p)).body as ParityPlan
const detail = async (p: At, itemId: string, who = P.editor) => good(await call(who, 'specs.parity.item', { ...p, itemId })).body as ParityItemDetail
const feature = async (p: At, title: string) => (await items(p)).find((i) => i.old?.name === title)!
const rule = async (p: At, ref: string) => (await items(p, { level: 'rule' })).find((i) => i.old?.ref === ref)!
const newRule = async (s: Shop, ref: string) => ((await w.t.admin`select r.id from feature_rules r join spec_documents d on d.id = r.document_id where d.project_id = ${s.new} and r.ref = ${ref}`) as Array<{ id: string }>)[0]!.id
const ref = (i: Pick<ParityItem, 'id' | 'version'>) => ({ id: i.id, version: i.version })

async function pair(p: At, i: ParityItem, ids: string[], who = P.editor): Promise<ParityItem> {
  return (good(await call(who, 'specs.parity.pair', { ...p, itemId: i.id }, { version: i.version, with: ids })).body as { items: ParityItem[] }).items[0]!
}
const decide = (p: At, list: ParityItem[], decision: string, extra: Record<string, unknown> = {}, who = P.editor) => call(who, 'specs.parity.decide', p, { items: list.map(ref), decision, ...extra })
async function decided(p: At, i: ParityItem, decision: string, extra: Record<string, unknown> = {}, who = P.editor): Promise<ParityItem> {
  return (good(await decide(p, [i], decision, extra, who)).body as { items: ParityItem[] }).items[0]!
}
/** The four states add up to all of them, and the parts are not more than the whole. */
function addsUp(x: ParityCounts): void {
  expect(x.kept + x.changed + x.dropped + x.open).toBe(x.total)
  expect(x.proved).toBeLessThanOrEqual(x.kept)
  expect(x.lookAgain + x.waiting).toBeLessThanOrEqual(x.open)
}
const some = (x: ParityCounts, keys_: Array<keyof ParityCounts>) => Object.fromEntries(keys_.map((k) => [k, x[k]]))

// ---- the numbers ----

describe('the items and their numbers', () => {
  test('a plan has every feature and every rule of the old side, and what is on the new side only', async () => {
    const s = await aShop()
    const plan = await aPlan(s)
    expect(plan).toMatchObject({ name: 'Old shop to new shop', mayDecide: true, mayDelete: false, full: false, createdBy: { id: P.editor.userId } })
    expect(plan.old).toMatchObject({ projectName: 'Old shop', folder: null, state: 'live', mayRead: true })
    expect(plan.features).toMatchObject({ total: 3, open: 3, added: 2, late: 0, gone: 0 })
    expect(plan.rules).toMatchObject({ total: 4, open: 4, added: 3 })
    const list = await items(at(s, plan))
    expect(list.map((i) => [i.old?.name ?? null, i.depth, i.state, i.new.map((n) => n.name)])).toEqual([
      ['Checkout', 1, 'open', []],
      ['Payment', 2, 'open', []],
      ['Stock', 1, 'open', []],
      [null, 1, 'added', ['Basket']],
      [null, 1, 'added', ['Refunds']],
    ])
    expect(list[1]!.rules).toMatchObject({ total: 3, open: 3 })
    const rules = await items(at(s, plan), { parent: list[1]!.id })
    expect(rules.map((r) => [r.old!.ref, r.old!.text, r.old!.name])).toEqual([
      ['REQ-PAY-001', 'The system shall take cards up to 100 euros.', 'Payment'],
      ['REQ-PAY-002', 'The system shall send a receipt by email.', 'Payment'],
      ['REQ-PAY-003', 'The system shall take cheques, but nobody pays by cheque.', 'Payment'],
    ])
    expect((await call(P.viewer, 'specs.parity.list', { projectId: s.new })).body).toMatchObject({ enabled: true, mayCreate: false, items: [{ id: plan.id, mayDecide: false }] })
  })

  test('the numbers add up to all features of the old side at every step, late ones included', async () => {
    const s = await aShop()
    const p = at(s, await aPlan(s))
    const check = async (features: Partial<ParityCounts>, rules: Partial<ParityCounts> = {}) => {
      const plan = await planOf(p)
      addsUp(plan.features)
      addsUp(plan.rules)
      const [{ n }] = (await w.t.admin`select count(*)::int as n from spec_documents where project_id = ${s.old} and kind = 'feature' and spec_id is null and deleted_at is null`) as [{ n: number }]
      expect(plan.features.total - plan.features.gone).toBe(n)
      expect(plan.features).toMatchObject(features)
      expect(plan.rules).toMatchObject(rules)
    }
    await decided(p, await pair(p, await feature(p, 'Payment'), [s.f.basket]), 'changed', { reason: 'It moved into the basket' })
    await check({ total: 3, changed: 1, open: 2, added: 1 })
    // a feature that is changed says nothing of its rules yet
    await check({}, { total: 4, open: 4 })

    w.clock.now += 1000
    const invoices = await aFeature(s.old, 'Invoices', ['REQ-INV-001 The system shall send an invoice.'])
    await rewrite(s.f.checkout, 'Checkout', ['REQ-CART-001 The system shall keep a cart for a day.', 'REQ-CART-002 The system shall empty a cart.'])
    await check({ total: 4, changed: 1, open: 3, late: 1 }, { total: 6, open: 6, late: 2 })
    expect((await items(p, { show: 'late' })).map((i) => [i.old!.name, i.late])).toEqual([['Invoices', true]])

    // a dropped feature takes its undecided rules with it, a deleted one stays in the sum
    const dropped = await decided(p, await feature(p, 'Payment'), 'dropped', { reason: 'Nobody uses it' })
    await check({ total: 4, changed: 0, dropped: 0, open: 4, waiting: 1 }, { total: 6, dropped: 0 })
    good(await call(P.admin, 'specs.parity.second', p, { items: [ref(dropped)], agree: true }))
    await check({ total: 4, dropped: 1, open: 3, waiting: 0, added: 2 }, { total: 6, dropped: 3, open: 3 })
    expect((await items(p, { parent: dropped.id })).map((r) => [r.state, r.withFeature])).toEqual([['dropped', true], ['dropped', true], ['dropped', true]])
    await remove(invoices)
    await check({ total: 4, dropped: 1, open: 3, gone: 1 }, { total: 6, gone: 1 })
    // the page of a state shows as many as its number says
    const plan = await planOf(p)
    for (const show of ['open', 'dropped', 'added', 'gone', 'waiting', 'late'] as const) expect([show, (await items(p, { show })).length]).toEqual([show, plan.features[show]])
    for (const show of ['open', 'dropped', 'added', 'gone', 'late'] as const) expect([show, (await items(p, { show, level: 'rule' })).length]).toEqual([show, plan.rules[show]])
  })

  test('a plan of one folder holds that folder only; another folder is no late addition, and what was decided stays', async () => {
    const s = await aShop()
    const plan = await aPlan(s, P.editor, { old: { projectId: s.old, folderId: s.f.payment }, new: { folderId: s.f.basket } })
    const p = at(s, plan)
    expect(plan.old.folder).toEqual({ id: s.f.payment, title: 'Payment' })
    expect(plan.features).toMatchObject({ total: 1, added: 1 })
    expect((await items(p)).map((i) => [i.old?.name ?? i.new[0]!.name, i.depth])).toEqual([['Payment', 1], ['Basket', 1]])
    await decided(p, await pair(p, await rule(p, 'REQ-PAY-001'), [await newRule(s, 'REQ-NPAY-001')]), 'kept')

    // the same project as both sides needs folders with nothing in common
    const overlap = (body: Record<string, unknown>) => call(P.editor, 'specs.parity.create', { projectId: s.new }, { name: 'One project', ...body })
    expect(reasonOf(await overlap({ old: { projectId: s.new } }))).toEqual([409, 'parity_sides_overlap'])
    expect(reasonOf(await overlap({ old: { projectId: s.new, folderId: s.f.basket }, new: { folderId: s.f.basket } }))).toEqual([409, 'parity_sides_overlap'])
    good(await overlap({ old: { projectId: s.new, folderId: s.f.refunds }, new: { folderId: s.f.basket } }), 201)

    // to the whole tree and back to another part of it
    good(await call(P.editor, 'specs.parity.update', p, { version: 1, oldFolderId: null }))
    expect((await planOf(p)).features).toMatchObject({ total: 3, late: 0 })
    good(await call(P.editor, 'specs.parity.update', p, { version: 2, oldFolderId: s.f.stock, name: 'Only the stock' }))
    const now = await planOf(p)
    expect(now).toMatchObject({ name: 'Only the stock', version: 3, old: { folder: { title: 'Stock' } } })
    // Payment is out of the folder: it stays with the rule that was decided, marked, and open again
    expect((await items(p)).filter((i) => i.old).map((i) => [i.old!.name, i.old!.gone?.why ?? null])).toEqual([['Stock', null], ['Payment', 'moved']])
    expect((await rule(p, 'REQ-PAY-001')).lookAgain!.why).toEqual(['old_gone'])
    expect(reasonOf(await call(P.editor, 'specs.parity.update', p, { version: 1, name: 'Late' }))).toEqual([409, 'version_conflict'])
    expect((await call(P.editor, 'specs.parity.update', p, { version: 3, newFolderId: s.f.stock })).status).toBe(400)
  })

  test('the search finds names, ids and words; an unknown page mark and a foreign parent are refused', async () => {
    const s = await aShop()
    const p = at(s, await aPlan(s))
    expect((await items(p, { q: 'pay' })).map((i) => i.old!.name)).toEqual(['Payment'])
    expect((await items(p, { level: 'rule', q: 'req-pay-002' })).map((i) => i.old!.ref)).toEqual(['REQ-PAY-002'])
    expect((await items(p, { level: 'rule', q: 'CHEQUES' })).map((i) => i.old!.ref)).toEqual(['REQ-PAY-003'])
    expect(await items(p, { q: '100%_\\' })).toEqual([])
    expect((await call(P.editor, 'specs.parity.items', { ...p, query: { cursor: 'nonsense' } })).status).toBe(400)
    expect((await call(P.editor, 'specs.parity.items', { ...p, query: { show: 'unknown' } })).status).toBe(400)
    const other = at(s, await aPlan(s))
    expect((await call(P.editor, 'specs.parity.items', { ...p, query: { parent: (await feature(other, 'Payment')).id } })).status).toBe(404)
  })
})

// ---- pairs and decisions ----

describe('pairs and decisions', () => {
  test('one with several, several with one; a pair says which rules belong together', async () => {
    const s = await aShop()
    const p = at(s, await aPlan(s))
    const payment = await pair(p, await feature(p, 'Payment'), [s.f.basket, s.f.refunds])
    expect(payment.new.map((n) => n.name)).toEqual(['Basket', 'Refunds'])
    const checkout = await pair(p, await feature(p, 'Checkout'), [s.f.basket])
    expect(checkout.new.map((n) => n.featureId)).toEqual([s.f.basket])
    expect((await planOf(p)).features).toMatchObject({ total: 3, added: 0, open: 3 })
    // the new side's rules without a pair are listed below the feature their own one is paired with
    expect((await items(p, { parent: checkout.id })).map((r) => [r.state, r.old?.ref ?? r.new[0]!.ref])).toEqual([['open', 'REQ-CART-001'], ['added', 'REQ-NPAY-001'], ['added', 'REQ-NPAY-002']])
    const paid = await pair(p, await rule(p, 'REQ-PAY-001'), [await newRule(s, 'REQ-NPAY-001')])
    expect(paid.new).toEqual([{ featureId: s.f.basket, ruleId: await newRule(s, 'REQ-NPAY-001'), name: 'Basket', ref: 'REQ-NPAY-001', text: 'The system shall take cards up to 100 euros.', gone: null }])
    // taking a feature apart takes the pairs of its rules into that feature along
    const apart = await pair(p, await feature(p, 'Payment'), [s.f.refunds])
    expect(apart.new.map((n) => n.name)).toEqual(['Refunds'])
    expect((await rule(p, 'REQ-PAY-001')).new).toEqual([])
    // the same again changes nothing
    const same = await pair(p, apart, [s.f.refunds])
    expect(same.version).toBe(apart.version)

    const refuse = async (i: ParityItem, ids: string[]) => (await call(P.editor, 'specs.parity.pair', { ...p, itemId: i.id }, { version: i.version, with: ids })).status
    expect(await refuse(apart, [s.f.stock])).toBe(400) // of the old project
    expect(await refuse(apart, [crypto.randomUUID()])).toBe(400)
    expect(await refuse(await rule(p, 'REQ-PAY-002'), [s.f.basket])).toBe(400) // a feature for a rule
    expect(await refuse(apart, [s.f.basket, s.f.basket])).toBe(400)
    const added = (await items(p, { show: 'added', level: 'rule' }))[0]!
    expect(reasonOf(await call(P.editor, 'specs.parity.pair', { ...p, itemId: added.id }, { version: added.version, with: [] }))).toEqual([409, 'parity_added'])
    expect((await call(P.editor, 'specs.parity.pair', { ...p, itemId: crypto.randomUUID() }, { version: 1, with: [] })).status).toBe(404)
  })

  test('nothing is kept or changed without a pair, changed or dropped without a reason, or decided by itself', async () => {
    const s = await aShop()
    const p = at(s, await aPlan(s))
    const stock = await feature(p, 'Stock')
    expect(reasonOf(await decide(p, [stock], 'kept'))).toEqual([409, 'parity_no_pair'])
    expect(reasonOf(await decide(p, [stock], 'changed', { reason: 'It moved' }))).toEqual([409, 'parity_no_pair'])
    const paired = await pair(p, stock, [s.f.basket])
    expect(paired).toMatchObject({ state: 'open', decision: null })
    expect((await decide(p, [paired], 'changed')).status).toBe(400)
    expect((await decide(p, [paired], 'dropped')).status).toBe(400)
    expect((await decide(p, [paired], 'dropped', { reason: '   ' })).status).toBe(400)
    expect((await decide(p, [paired], 'dropped', { reason: 'x'.repeat(PARITY_LIMITS.reasonChars + 1) })).status).toBe(400)
    expect((await decide(p, [paired], 'kept', { secondId: P.second.userId })).status).toBe(400)
    expect((await decide(p, [paired, paired], 'kept')).status).toBe(400)
    expect((await decide(p, [paired], 'added')).status).toBe(400)
    const kept = await decided(p, paired, 'kept')
    expect(kept).toMatchObject({ state: 'kept', decision: { state: 'kept', reason: null, by: { id: P.editor.userId } }, lookAgain: null })
    const open = await decided(p, kept, 'open', { reason: 'Too early' })
    expect(open).toMatchObject({ state: 'open', decision: null })
    expect((await detail(p, open.id)).history.map((e) => [e.kind, e.state, e.reason])).toEqual([['reopened', 'kept', 'Too early'], ['decided', 'kept', null], ['paired', null, null]])
    const added = (await items(p, { show: 'added' }))[0]!
    expect(reasonOf(await decide(p, [added], 'kept'))).toEqual([409, 'parity_added'])
  })

  test('a feature is not kept while one of its rules is changed or dropped', async () => {
    const s = await aShop()
    const p = at(s, await aPlan(s))
    let payment = await pair(p, await feature(p, 'Payment'), [s.f.basket])
    await decided(p, await pair(p, await rule(p, 'REQ-PAY-001'), [await newRule(s, 'REQ-NPAY-001')]), 'changed', { reason: 'Now 500 euros' })
    payment = await feature(p, 'Payment')
    expect(reasonOf(await decide(p, [payment], 'kept'))).toEqual([409, 'parity_rules_differ'])
    await decided(p, await rule(p, 'REQ-PAY-001'), 'kept')
    await decided(p, payment, 'kept')
    // and one that was kept is open again when a rule of it is decided otherwise later
    await decided(p, await rule(p, 'REQ-PAY-001'), 'changed', { reason: 'Now 500 euros' })
    expect(await feature(p, 'Payment')).toMatchObject({ state: 'open', decision: { state: 'kept' }, lookAgain: { why: ['rules'] } })
  })

  test('100 at once is one entry of the audit log; an item that changed since stops all of them', async () => {
    const s = await aShop()
    const p = at(s, await aPlan(s))
    const list = (await items(p, { level: 'rule', show: 'open' })).slice(0, 4)
    const changed = await pair(p, list[0]!, [await newRule(s, 'REQ-NPAY-001')])
    const stale = await decide(p, list, 'dropped', { reason: 'All of them' })
    expect(reasonOf(stale)).toEqual([409, 'parity_item_changed'])
    expect(stale.body.error.details.items).toEqual([changed.id])
    expect((await planOf(p)).rules.waiting).toBe(0)
    const before = await audits('specs.parity.decided', p.planId)
    const all = (good(await decide(p, [changed, ...list.slice(1)], 'dropped', { reason: 'All of them' })).body as { items: ParityItem[]; plan: ParityPlan })
    expect(all.items).toHaveLength(4)
    expect(all.items.every((i) => i.waiting && i.new.length === 0)).toBe(true)
    expect(all.plan.rules).toMatchObject({ total: 4, open: 4, waiting: 4 })
    const after = await audits('specs.parity.decided', p.planId)
    expect(after.length - before.length).toBe(1)
    expect(after.at(-1)).toMatchObject({ actor_id: P.editor.userId, details: { decision: 'dropped', items: 4, waiting: 4 } })
    expect((await decide(p, Array.from({ length: PARITY_LIMITS.itemsPerDecision + 1 }, () => ({ id: crypto.randomUUID(), version: 1 }) as ParityItem), 'open')).status).toBe(400)
  })

  test('two people at once: one decides, the other is told to look again', async () => {
    const s = await aShop()
    const p = at(s, await aPlan(s))
    const stock = await pair(p, await feature(p, 'Stock'), [s.f.basket])
    const both = await Promise.all([decide(p, [stock], 'kept'), decide(p, [stock], 'changed', { reason: 'Other words' }, P.second)])
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    expect(both.map((a) => reasonOf(a)[1]).filter(Boolean)).toEqual(['parity_item_changed'])
    expect((await detail(p, stock.id)).history.filter((e) => e.kind === 'decided')).toHaveLength(1)
    // two readers right after a change of a document write its items once
    await aFeature(s.old, 'Vouchers', ['REQ-VOU-001 The system shall take vouchers.'])
    const reads = await Promise.all([planOf(p), planOf(p, P.second), planOf(p, P.viewer), planOf(p, P.admin)])
    expect(reads.map((r) => [r.features.total, r.rules.total])).toEqual([[4, 5], [4, 5], [4, 5], [4, 5]])
  })
})

async function audits(action: string, targetId: string): Promise<Array<{ actor_id: string; details: Record<string, unknown> }>> {
  return (await w.t.admin`select actor_id, details from audit_events where org_id = ${A} and action = ${action} and target_id = ${targetId} order by occurred_at, id`) as Array<{ actor_id: string; details: Record<string, unknown> }>
}

// ---- the second person ----

describe('a drop needs a second person', () => {
  test('it waits until somebody else agrees: an owner or admin, or the person named', async () => {
    const s = await aShop()
    const p = at(s, await aPlan(s))
    let stock = await decided(p, await pair(p, await feature(p, 'Stock'), [s.f.basket]), 'dropped', { reason: 'we still need it? no' })
    expect(stock).toMatchObject({ state: 'open', waiting: true, new: [], decision: { state: 'dropped', agreedBy: null }, mayAgree: false })
    const answer = (who: Person, body: Record<string, unknown> = { agree: true }) => call(who, 'specs.parity.second', p, { items: [ref(stock)], ...body })
    expect(reasonOf(await answer(P.editor))).toEqual([403, 'second_person_needed'])
    expect(reasonOf(await answer(P.second))).toEqual([403, 'not_the_second_person'])
    expect(reasonOf(await answer(P.viewer))).toEqual([403, 'not_the_second_person'])
    expect(await planOf(p, P.admin)).toMatchObject({ mayAgree: true })
    expect((await items(p, { show: 'waiting' }, P.admin)).map((i) => i.mayAgree)).toEqual([true])

    // refusing needs a reason, and opens it again
    expect((await answer(P.admin, { agree: false })).status).toBe(400)
    const refused = good(await answer(P.admin, { agree: false, reason: 'we still need it' })).body.items[0] as ParityItem
    expect(refused).toMatchObject({ state: 'open', waiting: false, decision: null })
    expect(reasonOf(await call(P.admin, 'specs.parity.second', p, { items: [ref(refused)], agree: true }))).toEqual([409, 'parity_not_waiting'])

    // asked again with a name: that person agrees, although they only read the project
    stock = await decided(p, refused, 'dropped', { reason: 'Nobody uses it', secondId: P.viewer.userId })
    expect(stock.decision!.second).toMatchObject({ id: P.viewer.userId })
    // the person named is told, once, and nobody was before; without the feature's name or the reason
    const told = (await w.t.admin`select user_id::text as "userId", type, payload from notifications where type like 'specs.parity.%' and payload ->> 'planId' = ${p.planId!}`) as Array<{ userId: string; type: string; payload: unknown }>
    expect(told).toEqual([
      { userId: P.viewer.userId, type: 'specs.parity.asked', payload: { projectId: s.new, projectKey: expect.any(String), planId: p.planId, level: 'feature', actorName: expect.any(String) } },
    ])
    expect(await planOf(p, P.viewer)).toMatchObject({ mayDecide: false, mayAgree: true })
    expect(reasonOf(await answer(P.second))).toEqual([403, 'not_the_second_person'])
    // RPL-9: nobody answers in a project whose own system was switched off, also not the person named
    const turnOn = await switchOff(w.t.admin, A, s.new)
    expect(await planOf(p, P.viewer)).toMatchObject({ mayAgree: false })
    expect(reasonOf(await answer(P.viewer))).toEqual([403, 'project_read_only'])
    await turnOn()
    const agreed = good(await answer(P.viewer)).body.items[0] as ParityItem
    expect(agreed).toMatchObject({ state: 'dropped', waiting: false, decision: { agreedBy: { id: P.viewer.userId }, by: { id: P.editor.userId } } })
    expect(await planOf(p, P.viewer)).toMatchObject({ mayAgree: false })
    expect((await detail(p, stock.id)).history.map((e) => [e.kind, e.by?.id, e.reason])).toEqual([
      ['drop_agreed', P.viewer.userId, null],
      ['drop_asked', P.editor.userId, 'Nobody uses it'],
      ['drop_refused', P.admin.userId, 'we still need it'],
      ['drop_asked', P.editor.userId, 'we still need it? no'],
      ['paired', P.editor.userId, null],
    ])
    expect((await audits('specs.parity.answered', p.planId)).map((a) => [a.actor_id, a.details.agreed])).toEqual([[P.admin.userId, false], [P.viewer.userId, true]])
  })

  test('says who beside the person can agree, and of a drop that nobody can answer yet', () => asOnlyOwner(async () => {
    const old = await aProject('Old shop', {})
    const now = await aProject('New shop', { newOnly: 'admin' })
    for (const title of ['Stock', 'Orders by fax']) await aFeature(old, title)
    const p = { projectId: now, planId: (good(await call(P.owner, 'specs.parity.create', { projectId: now }, { name: 'Shop', old: { projectId: old } }), 201).body as ParityPlan).id }
    const others = async (who = P.owner) => (await planOf(p, who)).othersAgree
    const stuck = async (title: string, who = P.owner) => (await items(p, {}, who)).find((i) => i.old?.name === title)!.nobodyAgrees
    const join = (who: Who, role: 'admin' | 'editor' | 'viewer') => inOrg(async (tx) => {
      for (const id of [old, now]) await putMember(tx, sctx, person(P.owner), id, P[who].userId, role)
    })
    const ask = async (title: string, extra: Record<string, unknown> = {}) => decided(p, (await items(p, {}, P.owner)).find((i) => i.old?.name === title)!, 'dropped', { reason: 'Nobody uses it', ...extra }, P.owner)

    // an admin of the new project who cannot read the old one agrees to nothing
    expect(await others()).toBe('nobody')
    expect(await stuck('Stock')).toBeUndefined()
    expect(await ask('Stock')).toMatchObject({ waiting: true, mayAgree: false, nobodyAgrees: true })
    // whoever may not decide, or not read the old side, is not told about others
    expect(await others(P.newOnly)).toBeUndefined()
    expect(await stuck('Stock', P.newOnly)).toBeUndefined()

    // somebody who can only be named: what names nobody waits still
    await join('viewer', 'viewer')
    expect(await others()).toBe('named')
    expect(await stuck('Stock')).toBe(true)
    expect(await stuck('Stock', P.viewer)).toBe(true)
    expect((await ask('Orders by fax', { secondId: P.viewer.userId })).nobodyAgrees).toBeUndefined()
    // the person named cannot read the old project any more
    await inOrg((tx) => removeMember(tx, sctx, person(P.owner), old, P.viewer.userId))
    expect(await others()).toBe('nobody')
    expect(await stuck('Orders by fax')).toBe(true)

    // an admin of both comes: they can answer everything that waited
    await join('admin', 'admin')
    expect(await others()).toBe('admin')
    expect(await others(P.admin)).toBe('admin')
    const waiting = await items(p, { show: 'waiting' }, P.admin)
    expect(waiting.map((i) => [i.old!.name, i.mayAgree, i.nobodyAgrees]).sort()).toEqual([['Orders by fax', true, undefined], ['Stock', true, undefined]])
    expect(good(await call(P.admin, 'specs.parity.second', p, { items: waiting.map(ref), agree: true })).body.items.map((i: ParityItem) => i.state)).toEqual(['dropped', 'dropped'])
    // in a project that can only be read nobody answers anything, so nothing is said of it
    const turnOn = await switchOff(w.t.admin, A, now)
    expect(await others()).toBeUndefined()
    await turnOn()
  }))

  test('an owner who asks needs somebody else too, and nobody names themselves or a person who cannot read both', async () => {
    const s = await aShop()
    const p = at(s, await aPlan(s, P.owner))
    const stock = await feature(p, 'Stock')
    const ask = (secondId: string) => decide(p, [stock], 'dropped', { reason: 'Nobody uses it', secondId }, P.owner)
    for (const who of [P.owner, P.newOnly, P.outsider]) expect((await ask(who.userId)).status).toBe(400)
    const waiting = await decided(p, stock, 'dropped', { reason: 'Nobody uses it' }, P.owner)
    // an owner agrees to what others ask, and is not offered to agree to their own
    expect(waiting).toMatchObject({ waiting: true, mayAgree: false })
    expect(reasonOf(await call(P.owner, 'specs.parity.second', p, { items: [ref(waiting)], agree: true }))).toEqual([403, 'second_person_needed'])
    // the wording changes while it waits: it is open for another look, not for agreement
    await rewrite(s.f.stock, 'Stock', ['REQ-STK-001 The system shall count the stock.'])
    const now = await feature(p, 'Stock')
    expect(now).toMatchObject({ state: 'open', waiting: false, lookAgain: { why: ['old_wording'] } })
    expect(reasonOf(await call(P.admin, 'specs.parity.second', p, { items: [ref(now)], agree: true }))).toEqual([409, 'parity_not_waiting'])
  })

  test('a personal space has nobody else: the word of its person is enough', async () => {
    const solo = await w.signIn(`par-solo-${Date.now().toString(36)}@solo.test`)
    const space = good(await w.call(solo, 'POST', '/api/v1/me/personal-space', {})).body.org.id as string
    const as = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => inOrg(fn, space, solo)
    const project = await as(async (tx) => (await createProject(tx, sctx, person(solo), { name: 'Mine', key: 'MINE', visibility: 'private' })).id)
    const [old, next] = await as(async (tx) => {
      const make = async (name: string) => (await createProjectDoc(tx, sctx, person(solo), project, { kind: 'feature', name, title: name })).id
      return [await make('before'), await make('after')]
    })
    const plan = good(await call(solo, 'specs.parity.create', { orgId: space, projectId: project }, { name: 'Alone', old: { projectId: project, folderId: old }, new: { folderId: next } }), 201).body as ParityPlan
    const p = { orgId: space, projectId: project, planId: plan.id }
    const [item] = (good(await call(solo, 'specs.parity.items', p)).body as { items: ParityItem[] }).items
    const dropped = good(await call(solo, 'specs.parity.decide', p, { items: [ref(item!)], decision: 'dropped', reason: 'Not needed' })).body.items[0]
    expect(dropped).toMatchObject({ state: 'dropped', waiting: false, decision: { agreedBy: { id: solo.userId } } })
  })
})

// ---- history and look again ----

describe('look again', () => {
  /** Payment paired with the basket, and its first rule kept. */
  async function kept(): Promise<{ s: Shop; p: At; paid: ParityItem }> {
    const s = await aShop()
    const p = at(s, await aPlan(s))
    await decided(p, await pair(p, await feature(p, 'Payment'), [s.f.basket]), 'kept', { reason: 'Same as before' })
    const paid = await decided(p, await pair(p, await rule(p, 'REQ-PAY-001'), [await newRule(s, 'REQ-NPAY-001')]), 'kept')
    return { s, p, paid }
  }

  test('a changed wording of the old side opens the item, keeps the decision with its words, and holds again when taken back', async () => {
    const { s, p, paid } = await kept()
    w.clock.now += 1000
    await rewrite(s.f.payment, 'Payment', [PAY.replace('100', '500'), RECEIPT, CHEQUE])
    const now = await rule(p, 'REQ-PAY-001')
    expect(now.id).toBe(paid.id)
    expect(now).toMatchObject({ state: 'open', lookAgain: { why: ['old_wording'] }, old: { text: 'The system shall take cards up to 500 euros.' } })
    expect(now.decision).toMatchObject({ state: 'kept', by: { id: P.editor.userId }, oldText: 'The system shall take cards up to 100 euros.', newTexts: [{ ref: 'REQ-NPAY-001', text: 'The system shall take cards up to 100 euros.' }] })
    // its feature too: what it says changed
    expect(await feature(p, 'Payment')).toMatchObject({ state: 'open', lookAgain: { why: ['old_wording'] }, decision: { state: 'kept', reason: 'Same as before' } })
    expect((await planOf(p)).rules).toMatchObject({ total: 4, open: 4, lookAgain: 1 })
    expect((await items(p, { level: 'rule', show: 'look_again' })).map((i) => i.id)).toEqual([paid.id])

    // white space and capitals are no other wording; the same words again are the same decision
    await rewrite(s.f.payment, 'Payment', [PAY.replace('take cards', 'take  cards'), RECEIPT, CHEQUE])
    expect(await rule(p, 'REQ-PAY-001')).toMatchObject({ state: 'kept', lookAgain: null })
    expect((await detail(p, paid.id)).history.map((e) => [e.kind, e.by?.id ?? null, e.why])).toEqual([
      ['holds_again', null, []],
      ['look_again', null, ['old_wording']],
      ['decided', P.editor.userId, []],
      ['paired', P.editor.userId, []],
    ])
  })

  test('a changed wording of the new side does the same, and another decision settles it', async () => {
    const { s, p, paid } = await kept()
    await rewrite(s.f.basket, 'Basket', [NEW_PAY.replace('100', '500'), NEW_RECEIPT])
    const now = await rule(p, 'REQ-PAY-001')
    expect(now).toMatchObject({ state: 'open', lookAgain: { why: ['new_wording'] }, new: [{ text: 'The system shall take cards up to 500 euros.' }] })
    expect(now.decision!.newTexts).toEqual([{ ref: 'REQ-NPAY-001', text: 'The system shall take cards up to 100 euros.' }])
    const settled = await decided(p, now, 'changed', { reason: 'Now up to 500 euros' }, P.second)
    expect(settled).toMatchObject({ id: paid.id, state: 'changed', lookAgain: null, decision: { by: { id: P.second.userId } } })
    const history = (await detail(p, paid.id)).history
    expect(history.map((e) => [e.kind, e.state])).toEqual([['decided', 'changed'], ['look_again', null], ['decided', 'kept'], ['paired', null]])
    // each decision keeps the words it was made on
    expect(history.filter((e) => e.kind === 'decided').map((e) => e.newTexts[0]!.text)).toEqual(['The system shall take cards up to 500 euros.', 'The system shall take cards up to 100 euros.'])
  })

  test('a deleted feature of either side keeps its item with the last name, marked; a purged one too', async () => {
    const { s, p } = await kept()
    // on the new side
    await remove(s.f.basket)
    expect(await feature(p, 'Payment')).toMatchObject({ state: 'open', lookAgain: { why: ['new_gone'] }, new: [{ name: 'Basket', gone: { why: 'deleted' } }], decision: { state: 'kept' } })
    expect(await rule(p, 'REQ-PAY-001')).toMatchObject({ state: 'open', new: [{ name: 'Basket', text: 'The system shall take cards up to 100 euros.', gone: { why: 'deleted' } }] })
    expect(reasonOf(await decide(p, [await feature(p, 'Payment')], 'kept'))).toEqual([409, 'parity_no_pair'])
    // on the old side, also one nobody did anything with
    await remove(s.f.payment)
    await remove(s.f.stock)
    const gone = (await items(p, { show: 'gone' })).map((i) => [i.old!.name, i.old!.gone!.why])
    expect(gone.sort()).toEqual([['Payment', 'deleted'], ['Stock', 'deleted']])
    expect((await planOf(p)).features).toMatchObject({ total: 3, gone: 2 })
    await w.t.admin`delete from spec_documents where id in (${s.f.payment}, ${s.f.basket})`
    const purged = await feature(p, 'Payment')
    expect(purged).toMatchObject({ old: { featureId: null, gone: { why: 'deleted' } }, new: [{ featureId: null, name: 'Basket' }], decision: { state: 'kept', reason: 'Same as before' } })
    expect((await detail(p, purged.id)).history.length).toBeGreaterThanOrEqual(3)
    addsUp((await planOf(p)).features)
  })

  test('a rule whose line left, a feature moved out of the folder, and a pair taken apart', async () => {
    const { s, p, paid } = await kept()
    await rewrite(s.f.payment, 'Payment', [RECEIPT])
    const rules = await items(p, { parent: (await feature(p, 'Payment')).id })
    // the decided one stays, the one nobody touched goes with its line
    expect(rules.filter((r) => r.old).map((r) => [r.old!.ref, r.old!.gone?.why ?? null])).toEqual([['REQ-PAY-002', null], ['REQ-PAY-001', 'left']])
    expect(await detail(p, paid.id)).toMatchObject({ state: 'open', lookAgain: { why: ['old_gone'] } })

    const folder = at(s, await aPlan(s, P.editor, { old: { projectId: s.old, folderId: s.f.checkout } }))
    const checkout = await decided(folder, await pair(folder, await feature(folder, 'Checkout'), [s.f.basket, s.f.refunds]), 'kept')
    await move(s.f.payment, null)
    expect((await items(folder)).filter((i) => i.old).map((i) => i.old!.name)).toEqual(['Checkout'])
    await move(s.f.stock, s.f.checkout)
    expect((await feature(folder, 'Stock')).late).toBe(true)
    const apart = await pair(folder, checkout, [s.f.basket])
    expect(apart).toMatchObject({ state: 'open', lookAgain: { why: ['pairs'] }, decision: { state: 'kept' } })
  })

  test('the old project archived: everything stays as it was, and nobody can decide; restored, it goes on', async () => {
    const { s, p } = await kept()
    await inOrg((tx) => archiveProject(tx, sctx, person(P.owner), s.old))
    const plan = await planOf(p)
    expect(plan).toMatchObject({ mayDecide: false, old: { state: 'project_gone', projectName: 'Old shop', mayRead: false, project: { key: null } }, features: { total: 3, kept: 1 } })
    expect(reasonOf(await decide(p, [await feature(p, 'Stock')], 'dropped', { reason: 'Old' }))).toEqual([403, 'old_side_hidden'])
    await inOrg((tx) => restoreProject(tx, sctx, person(P.owner), s.old))
    expect(await planOf(p)).toMatchObject({ mayDecide: true, old: { state: 'live', mayRead: true }, features: { kept: 1, lookAgain: 0 } })
  })
})

// ---- rights ----

describe('rights over two projects', () => {
  test('without a role on the old project: names and states, and none of its words anywhere', async () => {
    const s = await aShop()
    await rewrite(s.f.basket, 'Basket', ['REQ-NPAY-001 The system shall take any card.', NEW_RECEIPT])
    const p = at(s, await aPlan(s))
    await pair(p, await feature(p, 'Payment'), [s.f.basket])
    const paid = await decided(p, await pair(p, await rule(p, 'REQ-PAY-001'), [await newRule(s, 'REQ-NPAY-002')]), 'kept')
    await rewrite(s.f.payment, 'Payment', [PAY.replace('100', '500'), RECEIPT, CHEQUE])

    const plan = await planOf(p, P.newOnly)
    expect(plan).toMatchObject({ mayDecide: false, mayAgree: false, old: { projectName: 'Old shop', mayRead: false, project: { key: null } }, rules: { total: 4 } })
    const seen = [
      await items(p, {}, P.newOnly),
      await items(p, { level: 'rule' }, P.newOnly),
      await detail(p, paid.id, P.newOnly),
      good(await call(P.newOnly, 'specs.parity.export', p)).text,
      (await tool(P.newOnly, { project: s.new, level: 'rule' })).out,
    ]
    for (const answer of seen) {
      const text = JSON.stringify(answer)
      for (const word of ['100 euros', '500 euros', 'cheques', 'keep a cart']) expect(text).not.toContain(word)
    }
    expect((seen[1] as ParityItem[]).filter((i) => i.old).map((i) => [i.old!.ref, i.old!.text, i.state])).toContainEqual(['REQ-PAY-001', null, 'open'])
    expect((seen[2] as ParityItemDetail).decision).toMatchObject({ state: 'kept', oldText: null, newTexts: [{ ref: 'REQ-NPAY-002', text: 'The system shall send a receipt by email.' }] })
    // the search does not say which rule holds a word either
    expect(await items(p, { level: 'rule', q: 'cheques' }, P.newOnly)).toEqual([])
    expect((await items(p, { level: 'rule', q: 'REQ-PAY-003' }, P.newOnly)).length).toBe(1)
    // and nothing can be changed
    const stock = await feature(p, 'Stock')
    for (const a of [
      await decide(p, [stock], 'dropped', { reason: 'Unknown to me' }, P.newOnly),
      await call(P.newOnly, 'specs.parity.pair', { ...p, itemId: stock.id }, { version: stock.version, with: [s.f.basket] }),
      await call(P.newOnly, 'specs.parity.prove', { ...p, itemId: stock.id }, { version: stock.version, testCaseId: null }),
      await call(P.newOnly, 'specs.parity.update', p, { version: 1, oldFolderId: s.f.payment }),
      await call(P.newOnly, 'specs.parity.second', p, { items: [ref(stock)], agree: true }),
    ])
      expect(reasonOf(a)).toEqual([403, 'old_side_hidden'])
    // renaming the plan is this project's own affair
    good(await call(P.newOnly, 'specs.parity.update', p, { version: 1, name: 'Another name' }))
  })

  test('roles, the other organisation, signed out, and a plan of another project', async () => {
    const s = await aShop()
    const p = at(s, await aPlan(s))
    const stock = await feature(p, 'Stock')
    const every: Array<[RouteName, Params, unknown?]> = [
      ['specs.parity.list', p],
      ['specs.parity.create', p, { name: 'Mine', old: { projectId: s.old } }],
      ['specs.parity.get', p],
      ['specs.parity.update', p, { version: 1, name: 'Mine' }],
      ['specs.parity.items', p],
      ['specs.parity.item', { ...p, itemId: stock.id }],
      ['specs.parity.pair', { ...p, itemId: stock.id }, { version: stock.version, with: [] }],
      ['specs.parity.prove', { ...p, itemId: stock.id }, { version: stock.version, testCaseId: null }],
      ['specs.parity.decide', p, { items: [ref(stock)], decision: 'open' }],
      ['specs.parity.second', p, { items: [ref(stock)], agree: true }],
      ['specs.parity.proposals', p, { items: [ref(stock)], answer: 'accept' }],
      ['specs.parity.undo', p, { batchId: crypto.randomUUID() }],
      ['specs.parity.export', p],
      ['specs.parity.delete', p],
    ]
    expect(every.map(([name]) => name).sort()).toEqual((Object.keys(SPECS_PARITY_ROUTES) as RouteName[]).sort())
    const reading = new Set<RouteName>(['specs.parity.list', 'specs.parity.get', 'specs.parity.items', 'specs.parity.item', 'specs.parity.export'])
    for (const [name, params, body] of every) {
      expect([name, (await call(null, name, params, body)).status]).toEqual([name, 401])
      expect([name, (await call(P.outsider, name, params, body)).status]).toEqual([name, 404])
      expect([name, (await call(P.outsider, name, { ...params, orgId: c.orgB.id }, body)).status]).toEqual([name, 404])
      expect([name, (await call(c.members.A.viewer, name, params, body)).status]).toEqual([name, 404]) // no role on this private project
      expect([name, (await call(P.viewer, name, params, body)).status]).toEqual([name, reading.has(name) ? 200 : name === 'specs.parity.second' ? 409 : 403])
    }
    expect((await call(P.editor, 'specs.parity.delete', p)).status).toBe(403)
    // the same plan below another project is not there
    expect((await call(P.editor, 'specs.parity.get', { ...p, projectId: s.old })).status).toBe(404)
    // an old project the person cannot open is not named as one
    expect((await call(P.newOnly, 'specs.parity.create', { projectId: s.new }, { name: 'Peek', old: { projectId: s.old } })).status).toBe(404)
    expect((await call(P.editor, 'specs.parity.create', { projectId: s.new }, { name: 'Peek', old: { projectId: crypto.randomUUID() } })).status).toBe(404)
    good(await call(P.admin, 'specs.parity.delete', p), 204)
    expect((await call(P.admin, 'specs.parity.get', p)).status).toBe(404)
    expect((await call(P.admin, 'specs.parity.delete', p)).status).toBe(404)
    expect((await audits('specs.parity_plan.deleted', p.planId)).length).toBe(1)
  })

  test('a person who loses the old project loses its words with the next request', async () => {
    const s = await aShop()
    const p = at(s, await aPlan(s))
    expect((await rule(p, 'REQ-PAY-001')).old!.text).not.toBeNull()
    await inOrg((tx) => removeMember(tx, sctx, person(P.owner), s.old, P.editor.userId))
    expect((await rule(p, 'REQ-PAY-001')).old!.text).toBeNull()
    expect(await planOf(p)).toMatchObject({ mayDecide: false })
  })
})

// ---- proof ----

describe('proof', () => {
  const tests = (projectId: string, path: string, body: unknown) => w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/${path}`, body)
  async function aCase(projectId: string, title = 'A card of 100 euros is taken'): Promise<{ id: string; key: string }> {
    return good(await tests(projectId, 'test-cases', { title, steps: [{ action: 'Pay', expected: 'It is paid' }], status: 'active' }), 201).body.testCase
  }
  async function aResult(projectId: string, caseId: string, name: string, result: 'pass' | 'fail', system?: 'new' | 'old' | 'other'): Promise<{ id: string; version: number; runId: string }> {
    const run = good(await tests(projectId, 'test-runs', { name, caseIds: [caseId], ...(system ? { system } : {}), ...(system === 'other' ? { systemName: 'Shop of the south' } : {}) }), 201).body.run.id as string
    const [e] = good(await w.call(P.editor, 'GET', `/api/v1/orgs/${A}/test-runs/${run}/executions`)).body.items
    return good(await w.call(P.editor, 'PATCH', `/api/v1/orgs/${A}/test-executions/${e.id}`, { version: e.version, result, ...(result === 'fail' ? { comment: 'It failed' } : {}) })).body.execution
  }

  test('kept counts as proved once the same test passed on both systems', async () => {
    const s = await aShop()
    const p = at(s, await aPlan(s))
    await pair(p, await feature(p, 'Payment'), [s.f.basket])
    let paid = await decided(p, await pair(p, await rule(p, 'REQ-PAY-001'), [await newRule(s, 'REQ-NPAY-001')]), 'kept')
    const testCase = await aCase(s.new)
    const old = await aResult(s.new, testCase.id, 'On the old system', 'pass')
    const now = await aResult(s.new, testCase.id, 'On the new system', 'pass')
    const failed = await aResult(s.new, testCase.id, 'On the new system, first try', 'fail')
    const prove = (body: Record<string, unknown>, who = P.editor) => call(who, 'specs.parity.prove', { ...p, itemId: paid.id }, { version: paid.version, ...body })
    expect((await prove({ testCaseId: null, oldExecutionId: old.id })).status).toBe(400)
    expect((await prove({ testCaseId: crypto.randomUUID() })).status).toBe(400)
    expect((await prove({ testCaseId: (await aCase(s.old)).id })).status).toBe(400) // of the other project
    expect((await prove({ testCaseId: (await aCase(s.new, 'Another')).id, oldExecutionId: old.id })).status).toBe(400)
    expect(reasonOf(await prove({ testCaseId: testCase.id, oldExecutionId: old.id, newExecutionId: failed.id }))).toEqual([409, 'parity_not_passed'])
    expect(reasonOf(await prove({ testCaseId: testCase.id, oldExecutionId: old.id, newExecutionId: old.id }))).toEqual([409, 'parity_same_run'])

    paid = good(await prove({ testCaseId: testCase.id, oldExecutionId: old.id })).body.items[0]
    expect(paid).toMatchObject({ state: 'kept', proved: false, proof: { testCase: { key: testCase.key }, old: { runName: 'On the old system' }, new: null } })
    const both = good(await prove({ testCaseId: testCase.id, oldExecutionId: old.id, newExecutionId: now.id })).body
    paid = both.items[0]
    expect(paid.proved).toBe(true)
    expect(both.plan.rules).toMatchObject({ kept: 1, proved: 1 })
    expect((await items(p, { level: 'rule', show: 'proved' })).map((i) => i.id)).toEqual([paid.id])
    expect((await items(p, { level: 'rule', show: 'not_proved' })).map((i) => i.id)).not.toContain(paid.id)
    expect((await detail(p, paid.id)).history[0]!.kind).toBe('proof')

    // a result that changes, and a decision that no longer holds, take the proof away
    good(await w.call(P.editor, 'PATCH', `/api/v1/orgs/${A}/test-executions/${now.id}`, { version: now.version, result: 'fail', comment: 'It was the wrong system' }))
    expect((await planOf(p)).rules).toMatchObject({ kept: 1, proved: 0 })
    expect((await detail(p, paid.id)).proof).toMatchObject({ testCase: { id: testCase.id }, old: { executionId: old.id }, new: null })
  })

  test('RUL-8: a run that says which system it tested proves that side only, and no longer once it says another one', async () => {
    const s = await aShop()
    const p = at(s, await aPlan(s))
    await pair(p, await feature(p, 'Payment'), [s.f.basket])
    let paid = await decided(p, await pair(p, await rule(p, 'REQ-PAY-001'), [await newRule(s, 'REQ-NPAY-001')]), 'kept')
    const testCase = await aCase(s.new)
    const ran = { new: await aResult(s.new, testCase.id, 'New', 'pass', 'new'), old: await aResult(s.new, testCase.id, 'Old', 'pass', 'old'), other: await aResult(s.new, testCase.id, 'South', 'pass', 'other') }
    const prove = (oldExecutionId: string | null, newExecutionId: string | null) => call(P.editor, 'specs.parity.prove', { ...p, itemId: paid.id }, { version: paid.version, testCaseId: testCase.id, oldExecutionId, newExecutionId })
    expect(reasonOf(await prove(ran.new.id, null))).toEqual([409, 'parity_wrong_system'])
    expect(reasonOf(await prove(null, ran.old.id))).toEqual([409, 'parity_wrong_system'])
    expect(reasonOf(await prove(ran.old.id, ran.other.id))).toEqual([409, 'parity_wrong_system'])
    // the system that the plan compares with may be called by a name
    paid = good(await prove(ran.other.id, ran.new.id)).body.items[0]
    expect(paid.proved).toBe(true)
    paid = good(await prove(ran.old.id, ran.new.id)).body.items[0]
    expect(paid.proved).toBe(true)

    const run = good(await w.call(P.editor, 'GET', `/api/v1/orgs/${A}/test-runs/${ran.old.runId}`)).body.run
    good(await w.call(P.editor, 'PATCH', `/api/v1/orgs/${A}/test-runs/${run.id}`, { version: run.version, system: 'new' }))
    expect((await planOf(p)).rules).toMatchObject({ kept: 1, proved: 0 })
    expect((await detail(p, paid.id)).proof).toMatchObject({ old: null, new: { executionId: ran.new.id } })
  })

  test('a kept feature is proved when all its rules are', async () => {
    const s = await aShop()
    await rewrite(s.f.payment, 'Payment', [PAY, RECEIPT])
    const p = at(s, await aPlan(s))
    await decided(p, await pair(p, await feature(p, 'Payment'), [s.f.basket]), 'kept')
    const testCase = await aCase(s.new)
    const old = await aResult(s.new, testCase.id, 'Old', 'pass')
    const now = await aResult(s.new, testCase.id, 'New', 'pass')
    for (const [from, to] of [['REQ-PAY-001', 'REQ-NPAY-001'], ['REQ-PAY-002', 'REQ-NPAY-002']] as const) {
      expect((await planOf(p)).features.proved).toBe(0)
      const r = await decided(p, await pair(p, await rule(p, from), [await newRule(s, to)]), 'kept')
      good(await call(P.editor, 'specs.parity.prove', { ...p, itemId: r.id }, { version: r.version, testCaseId: testCase.id, oldExecutionId: old.id, newExecutionId: now.id }))
    }
    expect((await planOf(p)).features).toMatchObject({ kept: 1, proved: 1 })
    expect((await feature(p, 'Payment')).proved).toBe(true)
  })

  test('an old shop with 60 features: for each one what became of it, by whom, and which test proves it (#861)', async () => {
    const team = { admin: 'admin', editor: 'editor', second: 'editor' } as const
    const s = { old: await aProject('Old shop of 60', team), new: await aProject('New shop of 45', team) } as Shop
    const no = (n: number) => String(n).padStart(3, '0')
    const names60 = Array.from({ length: 60 }, (_, n) => `Step ${no(n + 1)}`)
    for (const [n, title] of names60.entries()) await aFeature(s.old, title, [`REQ-OS-${no(n + 1)} The system shall take ${n + 1} pieces.`])
    // 35 as they were, 10 with another number, and 15 are not there
    const now = new Map<string, string>()
    for (const [n, title] of names60.slice(0, 45).entries()) now.set(title, await aFeature(s.new, title, [`REQ-NS-${no(n + 1)} The system shall take ${n < 35 ? n + 1 : n + 100} pieces.`]))
    const p = at(s, await aPlan(s))
    expect((await planOf(p)).features).toMatchObject({ total: 60, open: 60 })
    const testCase = await aCase(s.new)
    const [before, after] = [await aResult(s.new, testCase.id, 'On the old system', 'pass'), await aResult(s.new, testCase.id, 'On the new system', 'pass')]

    const byName = new Map((await items(p)).filter((i) => i.old).map((i) => [i.old!.name, i]))
    const rules = new Map((await items(p, { level: 'rule' })).filter((i) => i.old).map((i) => [i.old!.ref!, i]))
    const paired = new Map<string, ParityItem>()
    for (const [title, id] of now) paired.set(title, await pair(p, byName.get(title)!, [id]))
    for (let n = 0; n < 35; n++) {
      if (n % 20 === 0) w.clock.now += 61_000
      const r = await decided(p, await pair(p, rules.get(`REQ-OS-${no(n + 1)}`)!, [await newRule(s, `REQ-NS-${no(n + 1)}`)]), 'kept')
      good(await call(P.editor, 'specs.parity.prove', { ...p, itemId: r.id }, { version: r.version, testCaseId: testCase.id, oldExecutionId: before.id, newExecutionId: after.id }))
    }
    w.clock.now += 61_000
    const fresh = async (from: number, to: number) => {
      const all = new Map((await items(p)).filter((i) => i.old).map((i) => [i.old!.name, i]))
      return names60.slice(from, to).map((title) => all.get(title)!)
    }
    good(await decide(p, await fresh(0, 35), 'kept'))
    good(await decide(p, await fresh(35, 45), 'changed', { reason: 'Another number' }, P.second))
    good(await decide(p, await fresh(45, 60), 'dropped', { reason: 'Nobody uses it' }))
    expect((await planOf(p)).features).toMatchObject({ kept: 35, changed: 10, dropped: 0, open: 15, waiting: 15 })
    good(await call(P.admin, 'specs.parity.second', p, { items: (await fresh(45, 60)).map(ref), agree: true }))

    const plan = await planOf(p)
    expect(plan.features).toMatchObject({ total: 60, kept: 35, changed: 10, dropped: 15, open: 0, proved: 35 })
    const said = await fresh(0, 60)
    expect(said.map((i) => i.state)).toEqual([...Array(35).fill('kept'), ...Array(10).fill('changed'), ...Array(15).fill('dropped')])
    for (const [n, i] of said.entries()) {
      expect([i.old!.name, i.decision?.by?.id]).toEqual([names60[n]!, n >= 35 && n < 45 ? P.second.userId : P.editor.userId])
      expect(i.decision?.agreedBy?.id ?? null).toBe(n < 45 ? null : P.admin.userId)
    }
    const proofs = await items(p, { level: 'rule', show: 'proved' })
    expect(proofs.map((i) => [i.old!.ref, i.proof.testCase?.key, i.proof.old?.runName, i.proof.new?.runName])).toEqual(names60.slice(0, 35).map((_, n) => [`REQ-OS-${no(n + 1)}`, testCase.key, 'On the old system', 'On the new system']))
  }, 60_000)
})

// ---- the export, the tool, the switch, the limits ----

describe('export', () => {
  test('one row for each item, its rules below it, umlauts as they are, and no cell that starts a formula', async () => {
    const s = await aShop()
    await rewrite(s.f.stock, 'Kärntner Kassa', ['=HYPERLINK("https://evil.test")', '-1 is too few, "really"', '＠SUM(A1) Größe 日本語 😀'])
    await inOrg((tx) => tx.named('tests.title')`update spec_documents set title = '=Kärntner Kassa' where org_id = ${A} and id = ${s.f.stock}`)
    const p = at(s, await aPlan(s))
    const kassa = await decided(p, await pair(p, await feature(p, '=Kärntner Kassa'), [s.f.refunds]), 'changed', { reason: '+49 is new,\n=1+1' })
    const res = good(await call(P.viewer, 'specs.parity.export', p))
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(res.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''parity-Old-shop-to-new-shop.csv")
    const raw = await w.fetch(`${BASE}/api/v1/orgs/${A}/spec-projects/${s.new}/parity/${p.planId}/export.csv`, { headers: { cookie: P.viewer.cookie } })
    const bytes = new Uint8Array(await raw.arrayBuffer())
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const rows = cells(new TextDecoder().decode(bytes).replace(/^\uFEFF/, ''))
    const german = await w.fetch(`${BASE}/api/v1/orgs/${A}/spec-projects/${s.new}/parity/${p.planId}/export.csv?separator=semicolon`, { headers: { cookie: P.viewer.cookie } })
    expect(sameTable(new TextDecoder('utf-8', { ignoreBOM: true }).decode(await german.arrayBuffer()), new TextDecoder().decode(bytes))).toEqual(rows)
    expect(rows[0]!.slice(0, 4)).toEqual(['Kind', 'Old feature', 'Old rule', 'Old rule in words'])
    const total = (await planOf(p)).features
    const rules = (await planOf(p)).rules
    expect(rows).toHaveLength(1 + total.total + total.added + rules.total + rules.added)
    for (const row of rows) {
      expect(row).toHaveLength(rows[0]!.length)
      for (const cell of row) expect(cell).not.toMatch(/^[=+\-@\t\r\n＝＋－＠]/)
    }
    const at_ = rows.findIndex((r) => r[1]!.includes('Kärntner Kassa'))
    expect(rows[at_]!.slice(0, 8)).toEqual(['Feature', "'=Kärntner Kassa", '', '', 'Refunds', '', '', 'Changed'])
    expect(rows[at_]).toContain("'+49 is new,\n=1+1")
    expect(rows[at_ + 1]![3]).toBe("'=HYPERLINK(\"https://evil.test\")")
    expect(rows[at_ + 2]![3]).toBe("'-1 is too few, \"really\"")
    expect(rows[at_ + 3]![3]).toBe("'＠SUM(A1) Größe 日本語 😀")
    expect((await audits('specs.parity.exported', p.planId)).at(-1)).toMatchObject({ actor_id: P.viewer.userId, details: { rows: rows.length - 1, old_words: true } })
    expect(kassa.state).toBe('changed')
    // ten a minute
    const more = await Promise.all(Array.from({ length: 9 }, () => call(P.viewer, 'specs.parity.export', p)))
    expect(more.map((a) => a.status)).toContain(429)
  })
})

/** The cells of a CSV text (RFC 4180). */
function cells(csv: string): string[][] {
  const rows: string[][] = [['']]
  let quoted = false
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i]!
    const row = rows.at(-1)!
    if (quoted) {
      if (ch !== '"') row[row.length - 1] += ch
      else if (csv[i + 1] === '"') row[row.length - 1] += csv[i++]
      else quoted = false
    } else if (ch === '"') quoted = true
    else if (ch === ',') row.push('')
    else if (ch === '\r' && csv[i + 1] === '\n') {
      i++
      rows.push([''])
    } else row[row.length - 1] += ch
  }
  return rows.slice(0, -1)
}

interface ToolResult {
  isError?: boolean
  structuredContent?: any
  content: Array<{ text?: string }>
}
async function tool(who: Person, args: Record<string, unknown>, app: WorldApp = w): Promise<{ out: any; text: string; error: boolean }> {
  const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
  const client = new Client({ name: 'Parity test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
  try {
    const r = (await client.callTool({ name: 'list_parity', arguments: args })) as ToolResult
    if (!r.isError) SPECS_MCP_TOOLS.list_parity.output.parse(r.structuredContent)
    return { out: r.structuredContent, text: r.content.map((x) => x.text ?? '').join('\n'), error: r.isError === true }
  } finally {
    await client.close()
  }
}

describe('list_parity', () => {
  test('gives an agent the numbers, the features and the rules with what was decided', async () => {
    const s = await aShop()
    expect((await tool(P.viewer, { project: s.new })).text).toContain('no parity plan yet')
    const p = at(s, await aPlan(s))
    await decided(p, await pair(p, await feature(p, 'Payment'), [s.f.basket]), 'changed', { reason: 'It moved' })
    const one = await tool(P.viewer, { project: s.new })
    expect(one.out).toMatchObject({ plan: p.planId, plans: [{ name: 'Old shop to new shop', features: { total: 3, changed: 1 } }], total: 4 })
    expect(one.text).toContain('- Payment → Basket: **changed**. Reason: It moved')
    expect(one.text).toContain('- Stock → nothing yet: **open**')
    const payment = one.out.items.find((i: { old: { name: string } | null }) => i.old?.name === 'Payment')
    const rules = await tool(P.viewer, { project: s.new, plan: 'old SHOP to new shop', feature: payment.id, query: 'cards' })
    expect(rules.out.items.map((i: { old: { ref: string } | null; new: Array<{ ref: string }> }) => i.old?.ref ?? i.new[0]!.ref)).toEqual(['REQ-PAY-001', 'REQ-NPAY-001'])
    expect(rules.text).toContain('take cards up to 100 euros')
    await aPlan(s, P.editor, { name: 'Another' })
    expect((await tool(P.viewer, { project: s.new })).text).toContain('Name one of the plans')
    expect((await tool(P.viewer, { project: s.new, plan: 'nothing' })).error).toBe(true)
    expect((await tool(P.outsider, { project: s.new })).error).toBe(true)
    // it goes on reading while the switch is off
    expect((await tool(P.viewer, { project: s.new, plan: 'Another' }, off)).out.total).toBe(5)
  })
})

describe('the switch and the limits', () => {
  test('while the switch is off, plans are read and exported, and nothing changes', async () => {
    const s = await aShop()
    const p = at(s, await aPlan(s))
    const stock = await feature(p, 'Stock')
    expect((await call(P.editor, 'specs.parity.list', p, undefined, off)).body).toMatchObject({ enabled: false, mayCreate: false, items: [{ mayDecide: false, mayAgree: false, mayDelete: false }] })
    for (const name of ['specs.parity.get', 'specs.parity.items', 'specs.parity.export'] as const) expect((await call(P.editor, name, p, undefined, off)).status).toBe(200)
    expect((await call(P.editor, 'specs.parity.item', { ...p, itemId: stock.id }, undefined, off)).status).toBe(200)
    for (const [name, params, body] of [
      ['specs.parity.create', p, { name: 'Another', old: { projectId: s.old } }],
      ['specs.parity.update', p, { version: 1, name: 'Another' }],
      ['specs.parity.delete', p, undefined],
      ['specs.parity.pair', { ...p, itemId: stock.id }, { version: 1, with: [] }],
      ['specs.parity.prove', { ...p, itemId: stock.id }, { version: 1, testCaseId: null }],
      ['specs.parity.decide', p, { items: [ref(stock)], decision: 'open' }],
      ['specs.parity.second', p, { items: [ref(stock)], agree: true }],
    ] as const)
      expect([name, ...reasonOf(await call(P.owner, name, params, body, off))]).toEqual([name, 403, 'feature_disabled'])
  })

  test(`a project has ${PARITY_LIMITS.plansPerProject} plans at most, also when two are started at once`, async () => {
    const s = await aShop()
    const first = await aPlan(s)
    await w.t.admin`
      insert into parity_plans (id, org_id, project_id, name, old_project_id, old_project_name, created_by, created_at, updated_at)
      select gen_random_uuid(), org_id, project_id, 'Plan ' || n, old_project_id, old_project_name, created_by, created_at, updated_at
      from parity_plans, generate_series(1, ${PARITY_LIMITS.plansPerProject - 2}) n where id = ${first.id}`
    const start = () => call(P.editor, 'specs.parity.create', { projectId: s.new }, { name: 'The last', old: { projectId: s.old } })
    const two = await Promise.all([start(), start()])
    expect(two.map((a) => a.status).sort()).toEqual([201, 422])
    expect(two.find((a) => a.status === 422)!.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'parity_plans_per_project' } })
    expect((await call(P.editor, 'specs.parity.list', { projectId: s.new })).body.items).toHaveLength(PARITY_LIMITS.plansPerProject)
  })

  test('bad names are refused, the longest and other scripts are taken', async () => {
    const s = await aShop()
    const start = (name: unknown) => call(P.editor, 'specs.parity.create', { projectId: s.new }, { name, old: { projectId: s.old } })
    for (const name of ['', '   ', 'x'.repeat(PARITY_LIMITS.nameChars + 1), 'two\nlines', 'turned \u202e round', 7, undefined]) expect([name, (await start(name)).status]).toEqual([name, 400])
    for (const name of ['x'.repeat(PARITY_LIMITS.nameChars), '  Größenvergleich 日本語 😀  ']) expect((good(await start(name), 201).body as ParityPlan).name).toBe(name.trim())
    expect((await call(P.editor, 'specs.parity.create', { projectId: s.new }, { name: 'x', old: { projectId: s.old, folderId: s.f.basket } })).status).toBe(400)
  })

  test('200 features with 4,000 rules load by page, each within a second', async () => {
    const big = await aProject('Big old system', { editor: 'editor' })
    const now = await aProject('Big new system', { editor: 'editor' })
    await inOrg(async (tx) => {
      for (const [projectId, of] of [[big, 'OLD'], [now, 'NEW']] as const) {
        for (let f = 0; f < 200; f++) {
          const doc = await createProjectDoc(tx, sctx, person(P.owner), projectId, { kind: 'feature', name: `${of.toLowerCase()}-${f}`, title: `Feature ${String(f).padStart(3, '0')}`, titleOnly: true })
          await writeMarkdown(tx, doc.id, textOf(`Feature ${f}`, Array.from({ length: 20 }, (_, r) => `REQ-${of}F${f}-${String(r).padStart(3, '0')} The system shall do the thing number ${r} of feature ${f}.`)))
        }
      }
    })
    const started = performance.now()
    const plan = await aPlan({ old: big, new: now } as Shop)
    const p = { projectId: now, planId: plan.id }
    const start = performance.now() - started
    expect(plan.features).toMatchObject({ total: 200, added: 200 })
    expect(plan.rules).toMatchObject({ total: 4000, added: 4000 })
    const slowest: Record<string, number> = {}
    const timed = async (what: string, query: Record<string, string>) => {
      let cursor: string | null = null
      const seen: string[] = []
      do {
        const before = performance.now()
        const page = good(await call(P.editor, 'specs.parity.items', { ...p, query: { ...query, limit: '100', ...(cursor ? { cursor } : {}) } })).body as { items: ParityItem[]; nextCursor: string | null; total: number }
        slowest[what] = Math.max(slowest[what] ?? 0, Math.round(performance.now() - before))
        seen.push(...page.items.map((i) => i.id))
        cursor = page.nextCursor
        // reads are counted for each minute
        w.clock.now += 1000
        if (!cursor) expect(page.total).toBe(seen.length)
      } while (cursor)
      expect(new Set(seen).size).toBe(seen.length)
      return seen.length
    }
    expect(await timed('features', {})).toBe(400)
    expect(await timed('rules', { level: 'rule', show: 'open' })).toBe(4000)
    expect(await timed('search', { level: 'rule', q: 'number 7 of feature 1' })).toBeGreaterThan(100)
    const before = performance.now()
    await planOf(p)
    slowest.plan = Math.round(performance.now() - before)
    // an edit of one document compares everything again, once
    const [doc] = (await w.t.admin`select id from spec_documents where project_id = ${big} and kind = 'feature' limit 1`) as Array<{ id: string }>
    await rewrite(doc!.id, 'Feature', ['REQ-OLDF0-000 The system shall do something else.'])
    const edited = performance.now()
    await planOf(p)
    slowest.afterEdit = Math.round(performance.now() - edited)
    console.log(`parity of 200 features and 4,000 rules: start ${Math.round(start)} ms, slowest ${JSON.stringify(slowest)}`)
    for (const ms of Object.values(slowest)) expect(ms).toBeLessThan(1000)
  }, 180_000)
})
