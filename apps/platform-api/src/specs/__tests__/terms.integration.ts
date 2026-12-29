/**
 * DSI-4 through HTTP on PostgreSQL: the terms of a project and of its organisation. Who reads and who changes them,
 * another organisation, one row of a word and language in each list, two people who edit one term, the limits, the
 * switch, the audit and activity rows (never a word), the agent's proposals, what the checks route says about a
 * document ("Client" is marked; code and an exception are not) and the words two documents define in two ways. Run by
 * `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SPEC_TERM_LIMITS, SpecTerm, SpecTermList, SpecTermMeanings, type SpecChecksResult } from '@nexgile/platform-client'
import { changeFlag } from '../../flags/store.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { proposeTerms, usableTerms } from '../terms.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'orgAdmin' | 'orgEditor' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'terms')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.orgAdmin = c.members.A.admin
  P.orgEditor = c.members.A.editor
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`terms-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
})

let keys = 0
const nextKey = () => `TR${(++keys).toString(36).toUpperCase().padStart(3, '0')}`

/** A private project of A owned by `owner`, with a person of each other role. */
async function aProject(): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Terms', key: nextKey(), description: 'DSI-4', visibility: 'private' })
      for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, who)
      return project.id
    },
    { userId: P.owner.userId },
  )
}

const terms = (projectId: string) => `${org()}/spec-projects/${projectId}/terms`
const orgTerms = (orgId = A) => `${org(orgId)}/spec-terms`
const CUSTOMER = { term: 'customer', meaning: 'Someone who buys from us.', allowed: ['buyer'], avoid: ['client'], exceptions: ['HTTP client'] }
/** What a save sends of a term the server answered. */
const bodyOf = ({ term, meaning, allowed, avoid, exceptions, codeName, language, state, ownerUserId, revision }: SpecTerm) => ({ term, meaning, allowed, avoid, exceptions, codeName, language, state, ownerUserId, revision })
const clearOrg = () => w.t.admin`delete from spec_terms where org_id = ${A} and project_id is null`

async function newSpec(projectId: string, name: string, requirements: string): Promise<{ id: string; documentId: string }> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name, type: 'feature' })
  expect(res.status).toBe(201)
  const documentId = (res.body.documents as Array<{ id: string; kind: string }>).find((d) => d.kind === 'requirements')!.id
  await w.t.admin`update spec_documents set markdown = ${requirements}, markdown_sha256 = ${new Bun.CryptoHasher('sha256').update(requirements).digest('hex')}, size_bytes = ${Buffer.byteLength(requirements)}, revision = revision + 1 where id = ${documentId}`
  return { id: res.body.id as string, documentId }
}

describe('the list of a project', () => {
  test('editors add, save and delete terms; commenters and viewers read them; nobody else sees the project', async () => {
    const projectId = await aProject()
    const added = await w.call(P.editor, 'POST', terms(projectId), CUSTOMER)
    expect(added.status).toBe(201)
    const term = SpecTerm.parse(added.body)
    expect(term).toMatchObject({ scope: 'project', ...CUSTOMER, codeName: null, language: 'en', state: 'agreed', source: 'person', revision: 1, updatedBy: P.editor.userId })

    for (const who of ['owner', 'admin', 'editor', 'commenter', 'viewer'] as const) {
      const list = await w.call(P[who], 'GET', terms(projectId))
      expect([who, list.status]).toEqual([who, 200])
      expect(SpecTermList.parse(list.body)).toMatchObject({ enabled: true, items: [{ id: term.id }] })
    }
    for (const who of ['commenter', 'viewer'] as const) {
      expect((await w.call(P[who], 'POST', terms(projectId), { term: 'order' })).status).toBe(403)
      expect((await w.call(P[who], 'PUT', `${terms(projectId)}/${term.id}`, bodyOf(term))).status).toBe(403)
      expect((await w.call(P[who], 'DELETE', `${terms(projectId)}/${term.id}`)).status).toBe(403)
    }
    // a member of the organisation without a role in the private project, and another organisation
    for (const who of ['orgEditor', 'outsider'] as const) {
      expect((await w.call(P[who], 'GET', terms(projectId))).status).toBe(404)
      expect((await w.call(P[who], 'DELETE', `${terms(projectId)}/${term.id}`)).status).toBe(404)
    }

    const saved = await w.call(P.admin, 'PUT', `${terms(projectId)}/${term.id}`, { ...bodyOf(term), meaning: 'A person or company with an order.', codeName: 'Customer', ownerUserId: P.viewer.userId })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({ meaning: 'A person or company with an order.', codeName: 'Customer', ownerUserId: P.viewer.userId, revision: 2, updatedBy: P.admin.userId })
    expect((await w.call(P.editor, 'DELETE', `${terms(projectId)}/${term.id}`)).status).toBe(204)
    expect((await w.call(P.editor, 'DELETE', `${terms(projectId)}/${term.id}`)).status).toBe(404)
    expect((await w.call(P.editor, 'GET', terms(projectId))).body.items).toEqual([])
  })

  test('two people edit one term: the second is told, and nothing is overwritten', async () => {
    const projectId = await aProject()
    const term = SpecTerm.parse((await w.call(P.editor, 'POST', terms(projectId), CUSTOMER)).body)
    expect((await w.call(P.editor, 'PUT', `${terms(projectId)}/${term.id}`, { ...bodyOf(term), meaning: 'First.' })).status).toBe(200)
    const second = await w.call(P.admin, 'PUT', `${terms(projectId)}/${term.id}`, { ...bodyOf(term), meaning: 'Second.' })
    expect(second.status).toBe(409)
    expect(second.body.error).toMatchObject({ code: 'stale_revision', details: { revision: 2 } })
    // the same save again changes nothing and is no conflict (a retry after a lost answer)
    expect((await w.call(P.editor, 'PUT', `${terms(projectId)}/${term.id}`, { ...bodyOf(term), meaning: 'First.' })).body).toMatchObject({ meaning: 'First.', revision: 2 })
  })

  test('one row of a word and language; words are stored once and trimmed; what makes no sense is refused', async () => {
    const projectId = await aProject()
    const first = await w.call(P.editor, 'POST', terms(projectId), { term: ' Customer  account ', allowed: ['customer account', 'account', 'Account'], avoid: ['  client  account'] })
    expect(first.body).toMatchObject({ term: 'Customer account', allowed: ['account'], avoid: ['client account'], meaning: '' })
    const again = await w.call(P.editor, 'POST', terms(projectId), { term: 'CUSTOMER ACCOUNT' })
    expect(again.status).toBe(409)
    expect(again.body.error).toMatchObject({ code: 'name_taken', details: { reason: 'term_taken', termId: first.body.id } })
    expect((await w.call(P.editor, 'POST', terms(projectId), { term: 'Customer account', language: 'de' })).status).toBe(201)
    const other = SpecTerm.parse((await w.call(P.editor, 'POST', terms(projectId), { term: 'order' })).body)
    expect((await w.call(P.editor, 'PUT', `${terms(projectId)}/${other.id}`, { ...bodyOf(other), term: 'customer account' })).body.error.code).toBe('name_taken')

    for (const body of [
      {},
      { term: '' },
      { term: '   ' },
      { term: '++' },
      { term: 'x'.repeat(SPEC_TERM_LIMITS.wordChars + 1) },
      { term: 'two\nlines' },
      { term: 'turned \u202Eround' },
      { term: 'x', language: 'es' },
      { term: 'x', state: 'final' },
      { term: 'x', meaning: 'm'.repeat(SPEC_TERM_LIMITS.meaningChars + 1) },
      { term: 'x', avoid: Array.from({ length: SPEC_TERM_LIMITS.words + 1 }, (_, i) => `w${i}`) },
      { term: 'x', avoid: ['X'] },
      { term: 'x', allowed: ['y'], avoid: ['Y'] },
      { term: 'x', ownerUserId: P.outsider.userId },
      { term: 'x', note: 'unknown key' },
    ]) {
      const res = await w.call(P.editor, 'POST', terms(projectId), body)
      expect([JSON.stringify(body).slice(0, 60), res.status, res.body.error.code]).toEqual([JSON.stringify(body).slice(0, 60), 400, 'validation_failed'])
    }
    // other scripts, emoji, quotes and the longest allowed
    const long = { term: 'お客様 "quoted" \\ 😀', meaning: 'm'.repeat(SPEC_TERM_LIMITS.meaningChars), avoid: Array.from({ length: SPEC_TERM_LIMITS.words }, (_, i) => `${'w'.repeat(SPEC_TERM_LIMITS.wordChars - 3)}, ${String.fromCharCode(97 + i)}`) }
    expect((await w.call(P.editor, 'POST', terms(projectId), long)).body).toMatchObject(long)
  })

  test('a repeated create with the same key answers the first term', async () => {
    const projectId = await aProject()
    const headers = { 'idempotency-key': crypto.randomUUID() }
    const [a, b] = [await w.call(P.editor, 'POST', terms(projectId), CUSTOMER, headers), await w.call(P.editor, 'POST', terms(projectId), CUSTOMER, headers)]
    expect([a.status, b.status, b.body.id]).toEqual([201, 201, a.body.id])
  })

  test('at most 500 terms', async () => {
    const projectId = await aProject()
    await w.t.admin`insert into spec_terms (id, org_id, project_id, term, term_key, language, state, source)
      select gen_random_uuid(), ${A}, ${projectId}, 'word ' || n, 'word ' || n, 'en', 'agreed', 'person' from generate_series(1, ${SPEC_TERM_LIMITS.perList}) n`
    const over = await w.call(P.editor, 'POST', terms(projectId), CUSTOMER)
    expect(over.status).toBe(422)
    expect(over.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'terms_per_project', max: SPEC_TERM_LIMITS.perList } })
    expect((await w.call(P.editor, 'GET', terms(projectId))).body.items).toHaveLength(SPEC_TERM_LIMITS.perList)
  })
})

describe("the organisation's list", () => {
  test('owners and admins change it, every member reads it, and it is the base of every project', async () => {
    await clearOrg()
    const added = await w.call(P.orgAdmin, 'POST', orgTerms(), CUSTOMER)
    expect(added.status).toBe(201)
    expect(added.body).toMatchObject({ scope: 'organisation', term: 'customer' })
    expect((await w.call(P.orgEditor, 'GET', orgTerms())).body.items).toHaveLength(1)
    expect((await w.call(P.orgEditor, 'POST', orgTerms(), { term: 'order' })).status).toBe(403)
    expect((await w.call(P.orgEditor, 'DELETE', `${orgTerms()}/${added.body.id}`)).status).toBe(403)
    expect((await w.call(P.outsider, 'GET', orgTerms())).status).toBe(404)

    const projectId = await aProject()
    expect((await w.call(P.viewer, 'GET', terms(projectId))).body.items).toMatchObject([{ id: added.body.id, scope: 'organisation' }])
    // the project's own definition of the word counts there, and only there
    const own = await w.call(P.editor, 'POST', terms(projectId), { term: 'Customer', meaning: 'A school.', avoid: ['pupil'] })
    expect(own.status).toBe(201)
    const usable = (id: string) => w.t.db.withOrg(A, (tx) => usableTerms(tx, { flagEnabled: () => true }, id), { userId: P.owner.userId })
    expect((await usable(projectId)).map((t) => t.meaning)).toEqual(['A school.'])
    expect((await usable(await aProject())).map((t) => t.meaning)).toEqual(['Someone who buys from us.'])
    // an organisation's term is not changed through a project
    expect((await w.call(P.editor, 'DELETE', `${terms(projectId)}/${added.body.id}`)).status).toBe(404)
    expect((await w.call(P.orgAdmin, 'DELETE', `${orgTerms()}/${own.body.id}`)).status).toBe(404)
    expect((await w.call(P.owner, 'DELETE', `${orgTerms()}/${added.body.id}`)).status).toBe(204)
  })
})

test('the audit log and the activity say what happened, never a word', async () => {
  await clearOrg()
  const projectId = await aProject()
  const term = SpecTerm.parse((await w.call(P.editor, 'POST', terms(projectId), { ...CUSTOMER, term: 'zebracorn' })).body)
  await w.call(P.editor, 'PUT', `${terms(projectId)}/${term.id}`, { ...bodyOf(term), meaning: 'A striped one.', state: 'proposed' })
  await w.call(P.editor, 'DELETE', `${terms(projectId)}/${term.id}`)
  const orgTerm = await w.call(P.orgAdmin, 'POST', orgTerms(), { term: 'zebracorn', language: 'fr' })
  await w.call(P.orgAdmin, 'DELETE', `${orgTerms()}/${orgTerm.body.id}`)
  const audit = (await w.t.admin`select action, target_type as target, target_id as id, details from audit_events where org_id = ${A} and target_id in (${term.id}, ${orgTerm.body.id})`) as Array<{ action: string; target: string; details: Record<string, unknown> }>
  audit.sort((a, b) => (a.action < b.action ? -1 : 1))
  expect(audit.map((a) => [a.action, a.target, a.details])).toEqual([
    ['specs.org_term.created', 'spec_term', { language: 'fr', state: 'agreed' }],
    ['specs.org_term.deleted', 'spec_term', { language: 'fr', state: 'agreed' }],
    ['specs.term.created', 'spec_term', { project_id: projectId, language: 'en', state: 'agreed' }],
    ['specs.term.deleted', 'spec_term', { project_id: projectId, language: 'en', state: 'proposed' }],
    ['specs.term.updated', 'spec_term', { project_id: projectId, language: 'en', state: 'proposed', fields: ['meaning', 'state'] }],
  ])
  const activity = (await w.t.admin`select verb, data from spec_activity where project_id = ${projectId} and object_id = ${term.id} order by id`) as Array<{ verb: string }>
  expect(activity.map((a) => a.verb)).toEqual(['specs.term.created', 'specs.term.updated', 'specs.term.deleted'])
  expect(JSON.stringify([audit, activity])).not.toMatch(/zebracorn|striped/)
})

test('while the switch specs.terms is off the list says so, nothing changes and nothing uses the terms', async () => {
  await clearOrg()
  const projectId = await aProject()
  const term = SpecTerm.parse((await w.call(P.editor, 'POST', terms(projectId), CUSTOMER)).body)
  const spec = await newSpec(projectId, 'Switch', '# Switch\n\nThe client pays.\n')
  const hints = async () => ((await w.call(P.viewer, 'GET', `${org()}/specs/${spec.id}/checks`)).body as SpecChecksResult).findings.filter((f) => f.source === 'terms').length
  const setFlag = async (on: boolean) => {
    await changeFlag(w.t.db, 'specs.terms', () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'DSI-4 test' })
    await w.deps.flags.refresh()
  }
  expect(await hints()).toBe(1)
  await setFlag(false)
  try {
    expect((await w.call(P.editor, 'GET', terms(projectId))).body).toMatchObject({ enabled: false, items: [{ id: term.id }] })
    expect((await w.call(P.orgAdmin, 'GET', orgTerms())).body).toEqual({ enabled: false, items: [] })
    for (const res of [
      await w.call(P.editor, 'POST', terms(projectId), { term: 'order' }),
      await w.call(P.editor, 'PUT', `${terms(projectId)}/${term.id}`, bodyOf(term)),
      await w.call(P.editor, 'DELETE', `${terms(projectId)}/${term.id}`),
      await w.call(P.editor, 'GET', `${org()}/spec-projects/${projectId}/term-meanings`),
      await w.call(P.orgAdmin, 'POST', orgTerms(), { term: 'order' }),
    ]) {
      expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
    }
    expect(await hints()).toBe(0)
  } finally {
    await setFlag(true)
  }
  expect(await hints()).toBe(1)
})

describe('what the documents say', () => {
  test('the checks mark "Client" in a text about customers, and neither code nor "HTTP client"; the agreed terms only', async () => {
    await clearOrg()
    const projectId = await aProject()
    const text = ['# Requirements', '', 'The Client pays for an order. An HTTP client sends it.', '', '```ts', 'const client = 1', '```', '', '## Terminology', '', '- **customer**: A visitor.', ''].join('\n')
    const spec = await newSpec(projectId, 'Orders', text)
    const found = async () => {
      const res = await w.call(P.viewer, 'GET', `${org()}/specs/${spec.id}/checks`)
      expect(res.status).toBe(200)
      return (res.body as SpecChecksResult).findings.filter((f) => f.source === 'terms')
    }
    expect(await found()).toEqual([])
    const term = SpecTerm.parse((await w.call(P.editor, 'POST', terms(projectId), { ...CUSTOMER, state: 'proposed' })).body)
    expect(await found()).toEqual([])
    await w.call(P.editor, 'PUT', `${terms(projectId)}/${term.id}`, { ...bodyOf(term), state: 'agreed' })
    expect(await found()).toEqual([
      { code: 'SPEC_TERM', source: 'terms', severity: 'info', file: 'requirements', line: 3, message: 'Client: this project says customer.', messageKey: 'specs.terms.checks.avoid', values: { found: 'Client', term: 'customer' }, column: 5, length: 6, replacement: 'Customer' },
      { code: 'SPEC_TERM_MEANING', source: 'terms', severity: 'info', file: 'requirements', line: 11, message: "The project's terms give customer another meaning: Someone who buys from us.", messageKey: 'specs.terms.checks.meaning', values: { term: 'customer', meaning: 'Someone who buys from us.' }, column: 5, length: 8 },
    ])
  })

  test('two meanings of "account" in two documents are listed for a decision', async () => {
    await clearOrg()
    const projectId = await aProject()
    const billing = await newSpec(projectId, 'Billing', '# Billing\n\n## Terminology\n\n- **Account**: The books of one customer.\n- **Invoice**: A bill.\n')
    const login = await newSpec(projectId, 'Sign in', '# Sign in\n\n## Glossary\n\n| Word | Meaning |\n| --- | --- |\n| account | A sign-in with a password. |\n| Invoice | a bill |\n')
    const gone = await newSpec(projectId, 'Gone', '# Gone\n\n## Terminology\n\n- **Account**: Deleted.\n')
    expect((await w.call(P.owner, 'DELETE', `${org()}/specs/${gone.id}`)).status).toBeLessThan(300)
    const read = async () => SpecTermMeanings.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/term-meanings`)).body)
    const meanings = await read()
    expect(meanings).toMatchObject({ omitted: 0, documents: 2, moreDocuments: false })
    expect(meanings.items.map((i) => [i.word.toLowerCase(), i.differs, i.termId, i.meanings.length])).toEqual([
      ['account', true, null, 2],
      ['invoice', false, null, 1],
    ])
    const account = meanings.items[0]!
    expect(new Map(account.meanings.map((m) => [m.meaning, m.documents.map((d) => [d.documentId, d.specId, d.line])]))).toEqual(
      new Map([
        ['The books of one customer.', [[billing.documentId, billing.id, 5]]],
        ['A sign-in with a password.', [[login.documentId, login.id, 7]]],
      ]),
    )
    // decided: the list has one meaning, and the document that says otherwise still differs
    const term = await w.call(P.editor, 'POST', terms(projectId), { term: 'Invoice', meaning: 'A request for money.' })
    expect((await read()).items.map((i) => [i.word.toLowerCase(), i.differs, i.termId])).toEqual([
      ['account', true, null],
      ['invoice', true, term.body.id],
    ])
    expect((await w.call(P.outsider, 'GET', `${org()}/spec-projects/${projectId}/term-meanings`)).status).toBe(404)
  })

  test('a section called 术语 or 用語集 is read like one called Terminology', async () => {
    await clearOrg()
    const projectId = await aProject()
    const chinese = await newSpec(projectId, 'Orders', '# 订单\n\n## 术语\n\n- **顾客**：在商城下单的人。\n')
    const japanese = await newSpec(projectId, 'Stock', '# 在庫\n\n## 用語集\n\n| 用語 | 意味 |\n| --- | --- |\n| 顾客 | 付过款的人 |\n')
    // a heading that only begins like one is none, as for the reader
    await newSpec(projectId, 'Other', '# Other\n\n## 术语和缩写的来源\n\n- **缩写**：不是术语。\n')
    const meanings = SpecTermMeanings.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/term-meanings`)).body)
    expect(meanings).toMatchObject({ omitted: 0, moreDocuments: false })
    expect(meanings.items.map((i) => [i.word, i.differs, i.termId])).toEqual([['顾客', true, null]])
    expect(new Map(meanings.items[0]!.meanings.map((m) => [m.meaning, m.documents.map((d) => d.documentId)]))).toEqual(
      new Map([
        ['在商城下单的人。', [chinese.documentId]],
        ['付过款的人', [japanese.documentId]],
      ]),
    )
  })
})

test('a term without a language has that of its meaning, else that of the project, so that its endings are found in a document', async () => {
  const projectId = await aProject()
  const standard = `${org()}/spec-projects/${projectId}/writing-standard`
  const now = await w.call(P.admin, 'GET', standard)
  expect((await w.call(P.admin, 'PUT', standard, { ...now.body, language: 'de' })).status).toBe(200)
  const add = async (body: object) => (await w.call(P.editor, 'POST', terms(projectId), body)).body
  expect(await add({ term: 'Rückerstattung', avoid: ['Rückzahlung'] })).toMatchObject({ language: 'de' })
  expect(await add({ term: 'Order', meaning: 'What the customer has bought and paid for in the shop.' })).toMatchObject({ language: 'en' })
  expect(await add({ term: 'Beleg', language: 'en' })).toMatchObject({ language: 'en' })
  // the organisation's list belongs to no project: English, unless the meaning says another
  await clearOrg()
  expect((await w.call(P.owner, 'POST', orgTerms(), { term: 'Quittung' })).body).toMatchObject({ language: 'en' })
  expect((await w.call(P.owner, 'POST', orgTerms(), { term: 'Kasse', meaning: 'Der Ort, an dem die Käuferin bezahlt.' })).body).toMatchObject({ language: 'de' })

  const spec = await newSpec(projectId, 'Erstattung', '# Anforderungen\n\n## Einleitung\n\nAlle Rückzahlungen werden geprüft.\n')
  const checks = (await w.call(P.editor, 'GET', `${org()}/documents/${spec.documentId}/checks`)).body as SpecChecksResult
  expect(checks.findings.filter((f) => f.code === 'SPEC_TERM').map((f) => f.message)).toEqual([expect.stringContaining('Rückerstattung')])

  // the agent's too; and a word of the list is not proposed again in another language because the agent said none
  const proposed = await w.t.db.withOrg(
    A,
    (tx) => proposeTerms(tx, sctx, { userId: P.editor.userId, source: 'agent' }, projectId, ['Prüfer', 'Beleg', 'KASSE'].map((term) => ({ term, meaning: '', allowed: [], avoid: [], exceptions: [], codeName: null }))),
    { userId: P.editor.userId },
  )
  expect(proposed.map((t) => t.result)).toEqual(['added', 'exists', 'exists'])
  expect((await w.call(P.editor, 'GET', terms(projectId))).body.items.find((t: SpecTerm) => t.term === 'Prüfer')).toMatchObject({ language: 'de', state: 'proposed' })
  await clearOrg()
})

test("the agent's proposals wait for a person, and leave the words of both lists alone", async () => {
  await clearOrg()
  await w.call(P.orgAdmin, 'POST', orgTerms(), CUSTOMER)
  const projectId = await aProject()
  const agent = { userId: P.editor.userId, source: 'agent' as const }
  const body = { meaning: 'M.', allowed: [], avoid: [], exceptions: [], codeName: null, language: 'en' as const }
  const propose = (...words: string[]) => w.t.db.withOrg(A, (tx) => proposeTerms(tx, sctx, agent, projectId, words.map((term) => ({ ...body, term }))), { userId: P.editor.userId })
  expect((await propose('Order', 'CUSTOMER', 'order')).map((t) => t.result)).toEqual(['added', 'exists', 'exists'])
  const listed = SpecTermList.parse((await w.call(P.editor, 'GET', terms(projectId))).body).items
  expect(listed.map((t) => [t.term, t.scope, t.state, t.source])).toEqual([
    ['Order', 'project', 'proposed', 'agent'],
    ['customer', 'organisation', 'agreed', 'person'],
  ])
  const usable = await w.t.db.withOrg(A, (tx) => usableTerms(tx, { flagEnabled: () => true }, projectId), { userId: P.owner.userId })
  expect(usable.map((t) => t.term)).toEqual(['customer'])
  // words that a document defines in one line are a term each: no text writes them so, and no reader would see a meaning
  expect((await propose('AUTN, RAND, XRES', 'OP / OPc', 'Read/write split', 'HSS (home subscriber server, 4G)')).map((t) => t.result)).toEqual(['several', 'several', 'added', 'added'])
})
