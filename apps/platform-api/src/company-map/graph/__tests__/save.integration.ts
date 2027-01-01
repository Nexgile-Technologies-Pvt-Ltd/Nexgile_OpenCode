/**
 * Everything that somebody changed in the graph is saved with one press (GRF-2 #2452, docs/cloud/company-map-graph.md; docs/security/company-map.md: C2, C3, S1, S2): all of it or nothing, with
 * the same rights as in the form, and nobody approves what they wrote.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { around, type Choices, joined, joinStep, keyOf, type MapText, type MapTexts, mapAfter, netOf, NO_WORK, only, sentOf, type Step, done, takeOutStep } from '@nexgile/agent-ontology/edit'
import { COMPANY_MAP_LIMITS, CompanyMapEntry, CompanyMapGraphSaved, CompanyMapGraphTexts, type CompanyMapGraphSave, type CompanyMapGraphText, type CompanyMapKind } from '@nexgile/platform-client'
import { createOrg, type Person, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import { companyWorld, type CompanyWorld, from, keyOf as partsOfKey, WORDS } from '../../__tests__/company-world.ts'

let m: CompanyWorld
beforeAll(async () => {
  m = await companyWorld('save')
  await m.source('CRM')
  await m.source('HR Vault', [])
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)
afterEach(async () => {
  // the limits are per minute
  m.w.clock.now += 61_000
  for (const table of ['company_map_decisions', 'company_map_entries', 'company_map_texts']) await m.w.t.admin.unsafe(`delete from ${table} where org_id = '${m.c.orgA.id}'`)
})

type Line = CompanyMapGraphSave['entries'][number]
const send = (entries: readonly Line[], who: Person = m.editor, more: Partial<CompanyMapGraphSave> = {}, headers: Record<string, string> = {}) => m.w.call(who, 'POST', m.url('/graph/changes'), { entries, ...more }, headers)
async function save(entries: readonly Line[], who?: Person, more?: Partial<CompanyMapGraphSave>): Promise<CompanyMapGraphSaved> {
  const answer = await send(entries, who, more)
  expect([answer.status, answer.text.slice(0, 900)]).toEqual([200, expect.any(String)])
  return CompanyMapGraphSaved.parse(answer.body)
}
const told = ({ entries }: CompanyMapGraphSaved): Record<string, string> => Object.fromEntries(entries.map(({ kind, id, became }) => [`${kind}/${id}`, became]))
const crm = { source: from('crm') }
/** A rule about money, which somebody approves by itself. */
const REFUND = {
  source: undefined, output: { type: 'object', properties: { amount: { type: 'string', format: 'decimal', currency: 'EUR' } }, required: ['amount'] },
  table: { fits: 'one', rows: [{ id: 'paid', when: { paid: true }, then: { amount: '20.00' } }, { id: 'open', when: { paid: false }, then: { amount: '0.00' } }] },
}
const END = { title: 'Customer', isThing: false, places: [{ source: 'crm', table: 'crm.customers', columns: ['number'], key: ['number'] }] }
const make = (key: string, content: Record<string, unknown> = {}): Line => { const { kind, id } = partsOfKey(key); return { do: 'make', kind, id, content: { ...(kind === 'word' ? { title: `Word ${id}`, description: 'What people say for it.' } : WORDS[kind](id)), ...crm, ...content } } }
const takeOut = ({ kind, id, revision }: Pick<CompanyMapEntry, 'kind' | 'id' | 'revision'>): Line => ({ do: 'take_out', kind, id, revision })
const change = ({ kind, id, revision, content }: Pick<CompanyMapEntry, 'kind' | 'id' | 'revision' | 'content'>, next: Record<string, unknown>): Line => ({ do: 'change', kind, id, revision, content: { ...content, ...next } })
const texts = async (of: string, who: Person = m.editor): Promise<CompanyMapGraphText[]> => {
  const answer = await m.w.call(who, 'GET', m.url(`/graph/texts?of=${encodeURIComponent(of)}`))
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  return CompanyMapGraphTexts.parse(answer.body).entries
}
const mapOf = (entries: readonly CompanyMapGraphText[]): MapTexts => new Map(entries.map((text) => [keyOf(text), text as MapText]))
const revisionsIn = (entries: readonly CompanyMapGraphText[]) => (key: string) => entries.find((text) => keyOf(text) === key)!.revision
const audits = async (action: string) => (await m.w.t.admin`select details->>'entry' as entry, actor_id as who from audit_events where org_id = ${m.c.orgA.id} and action = ${action} order by occurred_at, id`) as unknown as Array<{ entry: string; who: string }>
const version = async () => ((await m.w.t.admin`select coalesce(max(version), 0)::int as n from company_map_versions where org_id = ${m.c.orgA.id}`)[0] as { n: number }).n
const everything = async () => m.w.t.admin`select kind, entry_id, state, revision, digest, leaving from company_map_entries where org_id = ${m.c.orgA.id} order by kind, entry_id`

describe('one press', () => {
  test('whoever writes gets drafts of everything that they made and changed, and what counts stays as it was until somebody decides', async () => {
    const customer = await m.addApproved('object/customer', crm)
    await m.addApproved('object/invoice', crm)
    const draft = await m.add('word/buyer', { stands_for: undefined, ...crm })
    const before = await version()
    const saved = await save([
      make('link/invoice-to-customer'), make('number/net-sales'), change(customer, { title: 'Buyer' }), takeOut(draft),
    ], m.editor, { note: 'From the picture.' })
    expect(told(saved)).toEqual({ 'link/invoice-to-customer': 'draft', 'number/net-sales': 'draft', 'object/customer': 'draft', 'word/buyer': 'out' })
    expect([saved.version, await version()]).toEqual([null, before])
    for (const { kind, id, revision } of saved.entries) expect((await m.entry(`${kind}/${id}`)).revision).toBe(revision)
    const now = await m.entry('object/customer')
    expect([now.state, now.content.title, now.approved?.changes.map(({ path }) => path.join('.')), now.counts]).toEqual(['draft', 'Buyer', ['title'], true])
    expect((await m.entry('object/customer', m.viewer)).content.title).toBe('Object customer')
    expect((await m.entry('number/net-sales')).owner).toBe(`person:${m.editor.userId}`)
    // one row of the audit log for each entry, by this person
    expect((await audits('company_map.entry_written')).filter(({ entry }) => /invoice-to-customer|net-sales/.test(entry))).toEqual([{ entry: 'link/invoice-to-customer', who: m.editor.userId }, { entry: 'number/net-sales', who: m.editor.userId }])
    expect((await audits('company_map.entry_changed')).map(({ entry }) => entry)).toContain('object/customer')
    expect((await audits('company_map.entry_taken_out')).map(({ entry }) => entry)).toContain('word/buyer')
  })

  test('the file is the same, byte for byte, as when somebody writes the same in the form', async () => {
    const one = await m.add('object/customer', { ...crm, title: 'Customer' })
    await save([change(one, { title: 'Buyer', description: 'Whoever bought something.\nAlso once.' }), make('number/customers', { title: 'Customers', object: 'customer', formula: 'count()', unit: undefined, day: undefined })])
    const read = async () => m.w.t.admin`select kind, entry_id, content::text as content, digest, title, owner, sources::text, words, names, own, needs_before, area, state from company_map_entries where org_id = ${m.c.orgA.id} order by kind`
    const byGraph = await read()
    await m.w.t.admin`delete from company_map_entries where org_id = ${m.c.orgA.id}`
    const again = await m.add('object/customer', { ...crm, title: 'Customer' })
    const patched = await m.w.call(m.editor, 'PUT', m.url('/entries/object/customer'), { revision: again.revision, content: { ...again.content, title: 'Buyer', description: 'Whoever bought something.\nAlso once.' } })
    expect(patched.status).toBe(200)
    await m.add('number/customers', { title: 'Customers', object: 'customer', formula: 'count()', unit: undefined, day: undefined, ...crm })
    expect([...(await read())]).toEqual([...byGraph])
  })

  test('nobody approves what they wrote, also not with the right to approve and also not when they ask for it', async () => {
    const saved = await save([make('object/customer'), make('word/client')], m.admin, { approve: true })
    expect(saved.entries.map(({ became, why }) => [became, why])).toEqual([['draft', 'you_wrote'], ['draft', 'you_wrote']])
    expect(saved.version).toBeNull()
    const byEditor = await save([make('object/order')], m.editor, { approve: true })
    expect(byEditor.entries[0]).toMatchObject({ became: 'draft', why: 'no_right' })
  })

  test('who is alone saves one version of everything that they may approve together; an amount of money is approved by itself', async () => {
    const single = await m.w.signIn(uniqueEmail('single'))
    const { id } = await createOrg(m.w, single, 'One Person', `one-person-${Date.now().toString(36)}`)
    const url = (rest: string) => m.url(rest, id)
    const all = [make('object/customer', { source: undefined }), make('thing/customer', { in: { erp: { object: 'customer', key: 'number' } }, leading: 'erp', source: undefined }), make('word/client', { stands_for: { thing: 'customer' }, source: undefined }), make('rule/refund', REFUND)]
    const press = async (entries: readonly Line[], approve: boolean) => { const answer = await m.w.call(single, 'POST', url('/graph/changes'), { entries, approve }); expect([answer.status, answer.text.slice(0, 600)]).toEqual([200, expect.any(String)]); return CompanyMapGraphSaved.parse(answer.body) }
    const saved = await press(all, true)
    expect(told(saved)).toEqual({ 'object/customer': 'counts', 'thing/customer': 'counts', 'word/client': 'counts', 'rule/refund': 'draft' })
    expect(saved.entries.find(({ kind }) => kind === 'rule')?.why).toBe('alone')
    expect(saved.version?.number).toBe(1)
    const read = async (key: string) => CompanyMapEntry.parse((await m.w.call(single, 'GET', url(`/entries/${key}`))).body)
    // by itself it counts, with its own version
    const rule = await read('rule/refund')
    expect([rule.problems, rule.alone]).toEqual([[], 'money'])
    const alone = await press([change(rule, { description: 'How much somebody gets back.' })], true)
    expect([alone.entries.map(({ became, why }) => [became, why]), alone.version?.number]).toEqual([[['counts', null]], 2])
    // without the wish they stay drafts
    expect(told(await press([change(await read('object/customer'), { title: 'Buyer' })], false))).toEqual({ 'object/customer': 'draft' })
  })

  test('what says the same as before is no change: no new revision, no row of the audit log', async () => {
    const one = await m.add('object/customer', crm)
    const rows = (await audits('company_map.entry_changed')).length
    const saved = await save([change(one, {})])
    expect(saved.entries).toEqual([{ kind: 'object', id: 'customer', was: null, became: 'same', revision: one.revision, why: null }])
    expect((await audits('company_map.entry_changed')).length).toBe(rows)
  })
})

describe('what goes out', () => {
  test('whoever does not decide about what counts only wants it out; it counts on until somebody decides, who can also keep it', async () => {
    const customer = await m.addApproved('object/customer', crm)
    const before = await version()
    expect(told(await save([takeOut(customer)], m.editor, { note: 'Nobody uses it.' }))).toEqual({ 'object/customer': 'leaving' })
    expect(await version()).toBe(before)
    const now = await m.entry('object/customer')
    expect([now.state, now.counts, now.leave]).toEqual(['approved', true, { by: { id: m.editor.userId, name: expect.any(String) } as never, byCode: false, at: expect.any(String), note: 'Nobody uses it.' }])
    // it stands among what waits for a decision, for those who decide and those who write, and nobody else hears of it
    expect((await m.list('?state=open')).entries).toMatchObject([{ id: 'customer', leaving: true }])
    expect((await m.list('?state=approved', m.viewer)).entries).toMatchObject([{ id: 'customer', leaving: false }])
    expect((await m.entry('object/customer', m.viewer)).leave).toBeNull()
    const inGraph = async (who: Person) => ((await m.w.call(who, 'GET', m.url('/graph'))).body as { entries: { id: string; leaving?: true }[] }).entries.find(({ id }) => id === 'customer')
    expect([(await inGraph(m.editor))?.leaving, (await inGraph(m.owner))?.leaving, await inGraph(m.viewer)]).toEqual([true, true, expect.not.objectContaining({ leaving: true })])
    // wanting it out again changes nothing
    expect(told(await save([takeOut(now)]))).toEqual({ 'object/customer': 'leaving' })
    expect((await m.entry('object/customer')).revision).toBe(now.revision)
    await m.decide('object/customer', { decision: 'keep', revision: now.revision })
    const kept = await m.entry('object/customer')
    expect([kept.leave, kept.counts]).toEqual([null, true])
    expect((await m.refused(m.send('object/customer', { decision: 'keep', revision: kept.revision }))).reason).toBe('not_leaving')
    await m.decide('object/customer', { decision: 'want_out', revision: kept.revision }, m.editor)
    await m.decide('object/customer', { decision: 'take_out', revision: (await m.entry('object/customer')).revision })
    expect((await m.entry('object/customer')).state).toBe('removed')
    expect(await version()).toBe(before + 1)
    expect((await audits('company_map.entry_wanted_out')).map(({ entry }) => entry)).toEqual(['object/customer', 'object/customer'])
    expect((await audits('company_map.entry_kept')).map(({ who }) => who)).toEqual([m.admin.userId])
  })

  test('whoever decides takes several out in one version, and what something that counts still names waits', async () => {
    const [customer, invoice] = [await m.addApproved('object/customer', crm), await m.addApproved('object/invoice', crm)]
    const link = await m.addApproved('link/paid', crm)
    const before = await version()
    // the page sends what hangs on it too, and somebody who does not is told
    const conflict = await m.refused(send([takeOut(customer)], m.admin))
    expect([conflict.reason, conflict.entries]).toEqual(['some', [{ kind: 'link', id: 'paid', reason: 'named' }]])
    // a change of the link that is a draft yet: for everybody it still leads to the customer
    const without = await save([change(link, { to: { object: 'invoice', fields: ['number'] } }), takeOut(customer)], m.admin)
    expect(told(without)).toEqual({ 'link/paid': 'draft', 'object/customer': 'leaving' })
    expect(await version()).toBe(before)
    const [linkNow, customerNow] = [await m.entry('link/paid'), await m.entry('object/customer')]
    expect(told(await save([takeOut(linkNow), takeOut(customerNow), takeOut(invoice)], m.admin))).toEqual({ 'link/paid': 'out', 'object/customer': 'out', 'object/invoice': 'out' })
    expect(await version()).toBe(before + 1)
    expect((await m.list('?state=approved')).entries).toEqual([])
  })

  test('the table with the currency of an amount goes when the text without it counts, and not before', async () => {
    const fields = (net: object) => ({ line_no: { type: 'integer', agents_may: ['show'] }, net: { type: 'string', format: 'decimal', ...net } })
    const invoice = await m.addApproved('object/invoice', crm)
    const line = await m.addApproved('object/invoice-line', { ...crm, key: ['line_no'], fields: fields({ currency_field: 'invoice.currency', agents_may: ['show', 'add_up'] }) })
    const saved = await save([change(line, { fields: fields({ agents_may: ['show'] }) }), takeOut(invoice)], m.admin)
    expect(told(saved)).toEqual({ 'object/invoice-line': 'draft', 'object/invoice': 'leaving' })
    await m.approve('object/invoice-line', m.owner)
    expect(told(await save([takeOut(await m.entry('object/invoice'))], m.admin))).toEqual({ 'object/invoice': 'out' })
  })

  test('a lookup keeps nothing from going: nobody can know whether its question is about the entry', async () => {
    const invoice = await m.addApproved('object/invoice', crm)
    await m.addApproved('example/count', crm)
    expect(told(await save([takeOut(invoice)], m.admin))).toEqual({ 'object/invoice': 'out' })
  })
})

describe('when it cannot be', () => {
  test('somebody else changed one of them: nothing is written, and each that is in the way is named with why', async () => {
    const [customer, invoice, order] = [await m.add('object/customer', crm), await m.add('object/invoice', crm), await m.add('object/order', crm)]
    await m.decide('object/customer', { decision: 'change', revision: customer.revision, content: { ...customer.content, title: 'Client' } }, m.admin)
    await m.decide('object/order', { decision: 'take_out', revision: order.revision }, m.admin)
    const before = [...(await everything())]
    const lines: Line[] = [change(customer, { title: 'Buyer' }), change(invoice, { title: 'Bill' }), takeOut(order), make('object/invoice'), make('word/new')]
    expect((await send(lines)).status).toBe(400)
    const conflict = await m.refused(send(lines.filter((line) => line.do !== 'make' || line.kind !== 'object')))
    expect(conflict.entries).toEqual([{ kind: 'object', id: 'customer', reason: 'changed' }, { kind: 'object', id: 'order', reason: 'taken_out' }])
    expect((await m.refused(send([make('object/invoice'), make('word/new')]))).entries).toEqual([{ kind: 'object', id: 'invoice', reason: 'taken' }])
    expect([...(await everything())]).toEqual(before)
  })

  test('what somebody does not see is as if it were not there: no entry, no id that is taken, no name', async () => {
    await m.addApproved('object/wages', { title: 'Wages of the board', source: from('hr-vault', 'hr.wages') }, m.owner)
    const [unseen, nowhere] = [await send([{ do: 'change', kind: 'object', id: 'wages', revision: 2, content: { title: 'Mine' } }]), await send([{ do: 'change', kind: 'object', id: 'nobody', revision: 2, content: { title: 'Mine' } }])]
    const same = (text: string) => text.replaceAll('nobody', 'wages').replace(/"requestId":"[^"]*"/, '')
    expect([unseen.status, same(unseen.text)]).toEqual([409, same(nowhere.text)])
    // an id that is taken by something that they do not see: the next one, and the others follow
    const saved = await save([make('object/wages', { title: 'Wages' }), make('number/pay', { object: 'wages' }), make('link/to-itself', { from: { object: 'wages', fields: ['customer'] }, to: { object: 'wages', fields: ['number'] } })])
    expect(saved.entries.map(({ id, was }) => [id, was])).toEqual([['wages-2', 'wages'], ['pay', null], ['to-itself', null]])
    expect((await m.entry('number/pay')).content.object).toBe('wages-2')
    expect((await m.entry('link/to-itself')).content).toMatchObject({ from: { object: 'wages-2' }, to: { object: 'wages-2' } })
    // naming it is naming nothing, and a source that is not for them is a source that nobody has
    const names = await send([make('number/secret', { object: 'wages' })])
    const noNames = await send([make('number/secret', { object: 'nobody' })])
    expect([names.status, same(names.text)]).toEqual([400, same(noNames.text)])
    const [theirs, none] = [await send([make('object/a', { source: from('hr-vault', 'hr.a') })]), await send([make('object/a', { source: from('no-vault', 'hr.a') })])]
    expect([theirs.status, theirs.text.replaceAll('hr-vault', 'no-vault').replace(/"requestId":"[^"]*"/, '')]).toEqual([none.status, none.text.replace(/"requestId":"[^"]*"/, '')])
    expect([unseen, nowhere, names, theirs].map(({ text }) => text).join()).not.toContain('Wages of the board')
  })

  test('a thing of which they see one half only is for somebody else to change', async () => {
    await m.addApproved('object/customer', crm)
    await m.addApproved('object/wages', { source: from('hr-vault', 'hr.wages') }, m.owner)
    await m.addApproved('thing/person', { in: { crm: { object: 'customer', key: 'number' }, 'hr-vault': { object: 'wages', key: 'number' } }, leading: 'crm', ...crm }, m.owner)
    const [seen] = (await texts('thing/person')).filter(({ kind }) => kind === 'thing')
    expect([seen?.more, Object.keys(seen!.content.in as object)]).toEqual([true, ['crm']])
    expect((await m.refused(send([{ do: 'change', kind: 'thing', id: 'person', revision: seen!.revision, content: { ...seen!.content, title: 'Somebody' } }]))).entries).toEqual([{ kind: 'thing', id: 'person', reason: 'more' }])
    expect((await m.refused(send([{ do: 'take_out', kind: 'thing', id: 'person', revision: seen!.revision }]))).entries).toEqual([{ kind: 'thing', id: 'person', reason: 'more' }])
  })

  test('what is wrong with one of them is said about this one, and nothing is written', async () => {
    const bad: Line[] = [make('object/customer'), make('object/order', { owner: 'person:nobody@acme.test' })]
    const answer = await send(bad)
    expect([answer.status, answer.body.error?.code]).toEqual([400, 'validation_failed'])
    expect((answer.body.error.details as Array<{ path: string }>).map(({ path }) => path)).toEqual(['body.entries.1.content.owner'])
    expect([...(await everything())]).toEqual([])
    // it names an entry that goes out with the same press
    const customer = await m.add('object/customer', crm)
    const names = await send([make('number/buyers', { object: 'customer' }), takeOut(customer)])
    expect([names.status, names.body.error.details]).toEqual([400, [{ path: 'body.entries.0.content', message: 'It names the object "customer", which goes out with the same save.' }]])
    for (const body of [{}, { entries: [] }, { entries: [{ do: 'approve', kind: 'object', id: 'customer' }] }, { entries: [takeOut(customer), takeOut(customer)] }, { entries: [takeOut(customer)], note: 'x'.repeat(COMPANY_MAP_LIMITS.note + 1) }, { entries: Array.from({ length: COMPANY_MAP_LIMITS.saved + 1 }, (_, n) => make(`word/w-${n}`)) }]) {
      const wrong = await m.w.call(m.editor, 'POST', m.url('/graph/changes'), body)
      expect([JSON.stringify(body).slice(0, 80), wrong.status, wrong.body.error.code]).toEqual([expect.any(String), 400, 'validation_failed'])
    }
  })

  test('without the right, for a token, for another organisation and with the switch off nothing is written', async () => {
    const customer = await m.addApproved('object/customer', crm)
    const before = [...(await everything())]
    const lines = [change(customer, { title: 'Buyer' })]
    expect((await send(lines, m.viewer)).status).toBe(403)
    expect((await send(lines, m.c.members.B.owner)).status).toBe(404)
    expect((await m.w.call(null, 'POST', m.url('/graph/changes'), { entries: lines })).status).toBe(401)
    for (const [who, status] of [[m.viewer, 403], [m.c.members.B.owner, 404]] as const) expect((await m.w.call(who, 'GET', m.url('/graph/texts?of=object/customer'))).status).toBe(status)
    await m.w.t.admin`update feature_flags set rules = ${{ enabled: false, percent: 0 }} where key = 'cloud.company_map'`
    await m.w.deps.flags.refresh()
    try {
      const off = [await send(lines, m.owner), await m.w.call(m.owner, 'GET', m.url('/graph/texts?of=object/customer')), await m.w.call(m.owner, 'POST', m.url('/graph/try-link'), { from: END, to: END })]
      expect(off.map(({ status, body }) => [status, body.error.code])).toEqual(Array.from({ length: 3 }, () => [403, 'feature_disabled']))
    } finally {
      await m.w.t.admin`update feature_flags set rules = ${{ enabled: true, percent: 100 }} where key = 'cloud.company_map'`
      await m.w.deps.flags.refresh()
    }
    expect([...(await everything())]).toEqual(before)
  })
})

describe('twice, and two people at once', () => {
  test('the same press that is sent again after a lost line writes nothing a second time, and gets the same answer', async () => {
    const lines = [make('object/customer'), make('number/customers', { object: 'customer' })]
    const headers = { 'Idempotency-Key': crypto.randomUUID() }
    const [one, other] = await Promise.all([send(lines, m.editor, {}, headers), send(lines, m.editor, {}, headers)])
    const good = [one, other].filter(({ status }) => status === 200)
    expect(good.length).toBeGreaterThanOrEqual(1)
    const again = await send(lines, m.editor, {}, headers)
    expect([again.status, again.body]).toEqual([200, good[0]!.body])
    expect((await everything()).length).toBe(2)
  })

  test('of two people who change the same entry at the same moment one is told, and nobody writes over the other', async () => {
    for (let round = 0; round < 5; round++) {
      const one = await m.add(`object/shared-${round}`, crm)
      const both = await Promise.all([send([change(one, { title: 'By the editor' }), make(`word/editor-${round}`)], m.editor), send([change(one, { title: 'By the admin' }), make(`word/admin-${round}`)], m.admin)])
      expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
      const winner = both[0]!.status === 200 ? 'editor' : 'admin'
      expect((await m.entry(`object/shared-${round}`)).content.title).toBe(`By the ${winner}`)
      const words = (await m.list(`?state=all&kind=word&search=${round}`)).entries.map(({ id }) => id).filter((id) => id.endsWith(`-${round}`))
      expect(words).toEqual([`${winner}-${round}`])
    }
  })

  test('two people give the same name to something new at the same moment: two entries with two ids, or one is told that the id is taken', async () => {
    const both = await Promise.all([send([make('word/vip')], m.editor), send([make('word/vip')], m.admin)])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
  })
})

describe('a join, from the picture to what counts', () => {
  const world = async () => {
    await m.addApproved('object/customer', { title: 'Customer', ...crm })
    await m.addApproved('object/client', { title: 'Client', ...crm })
    await m.addApproved('object/invoice', { title: 'Invoice', ...crm })
    await m.addApproved('object/ticket', { title: 'Ticket', ...crm })
    await m.addApproved('thing/customer', { title: 'Customer', in: { crm: { object: 'customer', key: 'number' } }, leading: 'crm', ...crm })
    await m.addApproved('thing/client', { title: 'Client', in: { crm: { object: 'client', key: 'number' } }, leading: 'crm', ...crm })
    await m.addApproved('link/ticket-of-client', { title: 'asked by', from: { object: 'ticket', fields: ['customer'] }, to: { thing: 'client' }, ...crm })
    await m.addApproved('link/invoice-of-customer', { title: 'paid by', from: { object: 'invoice', fields: ['customer'] }, to: { thing: 'customer' }, ...crm })
    await m.addApproved('word/client', { title: 'Client', stands_for: { thing: 'client' }, ...crm })
  }
  const joinOf = (base: MapTexts, choices: Choices = {}): Step => {
    const both = joined(base, { into: 'thing/customer', from: 'thing/client' })
    if (typeof both === 'string') throw new Error(both)
    return joinStep(base, { into: 'thing/customer', from: 'thing/client', thing: { ...base.get(both.into!)!, content: both.content }, choices }, 'one')
  }
  /** Every entry that counts names only entries that count. */
  const names = async (): Promise<string[]> => {
    const rows = (await m.w.t.admin`select kind, entry_id as id, names::text as names from company_map_texts where org_id = ${m.c.orgA.id} and to_version is null and state = 'approved'`) as unknown as Array<{ kind: CompanyMapKind; id: string; names: string }>
    const there = new Set(rows.map(({ kind, id }) => `${kind}/${id}`))
    return rows.flatMap((row) => (row.names.match(/[a-z]+\/[a-z0-9-]+/g) ?? []).filter((name) => !there.has(name)).map((name) => `${row.kind}/${row.id} names ${name}`))
  }

  test('the editor saves, somebody else approves, and at no moment does an entry that counts name one that is gone', async () => {
    await world()
    const seen = await texts('thing/customer,thing/client')
    expect(seen.map(keyOf)).toEqual(expect.arrayContaining(['thing/customer', 'thing/client', 'link/ticket-of-client', 'word/client', 'object/ticket', 'object/client']))
    const base = mapOf(seen)
    const work = done(NO_WORK, joinOf(base))
    const lines = sentOf(netOf(base, work), revisionsIn(seen)) as Line[]
    expect(lines.map((line) => `${line.do} ${line.kind}/${line.id}`).sort()).toEqual(['change link/ticket-of-client', 'change thing/customer', 'change word/client', 'take_out thing/client'])
    const saved = await save(lines)
    expect(told(saved)).toEqual({ 'link/ticket-of-client': 'draft', 'thing/customer': 'draft', 'word/client': 'draft', 'thing/client': 'leaving' })
    expect(await names()).toEqual([])
    // too early: two that count still lead to it
    const client = await m.entry('thing/client')
    expect(client.leave).not.toBeNull()
    await m.approve('thing/customer')
    await m.approve('link/ticket-of-client')
    await m.approve('word/client')
    expect(await names()).toEqual([])
    expect(told(await save([takeOut(client)], m.admin))).toEqual({ 'thing/client': 'out' })
    expect(await names()).toEqual([])
    expect(Object.keys((await m.entry('thing/customer')).content.in as object)).toHaveLength(2)
    expect((await m.entry('link/ticket-of-client')).content.to).toMatchObject({ thing: 'customer' })
  })

  test('taken out with what hangs on it, by whoever decides: one version, and nothing left that names it', async () => {
    await world()
    const seen = await texts('thing/client', m.admin)
    const base = mapOf(seen)
    const work = done(NO_WORK, takeOutStep(base, 'thing/client', 'one'))
    const before = await version()
    const saved = await save(sentOf(netOf(base, work), revisionsIn(seen)) as Line[], m.admin)
    expect(saved.entries.filter(({ became }) => became === 'out').map(({ kind, id }) => `${kind}/${id}`)).toEqual(expect.arrayContaining(['link/ticket-of-client']))
    expect(await version()).toBe(before + 1)
    expect(await names()).toEqual([])
    expect(mapAfter(base, work).has('thing/client')).toBe(false)
    expect(only(base, around(base, ['object/ticket'])).size).toBeGreaterThan(1)
  })

  test('what somebody gets to change is what is theirs to see', async () => {
    await world()
    await m.addApproved('object/wages', { title: 'Wages of the board', source: from('hr-vault', 'hr.wages') }, m.owner)
    await m.addApproved('link/wages-of-customer', { title: 'earned by', from: { object: 'wages', fields: ['customer'] }, to: { thing: 'customer' }, ...crm }, m.owner)
    const answer = await m.w.call(m.editor, 'GET', m.url('/graph/texts?of=thing/customer,object/wages,object/nobody'))
    expect(answer.text).not.toMatch(/wages|hr-vault|Wages/i)
    expect(answer.headers.get('cache-control')).toBe('no-store')
    expect((await texts('thing/customer', m.owner)).map(keyOf)).toContain('link/wages-of-customer')
    for (const query of ['', '?of=', '?of=customer', `?of=${Array.from({ length: 41 }, (_, n) => `object/o-${n}`).join()}`, '?of=object/customer&all=1']) expect([query, (await m.w.call(m.editor, 'GET', m.url(`/graph/texts${query}`))).status]).toEqual([query, 400])
  })
})

test('a page that closes and opens again saves 1,000 entries at once within the time of one answer', async () => {
  const lines = Array.from({ length: 500 }, (_, n) => [make(`object/many-${n}`), make(`number/many-${n}`, { object: `many-${n}` })]).flat()
  const began = performance.now()
  const saved = await save(lines)
  const took = performance.now() - began
  expect(saved.entries).toHaveLength(1_000)
  expect(took).toBeLessThan(20_000)
  console.info(`[graph/changes] 1,000 new entries in ${Math.round(took)} ms`)
}, 60_000)
