/** The corners of the company map (CMP-1): a part that is gone, a person who goes in the middle, somebody who is alone, a very wide table, and ids that look alike. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { CompanyMapDecided, CompanyMapDecidedMany, CompanyMapEntry, CompanyMapList } from '@nexgile/platform-client'
import { addMember, createOrg, uniqueEmail } from '../../../test/helpers/two-orgs.ts'
import { WORDS, companyWorld, from, type CompanyWorld } from './company-world.ts'

let m: CompanyWorld
beforeAll(async () => {
  m = await companyWorld('corner')
  await m.source('CRM')
  for (const key of ['object/invoice', 'object/customer']) await m.addApproved(key, { source: from('crm', 'sales.it') })
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const seenOf = ({ digest, revision }: { digest: string; revision: number }) => ({ seen: digest, revision })

test('a link to something that was taken out: it is said at the link, and a new one is not approved before the other end is back', async () => {
  await m.addApproved('object/parcel', { source: from('crm', 'sales.parcels') })
  await m.addApproved('link/invoice-parcel', { source: from('crm'), to: { object: 'parcel', fields: ['number'] } })
  await m.decide('object/parcel', { decision: 'take_out', revision: (await m.entry('object/parcel')).revision, note: '' })
  const link = await m.entry('link/invoice-parcel')
  expect(link.names.map(({ id, state }) => [id, state])).toEqual([['invoice', 'approved'], ['parcel', 'removed']])
  expect(link.problems.map(({ path }) => path.join('.'))).toEqual(['to.object'])
  // whoever only reads is not told that there was one
  expect((await m.entry('link/invoice-parcel', m.viewer)).names.map(({ id, state }) => [id, state])).toEqual([['invoice', 'approved'], ['parcel', null]])

  const changed = await m.decide('link/invoice-parcel', { decision: 'change', revision: link.revision, content: { ...link.content, title: 'sent with' }, note: '' }, m.editor)
  expect((await m.refused(m.send('link/invoice-parcel', { decision: 'approve', ...seenOf(changed.entry), note: '' }))).reason).toBe('not_complete')
  await m.decide('object/parcel', { decision: 'bring_back', revision: (await m.entry('object/parcel')).revision }, m.editor)
  await m.approve('object/parcel')
  expect((await m.approve('link/invoice-parcel')).entry.problems).toEqual([])
})

test('the only one who approves leaves while 30 entries wait: they wait on, nothing is approved in their name, and the next one decides on all of them', async () => {
  const ids = Array.from({ length: 30 }, (_, at) => `waiting-${String(at + 1).padStart(2, '0')}`)
  for (const id of ids) await m.add(`example/${id}`, { source: from('crm') })
  const last = await m.w.signIn(uniqueEmail('last-approver'))
  await addMember(m.w, m.c.orgA.id, last, 'viewer')
  await m.give(last, ['company_map.approve', 'data.ask'])
  const first = await m.entry('example/waiting-01', last)
  expect(first.blocks).toEqual([])
  expect((await m.w.call(m.owner, 'DELETE', `/api/v1/orgs/${m.c.orgA.id}/members/${last.userId}`)).status).toBeLessThan(300)
  // from the next step on, whatever is still open on their screen
  expect((await m.send('example/waiting-01', { decision: 'approve', ...seenOf(first), note: '' }, last)).status).toBe(404)
  expect((await m.w.call(last, 'GET', m.url())).status).toBe(404)
  const waiting = await m.list('?kind=example&state=draft')
  expect([waiting.total, waiting.entries.every(({ counts }) => !counts)]).toEqual([30, true])
  const entries = waiting.entries.map(({ kind, id, digest, revision }) => ({ kind, id, seen: digest, revision }))
  const done = await m.w.call(m.admin, 'POST', m.url('/decisions'), { decision: 'approve', entries, note: '' })
  expect([done.status, CompanyMapDecidedMany.parse(done.body).decided.length]).toEqual([200, 30])
})

test('somebody who approves very many entries in two minutes is marked once in the audit log, and not for each one after that', async () => {
  const ids = Array.from({ length: 61 }, (_, at) => `fast-${at}`)
  await Promise.all(ids.map((id) => m.add(`example/${id}`, { source: from('crm') })))
  const marks = async () => (await m.w.t.admin`select details, actor_id from audit_events where org_id = ${m.c.orgA.id} and action = 'company_map.approved_fast'`) as unknown as Array<{ details: unknown; actor_id: string }>
  const approve = async (some: string[]) => {
    const entries = await Promise.all(some.map(async (id) => { const now = await m.entry(`example/${id}`, m.owner); return { kind: now.kind, id, seen: now.digest, revision: now.revision } }))
    expect((await m.w.call(m.owner, 'POST', m.url('/decisions'), { decision: 'approve', entries, note: '' })).status).toBe(200)
  }
  await approve(ids.slice(0, 30))
  expect(await marks()).toEqual([])
  await approve(ids.slice(30, 60))
  expect((await marks()).map(({ actor_id }) => actor_id)).toEqual([m.owner.userId])
  expect((await marks())[0]!.details).toMatchObject({ count: 60 })
  await approve(ids.slice(60))
  expect(await marks()).toHaveLength(1)
}, 30_000)

test('whoever loses the right in the middle does nothing any more with what they have open', async () => {
  const helper = await m.w.signIn(uniqueEmail('helper'))
  await addMember(m.w, m.c.orgA.id, helper, 'viewer')
  await m.give(helper, ['company_map.write', 'company_map.approve', 'data.ask'])
  const draft = await m.add('example/in-the-middle', { source: from('crm') })
  expect((await m.entry('example/in-the-middle', helper)).blocks).toEqual([])
  await m.takeRights(helper)
  const approve = await m.send('example/in-the-middle', { decision: 'approve', ...seenOf(draft), note: '' }, helper)
  expect([approve.status, approve.body.error.code]).toEqual([403, 'forbidden'])
  const write = await m.w.call(helper, 'PUT', m.url('/entries/example/in-the-middle'), { revision: draft.revision, content: draft.content, note: '' })
  expect([write.status, write.body.error.code]).toEqual([403, 'forbidden'])
  // and the draft that they could read a moment ago is one that they never heard of
  expect((await m.w.call(helper, 'GET', m.url('/entries/example/in-the-middle'))).status).toBe(404)
  expect((await m.entry('example/in-the-middle')).state).toBe('draft')
  // signed out: the same, and for every step
  await m.w.call(helper, 'POST', '/api/v1/auth/sign-out')
  expect((await m.w.call(helper, 'GET', m.url())).status).toBe(401)
})

test('in an organisation of one person that person writes and approves, and is told why', async () => {
  const single = await m.w.signIn(uniqueEmail('single'))
  const org = await createOrg(m.w, single, 'One Person', `one-person-${Date.now().toString(36)}`)
  const url = (rest: string) => m.url(rest, org.id)
  const added = CompanyMapDecided.parse((await m.w.call(single, 'POST', url('/entries'), { kind: 'object', content: { id: 'invoice', ...WORDS.object('invoice'), source: { kind: 'document', ref: 'handbook.md' } } })).body).entry
  expect([added.problems, added.blocks]).toEqual([[], []])
  expect(CompanyMapList.parse((await m.w.call(single, 'GET', url(''))).body).settings.alone).toBe(true)
  const approved = CompanyMapDecided.parse((await m.w.call(single, 'POST', url('/entries/object/invoice'), { decision: 'approve', ...seenOf(added), note: '' })).body)
  expect([approved.entry.state, approved.entry.counts]).toEqual(['approved', true])
  // and goes back to what they wrote themselves (CMP-7)
  const now = async () => CompanyMapEntry.parse((await m.w.call(single, 'GET', url('/entries/object/invoice'))).body)
  const change = async (title: string) => { const { revision, content } = await now(); return CompanyMapEntry.parse((await m.w.call(single, 'PUT', url('/entries/object/invoice'), { revision, content: { ...content, title }, note: '' })).body.entry) }
  const approve = async () => m.w.call(single, 'POST', url('/entries/object/invoice'), { decision: 'approve', ...seenOf(await now()), note: '' })
  const back = async () => {
    const [last, before] = ((await m.w.call(single, 'GET', url('/versions'))).body.versions as Array<{ version: { at: string } }>).map(({ version }) => version.at)
    return m.w.call(single, 'POST', url('/versions/back'), { to: before!, seen: last! })
  }
  await change('Receipt')
  await approve()
  expect([(await back()).status, (await now()).content.title]).toEqual([200, 'Object invoice'])
  // a second one comes: from now on the rule is the one of everybody
  const second = await m.w.signIn(uniqueEmail('second'))
  await addMember(m.w, org.id, second, 'editor')
  expect((await back()).body.error?.details).toMatchObject({ reason: 'some', entries: [{ id: 'invoice', reason: 'you_wrote' }] })
  const changed = await change('Bill')
  expect(changed.blocks).toEqual(['you_wrote'])
})

test('a table with 900 fields: the draft is kept as it is, and it says what is too much; with 200 of them it is approved', async () => {
  const all = Array.from({ length: 900 }, (_, at) => [`field_${at + 1}`, { type: 'string', title: `Field ${at + 1}`, description: 'What stands in this column of the old system.' }] as const)
  const fields = (many: number) => Object.fromEntries(all.slice(0, many))
  const wide = await m.add('object/wide', { source: from('crm', 'sales.wide'), key: ['field_1'], fields: fields(900) })
  expect([Object.keys(wide.content.fields as object).length, wide.problems]).toEqual([900, [{ path: ['fields'], message: 'At most 200 fields are possible. There are 900.' }]])
  expect((await m.refused(m.send('object/wide', { decision: 'approve', ...seenOf(wide), note: '' }))).reason).toBe('not_complete')
  await m.decide('object/wide', { decision: 'change', revision: wide.revision, content: { ...wide.content, fields: fields(200) }, note: '' }, m.editor)
  await m.approve('object/wide')
  expect(Object.keys((await m.entry('object/wide', m.viewer)).content.fields as object).length).toBe(200)
})

test('the same id in two kinds are two entries, an id in capitals is none, and one that was taken out is shown before somebody writes it again', async () => {
  await m.addApproved('example/costs', { source: from('crm') })
  const number = await m.add('number/costs', { source: from('crm') })
  expect([(await m.entry('example/costs')).state, number.state, number.id]).toEqual(['approved', 'draft', 'costs'])
  expect((await m.w.call(m.admin, 'GET', m.url('/entries/number/Costs'))).status).toBe(404)
  const capital = await m.w.call(m.editor, 'POST', m.url('/entries'), { kind: 'number', content: { ...WORDS.number('x'), id: 'Costs', source: from('crm') } })
  expect([capital.status, capital.text]).toEqual([400, expect.stringContaining('content.id')])

  await m.decide('example/costs', { decision: 'take_out', revision: (await m.entry('example/costs')).revision, note: '' })
  const again = await m.w.call(m.editor, 'POST', m.url('/entries'), { kind: 'example', content: { ...WORDS.example('x'), id: 'costs', source: from('crm') } })
  // whoever sees the one that was taken out is shown it, and can bring it back
  expect([again.status, again.body.error?.details?.reason, again.body.error?.details?.entry?.state]).toEqual([409, 'taken', 'removed'])
  // also when only the title is the same: it is shown before the same meaning stands there twice
  const titled = await m.w.call(m.editor, 'POST', m.url('/entries'), { kind: 'example', content: { title: 'Costs', question: 'What did it cost?', query: 'SELECT count() FROM invoice', source: from('crm') } })
  expect([titled.status, titled.body.error?.details?.entry?.id]).toEqual([409, 'costs'])
  expect((await m.decide('example/costs', { decision: 'bring_back', revision: (await m.entry('example/costs')).revision }, m.editor)).entry.state).toBe('draft')
})
