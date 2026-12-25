/**
 * DOC-6 through HTTP on PostgreSQL: a feature's Connected tab (`GET …/documents/:documentId/connected`). The Checkout
 * feature lists its two specs (open ones first), their designs, their eight work items with status, its code links,
 * the system design documents it links to or that link to its page, the test cases of its specs' criteria and the
 * feedback themes it mentions or that are linked to its specs or their work items. Items the person cannot read are
 * left out: another spec's rows, deleted rows, test cases while `specs.tests` is off; the route is 404 for someone with
 * no role on the project, someone with only a share of the feature and another organisation, and 409 for a document
 * that is not a feature. Run by `bun run test:platform` with TEST_DATABASE_URL.
 *
 * The permission matrix of the route is in api.integration.ts (its MATRIX); its tenant isolation in
 * test/isolation-fixtures.ts.
 */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FeatureConnected, ProjectDocumentSummary } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { createLogger } from '../../observability/logger.ts'
import { materializeInTx, runMaterializedHandlers } from '../collab/materialize.ts'
import { startDesignDocs } from '../design-docs/index.ts'
import { namesFeaturePage } from '../feature-connected.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let slug = ''
let sctx: SpecsContext
let stopLinks: () => void
/** editor, commenter, viewer: roles on the (private) project; stranger: an organisation member without one; sharer: one with only a share of the feature; outsider: B's owner. */
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'stranger' | 'sharer' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const quiet = createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} })

const REQUIREMENTS = `# Requirements: Pay

## Requirement 1: Pay by card

**User Story:** As a shopper, I want to pay by card, so that I get my items.

### Acceptance Criteria

1. THE SYSTEM SHALL take cards
2. WHEN the payment fails THE SYSTEM SHALL keep the cart
`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'conn')
  A = c.orgA.id
  slug = c.orgA.slug
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'commenter', 'viewer', 'stranger', 'sharer'] as const) {
    P[who] = await w.signIn(`conn-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  stopLinks = startDesignDocs({ db: w.t.db, logger: quiet })
}, 120_000)

afterAll(async () => {
  stopLinks?.()
  await w?.close()
})

// Creates are 30 an hour for each person: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
})

let keys = 0
interface Project {
  id: string
  key: string
}

async function aProject(): Promise<Project> {
  const key = `CN${(++keys).toString(36).toUpperCase().padStart(2, '0')}`
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: `Shop ${key}`, key, description: 'DOC-6', visibility: 'private' })
      for (const who of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, who)
      return project.id
    },
    { userId: P.owner.userId },
  )
  return { id, key }
}

const docs = (p: Project) => `${org()}/spec-projects/${p.id}/documents`
const connectedPath = (documentId: string, orgId = A) => `${org(orgId)}/documents/${documentId}/connected`
const pageOf = (p: Project, name: string, orgSlug = slug) => `https://app.nexgile.test/o/${orgSlug}/specs/${p.key}/features/${name}`

async function aDocument(p: Project, body: Record<string, unknown>): Promise<ProjectDocumentSummary> {
  const res = await w.call(P.editor, 'POST', docs(p), body)
  expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
  return ProjectDocumentSummary.parse(res.body)
}

async function aSpec(p: Project, name: string, features: string[], extra: Record<string, unknown> = {}): Promise<{ id: string; slug: string }> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/specs`, { name, type: 'feature', features, ...extra })
  expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
  return res.body as { id: string; slug: string }
}

async function anItem(p: Project, specId: string | null, title: string, status: string): Promise<{ id: string; number: number }> {
  // an item is not made canceled: it is canceled after
  const first = status === 'canceled' ? 'backlog' : status
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/work-items`, { title, ...(specId ? { specId } : {}), status: first, ...(status === 'blocked' ? { blockedReason: 'Waiting on the bank' } : {}) })
  expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
  const item = res.body as { id: string; number: number; version: number }
  if (status !== first) {
    const changed = await w.call(P.editor, 'PATCH', `${org()}/work-items/${item.id}`, { status, version: item.version })
    expect({ status: changed.status, body: changed.status === 200 ? null : changed.body }).toEqual({ status: 200, body: null })
  }
  return item
}

/** Writes a document's Markdown as the co-editing service does, then runs the materialization handlers (links, mentions). */
async function write(documentId: string, markdown: string): Promise<void> {
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId, markdown, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), {
    userId: P.editor.userId,
  })
  if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
  await runMaterializedHandlers(out.event, quiet)
}

async function requirementsOf(specId: string): Promise<void> {
  const sha = createHash('sha256').update(REQUIREMENTS).digest('hex')
  await w.t.admin`update spec_documents set markdown = ${REQUIREMENTS}, markdown_sha256 = ${sha}, size_bytes = ${Buffer.byteLength(REQUIREMENTS)}, revision = revision + 1 where spec_id = ${specId} and kind = 'requirements'`
}

async function connected(documentId: string, who: Person = P.viewer): Promise<FeatureConnected> {
  const res = await w.call(who, 'GET', connectedPath(documentId))
  expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
  return FeatureConnected.parse(res.body)
}

const refusal = (res: { status: number; body: unknown }) => ({ status: res.status, ...((res.body as { error?: { code: string; details?: unknown } }).error ?? {}) })

async function setFlag(key: string, on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    key,
    (before) => {
      const { denyOrgs, enabled: _enabled, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return { ...rest, enabled: true, ...(deny.length > 0 ? { denyOrgs: deny } : {}) }
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `DOC-6 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}

describe('the Connected tab of a feature', () => {
  test('Checkout: its two specs, their designs, their eight work items with status, its code links, system designs both ways, test cases and themes', async () => {
    const p = await aProject()
    const checkout = await aDocument(p, { kind: 'feature', name: 'checkout', title: 'Checkout' })
    const search = await aDocument(p, { kind: 'feature', name: 'search', title: 'Search' })
    // a new feature: every group empty
    const empty = await connected(checkout.id)
    expect(empty).toEqual({
      feature: { id: checkout.id, name: 'checkout', title: 'Checkout' },
      specs: [],
      designs: [],
      systemDesigns: [],
      workItems: [],
      codeLinks: [],
      testCases: [],
      themes: [],
      counts: { specs: 0, designs: 0, systemDesigns: 0, workItems: 0, codeLinks: 0, testCases: 0, themes: 0 },
    })

    // two specs of Checkout (one finished: a Quick spec whose only item is done), one of Search only, one of both
    const pay = await aSpec(p, 'Pay by card', [checkout.id])
    const saved = await aSpec(p, 'Saved cards', [checkout.id], { flow: 'quick' })
    const other = await aSpec(p, 'Search box', [search.id])
    const items = [
      await anItem(p, pay.id, 'Card form', 'done'),
      await anItem(p, pay.id, 'Card check', 'in_progress'),
      await anItem(p, pay.id, 'Error page', 'backlog'),
      await anItem(p, pay.id, '3-D Secure', 'blocked'),
      await anItem(p, pay.id, 'Old flow', 'canceled'),
      await anItem(p, pay.id, 'Receipt', 'in_review'),
      await anItem(p, pay.id, 'Refunds', 'ready'),
      await anItem(p, saved.id, 'Store the token', 'done'),
    ]
    const otherItem = await anItem(p, other.id, 'Search index', 'backlog')
    await anItem(p, null, 'No spec', 'backlog')

    // the feature's text: a system design, two code links, an external link, a theme by its address
    const billing = await aDocument(p, { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'service' })
    const auth = await aDocument(p, { kind: 'system_design', name: 'auth', title: 'Auth', scope: 'service' })
    const ledger = await aDocument(p, { kind: 'system_design', name: 'ledger', title: 'Ledger', scope: 'service' })
    const theme = async (title: string) => (await w.call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title })).body.theme as { id: string; number: number }
    const slow = await theme('Slow checkout')
    const cards = await theme('More cards')
    const vouchers = await theme('Vouchers')
    await theme('Not linked')
    await write(
      checkout.id,
      [
        '# Checkout',
        '',
        `Charges through [billing](../steering/design-billing.md) and [ledger](../steering/design-ledger.md); see [cart.ts](../../src/cart.ts#L10-L20) and [pay.ts](../../src/pay.ts).`,
        `Docs: [Stripe](https://stripe.test/docs). People said [THM-${slow.number}](https://app.nexgile.test/o/${slug}/specs/${p.key}/feedback/themes/THM-${slow.number}).`,
        '',
      ].join('\n'),
    )
    // Auth and Ledger link to Checkout's page; Billing links to Search's
    await write(auth.id, `# Auth\n\nUsed by [Checkout](${pageOf(p, 'checkout')}/).\n`)
    await write(ledger.id, `# Ledger\n\nFor [Checkout](${pageOf(p, 'checkout')}?tab=connected#top).\n`)
    await write(billing.id, `# Billing\n\nFor [Search](${pageOf(p, 'search')}).\n`)
    // themes linked to a spec and to a work item of Checkout's, and one to Search's spec
    const link = (body: Record<string, unknown>) => w.call(P.editor, 'POST', `${org()}/feedback-links`, body)
    expect((await link({ fromKind: 'theme', fromId: cards.id, toKind: 'spec', toId: saved.id })).status).toBe(201)
    expect((await link({ fromKind: 'theme', fromId: vouchers.id, toKind: 'work_item', toId: items[1]!.id })).status).toBe(201)
    expect((await link({ fromKind: 'theme', fromId: slow.id, toKind: 'spec', toId: pay.id })).status).toBe(201)
    expect((await link({ fromKind: 'theme', fromId: vouchers.id, toKind: 'work_item', toId: otherItem.id })).status).toBe(201)
    // test cases of Pay by card's criteria; one of Search box's
    await requirementsOf(pay.id)
    await requirementsOf(other.id)
    const testCase = async (title: string, criteria: string[]) => {
      const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-cases`, { title, steps: [{ action: 'Pay', expected: 'Paid' }], criteria })
      expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
      return res.body.testCase as { id: string; number: number }
    }
    const tc1 = await testCase('Pay with a card', [`${pay.slug}:1.1`, `${pay.slug}:1.2`])
    const tc2 = await testCase('Declined card', [`${pay.slug}:1.2`])
    await testCase('Search works', [`${other.slug}:1.1`])

    const out = await connected(checkout.id)
    expect(out.feature).toEqual({ id: checkout.id, name: 'checkout', title: 'Checkout' })
    // open first, then finished
    expect(out.specs.map((s) => [s.title, s.state, s.workItems])).toEqual([
      ['Pay by card', 'open', { total: 7, done: 1, canceled: 1 }],
      ['Saved cards', 'finished', { total: 1, done: 1, canceled: 0 }],
    ])
    expect(out.specs.map((s) => s.slug)).toEqual([pay.slug, saved.slug])
    // the specs' designs, in the order of the specs
    expect(out.designs.map((d) => [d.specSlug, d.specTitle])).toEqual([
      [pay.slug, 'Pay by card'],
      [saved.slug, 'Saved cards'],
    ])
    // the eight work items with status, by spec then number; Search's and the one without a spec are left out
    expect(out.workItems.map((i) => [i.key, i.title, i.status])).toEqual([
      [`${p.key}-${items[0]!.number}`, 'Card form', 'done'],
      [`${p.key}-${items[1]!.number}`, 'Card check', 'in_progress'],
      [`${p.key}-${items[2]!.number}`, 'Error page', 'backlog'],
      [`${p.key}-${items[3]!.number}`, '3-D Secure', 'blocked'],
      [`${p.key}-${items[4]!.number}`, 'Old flow', 'canceled'],
      [`${p.key}-${items[5]!.number}`, 'Receipt', 'in_review'],
      [`${p.key}-${items[6]!.number}`, 'Refunds', 'ready'],
      [`${p.key}-${items[7]!.number}`, 'Store the token', 'done'],
    ])
    expect(out.workItems.every((i) => typeof i.statusName === 'string' || i.statusName === null)).toBe(true)
    // the code links with their status; the external link is not a code link
    expect(out.codeLinks.map((l) => [l.href, l.targetPath, l.lineFrom, l.lineTo, l.status])).toEqual([
      ['../../src/cart.ts#L10-L20', 'src/cart.ts', 10, 20, 'unchecked'],
      ['../../src/pay.ts', 'src/pay.ts', null, null, 'unchecked'],
    ])
    // Billing (it links to), Ledger (both ways), Auth (links to it); Billing's link to Search does not count
    expect(out.systemDesigns.map((d) => [d.title, d.name, d.direction])).toEqual([
      ['Auth', 'auth', 'from'],
      ['Billing', 'billing', 'to'],
      ['Ledger', 'ledger', 'both'],
    ])
    expect(out.testCases!.map((t) => [t.id, t.number, t.title, t.status, t.criteria.length])).toEqual([
      [tc1.id, tc1.number, 'Pay with a card', 'draft', 2],
      [tc2.id, tc2.number, 'Declined card', 'draft', 1],
    ])
    expect(out.themes!.map((t) => [t.number, t.title, t.via])).toEqual([
      [slow.number, 'Slow checkout', ['mention', 'spec']],
      [cards.number, 'More cards', ['spec']],
      [vouchers.number, 'Vouchers', ['work_item']],
    ])
    expect(out.counts).toEqual({ specs: 2, designs: 2, systemDesigns: 3, workItems: 8, codeLinks: 2, testCases: 2, themes: 3 })

    // Search: its own spec, item, test case, theme and the system design that links to it
    const s = await connected(search.id)
    expect([s.specs.map((x) => x.title), s.workItems.map((i) => i.title), s.testCases!.map((t) => t.title), s.themes!.map((t) => t.title), s.systemDesigns.map((d) => [d.title, d.direction])]).toEqual([
      ['Search box'],
      ['Search index'],
      ['Search works'],
      ['Vouchers'],
      [['Billing', 'from']],
    ])

    // every role of the project reads the same
    for (const who of [P.owner, P.editor, P.commenter]) expect(await connected(checkout.id, who)).toEqual(out)
  })

  test('items deleted meanwhile and a moved link leave the tab; a spec unlinked from the feature takes its rows with it', async () => {
    const p = await aProject()
    const checkout = await aDocument(p, { kind: 'feature', name: 'checkout', title: 'Checkout' })
    const pay = await aSpec(p, 'Pay by card', [checkout.id])
    const keep = await aSpec(p, 'Keep', [checkout.id])
    const item = await anItem(p, pay.id, 'Card form', 'done')
    await anItem(p, keep.id, 'Kept', 'ready')
    const billing = await aDocument(p, { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'service' })
    await write(checkout.id, '# Checkout\n\n[billing](../steering/design-billing.md) and [cart.ts](../../src/cart.ts).\n')
    await write(billing.id, `# Billing\n\n[Checkout](${pageOf(p, 'checkout')}).\n`)
    await requirementsOf(pay.id)
    const tc = (await w.call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-cases`, { title: 'Pay', steps: [{ action: 'Pay', expected: 'Paid' }], criteria: [`${pay.slug}:1.1`] })).body.testCase
    let out = await connected(checkout.id)
    expect([out.counts.specs, out.counts.workItems, out.counts.systemDesigns, out.counts.codeLinks, out.counts.testCases]).toEqual([2, 2, 1, 1, 1])
    expect(out.systemDesigns.map((d) => d.direction)).toEqual(['both'])

    // the test case deleted
    expect((await w.call(P.owner, 'DELETE', `${org()}/test-cases/${tc.id}`)).status).toBe(200)
    expect((await connected(checkout.id)).testCases).toEqual([])
    // the system design deleted: gone both ways (the feature's link to it is a code link again)
    expect((await w.call(P.owner, 'DELETE', `${org()}/documents/${billing.id}`)).status).toBe(204)
    out = await connected(checkout.id)
    expect(out.systemDesigns).toEqual([])
    expect(out.codeLinks.map((l) => l.href)).toEqual(['../steering/design-billing.md', '../../src/cart.ts'])
    // the spec deleted: its design and work item leave with it
    expect((await w.call(P.owner, 'DELETE', `${org()}/specs/${pay.id}`)).status).toBe(204)
    out = await connected(checkout.id)
    expect([out.specs.map((s) => s.title), out.designs.map((d) => d.specTitle), out.workItems.map((i) => i.title)]).toEqual([['Keep'], ['Keep'], ['Kept']])
    expect(item.id).toBeTruthy()
    // the other spec unlinked from the feature
    expect((await w.call(P.editor, 'PUT', `${org()}/specs/${keep.id}/features`, { documentIds: [] })).status).toBeLessThan(300)
    out = await connected(checkout.id)
    expect([out.specs, out.designs, out.workItems]).toEqual([[], [], []])
    // the feature itself deleted: 404
    expect((await w.call(P.owner, 'DELETE', `${org()}/documents/${checkout.id}`)).status).toBe(204)
    expect(refusal(await w.call(P.viewer, 'GET', connectedPath(checkout.id)))).toMatchObject({ status: 404, code: 'not_found' })
  })

  test('rights: the project’s roles read it; no role, a share only, another organisation 404; signed out 401; not a feature 409; tests off leaves test cases out', async () => {
    const p = await aProject()
    const checkout = await aDocument(p, { kind: 'feature', name: 'checkout', title: 'Checkout' })
    const pay = await aSpec(p, 'Pay by card', [checkout.id])
    await requirementsOf(pay.id)
    expect((await w.call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-cases`, { title: 'Pay', steps: [{ action: 'Pay', expected: 'Paid' }], criteria: [`${pay.slug}:1.1`] })).status).toBe(201)
    expect((await connected(checkout.id, P.viewer)).counts.testCases).toBe(1)

    // an organisation member with no role on the private project
    expect(refusal(await w.call(P.stranger, 'GET', connectedPath(checkout.id)))).toMatchObject({ status: 404, code: 'not_found' })
    // someone with only a share of the feature: 404, as for its links (everything here is the project's)
    const shared = await w.call(P.owner, 'PUT', `${org()}/documents/${checkout.id}/shares/${P.sharer.userId}`, { role: 'viewer' })
    expect(shared.status).toBeLessThan(300)
    expect((await w.call(P.sharer, 'GET', `${org()}/documents/${checkout.id}`)).status).toBe(200)
    expect(refusal(await w.call(P.sharer, 'GET', connectedPath(checkout.id)))).toMatchObject({ status: 404, code: 'not_found' })
    // another organisation, through its own address and through A's
    expect(refusal(await w.call(P.outsider, 'GET', connectedPath(checkout.id)))).toMatchObject({ status: 404 })
    expect(refusal(await w.call(P.outsider, 'GET', connectedPath(checkout.id, c.orgB.id)))).toMatchObject({ status: 404, code: 'not_found' })
    // signed out
    expect((await w.call(null, 'GET', connectedPath(checkout.id))).status).toBe(401)
    // not a feature: a spec's document and a system design
    const [specDoc] = (await w.t.admin`select id from spec_documents where spec_id = ${pay.id} and kind = 'design'`) as Array<{ id: string }>
    expect(refusal(await w.call(P.viewer, 'GET', connectedPath(specDoc!.id)))).toMatchObject({ status: 409, code: 'conflict', details: { reason: 'not_feature' } })
    const billing = await aDocument(p, { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'service' })
    expect(refusal(await w.call(P.viewer, 'GET', connectedPath(billing.id)))).toMatchObject({ status: 409, details: { reason: 'not_feature' } })
    // an id the organisation does not have
    expect(refusal(await w.call(P.viewer, 'GET', connectedPath(Bun.randomUUIDv7())))).toMatchObject({ status: 404 })

    // the Tests module off: test cases are left out (null, not an empty list), the rest stays
    await setFlag('specs.tests', false)
    try {
      const off = await connected(checkout.id, P.viewer)
      expect([off.testCases, off.counts.testCases, off.specs.length]).toEqual([null, null, 1])
    } finally {
      await setFlag('specs.tests', true)
    }
    expect((await connected(checkout.id, P.viewer)).counts.testCases).toBe(1)
  })

  test('each group lists at most its maximum, and its count says how many there are', async () => {
    const p = await aProject()
    const checkout = await aDocument(p, { kind: 'feature', name: 'checkout', title: 'Checkout' })
    // 205 code links: 200 are listed
    const lines = Array.from({ length: 205 }, (_, i) => `- [f${i}](../../src/f${i}.ts)`)
    await write(checkout.id, `# Checkout\n\n${lines.join('\n')}\n`)
    const out = await connected(checkout.id)
    expect([out.codeLinks.length, out.counts.codeLinks]).toEqual([200, 205])
    expect(out.codeLinks[0]!.href).toBe('../../src/f0.ts')
  })
})

describe('namesFeaturePage', () => {
  const slugs = new Set(['acme', 'acme-old'])
  test('the page of the feature under any of the organisation’s slugs, with or without a trailing slash, query or fragment', () => {
    for (const href of [
      'https://app.test/o/acme/specs/SHOP/features/checkout',
      'https://app.test/o/acme-old/specs/SHOP/features/checkout/',
      'http://localhost:5180/o/acme/specs/SHOP/features/checkout?tab=connected#x',
      'https://app.test/o/acme/specs/SHOP/features/%63heckout',
    ])
      expect([href, namesFeaturePage(href, slugs, 'SHOP', 'checkout')]).toEqual([href, true])
  })
  test('not another feature, project, organisation or page, nor a relative or broken address', () => {
    for (const href of [
      'https://app.test/o/acme/specs/SHOP/features/search',
      'https://app.test/o/acme/specs/SHOP/features/checkout/more',
      'https://app.test/o/acme/specs/OTHER/features/checkout',
      'https://app.test/o/globex/specs/SHOP/features/checkout',
      'https://app.test/o/acme/specs/SHOP/feature/checkout',
      '/o/acme/specs/SHOP/features/checkout',
      'javascript:alert(1)',
      'https://app.test/o/acme/specs/SHOP/features/%E0%A4%A',
    ])
      expect([href, namesFeaturePage(href, slugs, 'SHOP', 'checkout')]).toEqual([href, false])
  })
})
