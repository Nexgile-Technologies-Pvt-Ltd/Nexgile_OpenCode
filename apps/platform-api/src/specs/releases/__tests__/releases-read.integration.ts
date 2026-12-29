/**
 * SCP-4.2 on PostgreSQL through platform-api's routes: reading a frozen release (its documents with their files, a text,
 * the states), comparing it with another one and with the project now (a made-up project whose requirements changed in a
 * known way; 300 documents under 5 seconds), the zip whose sums `sha256sum` checks, the files of deleted and purged
 * documents, rights per role and token, limits, the kill switch, and what reaches the audit log. Freezing itself is
 * releases.integration.ts. Run by `bun run test:platform releases-read` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { OrgTx } from '@nexgile/db'
import { attachmentUrl, RELEASE_LIMITS, ReleaseCompare, ReleaseContents, ReleaseDocumentText, ReleaseStates, VersionCompare, type Release } from '@nexgile/platform-client'
import { strFromU8, unzipSync } from 'fflate'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { setSpecFeatures } from '../../features.ts'
import { purgeSpecs } from '../../jobs.ts'
import { createProjectDoc, deleteProjectDoc } from '../../project-docs.ts'
import { archiveEnv } from '../../repo-sync/routes.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, deleteSpec, putMember, type SpecsContext } from '../../store.ts'
import { createWorkItem } from '../../work-items/service.ts'
import { exportRelease } from '../export.ts'

setDefaultTimeout(120_000)

const DAY = 86_400_000
let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
/** Roles on the project (organisation editors); orgAdmin: of the organisation only; stranger: a member without a role; reader: one with a document shared; outsider: B's owner. */
const P = {} as Record<'projectOwner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'orgAdmin' | 'stranger' | 'reader' | 'outsider', Person>
let keys = 0

const actorOf = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const sha = (text: string | Uint8Array) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)
const releasePath = (id: string, rest = '') => `/api/v1/orgs/${A}/spec-releases/${id}${rest}`
const errorOf = (res: { status: number; body: any }) => [res.status, res.body.error?.code]

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'relr')
  A = c.orgA.id
  P.orgAdmin = c.members.A.admin
  P.outsider = c.members.B.owner
  const run = Date.now().toString(36)
  for (const name of ['projectOwner', 'admin', 'editor', 'commenter', 'viewer', 'stranger', 'reader'] as const) {
    P[name] = await w.signIn(`relr-${name.toLowerCase()}-${run}@a.test`)
    await addMember(w, A, P[name], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => Date.now() }
})
// each test's rate limits start again
beforeEach(() => {
  w.clock.now += 121_000
})
afterAll(async () => w?.close())

const inA = <T>(fn: (tx: OrgTx) => Promise<T>) => w.t.db.withOrg(A, fn, { userId: P.projectOwner.userId })

async function project(): Promise<{ id: string; key: string }> {
  const key = `Q${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + Math.floor(keys / 26))}`
  keys++
  return inA(async (tx) => {
    const owner = actorOf(P.projectOwner)
    const p = await createProject(tx, sctx, owner, { name: `Shop ${key}`, key, description: 'SCP-4', visibility: 'private' }, { builtinSkills: false })
    for (const role of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, p.id, P[role].userId, role)
    return { id: p.id, key }
  })
}
async function spec(projectId: string, name: string, type: 'feature' | 'bugfix' = 'feature'): Promise<{ id: string; slug: string; documents: Record<string, string> }> {
  const made = await inA((tx) => createSpec(tx, sctx, actorOf(P.projectOwner), projectId, { name, type, description: name }))
  return { id: made.spec.id, slug: made.spec.slug, documents: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
}
const document = (projectId: string, kind: 'feature' | 'steering' | 'product' | 'system_design', name: string, title: string) =>
  inA(async (tx) => (await createProjectDoc(tx, sctx, actorOf(P.projectOwner), projectId, { kind, name, title, ...(kind === 'system_design' ? { scope: 'service' } : {}) } as never)).id)
const setText = (documentId: string, markdown: string) =>
  w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${sha(markdown)}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where id = ${documentId}`

let names = 0
async function freeze(projectId: string, body: Record<string, unknown> = {}): Promise<Release> {
  const res = await call(P.admin, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/releases`, { name: `Baseline ${++names}`, kind: 'baseline', freeze: true, ...body })
  if (res.status !== 201) throw new Error(`freeze answered ${res.status} ${res.text}`)
  return res.body.release
}
const contents = async (id: string, who: Person = P.viewer) => {
  const res = await call(who, 'GET', releasePath(id, '/contents'))
  expect([res.status, res.status === 200 ? '' : res.text]).toEqual([200, ''])
  return ReleaseContents.parse(res.body)
}
const compare = async (id: string, to = 'current', who: Person = P.viewer) => {
  const res = await call(who, 'GET', releasePath(id, `/compare?to=${to}`))
  expect([res.status, res.status === 200 ? '' : res.text]).toEqual([200, ''])
  return ReleaseCompare.parse(res.body)
}
const requirement = (id: string, title: string, ...criteria: string[]) =>
  [`## Requirement ${id}: ${title}`, '', `**User Story:** As a buyer, I want ${title.toLowerCase()}, so that I can shop.`, '', '### Acceptance Criteria', '', ...criteria.map((text, i) => `${i + 1}. ${text}`), ''].join('\n')
const requirementsDoc = (title: string, ...parts: string[]) => `# Requirements: ${title}\n\n${parts.join('\n')}`

/** The ready image `name` of a document, with its stored object. */
async function image(projectId: string, documentId: string, name: string, bytes: Uint8Array): Promise<{ id: string; objectId: string }> {
  const [id, objectId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`
    insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, sha256, state, created_by, ready_at)
    values (${objectId}, ${A}, 'spec_attachment', 'objects', ${`orgs/${A}/spec/${objectId}`}, ${`spec_attachment:${id}`}, ${name}, 'image/png', ${bytes.byteLength}, decode(${sha(bytes)}, 'hex'), 'ready', ${P.editor.userId}, now())`
  await w.t.admin`insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, object_id, status, created_by, ready_at)
    values (${id}, ${A}, ${projectId}, 'document', ${documentId}, ${documentId}, ${name}, 'image/png', ${bytes.byteLength}, ${sha(bytes)}, ${objectId}, 'ready', ${P.editor.userId}, now())`
  return { id, objectId }
}

describe('reading a frozen release', () => {
  test('its documents with their files, phases, approvals, links and states stay what they were after everything was renamed, changed, moved and deleted', async () => {
    const p = await project()
    const parent = await document(p.id, 'feature', 'payments', 'Payments')
    const child = await document(p.id, 'feature', 'refunds', 'Refunds')
    await w.t.admin`update spec_documents set parent_id = ${parent} where id = ${child}`
    const rules = await document(p.id, 'steering', 'tech', 'Tech')
    const design = await document(p.id, 'system_design', 'billing', 'Billing')
    const s = await spec(p.id, 'Checkout')
    await inA((tx) => setSpecFeatures(tx, sctx, actorOf(P.projectOwner), s.id, [child]))
    const text = requirementsDoc('Checkout', requirement('1', 'Pay by card', 'THE SYSTEM SHALL take a card'))
    await setText(s.documents.requirements!, text)
    const [{ revision }] = (await w.t.admin`select revision::int as revision from spec_documents where id = ${s.documents.requirements!}`) as [{ revision: number }]
    expect((await call(P.admin, 'POST', `/api/v1/orgs/${A}/specs/${s.id}/phases/requirements/approve`, { revision })).status).toBe(200)
    await inA((tx) => createWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, actorOf(P.projectOwner), p.id, { title: 'Build the checkout', specId: s.id }))
    const release = await freeze(p.id, { name: 'June', note: 'What we agreed on.' })
    const before = await contents(release.id)

    expect(before.documents.map((d) => [d.path, d.title, d.spec?.title ?? null, d.approved])).toEqual([
      ['.nexgile/specs/checkout/requirements.md', expect.any(String), 'Checkout', true],
      ['.nexgile/specs/checkout/design.md', expect.any(String), 'Checkout', false],
      ['.nexgile/specs/checkout/tasks.md', expect.any(String), 'Checkout', false],
      ['.nexgile/steering/tech.md', 'Tech', null, false],
      ['.nexgile/steering/design-billing.md', 'Billing', null, false],
      ['.nexgile/features/payments.md', 'Payments', null, false],
      ['.nexgile/features/refunds.md', 'Refunds', null, false],
    ])
    expect(before.documents.find((d) => d.documentId === child)!.parentId).toBe(parent)
    expect(before.specs).toMatchObject([{ id: s.id, title: 'Checkout', phases: [{ phase: 'requirements', approved: true }, { phase: 'design', approved: false }, { phase: 'tasks', approved: false }] }])
    expect(before.approvals).toEqual([{ specId: s.id, phase: 'requirements', step: null, userId: P.admin.userId, name: expect.any(String), approvedAt: expect.any(String) }])
    expect(before.featureLinks).toEqual([{ specId: s.id, documentId: child }])
    expect(before.release).toMatchObject({ name: 'June', note: 'What we agreed on.', state: 'frozen' })
    expect(before.allowed).toEqual(['releases.read'])

    const read = async (documentId: string) => call(P.viewer, 'GET', releasePath(release.id, `/documents/${documentId}`))
    const requirements = ReleaseDocumentText.parse((await read(s.documents.requirements!)).body)
    expect(requirements).toMatchObject({ markdown: text, markdownSha256: sha(text), releaseName: 'June', path: '.nexgile/specs/checkout/requirements.md', approved: true, frozenAt: release.frozenAt })

    // everything changes, and the project's repository writes to other folders from now on
    await setText(s.documents.requirements!, 'Nothing of it is left.\n')
    await w.t.admin`update specs set title = 'Till', slug = 'till' where id = ${s.id}`
    await w.t.admin`update spec_documents set title = 'Money back', name = 'money-back', parent_id = null where id = ${child}`
    await w.t.admin`update spec_documents set export_path = 'docs/other.md' where id = ${design}`
    await inA((tx) => deleteProjectDoc(tx, sctx, actorOf(P.projectOwner), rules))
    await inA((tx) => deleteSpec(tx, sctx, actorOf(P.projectOwner), s.id))
    expect(await contents(release.id)).toEqual(before)
    expect((await read(s.documents.requirements!)).body).toEqual(requirements)
    expect((await read(rules)).body).toMatchObject({ title: 'Tech', path: '.nexgile/steering/tech.md' })

    // a document made later, one of another project and an unknown one are not in it
    const later = await document(p.id, 'steering', 'later', 'Later')
    const foreign = await document((await project()).id, 'steering', 'foreign', 'Foreign')
    for (const id of [later, foreign, Bun.randomUUIDv7()]) expect(errorOf(await read(id))).toEqual([404, 'not_found'])
  })

  test('PGE-5: the releases of one document: the frozen ones that hold it and the planned ones that would take it as they are now, page by page', async () => {
    const p = await project()
    const payments = await document(p.id, 'feature', 'payments', 'Payments')
    const refunds = await document(p.id, 'feature', 'refunds', 'Refunds')
    const basket = await document(p.id, 'feature', 'basket', 'Basket')
    await w.t.admin`update spec_documents set parent_id = ${payments} where id = ${refunds}`
    const s = await spec(p.id, 'Checkout')
    await inA((tx) => setSpecFeatures(tx, sctx, actorOf(P.projectOwner), s.id, [refunds]))
    const base = `/api/v1/orgs/${A}/spec-projects/${p.id}/releases`
    const plan = async (name: string, scope?: Record<string, unknown>) => expect((await call(P.admin, 'POST', base, { name, kind: 'release', ...(scope ? { scope } : {}) })).status).toBe(201)
    const of = async (documentId: string, query = '', who: Person = P.viewer) => {
      const res = await call(who, 'GET', `${base}?documentId=${documentId}${query}`)
      expect([res.status, res.status === 200 ? '' : res.text]).toEqual([200, ''])
      return { names: (res.body.items as Release[]).map((r) => r.name), next: res.body.nextCursor as string | null, deleted: res.body.deleted as unknown[] }
    }
    await freeze(p.id, { name: 'With payments', scope: { type: 'features', featureIds: [payments] } })
    await freeze(p.id, { name: 'With basket', scope: { type: 'features', featureIds: [basket] } })
    await freeze(p.id, { name: 'All of it' })
    expect((await of(refunds)).names).toEqual(['All of it', 'With payments'])
    expect((await of(basket)).names).toEqual(['All of it', 'With basket'])
    // a spec goes with the feature that it changes
    expect((await of(s.documents.design!)).names).toEqual(['All of it', 'With payments'])

    await plan('Next: payments', { type: 'features', featureIds: [payments] })
    await plan('Next: basket', { type: 'features', featureIds: [basket] })
    await plan('Next: the spec', { type: 'specs', specIds: [s.id] })
    await plan('Next: everything')
    expect((await of(refunds)).names).toEqual(['Next: everything', 'Next: payments', 'All of it', 'With payments'])
    expect((await of(payments)).names).toEqual(['Next: everything', 'Next: payments', 'All of it', 'With payments'])
    expect((await of(basket)).names).toEqual(['Next: everything', 'Next: basket', 'All of it', 'With basket'])
    expect((await of(s.documents.tasks!)).names).toEqual(['Next: everything', 'Next: the spec', 'Next: payments', 'All of it', 'With payments'])
    // page by page, and with a state
    const first = await of(refunds, '&limit=3')
    expect([first.names, (await of(refunds, `&limit=3&cursor=${first.next}`)).names]).toEqual([['Next: everything', 'Next: payments', 'All of it'], ['With payments']])
    expect((await of(refunds, '&state=frozen')).names).toEqual(['All of it', 'With payments'])

    // it moved: a planned release takes what is there when it is frozen, a frozen one holds what it held
    await w.t.admin`update spec_documents set parent_id = ${basket} where id = ${refunds}`
    expect((await of(refunds)).names).toEqual(['Next: everything', 'Next: basket', 'All of it', 'With payments'])
    // no planned release takes a feature that is retired, nor a document that is deleted
    await w.t.admin`update spec_documents set retired_at = now() where id = ${refunds}`
    expect((await of(refunds)).names).toEqual(['All of it', 'With payments'])
    await w.t.admin`update spec_documents set retired_at = null, deleted_at = now() where id = ${refunds}`
    expect((await of(refunds)).names).toEqual(['All of it', 'With payments'])

    // a document of another project or organisation has no release here; what is no id is refused; without a role there is nothing
    const other = await project()
    expect((await of(await document(other.id, 'feature', 'payments', 'Payments'))).names).toEqual([])
    expect((await of(Bun.randomUUIDv7())).names).toEqual([])
    expect((await call(P.viewer, 'GET', `${base}?documentId=basket`)).status).toBe(400)
    expect((await call(P.stranger, 'GET', `${base}?documentId=${basket}`)).status).toBe(404)
    // the deleted releases are the project's, not the document's
    const gone = await freeze(p.id, { name: 'Gone' })
    expect((await call(P.projectOwner, 'DELETE', releasePath(gone.id), { reason: 'a mistake' })).status).toBeLessThan(300)
    expect(await of(basket)).toEqual({ names: ['Next: everything', 'Next: basket', 'All of it', 'With basket'], next: null, deleted: [] })
  })

  test('the recorded states in parts of 1,000; a planned release holds nothing yet; an unknown section or part', async () => {
    const p = await project()
    const s = await spec(p.id, 'Many items')
    const item = await inA((tx) => createWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, actorOf(P.projectOwner), p.id, { title: 'First', specId: s.id }))
    await w.t.admin`
      insert into work_items (id, org_id, project_id, number, title, type, status, status_id, spec_id, created_by)
      select gen_random_uuid(), org_id, project_id, 1000 + n, 'Item ' || n, type, status, status_id, spec_id, created_by from work_items, generate_series(1, 1204) n where id = ${item.id}`
    const release = await freeze(p.id)
    const states = async (query: string) => call(P.viewer, 'GET', releasePath(release.id, `/states${query}`))
    const first = ReleaseStates.parse((await states('?section=workItems')).body)
    const second = ReleaseStates.parse((await states(`?section=workItems&part=${first.nextPart}`)).body)
    expect([first.items.length, first.nextPart, second.items.length, second.nextPart]).toEqual([1000, 1, 205, null])
    expect(first.items[0]).toMatchObject({ id: item.id, key: `${p.key}-1`, title: 'First', specId: s.id })
    expect((await states('?section=workItems&part=7')).body).toEqual({ section: 'workItems', items: [], nextPart: null })
    expect((await states('?section=testCases')).body).toEqual({ section: 'testCases', items: [], nextPart: null })
    for (const query of ['', '?section=specs', '?section=workItems&part=-1', '?section=workItems&part=x']) expect(errorOf(await states(query))).toEqual([400, 'validation_failed'])

    const plan = (await call(P.admin, 'POST', `/api/v1/orgs/${A}/spec-projects/${p.id}/releases`, { name: 'Next', kind: 'release' })).body.release as Release
    for (const path of ['/contents', '/states?section=workItems', '/compare', `/documents/${s.documents.tasks}`, `/compare/${s.documents.tasks}`, '/export.zip']) {
      expect(errorOf(await call(P.viewer, 'GET', releasePath(plan.id, path)))).toEqual([409, 'release_not_frozen'])
    }
    expect(errorOf(await call(P.viewer, 'GET', releasePath(release.id, `/compare?to=${plan.id}`)))).toEqual([409, 'release_not_frozen'])
  })
})

describe('comparing', () => {
  /** A made-up shop, and the same one some weeks later: 3 new, 5 changed and 1 removed requirement. */
  async function shop() {
    const p = await project()
    const cart = await spec(p.id, 'Cart')
    const pay = await spec(p.id, 'Pay')
    const old = await spec(p.id, 'Vouchers')
    const checkout = await document(p.id, 'feature', 'checkout', 'Checkout')
    const delivery = await document(p.id, 'feature', 'delivery', 'Delivery')
    const gone = await document(p.id, 'steering', 'gone', 'Old rules')
    await setText(
      cart.documents.requirements!,
      requirementsDoc('Cart', requirement('1', 'Add an item', 'THE SYSTEM SHALL add the item to the cart', 'THE SYSTEM SHALL show the new total'), requirement('2', 'Change the amount', 'THE SYSTEM SHALL take amounts from 1 to 99'), requirement('3', 'Gift wrap', 'WHERE the shop offers it, THE SYSTEM SHALL wrap the parcel'), requirement('4', 'Keep the cart', 'THE SYSTEM SHALL keep the cart for 30 days')),
    )
    await setText(
      pay.documents.requirements!,
      requirementsDoc('Pay', requirement('REQ-PAY-001', 'Pay by card', 'THE SYSTEM SHALL take a card'), requirement('REQ-PAY-002', 'Pay later', 'THE SYSTEM SHALL offer an invoice'), requirement('REQ-PAY-003', 'Receipts', 'THE SYSTEM SHALL send a receipt within 1 minute')),
    )
    await setText(old.documents.requirements!, requirementsDoc('Vouchers', 'Nothing decided yet.\n'))
    const june = await freeze(p.id, { name: `June ${p.key}` })

    // "Gift wrap" goes, so "Keep the cart" is number 3 now: removed 1, and one with another number but the same words
    await setText(
      cart.documents.requirements!,
      requirementsDoc(
        'Cart',
        // changed: a criterion with other words, and one more
        requirement('1', 'Add an item', 'THE SYSTEM SHALL add the item to the cart', 'THE SYSTEM SHALL show the new total and the taxes', 'IF the item is sold out, THE SYSTEM SHALL say so'),
        // changed: its title
        requirement('2', 'Change how many', 'THE SYSTEM SHALL take amounts from 1 to 99'),
        requirement('3', 'Keep the cart', 'THE SYSTEM SHALL keep the cart for 30 days'),
        // new
        requirement('4', 'Share a cart', 'THE SYSTEM SHALL make a link to the cart that others can open'),
      ),
    )
    await setText(
      pay.documents.requirements!,
      requirementsDoc(
        'Pay',
        // changed: the number in a criterion; the user story; a criterion less a word
        requirement('REQ-PAY-001', 'Pay by card', 'THE SYSTEM SHALL take a credit card'),
        requirement('REQ-PAY-002', 'Pay later', 'THE SYSTEM SHALL offer an invoice').replace('so that I can shop', 'so that my office pays'),
        requirement('REQ-PAY-003', 'Receipts', 'THE SYSTEM SHALL send a receipt within 5 minutes'),
        // new
        requirement('REQ-PAY-004', 'Pay by wallet', 'THE SYSTEM SHALL take the wallet of the phone'),
      ),
    )
    // new, in a spec that had none
    await setText(old.documents.requirements!, requirementsDoc('Vouchers', requirement('1', 'Redeem a voucher', 'THE SYSTEM SHALL take a voucher once')))
    // a renamed document, a moved one, a new one and a deleted one; a renamed spec
    await w.t.admin`update spec_documents set title = 'Paying', name = 'paying' where id = ${checkout}`
    await w.t.admin`update spec_documents set parent_id = ${checkout} where id = ${delivery}`
    const fresh = await document(p.id, 'steering', 'fresh', 'New rules')
    await inA((tx) => deleteProjectDoc(tx, sctx, actorOf(P.projectOwner), gone))
    await w.t.admin`update specs set title = 'Gift cards' where id = ${old.id}`
    return { p, cart, pay, old, checkout, delivery, gone, fresh, june }
  }

  test('the made-up project: exactly its 3 new, 5 changed and 1 removed requirement; a renamed document is renamed, never removed and added', async () => {
    const m = await shop()
    const july = await freeze(m.p.id, { name: `July ${m.p.key}` })
    const between = await compare(m.june.id, july.id)
    expect(between.counts.requirements).toEqual({ added: 3, changed: 5, removed: 1, renumbered: 1 })
    const of = (change: string) => between.requirements.filter((r) => r.change === change).map((r) => `${r.spec!.title}: ${r.id} ${r.title}`).sort()
    expect(of('added')).toEqual(['Cart: 4 Share a cart', 'Gift cards: 1 Redeem a voucher', 'Pay: REQ-PAY-004 Pay by wallet'])
    expect(of('changed')).toEqual(['Cart: 1 Add an item', 'Cart: 2 Change how many', 'Pay: REQ-PAY-001 Pay by card', 'Pay: REQ-PAY-002 Pay later', 'Pay: REQ-PAY-003 Receipts'])
    expect(of('removed')).toEqual(['Cart: 3 Gift wrap'])
    expect(between.requirements.find((r) => r.change === 'renumbered')).toMatchObject({ id: '3', fromId: '4', title: 'Keep the cart' })
    const byId = new Map(between.requirements.map((r) => [`${r.spec!.id}:${r.change}:${r.id}`, r]))
    expect(byId.get(`${m.cart.id}:changed:1`)).toMatchObject({
      textChanged: false,
      fromTitle: null,
      criteria: [
        { change: 'changed', id: '1.2', from: 'THE SYSTEM SHALL show the new total', to: 'THE SYSTEM SHALL show the new total and the taxes' },
        { change: 'added', id: '1.3', fromId: null, from: null, to: 'IF the item is sold out, THE SYSTEM SHALL say so' },
      ],
    })
    expect(byId.get(`${m.cart.id}:changed:2`)).toMatchObject({ fromTitle: 'Change the amount' })
    expect(byId.get(`${m.pay.id}:changed:REQ-PAY-002`)).toMatchObject({ textChanged: true, criteria: [] })

    expect(between.counts.documents).toEqual({ added: 1, removed: 1, changed: 7, unchanged: 4 })
    const doc = (id: string) => between.documents.find((d) => d.documentId === id)
    expect(doc(m.checkout)).toMatchObject({ change: 'changed', renamed: true, title: 'Paying', fromTitle: 'Checkout', text: false, moved: false })
    expect(doc(m.delivery)).toMatchObject({ change: 'changed', renamed: false, moved: true, text: false, title: 'Delivery', fromTitle: null })
    expect(doc(m.old.documents.design!)).toMatchObject({ change: 'changed', renamed: true, fromTitle: null, fromSpecTitle: 'Vouchers', spec: { title: 'Gift cards' }, text: false })
    expect(doc(m.cart.documents.requirements!)).toMatchObject({ change: 'changed', text: true, renamed: false })
    expect(doc(m.fresh)).toMatchObject({ change: 'added', title: 'New rules' })
    expect(doc(m.gone)).toMatchObject({ change: 'removed', title: 'Old rules' })
    expect(between).toMatchObject({ complete: true, otherScope: false, from: { releaseId: m.june.id, name: m.june.name }, to: { releaseId: july.id, name: july.name } })

    // with the project now: the same, since nothing changed after the second freeze; and the other way round everything is reversed
    const now = await compare(m.june.id)
    expect({ ...now, to: null }).toEqual({ ...between, to: null as never })
    expect(now.to).toMatchObject({ releaseId: null, name: null })
    expect((await compare(july.id, m.june.id)).counts).toMatchObject({ requirements: { added: 1, changed: 5, removed: 3, renumbered: 1 }, documents: { added: 1, removed: 1, changed: 7, unchanged: 4 } })
    // with itself nothing
    expect(await compare(july.id, july.id)).toMatchObject({ documents: [], requirements: [], approvals: [], counts: { documents: { added: 0, removed: 0, changed: 0, unchanged: 12 } } })
  })

  test('the rules of a feature are compared by their IDs too, and a new feature’s are all new', async () => {
    const p = await project()
    const checkout = await document(p.id, 'feature', 'checkout', 'Checkout')
    await setText(checkout, '# Checkout\n\n## Requirements\n\nREQ-CHK-001: An order has a number.\n\nREQ-CHK-002: A voucher counts once.\n')
    const june = await freeze(p.id, { name: `June ${p.key}` })
    await setText(checkout, '# Checkout\n\n## Requirements\n\nREQ-CHK-001: An order has a number.\n\nREQ-CHK-002: A voucher counts twice.\n\nREQ-CHK-003: The office can print an order.\n')
    await setText(await document(p.id, 'feature', 'returns', 'Returns'), '# Returns\n\n## Requirements\n\n- REQ-RET-001: A parcel can come back.\n')
    const now = await compare(june.id)
    expect(now.counts.requirements).toEqual({ added: 2, changed: 1, removed: 0, renumbered: 0 })
    expect(now.requirements.map((r) => [r.documentId === checkout, r.spec, r.change, r.id, r.fromTitle, r.title]).sort((a, b) => String(a[3]).localeCompare(String(b[3])))).toEqual([
      [true, null, 'changed', 'REQ-CHK-002', 'A voucher counts once.', 'A voucher counts twice.'],
      [true, null, 'added', 'REQ-CHK-003', null, 'The office can print an order.'],
      [false, null, 'added', 'REQ-RET-001', null, 'A parcel can come back.'],
    ])
  })

  test('approvals gained and lost by phase and person; one given again is neither', async () => {
    const p = await project()
    const [a, b] = [await spec(p.id, 'Alpha'), await spec(p.id, 'Beta')]
    const phase = async (s: typeof a, what: 'approve' | 'reopen', who: Person) => {
      const [{ revision }] = (await w.t.admin`select revision::int as revision from spec_documents where id = ${s.documents.requirements!}`) as [{ revision: number }]
      const res = await call(who, 'POST', `/api/v1/orgs/${A}/specs/${s.id}/phases/requirements/${what}`, what === 'approve' ? { revision } : { reason: 'Again' })
      expect([res.status, res.status === 200 ? '' : res.text]).toEqual([200, ''])
    }
    await phase(a, 'approve', P.admin)
    const first = await freeze(p.id)
    await phase(a, 'reopen', P.admin)
    await phase(b, 'approve', P.projectOwner)
    const second = await freeze(p.id)
    expect((await compare(first.id, second.id)).approvals).toEqual([
      { change: 'gained', spec: { id: b.id, title: 'Beta' }, phase: 'requirements', step: null, userId: P.projectOwner.userId, name: expect.any(String), approvedAt: expect.any(String) },
      { change: 'lost', spec: { id: a.id, title: 'Alpha' }, phase: 'requirements', step: null, userId: P.admin.userId, name: expect.any(String), approvedAt: expect.any(String) },
    ])
    await phase(a, 'approve', P.admin)
    expect((await compare(first.id)).counts.approvals).toEqual({ gained: 1, lost: 0 })
  })

  test('one document of both sides as the compare view of versions shows it, a side without it empty', async () => {
    const m = await shop()
    const at = async (documentId: string, to = 'current') => call(P.commenter, 'GET', releasePath(m.june.id, `/compare/${documentId}?to=${to}`))
    const cart = VersionCompare.parse((await at(m.cart.documents.requirements!)).body)
    expect(cart.from).toMatchObject({ kind: expect.any(String), versionId: expect.any(String) })
    expect(cart.to).toMatchObject({ versionId: null })
    expect(cart.hunks.flatMap((h) => h.lines).filter((l) => l.kind === 'added').map((l) => l.text)).toContain('2. THE SYSTEM SHALL show the new total and the taxes')
    const added = VersionCompare.parse((await at(m.fresh)).body)
    expect([added.from.lineCount, added.from.versionId, added.to.lineCount > 0, added.stats.removedLines]).toEqual([0, null, true, 0])
    const removed = VersionCompare.parse((await at(m.gone)).body)
    expect([removed.to.lineCount, removed.from.lineCount > 0, removed.stats.addedLines]).toEqual([0, true, 0])
    const july = await freeze(m.p.id)
    expect((await at(m.cart.documents.requirements!, july.id)).body).toMatchObject({ hunks: cart.hunks, to: { versionId: expect.any(String) } })
    expect(errorOf(await at(Bun.randomUUIDv7()))).toEqual([404, 'not_found'])
  })

  test('chosen features compared with now: a spec that changes them no more is still there, a new one is added; two releases of other parts say so; another project’s release is not found', async () => {
    const p = await project()
    const f = await document(p.id, 'feature', 'search', 'Search')
    const [one, two] = [await spec(p.id, 'One'), await spec(p.id, 'Two')]
    const link = (s: typeof one, on: boolean) => inA((tx) => setSpecFeatures(tx, sctx, actorOf(P.projectOwner), s.id, on ? [f] : []))
    await link(one, true)
    const part = await freeze(p.id, { scope: { type: 'features', featureIds: [f] } })
    await link(one, false)
    await link(two, true)
    const now = await compare(part.id)
    expect(now.counts.documents).toEqual({ added: 3, removed: 0, changed: 0, unchanged: 4 })
    const whole = await freeze(p.id)
    expect(await compare(part.id, whole.id)).toMatchObject({ otherScope: true, counts: { documents: { added: 3, removed: 0 } } })
    const elsewhere = await project()
    await spec(elsewhere.id, 'Elsewhere')
    const foreign = await freeze(elsewhere.id)
    for (const to of [foreign.id, Bun.randomUUIDv7()]) {
      expect(errorOf(await call(P.viewer, 'GET', releasePath(part.id, `/compare?to=${to}`)))).toEqual([404, 'not_found'])
      expect(errorOf(await call(P.viewer, 'GET', releasePath(part.id, `/compare/${f}?to=${to}`)))).toEqual([404, 'not_found'])
    }
    expect(errorOf(await call(P.viewer, 'GET', releasePath(part.id, '/compare?to=yesterday')))).toEqual([400, 'validation_failed'])
  })

  test('two versions of 300 documents, every requirement of them changed, in under 5 seconds; long lists are cut and the counts are whole', async () => {
    const p = await project()
    const text = (n: number, word: string) =>
      requirementsDoc(`Spec ${n}`, ...Array.from({ length: 24 }, (_, i) => requirement(String(i + 1), `Topic ${n} ${i}`, ...Array.from({ length: 5 }, (_, k) => `WHEN the ${word} number ${k} of topic ${i} arrives, THE SYSTEM SHALL store it for ${n + k} days`))))
    await inA(async (tx) => {
      for (let n = 0; n < 100; n++) await createSpec(tx, sctx, actorOf(P.projectOwner), p.id, { name: `Spec ${n}`, type: 'feature', description: 'x' })
    })
    const docs = (await w.t.admin`select id from spec_documents where project_id = ${p.id} and kind = 'requirements' order by id`) as Array<{ id: string }>
    for (const [n, d] of docs.entries()) await setText(d.id, text(n, 'order'))
    const first = await freeze(p.id)
    for (const [n, d] of docs.entries()) await setText(d.id, text(n, 'parcel'))
    const second = await freeze(p.id)
    const started = performance.now()
    const out = await compare(first.id, second.id)
    const ms = performance.now() - started
    console.log(`[SCP-4.2] two versions of 300 documents compared in ${Math.round(ms)} ms (2,400 changed requirements)`)
    expect(ms).toBeLessThan(5_000)
    expect(out.counts).toEqual({ documents: { added: 0, removed: 0, changed: 100, unchanged: 200 }, requirements: { added: 0, removed: 0, changed: 2400, renumbered: 0 }, approvals: { gained: 0, lost: 0 } })
    expect(out.requirements.length).toBeLessThanOrEqual(RELEASE_LIMITS.comparedRequirements)
    expect(out.complete).toBe(false)
  })
})

describe('the zip', () => {
  const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])

  function unpack(bytes: Uint8Array): { dir: string; files: Record<string, Uint8Array> } {
    const dir = mkdtempSync(join(tmpdir(), 'release-zip-'))
    const files = unzipSync(bytes)
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      writeFileSync(join(dir, path), content)
    }
    return { dir, files }
  }
  const sha256sum = async (dir: string) => {
    const run = Bun.spawn(['sha256sum', '-c', '--strict', 'SHA256SUMS'], { cwd: dir, stdout: 'pipe', stderr: 'pipe' })
    return { code: await run.exited, out: await new Response(run.stdout).text() }
  }

  test('every text as a file with its images, a list of contents and the sums, which sha256sum checks and which notice one changed letter', async () => {
    const p = await project()
    const s = await spec(p.id, 'Checkout')
    const tech = await document(p.id, 'steering', 'tech', 'Tech | stack *now*')
    const [plan, logo] = [await image(p.id, s.documents.requirements!, 'plan of the room.png', PNG), await image(p.id, tech, 'logo.png', PNG)]
    const text = requirementsDoc('Checkout', `![Plan](${attachmentUrl(A, plan.id)})\n\n`, requirement('1', 'Pay 東京 😀', 'THE SYSTEM SHALL take a card'))
    await setText(s.documents.requirements!, text)
    await setText(tech, `# Tech\n\n![Logo](${attachmentUrl(A, logo.id)})\n\nSee [checkout](../specs/checkout/requirements.md).\n`)
    const release = await freeze(p.id, { name: 'Sommer 2027 – Größe 😀', kind: 'release', date: '2027-06-30', note: 'First line\nSecond | line' })
    // both documents and their images are deleted afterwards
    await inA((tx) => deleteSpec(tx, sctx, actorOf(P.projectOwner), s.id))
    await w.t.admin`update spec_attachments set deleted_at = now() where id = ${logo.id}`

    const objects = { read: async (_org: string, id: string) => (expect([plan.objectId, logo.objectId]).toContain(id), new Response(PNG).body!) }
    const env = { ...archiveEnv(w.deps), objects: objects as never }
    const archive = await exportRelease(env, A, actorOf(P.viewer), release.id)
    expect(archive.fileName).toBe(`${p.key.toLowerCase()}-sommer-2027-grosse.zip`)
    const { dir, files } = unpack(archive.bytes)
    try {
      expect(Object.keys(files).sort()).toEqual(
        [
          `.nexgile/specs/checkout/assets/${plan.id}-plan-of-the-room.png`,
          '.nexgile/specs/checkout/design.md',
          '.nexgile/specs/checkout/requirements.md',
          '.nexgile/specs/checkout/tasks.md',
          `.nexgile/steering/assets/${logo.id}-logo.png`,
          '.nexgile/steering/tech.md',
          'CONTENTS.md',
          'SHA256SUMS',
          'release.json',
        ].sort(),
      )
      expect(strFromU8(files['.nexgile/specs/checkout/requirements.md']!)).toBe(text.replace(attachmentUrl(A, plan.id), `assets/${plan.id}-plan-of-the-room.png`))
      expect(files[`.nexgile/steering/assets/${logo.id}-logo.png`]).toEqual(PNG)
      const good = await sha256sum(dir)
      expect(good.code).toBe(0)
      expect(good.out.trim().split('\n').sort()).toEqual(Object.keys(files).filter((f) => f !== 'SHA256SUMS').map((f) => `${f}: OK`).sort())
      writeFileSync(join(dir, '.nexgile/specs/checkout/requirements.md'), text.replace('card', 'cart'))
      const bad = await sha256sum(dir)
      expect(bad.code).not.toBe(0)
      expect(bad.out).toContain('.nexgile/specs/checkout/requirements.md: FAILED')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }

    const list = strFromU8(files['CONTENTS.md']!)
    expect(list).toContain('# Sommer 2027 – Größe 😀')
    expect(list).toContain('First line  \nSecond \\| line')
    expect(list).toContain('Tech \\| stack \\*now\\*')
    expect(list).toContain(sha(files['.nexgile/specs/checkout/requirements.md']!))
    const json = JSON.parse(strFromU8(files['release.json']!))
    expect(json).toMatchObject({ format: 1, project: { key: p.key }, release: { name: release.name, kind: 'release', date: '2027-06-30', frozenAt: release.frozenAt } })
    expect(json.documents).toHaveLength(4)
    for (const d of json.documents) expect(d.sha256).toBe(sha(files[d.path]!))
    expect(json.documents.find((d: { documentId: string }) => d.documentId === s.documents.requirements).textSha256).toBe(sha(text))
    // the same release again: the same bytes
    expect(sha((await exportRelease(env, A, actorOf(P.viewer), release.id)).bytes)).toBe(sha(archive.bytes))
    const audit = (await auditRows(w.t.admin, A, 'specs.release.exported')).filter((r) => JSON.stringify(r).includes(release.id))
    expect(audit).toHaveLength(2)
    expect(JSON.stringify(audit)).not.toContain('Sommer')
    expect(JSON.stringify(audit)).toContain('"documents":4')
  })

  test('through the route: a zip with its name; a text with a credential stops it and says that a frozen text cannot change', async () => {
    const p = await project()
    const tech = await document(p.id, 'steering', 'tech', 'Tech')
    const good = await freeze(p.id, { name: '東京' })
    const res = await w.app().fetch(`http://localhost:8080${releasePath(good.id, '/export.zip')}`, { headers: { cookie: P.viewer.cookie } })
    expect([res.status, res.headers.get('content-type'), res.headers.get('content-disposition')]).toEqual([200, 'application/zip', `attachment; filename="${p.key.toLowerCase()}-__.zip"; filename*=UTF-8''${p.key.toLowerCase()}-${encodeURIComponent('東京')}.zip`])
    expect(Object.keys(unzipSync(new Uint8Array(await res.arrayBuffer()))).sort()).toEqual(['.nexgile/steering/tech.md', 'CONTENTS.md', 'SHA256SUMS', 'release.json'])
    // made up here, so that no file of the repository holds something that looks like a key
    await setText(tech, `# Tech\n\nkey: ${['AKIA', 'QWERTYUIOPASDFGH'].join('')}\n`)
    // the check before the freeze says it while the text can still be changed, with the line that the download names
    const checked = await call(P.projectOwner, 'POST', `/api/v1/orgs/${A}/spec-projects/${p.id}/releases/check`, {})
    expect(checked.body.secrets).toEqual({ documents: 1, first: [{ documentId: tech, title: 'Tech', spec: null, line: 3, kind: expect.any(String) }] })
    expect(checked.text).not.toContain('QWERTYUIOP')
    const bad = await freeze(p.id)
    const refused = await call(P.viewer, 'GET', releasePath(bad.id, '/export.zip'))
    expect(errorOf(refused)).toEqual([422, 'secret_in_export'])
    expect(refused.body.error.details).toMatchObject({ path: '.nexgile/steering/tech.md', line: 3 })
    expect(refused.body.error.message).toContain('a frozen text cannot change')
    expect(refused.text).not.toContain('QWERTYUIOP')
  })
})

describe('files of a held text', () => {
  test('an image of a deleted and of a purged document is read by every role of the project, and by nobody else; one the text does not show is gone', async () => {
    const p = await project()
    const doc = await document(p.id, 'steering', 'pictures', 'Pictures')
    const bytes = Uint8Array.from([1, 2, 3])
    const [shown, hidden] = [await image(p.id, doc, 'shown.png', bytes), await image(p.id, doc, 'hidden.png', bytes)]
    await setText(doc, `![Shown](${attachmentUrl(A, shown.id)})\n`)
    const release = await freeze(p.id)
    const info = (who: Person | null, id: string) => call(who, 'GET', `/api/v1/orgs/${A}/attachments/${id}/info`)
    const check = async () => {
      for (const who of [P.projectOwner, P.editor, P.commenter, P.viewer, P.orgAdmin]) expect((await info(who, shown.id)).body).toMatchObject({ id: shown.id, name: 'shown.png' })
      for (const who of [P.stranger, P.outsider]) expect(errorOf(await info(who, shown.id))).toEqual([404, 'not_found'])
      expect(errorOf(await info(null, shown.id))).toEqual([401, 'unauthenticated'])
      expect(errorOf(await info(P.projectOwner, hidden.id))).toEqual([404, 'not_found'])
      // read only: nobody takes it out of the release
      expect((await call(P.projectOwner, 'DELETE', `/api/v1/orgs/${A}/attachments/${shown.id}`)).status).toBe(404)
    }
    await inA((tx) => deleteProjectDoc(tx, sctx, actorOf(P.projectOwner), doc))
    await check()
    // the other tests' deleted documents go in the same run
    expect((await purgeSpecs(w.t.db, w.clock.now + 31 * DAY)).kept).toBeGreaterThanOrEqual(1)
    expect((await w.t.admin`select name from spec_documents where project_id = ${p.id}`) as unknown[]).toEqual([{ name: expect.stringMatching(/^frozen-/) }])
    await check()
    // with the release its file is gone too
    await call(P.projectOwner, 'DELETE', releasePath(release.id), { reason: 'Made by mistake' })
    expect(errorOf(await info(P.projectOwner, shown.id))).toEqual([404, 'not_found'])
  })
})

describe('rights, limits and the switch', () => {
  const paths = (id: string, documentId: string) => ['/contents', `/documents/${documentId}`, '/states?section=testCases', '/compare', `/compare/${documentId}`, '/export.zip'].map((rest) => releasePath(id, rest))

  test('every role of the project reads, compares and exports; without a role, with one shared document, in another organisation or signed out there is nothing', async () => {
    const p = await project()
    const doc = await document(p.id, 'steering', 'shared', 'Shared')
    const release = await freeze(p.id)
    await w.t.admin`insert into spec_document_shares (org_id, project_id, document_id, user_id, role, shared_by) values (${A}, ${p.id}, ${doc}, ${P.reader.userId}, 'viewer', ${P.projectOwner.userId})`
    expect((await call(P.reader, 'GET', `/api/v1/orgs/${A}/documents/${doc}/markdown`)).status).toBe(200)
    for (const path of paths(release.id, doc)) {
      for (const who of [P.projectOwner, P.admin, P.editor, P.commenter, P.viewer, P.orgAdmin]) expect([path, (await call(who, 'GET', path)).status]).toEqual([path, 200])
      for (const who of [P.stranger, P.reader, P.outsider]) expect([path, ...errorOf(await call(who, 'GET', path))]).toEqual([path, 404, 'not_found'])
      expect([path, ...errorOf(await call(null, 'GET', path))]).toEqual([path, 401, 'unauthenticated'])
      // the same id under the other organisation
      expect((await call(P.outsider, 'GET', path.replace(A, c.orgB.id))).status).toBe(404)
    }
    // a deleted release is not there any more
    await call(P.projectOwner, 'DELETE', releasePath(release.id), { reason: 'Gone' })
    for (const path of paths(release.id, doc)) expect(errorOf(await call(P.projectOwner, 'GET', path))).toEqual([404, 'not_found'])
  })

  test('a token with specs:read reads and compares; the zip is a signed-in person’s; one without the scope reads nothing', async () => {
    const p = await project()
    const doc = await document(p.id, 'steering', 'tokens', 'Tokens')
    const release = await freeze(p.id)
    const token = async (scopes: string[]) => {
      const at = new Date(w.clock.now)
      const { token } = await w.t.db.withOrg(A, (tx) => insertToken(tx, { kind: 'personal', userId: P.viewer.userId, name: `read ${Math.random()}`, scopes, serviceRole: null, createdBy: P.viewer.userId, createdAt: at, expiresAt: new Date(at.getTime() + 30 * DAY) }))
      return { authorization: `Bearer ${token}` }
    }
    const [reads, other] = [await token(['specs:read']), await token(['org:read'])]
    const list = paths(release.id, doc)
    for (const path of list) {
      const zip = path.endsWith('.zip')
      expect([path, (await call(null, 'GET', path, undefined, reads)).status]).toEqual([path, zip ? 401 : 200])
      expect((await call(null, 'GET', path, undefined, other)).status).toBeGreaterThanOrEqual(401)
    }
  })

  test('30 comparisons and 10 exports a minute for one person', async () => {
    const p = await project()
    await document(p.id, 'steering', 'often', 'Often')
    const release = await freeze(p.id)
    const statuses = async (path: string, times: number) => {
      const out: number[] = []
      for (let i = 0; i < times; i++) out.push((await call(P.viewer, 'GET', releasePath(release.id, path))).status)
      return out
    }
    expect(await statuses('/compare', RELEASE_LIMITS.comparesPerMinute + 1)).toEqual([...Array(RELEASE_LIMITS.comparesPerMinute).fill(200), 429])
    w.clock.now += 121_000
    expect(await statuses('/export.zip', RELEASE_LIMITS.exportsPerMinute + 1)).toEqual([...Array(RELEASE_LIMITS.exportsPerMinute).fill(200), 429])
  })

  test('specs.releases off: every one of these routes answers 403 feature_disabled', async () => {
    const p = await project()
    const doc = await document(p.id, 'steering', 'switch', 'Switch')
    const release = await freeze(p.id)
    const set = async (on: boolean) => {
      await changeFlag(w.t.db, 'specs.releases', () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-4 test' })
      await w.deps.flags.refresh()
    }
    await set(false)
    try {
      for (const path of paths(release.id, doc)) expect([path, ...errorOf(await call(P.projectOwner, 'GET', path))]).toEqual([path, 403, 'feature_disabled'])
    } finally {
      await set(true)
    }
    expect((await call(P.viewer, 'GET', releasePath(release.id, '/contents'))).status).toBe(200)
  })
})
