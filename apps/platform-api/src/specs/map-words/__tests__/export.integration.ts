/**
 * USE-5 (#2469) in the export, on PostgreSQL: what of the company map stands in `glossary.md` for coding agents, and what does not go into a repository. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { unzipSync } from 'fflate'
import { isExportedGlossary } from '@nexgile/spec-model/terms'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { companyWorld, type CompanyWorld, from } from '../../../company-map/__tests__/company-world.ts'
import { buildArchive } from '../../repo-sync/archive.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../../store.ts'
import { createTerm } from '../../terms.ts'
import { mapReadsEnv } from '../jobs.ts'
import { readDocuments } from '../reads.ts'

setDefaultTimeout(60_000)
const TEXT = '# Returns\n\n## Requirements\n\n### Requirement 1: Pay back\n\n#### Acceptance Criteria\n\n1. WHEN an active customer sends an order back, THE SYSTEM SHALL pay within 5 days.\n'
  + '2. THE number returns paid on time SHALL stay above 95 %, and the margin of sales above 20 %.\n3. WHEN a big spender pays by parcel post, THE SYSTEM SHALL thank them, and count them as a regular.\n'

let m: CompanyWorld
let A = ''
let editor: Person
let project = ''
let used = ''
beforeAll(async () => {
  m = await companyWorld('export')
  A = m.c.orgA.id
  editor = m.editor
  const crm = await m.source('CRM')
  const erp = await m.source('ERP', [m.owner, editor, m.admin])
  await m.addApproved('object/orders', { title: 'Orders of the shop', source: from(crm, 'shop.orders') })
  await m.addApproved('object/buyers', { title: 'Accounts', source: from(crm, 'shop.buyers') })
  await m.addApproved('thing/order', { title: 'Order', description: 'What somebody bought, with its lines.', in: { crm: { object: 'orders', key: 'number' } }, leading: 'crm', source: from(crm) })
  await m.addApproved('thing/customer', { title: 'Customer', description: 'A company that bought from us | at least once.', in: { crm: { object: 'buyers', key: 'number' } }, leading: 'crm', source: from(crm) })
  await m.addApproved('link/order-customer', { title: 'was placed by', from: { object: 'orders', fields: ['customer'] }, to: { object: 'buyers', fields: ['number'] }, many: 'from', source: from(crm) })
  await m.addApproved('word/active-customer', { stands_for: undefined, title: 'Active customer', description: 'A customer with a paid order in the last 90 days.', also: ['active buyer'], avoid: ['live account'], source: from(crm) })
  await m.addApproved('number/returns-on-time', { title: 'Returns paid on time', description: 'Of a hundred returns, how many were paid back within 5 days.', object: 'orders', formula: 'count()', unit: '%', source: from(crm) })
  // its source is not open for everybody
  await m.addApproved('object/invoice', { source: from(erp, 'sales.invoice') })
  await m.addApproved('number/margin', { title: 'Margin of sales', description: 'What is left of the turnover.', where: 'amount > 0', source: from(erp) })
  // its sentence says where the company keeps something
  await m.addApproved('word/big-spender', { stands_for: undefined, title: 'Big spender', description: 'Marked with an X in the CRM.', source: from(crm) })
  // nobody in the project speaks of it
  await m.addApproved('word/goodwill', { stands_for: undefined, title: 'Goodwill', description: 'Money that we give back without having to.', source: from(crm) })
  // the project says itself what it means
  await m.addApproved('word/regular', { stands_for: undefined, title: 'Regular', description: 'Comes every month.', source: from(crm) })
  const actor = { userId: editor.userId, source: 'person' as const }
  const ctx = { audit: m.w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => m.w.clock.now }
  project = await m.w.t.db.withOrg(A, async (tx) => {
    const made = await createProject(tx, ctx, actor, { name: 'Returns', key: 'RET', description: '', visibility: 'organisation' })
    await createTerm(tx, ctx, actor, made.id, { term: 'regular', meaning: 'Somebody with five orders.', allowed: [], avoid: [], exceptions: [], codeName: null, language: 'en', state: 'agreed', ownerUserId: null })
    return made.id
  }, { userId: editor.userId })
  const made = await m.w.call(editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/specs`, { name: 'Returns', type: 'feature' })
  used = (made.body.documents as Array<{ id: string; kind: string }>).find(({ kind }) => kind === 'requirements')!.id
  await m.w.t.admin`update spec_documents set markdown = ${TEXT}, markdown_sha256 = ${new Bun.CryptoHasher('sha256').update(TEXT).digest('hex')}, size_bytes = ${Buffer.byteLength(TEXT)}, revision = revision + 1 where id = ${used}`
  await readDocuments(mapReadsEnv(m.w.deps), (run) => m.w.t.db.withOrg(A, run, { name: 'test.read' }), new AbortController().signal)
}, 120_000)
afterAll(() => m?.w.close(), 60_000)

/** The file of a download by this person. Null: there is none. */
async function glossary(isOn = true): Promise<string | null> {
  const { bytes } = await buildArchive({ db: m.w.t.db, events: { audit: m.w.deps.auditSink }, terms: { flagEnabled: (key) => key !== 'cloud.company_map' || isOn, now: () => m.w.clock.now } }, A, { userId: editor.userId, source: 'person' }, { projectId: project })
  const file = unzipSync(bytes)['.nexgile/steering/glossary.md']
  return file ? new TextDecoder().decode(file) : null
}

describe('`glossary.md`', () => {
  test('has the words, the numbers and the links that the documents of the project use', async () => {
    const text = (await glossary())!
    expect(isExportedGlossary(text)).toBe(true)
    expect(text).toContain('## Words of the company map')
    expect(text).toContain('| Active customer | A customer with a paid order in the last 90 days. | active buyer | live account |')
    expect(text).toContain('| Order | What somebody bought, with its lines. |')
    expect(text).toContain('## Numbers of the company map')
    expect(text).toMatch(/\| Returns paid on time \| Of a hundred returns, how many were paid back within 5 days\. \| Worked out as count\(\), over orders, in %\. \|/)
    expect(text).not.toContain('Goodwill')
    // both ends of the link are things that the documents speak of: "active customer" is a word of its own, and "customer" stands nowhere alone
    expect(text).not.toContain('was placed by')
  })

  test('has nothing of a source that is not open for everybody, no line that names a source, and no word twice', async () => {
    const text = (await glossary())!
    expect(text).not.toMatch(/margin of sales/i)
    expect(text).not.toMatch(/big spender|CRM|ERP|shop\.orders|sales\.invoice/i)
    expect(text).toContain('| regular | Somebody with five orders. |')
    expect(text).not.toContain('Comes every month.')
  })

  test('has the link as soon as the documents speak of both things, by what people call them', async () => {
    const more = `${TEXT}4. THE SYSTEM SHALL show each customer their orders.\n`
    await m.w.t.admin`update spec_documents set markdown = ${more}, markdown_sha256 = ${new Bun.CryptoHasher('sha256').update(more).digest('hex')}, size_bytes = ${Buffer.byteLength(more)}, revision = revision + 1 where id = ${used}`
    await readDocuments(mapReadsEnv(m.w.deps), (run) => m.w.t.db.withOrg(A, run, { name: 'test.read' }), new AbortController().signal)
    const text = (await glossary())!
    expect(text).toContain('| Order | was placed by | Customer | many to one |')
    expect(text).toContain('| Customer | A company that bought from us \\| at least once. |')
  })

  test('is the same as before the map with the switch off', async () => {
    const text = (await glossary(false))!
    expect(text).not.toMatch(/company map/i)
    expect(text.trim().split('\n').at(-1)).toBe('| regular | Somebody with five orders. |  |  |  |')
  })
})
