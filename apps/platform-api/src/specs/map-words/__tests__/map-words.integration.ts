/**
 * USE-5 (#2469) through HTTP on PostgreSQL: the words of the company map in the documents of a project. Who gets which word and what of it, guests, the numbers that a requirement wants something of,
 * a term beside the map with the two things that a person does about it, and the switch. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { GuestDocumentDetail, SpecMapTargets, SpecMapWords, SpecTerm } from '@nexgile/platform-client'
import { PLANTED, PLANTED_WORD, SHOP_MAP, shopRequirements } from '../../../../../../packages/spec-model/src/__tests__/map-contradictions.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { addMember, type Person, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import { companyWorld, type CompanyWorld, from } from '../../../company-map/__tests__/company-world.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../store.ts'
import { mapReadsEnv } from '../jobs.ts'
import { readDocuments } from '../reads.ts'

setDefaultTimeout(60_000)
const ACTIVE = 'A customer with a paid order in the last 90 days.'
const ON_TIME = 'The share of the returns that were paid back within 14 days.'

let m: CompanyWorld
let A = ''
let P: Record<'owner' | 'admin' | 'editor' | 'viewer' | 'mia' | 'guest' | 'outsider', Person>
let project = ''
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const at = (rest: string, projectId = project, orgId = A) => `${org(orgId)}/spec-projects/${projectId}/${rest}`

let keys = 0
async function aProject(visibility: 'private' | 'organisation' = 'private'): Promise<string> {
  const owner = { userId: P.editor.userId, source: 'person' as const }
  return m.w.t.db.withOrg(A, async (tx) => {
    const ctx = { audit: m.w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => m.w.clock.now }
    const made = await createProject(tx, ctx, owner, { name: 'Returns', key: `MW${++keys}`, description: '', visibility })
    for (const who of [P.mia, P.viewer]) await putMember(tx, ctx, owner, made.id, who.userId, who === P.mia ? 'editor' : 'viewer')
    return made.id
  }, { userId: P.editor.userId })
}
async function document(projectId: string, markdown: string, name = 'Returns'): Promise<{ specId: string; id: string }> {
  const made = await m.w.call(P.editor, 'POST', at('specs', projectId), { name, type: 'feature' })
  expect(made.status).toBe(201)
  const id = (made.body.documents as Array<{ id: string; kind: string }>).find(({ kind }) => kind === 'requirements')!.id
  await write(id, markdown)
  return { specId: made.body.id as string, id }
}
const write = (id: string, markdown: string) =>
  m.w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${new Bun.CryptoHasher('sha256').update(markdown).digest('hex')}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where id = ${id}`
const read = () => readDocuments(mapReadsEnv(m.w.deps), (run) => m.w.t.db.withOrg(A, run, { name: 'test.read' }), new AbortController().signal)
const words = async (who: Person, projectId = project) => SpecMapWords.parse((await m.w.call(who, 'GET', at('map-words', projectId))).body)
const targets = async (who: Person, projectId = project) => SpecMapTargets.parse((await m.w.call(who, 'GET', at('map-targets', projectId))).body)
const addTerm = async (projectId: string | null, term: string, meaning: string, more: object = {}) => {
  const answer = await m.w.call(projectId ? P.editor : P.admin, 'POST', projectId ? at('terms', projectId) : `${org()}/spec-terms`, { term, meaning, allowed: [], avoid: [], exceptions: [], codeName: null, language: 'en', state: 'agreed', ownerUserId: null, ...more })
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  return SpecTerm.parse(answer.body)
}
const termsOf = async (projectId: string, who: Person = P.editor) => ((await m.w.call(who, 'GET', at('terms', projectId))).body.items as unknown[]).map((one) => SpecTerm.parse(one))
const put = (who: Person, projectId: string, term: SpecTerm, body: object) => m.w.call(who, 'POST', at(`terms/${term.id}/map`, projectId), { revision: term.revision, ...body })
const flag = async (key: string, isOn: boolean) => {
  await m.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: isOn, percent: isOn ? 100 : 0 }}, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await m.w.deps.flags.refresh()
}

beforeAll(async () => {
  m = await companyWorld('words')
  A = m.c.orgA.id
  const mia = await m.w.signIn(uniqueEmail('mia'))
  await addMember(m.w, A, mia, 'editor')
  const guest = await m.w.signIn(uniqueEmail('guest', 'guests.test'))
  P = { owner: m.owner, admin: m.admin, editor: m.editor, viewer: m.viewer, mia, guest, outsider: m.c.members.B.owner }
  const crm = await m.source('CRM')
  // the ERP is for the two who look after the map, and for the editor
  const erp = await m.source('ERP', [P.owner, P.admin, P.editor])
  await m.addApproved('object/invoice', { source: from(erp, 'sales.invoice') })
  await m.addApproved('word/active-customer', { stands_for: undefined, title: 'Active customer', description: ACTIVE, also: ['active buyer'], avoid: ['regular'], owner: `person:${P.admin.userId}`, source: from(crm) })
  await m.addApproved('number/returns-on-time', { title: 'Returns paid on time', description: ON_TIME, source: from(erp) })
  await m.addApproved('word/refund', { stands_for: undefined, title: 'Refund', description: 'Money that goes back to a customer.', source: from(crm) })
  await m.addApproved('word/crm-id', { stands_for: undefined, title: 'Customer number', description: 'The number of a customer in the CRM.', source: from(crm) })
  await m.add('word/draft', { stands_for: undefined, title: 'Draft word', description: 'Nobody has approved it.' })
  project = await aProject()
}, 120_000)
afterAll(() => m?.w.close(), 60_000)

describe('the words of the map for the documents of a project', () => {
  test('each person gets what they may see, with the sources in words and who answers for it, and no value', async () => {
    const all = await words(P.editor)
    expect(all.items.map(({ entry }) => entry)).toEqual(['word/active-customer', 'word/crm-id', 'word/refund', 'number/returns-on-time'])
    expect(all.items[0]).toEqual({ entry: 'word/active-customer', title: 'Active customer', also: ['active buyer'], avoid: ['regular'], meaning: ACTIVE, sources: ['CRM'], responsible: expect.any(String), asks: false })
    expect(all.items[3]).toMatchObject({ meaning: ON_TIME, sources: ['ERP'], asks: true })
    expect([all.omitted, all.language, all.opens]).toEqual([0, 'en', true])
    // Mia may ask the CRM and not the ERP: no name, no count, no state of it
    const answer = await m.w.call(P.mia, 'GET', at('map-words'))
    expect(SpecMapWords.parse(answer.body).items.map(({ entry }) => entry)).toEqual(['word/active-customer', 'word/crm-id', 'word/refund'])
    expect(answer.text).not.toMatch(/erp|returns paid|invoice/i)
  })

  test('another organisation, somebody without the project, and a project that is not there', async () => {
    const other = await aProject()
    await m.w.t.admin`delete from spec_project_members where project_id = ${other} and user_id = ${P.mia.userId}`
    for (const rest of ['map-words', 'map-targets']) {
      for (const [who, url] of [[P.outsider, at(rest)], [P.mia, at(rest, other)], [P.editor, at(rest, Bun.randomUUIDv7())]] as const) expect((await m.w.call(who, 'GET', url)).status).toBe(404)
      expect((await m.w.call(P.editor, 'GET', at(rest, 'x'))).status).toBe(400)
    }
  })

  test('no token gets in, as at every route of the app for people', async () => {
    const mine = await aProject()
    const term = await addTerm(mine, 'pallet', 'Wood under a load.')
    const { token } = await m.w.t.db.withOrg(A, (tx) => insertToken(tx, {
      kind: 'personal', userId: P.editor.userId, name: 'all', scopes: ['org:read', 'specs:read', 'specs:write', 'company_map:read', 'company_map:write'], serviceRole: null, createdBy: P.editor.userId, createdAt: new Date(m.w.clock.now), expiresAt: new Date(m.w.clock.now + 86_400_000),
    }))
    for (const [method, path, body] of [['GET', at('map-words', mine)], ['GET', at('map-targets', mine)], ['POST', at(`terms/${term.id}/map`, mine), { do: 'propose', revision: 1 }], ['POST', `${org()}/spec-terms/${term.id}/map`, { do: 'propose', revision: 1 }]] as const) {
      const answer = await m.w.call(null, method, path, body, { authorization: `Bearer ${token}` })
      expect([path, answer.status, answer.body.error.details]).toEqual([path, 401, { reason: 'session_only' }])
    }
  })

  test('with the switch off no route answers, and a term is what it was', async () => {
    const mine = await aProject()
    const term = await addTerm(mine, 'active customer', 'Whoever we like.')
    await flag('cloud.company_map', false)
    try {
      for (const rest of ['map-words', 'map-targets']) expect((await m.w.call(P.editor, 'GET', at(rest))).body.error.code).toBe('feature_disabled')
      expect((await put(P.editor, mine, term, { do: 'propose' })).body.error.code).toBe('feature_disabled')
      expect((await termsOf(mine))[0]).toEqual(term)
      expect(Object.keys((await m.w.call(P.editor, 'GET', at('terms', mine))).body)).toEqual(['enabled', 'items'])
      const settings = await m.w.call(P.editor, 'GET', at('settings', mine))
      expect(settings.body.companyMap).toBeUndefined()
      expect((await m.w.call(P.editor, 'PATCH', at('settings', mine), { companyMap: { guests: true } })).body.error.code).toBe('feature_disabled')
    } finally {
      await flag('cloud.company_map', true)
    }
  })
})

describe('what a program reads out of the documents', () => {
  const TEXT = `# Returns

Each active customer gets a refund. A regular is one too.

## Requirements

### Requirement 1: Pay back

#### Acceptance Criteria

1. WHEN a parcel arrives, THE SYSTEM SHALL pay the refund.
2. THE SYSTEM SHALL pay so early that returns paid on time stays above 95 %.
`
  test('each entry hears which document uses it, in which requirements, and the numbers that are a target are there for whoever may see them', async () => {
    const { id } = await document(project, TEXT)
    expect((await read()).read).toBeGreaterThan(0)
    // nothing changed: nothing is read again
    expect(await read()).toEqual({ read: 0, using: 0 })
    const uses = async (name: string, who: Person) => (await m.w.call(who, 'GET', `${m.url(`/uses?entries=${encodeURIComponent(name)}`)}`)).body
    expect((await uses('word/refund', P.editor)).uses).toEqual([expect.objectContaining({ part: 'requirement', id, title: 'Returns', about: expect.stringMatching(/^MW\d+ · 1\.1$/), path: expect.stringMatching(/^\/specs\/MW\d+\/s\/returns\/requirements$/), version: null })])
    // somebody who may not open the project hears that there are others, and nothing of them
    const others = await uses('word/refund', P.outsider)
    expect(others.uses).toBeUndefined()

    expect((await targets(P.editor)).items).toEqual([{ number: 'returns-on-time', title: 'Returns paid on time', is: 'above', value: 95, unit: '%', text: 'above 95 %', requirement: '1.2', document: expect.objectContaining({ id, kind: 'requirements', title: 'Returns', specSlug: 'returns' }) }])
    expect(await targets(P.mia)).toEqual({ items: [], omitted: 0 })

    await write(id, 'Nothing of it any more.')
    expect(await read()).toEqual({ read: 1, using: 0 })
    expect((await uses('word/refund', P.editor)).uses).toEqual([])
    expect((await targets(P.editor)).items).toEqual([])
  })

  test('a new version of the map, and a term that the project defines itself, are read again', async () => {
    const mine = await aProject()
    const { id } = await document(mine, 'The warranty of a refund.')
    await read()
    const names = async () => Object.keys(((await m.w.t.admin`select entries from spec_map_reads where document_id = ${id}`)[0] as { entries: object }).entries)
    expect(await names()).toEqual(['word/refund'])
    await m.addApproved('word/warranty', { stands_for: undefined, title: 'Warranty', description: 'For two years we repair it.' })
    await read()
    expect((await names()).sort()).toEqual(['word/refund', 'word/warranty'])
    const own = await addTerm(mine, 'refund', 'A voucher.')
    await read()
    expect(await names()).toEqual(['word/warranty'])
    // one that takes the map's meaning is that entry again
    expect((await put(P.editor, mine, own, { do: 'take', entry: 'word/refund' })).status).toBe(200)
    await read()
    expect((await names()).sort()).toEqual(['word/refund', 'word/warranty'])
    // an entry that is taken out while documents use it: no mark, and nobody uses it any more
    const warranty = await m.entry('word/warranty')
    await m.decide('word/warranty', { decision: 'take_out', revision: warranty.revision, note: '' })
    expect((await words(P.editor, mine)).items.map(({ entry }) => entry)).not.toContain('word/warranty')
    await read()
    expect(await names()).toEqual(['word/refund'])
    expect(await m.w.t.admin`select 1 from company_map_uses where org_id = ${A} and entry_id = 'warranty'`).toHaveLength(0)
  })
})

describe('a term beside the map', () => {
  test('the same, something else, not there; and the map’s meaning is taken', async () => {
    const mine = await aProject()
    await addTerm(mine, 'Refund', 'The money that goes back to a customer.')
    const other = await addTerm(mine, 'active customers', 'A customer with a paid order in the last 12 months.')
    await addTerm(mine, 'Parcel', 'What comes back.')
    const [active, parcel, refund] = await termsOf(mine)
    expect(active!.map).toEqual({ state: 'differs', entry: 'word/active-customer', title: 'Active customer', text: ACTIVE, responsible: expect.any(String), by: '90 days' })
    expect(refund!.map).toMatchObject({ state: 'same', entry: 'word/refund' })
    expect(parcel!.map).toBeUndefined()

    // who may only read changes nothing, also without the page
    for (const who of [P.viewer, P.outsider]) expect((await put(who, mine, other, { do: 'take', entry: 'word/active-customer' })).status).toBe(who === P.viewer ? 403 : 404)
    // an entry of another word, one that is not there, one that they may not see: each time the same answer
    for (const entry of ['word/refund', 'word/nobody', 'number/returns-on-time']) expect((await put(P.mia, mine, other, { do: 'take', entry })).body.error).toMatchObject({ code: 'conflict', details: { reason: 'not_on_map' } })
    expect((await put(P.editor, mine, { ...other, revision: 7 }, { do: 'take', entry: 'word/active-customer' })).body.error.code).toBe('stale_revision')
    for (const body of [{}, { do: 'take' }, { do: 'approve', entry: 'word/active-customer' }, { do: 'take', entry: 'rule/x' }, { do: 'propose', more: 1 }]) expect((await put(P.editor, mine, other, body)).status).toBe(400)

    // two at once: one change, and both see it
    const both = await Promise.all([P.editor, P.mia].map((who) => put(who, mine, other, { do: 'take', entry: 'word/active-customer' })))
    expect(both.map(({ status, body }) => [status, body.map?.state, body.meaning])).toEqual([[200, 'taken_over', ACTIVE], [200, 'taken_over', ACTIVE]])
    const audit = (await m.w.t.admin`select action, details from audit_events where org_id = ${A} and action in ('company_map.note_decided', 'specs.term.updated') order by occurred_at, id`) as Array<{ action: string; details: object }>
    expect(audit.slice(-2).map(({ action }) => action).sort()).toEqual(['company_map.note_decided', 'specs.term.updated'])
    expect(audit.filter(({ action }) => action === 'company_map.note_decided').at(-1)!.details).toEqual({ entry: 'word/active-customer', from: 'term', right: 'entry' })
    expect(JSON.stringify(audit)).not.toContain('90 days')
    // its own words stay, for the day on which there is no map
    await flag('cloud.company_map', false)
    try { expect((await termsOf(mine))[0]!.meaning).toBe(other.meaning) } finally { await flag('cloud.company_map', true) }
  })

  test('their own words are offered to the map, as a draft that somebody else approves', async () => {
    const mine = await aProject()
    const term = await addTerm(mine, 'Loyal buyer', 'Somebody who buys each year.', { allowed: ['loyal customer'] })
    // a reader of the project who writes nothing in the map
    expect((await put(P.viewer, mine, term, { do: 'propose' })).status).toBe(403)
    const twice = await Promise.all([1, 2].map(() => put(P.editor, mine, term, { do: 'propose' })))
    expect(twice.map(({ status, body }) => [status, body.map])).toEqual([1, 2].map(() => [200, { state: 'proposed', entry: 'word/loyal-buyer', title: null, text: null, responsible: null }]))
    const entry = await m.entry('word/loyal-buyer')
    expect(entry).toMatchObject({ state: 'draft', content: { title: 'Loyal buyer', description: 'Somebody who buys each year.', also: ['loyal customer'] } })
    // the map says nothing of a project that not everybody may open
    expect(JSON.stringify(entry)).not.toMatch(/MW\d/)
    // whoever wrote it does not approve it
    expect((await m.send('word/loyal-buyer', { decision: 'approve', seen: entry.digest, revision: entry.revision }, P.editor)).status).toBe(403)
    await m.approve('word/loyal-buyer')
    expect((await termsOf(mine))[0]).toMatchObject({ meaning: 'Somebody who buys each year.', map: { state: 'taken_over', entry: 'word/loyal-buyer' } })
    // a word that the map has is offered by nobody
    const refund = await addTerm(mine, 'refund', 'A voucher.')
    expect((await put(P.editor, mine, refund, { do: 'propose' })).body.error).toMatchObject({ code: 'conflict', details: { reason: 'on_map', entry: 'word/refund' } })
  })

  test('a term of the organisation, which an administrator changes', async () => {
    const term = await addTerm(null, 'refunds', 'A voucher for the next order.')
    const url = `${org()}/spec-terms/${term.id}/map`
    const body = { do: 'take', entry: 'word/refund', revision: term.revision }
    expect((await m.w.call(P.editor, 'POST', url, body)).status).toBe(403)
    expect((await m.w.call(P.outsider, 'POST', url, body)).status).toBe(404)
    expect((await m.w.call(P.admin, 'POST', url, {})).status).toBe(400)
    const taken = await m.w.call(P.admin, 'POST', url, body)
    expect([taken.status, taken.body.meaning, taken.body.map.state]).toEqual([200, 'Money that goes back to a customer.', 'taken_over'])
    await m.w.t.admin`delete from spec_terms where id = ${term.id}`
  })
})

describe('a guest of the project', () => {
  test('sees a meaning only when the project shows it, only of words in documents that they may read, and never a source, a value or a name', async () => {
    const mine = await aProject()
    await document(mine, 'An active customer gets a refund for each customer number. Returns paid on time is above 95 %.')
    await read()
    const grant = { orgId: A, projectId: mine, by: P.editor.userId, role: 'editor' as const, now: m.w.clock.now }
    await guestRows(m.w.t.admin, { ...grant, userId: P.guest.userId, email: P.guest.email })
    // their page is told by the list of terms whether there is anything to ask for
    const isOffered = async (who: Person) => (await m.w.call(who, 'GET', at('terms', mine))).body.mapWords as unknown
    expect(await words(P.guest, mine)).toEqual({ items: [], omitted: 0, language: 'en', opens: false })
    expect([await isOffered(P.guest), await isOffered(P.editor)]).toEqual([undefined, true])
    // who manages the project says so, and nobody else
    const settings = at('settings', mine)
    for (const who of [P.mia, P.viewer]) expect((await m.w.call(who, 'PATCH', settings, { companyMap: { guests: true } })).status).toBe(403)
    for (const body of [{ companyMap: {} }, { companyMap: { guests: 'yes' } }, { companyMap: { guests: true, values: true } }]) expect((await m.w.call(P.editor, 'PATCH', settings, body)).status).toBe(400)
    expect((await m.w.call(P.editor, 'PATCH', settings, { companyMap: { guests: true } })).body.companyMap).toEqual({ guests: true })
    expect(await isOffered(P.guest)).toBe(true)
    const answer = await m.w.call(P.guest, 'GET', at('map-words', mine))
    // the ERP is closed for most, and "in the CRM" says where the company keeps something
    expect(SpecMapWords.parse(answer.body).items).toEqual([
      { entry: 'word/active-customer', title: 'Active customer', also: ['active buyer'], avoid: [], meaning: ACTIVE, sources: [], responsible: null, asks: false },
      { entry: 'word/refund', title: 'Refund', also: [], avoid: [], meaning: 'Money that goes back to a customer.', sources: [], responsible: null, asks: false },
    ])
    expect(answer.text).not.toMatch(/crm|erp|sum\(|warranty/i)
    // the rest of it is not for them
    expect((await m.w.call(P.guest, 'GET', at('map-targets', mine))).status).toBe(404)
    expect((await m.w.call(P.guest, 'GET', m.url('/entries/word/refund'))).status).toBe(404)
    expect((await m.w.call(P.guest, 'GET', at('map-words'))).status).toBe(404)
    const said = (await m.w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.company_map.settings_changed'`) as Array<{ details: object }>
    expect(said.map(({ details }) => details)).toEqual([{ project_id: mine, guests: true }])
  })

  test('a guest with one document gets the words of that one with it, in the names of the project, and none that the project defines itself', async () => {
    const mine = await aProject()
    const given = await document(mine, 'An active customer gets something back.')
    await document(mine, 'A refund is paid at once.', 'Refunds')
    await read()
    const guest = await m.w.signIn(uniqueEmail('guest', 'guests.test'))
    await guestRows(m.w.t.admin, { orgId: A, projectId: mine, by: P.editor.userId, documentId: given.id, now: m.w.clock.now, userId: guest.userId, email: guest.email })
    const page = async () => m.w.call(guest, 'GET', `/api/v1/orgs/${A}/guest/documents/${given.id}`)
    const shown = async () => { const { status, body } = await page(); expect(status).toBe(200); return GuestDocumentDetail.parse(body).mapWords }
    expect(await shown()).toBeUndefined()
    await m.w.call(P.editor, 'PATCH', at('settings', mine), { companyMap: { guests: true } })
    const active = { entry: 'word/active-customer', title: 'Active customer', also: ['active buyer'], avoid: [], meaning: ACTIVE, sources: [], responsible: null, asks: false }
    // the refund stands in a document that they were not given
    expect(await shown()).toEqual({ items: [active], language: 'en' })
    expect((await page()).text).not.toMatch(/crm|erp|sum\(|warranty/i)
    // the lists of the project stay closed
    for (const list of ['terms', 'map-words']) expect((await m.w.call(guest, 'GET', at(list, mine))).status).toBe(404)
    // a word that the project defines itself means that, and what the map says of it is not shown
    const own = (await m.w.call(P.editor, 'POST', at('terms', mine), { term: 'active customer', meaning: 'Somebody who signed in this week.' })).body
    expect(await shown()).toBeUndefined()
    // until the project takes the map's meaning
    expect((await m.w.call(P.editor, 'POST', at(`terms/${own.id}/map`, mine), { do: 'take', entry: 'word/active-customer', revision: own.revision })).status).toBe(200)
    expect(await shown()).toEqual({ items: [active], language: 'en' })
    await m.w.t.admin`delete from spec_terms where id = ${own.id}`
    await m.w.call(P.editor, 'PATCH', at('settings', mine), { companyMap: { guests: false } })
    expect(await shown()).toBeUndefined()
  })

  test('no download tells a guest more than the page does: the text of the document is the same for everybody, and the archives with `glossary.md` are not for guests', async () => {
    const mine = await aProject()
    const made = await document(mine, 'An active customer gets a refund for each customer number. Returns paid on time is above 95 %.')
    await guestRows(m.w.t.admin, { orgId: A, projectId: mine, by: P.editor.userId, role: 'editor', now: m.w.clock.now, userId: P.guest.userId, email: P.guest.email })
    await m.w.call(P.editor, 'PATCH', at('settings', mine), { companyMap: { guests: true } })
    const download = async (who: Person, path: string) => m.w.fetch(`http://localhost:8080${path}`, { headers: { cookie: who.cookie } })
    const [text, ...archives] = [`${org()}/documents/${made.id}/markdown`, `${org()}/specs/${made.specId}/archive.zip`, at('archive.zip', mine), at('download/combined?module=specs', mine)]
    for (const who of [P.editor, P.guest]) expect(await (await download(who, text!)).text()).not.toMatch(/90 days|goes back|Olivia|crm|erp/i)
    expect(await Promise.all(archives.map(async (path) => [(await download(P.editor, path)).status, (await download(P.guest, path)).status]))).toEqual(archives.map(() => [200, 404]))
    const combined = await (await download(P.editor, archives[2]!)).text()
    expect(combined).toContain('active customer')
    expect(combined).not.toMatch(/90 days|goes back|crm|erp/i)
  })
})

describe('the checks of a document', () => {
  const said = async (who: Person, documentId: string) => ((await m.w.call(who, 'GET', `${org()}/documents/${documentId}/checks`)).body.findings as Array<{ code: string; severity: string; values?: { term: string; by: string } }>)
    .filter(({ code }) => code === 'SPEC_MAP_MEANING').map(({ severity, values }) => [severity, values!.term, values!.by])

  test('find where a requirement says something else than the map, for whoever may see the entry', async () => {
    const shop = await companyWorld('shop')
    try {
      const crm = await shop.source('CRM')
      const erp = await shop.source('ERP')
      for (const [object, source] of [['object/customer', from(crm, 'sales.customer')], ['object/invoice', from(erp, 'sales.invoice')]] as const) await shop.addApproved(object, { source })
      for (const { entry, title, also, meaning } of SHOP_MAP) {
        const isNumber = entry.startsWith('number/')
        await shop.addApproved(entry, { title, description: meaning, source: from(isNumber ? erp : crm), ...(entry.startsWith('word/') && { ...(also.length > 0 && { also: [...also] }), stands_for: undefined }) })
      }
      const made = await shop.w.call(shop.editor, 'POST', `/api/v1/orgs/${shop.c.orgA.id}/spec-projects`, { name: 'Shop', key: 'SHOP', visibility: 'organisation' })
      expect([made.status, made.text.slice(0, 200)]).toEqual([201, expect.any(String)])
      const spec = await shop.w.call(shop.editor, 'POST', `/api/v1/orgs/${shop.c.orgA.id}/spec-projects/${made.body.id}/specs`, { name: 'Returns', type: 'feature' })
      const id = (spec.body.documents as Array<{ id: string; kind: string }>).find(({ kind }) => kind === 'requirements')!.id
      const markdown = shopRequirements()
      await shop.w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${new Bun.CryptoHasher('sha256').update(markdown).digest('hex')}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where id = ${id}`
      const of = async (who: Person) => ((await shop.w.call(who, 'GET', `/api/v1/orgs/${shop.c.orgA.id}/documents/${id}/checks`)).body.findings as Array<{ code: string; values: { term: string } }>).filter(({ code }) => code === 'SPEC_MAP_MEANING').map(({ values }) => values.term)
      const titles = [...PLANTED, PLANTED_WORD].filter(({ byProgram }) => byProgram).map(({ entry }) => SHOP_MAP.find((one) => one.entry === entry)!)
      expect((await of(shop.owner)).sort()).toEqual(titles.map(({ title }) => title).sort())
      // the numbers rest on the ERP, which the editor may not ask any more: nothing says that there is such an entry
      await shop.openFor(erp, [shop.owner, shop.admin])
      expect((await of(shop.editor)).sort()).toEqual(titles.filter(({ entry }) => !entry.startsWith('number/')).map(({ title }) => title).sort())
    } finally {
      await shop.w.close()
    }
  })

  test('a word of the project’s own goes before the map, one that took the map’s meaning is the map’s again, and nothing with the switch off', async () => {
    const mine = await aProject()
    const { id } = await document(mine, '# Returns\n\nAn active customer (an order in the last 12 months) gets a voucher.')
    expect(await said(P.editor, id)).toEqual([['warning', 'Active customer', '12 months']])
    const term = await addTerm(mine, 'active customer', 'Somebody with an order in the last 12 months.')
    expect(await said(P.editor, id)).toEqual([])
    expect((await put(P.editor, mine, term, { do: 'take', entry: 'word/active-customer' })).status).toBe(200)
    expect(await said(P.editor, id)).toEqual([['warning', 'Active customer', '12 months']])
    await flag('cloud.company_map', false)
    try {
      expect(await said(P.editor, id)).toEqual([])
    } finally {
      await flag('cloud.company_map', true)
    }
  })
})
