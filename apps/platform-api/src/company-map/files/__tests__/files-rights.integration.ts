/** Who gets which files of the map, and who may bring some in (USE-9): roles, another organisation, somebody who may not ask a source, tokens, and a right that is lost in the middle. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { putDrafts } from '../../drafts.ts'
import { counted, filesWorld, smallMap, zipOf, type Files, type FilesWorld } from './files-world.ts'

let m: FilesWorld
/** What runs just before the transaction of this name begins. */
let before: { name: string; run: () => Promise<unknown> } | null = null
beforeAll(async () => {
  m = await filesWorld('rights')
  await smallMap(m)
  await m.addApproved('thing/article', { title: 'Article', in: { crm: { object: 'customer', key: 'number' }, erp: { object: 'order', key: 'number' } }, source: { kind: 'person', ref: 'Sales' } }, m.owner)
  const { db } = m.w.t
  const real = db.withOrg.bind(db)
  db.withOrg = (async (orgId: string, fn: never, options: { name?: string } = {}) => {
    if (before && options.name === before.name) { const { run } = before; before = null; await run() }
    return real(orgId, fn, options as never)
  }) as typeof db.withOrg
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const SECRET = /erp|order|in-stock|stock\./i
const word = (id: string, title = 'A word') => ({ [`ontology/words/${id}.yaml`]: `id: ${id}\ntitle: ${title}\ndescription: What people say.\nstands_for: { thing: customer }\nsource: { kind: person, ref: Sales }\nowner: role:sales-lead\nvalid: { from: 2026-05-01, until: null }\n` })
const nothingComesIn = async (files: Files, who: Parameters<FilesWorld['take']>[1]) => {
  const writes = await m.writes()
  const { seen } = await m.compare(files, who)
  return async () => {
    const answer = await m.takeAnswer(files, seen, who)
    expect(await m.writes()).toBe(writes)
    return [answer.status, answer.body.error.code, answer.body.error.message]
  }
}

test('whoever reads the map gets its files, and only whoever may write brings some in', async () => {
  const files = { ...(await m.out(m.viewer)), ...word('fellow') }
  const before = await m.writes()
  for (const answer of [await m.compareAnswer(files, m.viewer), await m.takeAnswer(files, null, m.viewer)]) expect([answer.status, answer.body.error.code]).toEqual([403, 'forbidden'])
  await m.give(m.viewer, ['company_map.write'])
  expect((await m.compareAnswer(files, m.viewer)).status).toBe(200)
  await m.takeRights(m.viewer)
  await m.give(m.viewer, ['data.ask'])
  expect((await m.compareAnswer(files, m.viewer)).status).toBe(403)
  const nobody = { cookie: '', csrfToken: '', userId: '', email: '' } as never
  expect((await m.request(nobody, 'GET', m.path())).status).toBe(401)
  expect([401, 403]).toContain((await m.takeAnswer(files, null, nobody)).status)
  expect(await m.writes()).toBe(before)
})

test('for somebody of another organisation there is no such map, with every route', async () => {
  const { owner } = m.c.members.B
  const nowhere = '018f0000-0000-7000-8000-000000000000'
  const files = await m.out()
  const all = async (orgId?: string) => [await m.request(owner, 'GET', m.path('', orgId)), await m.compareAnswer(files, owner, orgId), await m.takeAnswer(files, null, owner, { orgId })].map(({ status, body }) => [status, body.error.code, body.error.message])
  const answers = await all()
  expect(answers).toEqual([[404, 'not_found', expect.any(String)], [404, 'not_found', expect.any(String)], [404, 'not_found', expect.any(String)]])
  expect(await all(nowhere)).toEqual(answers)
  expect(Object.keys(await m.out(owner, m.c.orgB.id))).toEqual(['company-map.yaml'])
})

test('somebody who may not ask a source: nothing of it is in the files, and nothing of it in an answer', async () => {
  for (const who of [m.editor, m.viewer]) {
    const files = await m.out(who)
    expect(Object.keys(files).sort()).toEqual(['company-map.yaml', 'ontology/links/invoice-customer.yaml', 'ontology/numbers/turnover.yaml', 'ontology/objects/customer.yaml', 'ontology/objects/invoice.yaml', 'ontology/things/article.yaml', 'ontology/things/customer.yaml', 'ontology/words/client.yaml'])
    expect(JSON.stringify(files).match(SECRET)).toBeNull()
  }
  expect((await m.out())['ontology/things/article.yaml']).toContain('erp')
  // their own files change nothing, although there is more in one of the entries
  const mine = await m.out(m.editor)
  const same = await m.compareAnswer(mine)
  expect([same.body.counts, same.body.mistakes, same.text.match(SECRET)]).toEqual([counted({ same: 7 }), [], null])
  // an entry with a part that is not for them is not theirs to change, and not to take apart
  const changed = await m.compareAnswer({ ...mine, 'ontology/things/article.yaml': mine['ontology/things/article.yaml']!.replace('title: Article', 'title: Goods') })
  expect([changed.body.seen, changed.body.mistakes.map(({ message }: { message: string }) => message), changed.text.match(SECRET)]).toEqual([null, ['There is more in this entry than you may see, so you cannot change it. Somebody who may ask all of its sources can.'], null])
  // nor does the number of entries without a file say that there are more
  expect((await m.compare(word('client'), m.editor)).counts.missing).toBe(6)
  expect((await m.compare(word('client'), m.admin)).counts.missing).toBe(8)
})

test('a name that is taken by an entry which they do not see: theirs is called otherwise, and nothing says why', async () => {
  const own = (await m.out(m.editor))['ontology/objects/customer.yaml']!.replaceAll('customer', 'order').replace('title: Object order', 'title: My orders')
  const files = { 'ontology/objects/order.yaml': own, 'ontology/numbers/orders.yaml': (await m.out(m.editor))['ontology/numbers/turnover.yaml']!.replaceAll('turnover', 'orders').replace('object: invoice', 'object: order') }
  const compared = await m.compare(files)
  expect(compared.entries.map(({ kind, id, file, becomes }) => [kind, id, file, becomes])).toEqual([['number', 'orders', 'ontology/numbers/orders.yaml', 'new'], ['object', 'order-2', 'ontology/objects/order.yaml', 'new']])
  await m.take(files)
  expect([(await m.entry('object/order')).title, (await m.entry('object/order-2')).title, (await m.entry('number/orders')).content.object]).toEqual(['Object order', 'My orders', 'order-2'])
  // the same files once more are the same entries
  expect((await m.compare(files)).counts).toEqual(counted({ same: 2, missing: 7 }))
})

test('tokens: of a person, of the organisation, without the scope, and one that may only ask', async () => {
  const mine = await m.out(m.editor)
  const personal = await m.token(m.editor, ['company_map:read', 'company_map:write'])
  expect(await m.out(personal)).toEqual(mine)
  expect(await m.take({ ...mine, ...word('of-a-program') }, personal)).toEqual(counted({ new: 1, same: 7 }))
  const service = await m.token(m.owner, ['company_map:read', 'company_map:write'], 'editor')
  expect(JSON.stringify(await m.out(service)).match(SECRET)).toBeNull()
  expect(await m.take(word('of-the-company'), service)).toEqual(counted({ new: 1, missing: 7 }))
  expect([(await m.entry('word/of-the-company')).state, (await m.entry('word/of-a-program')).state]).toEqual(['draft', 'draft'])
  // whoever could have chosen the words of their token does not approve them
  await m.give(m.editor, ['company_map.approve'])
  const draft = await m.entry('word/of-a-program', m.editor)
  expect((await m.refused(m.send('word/of-a-program', { decision: 'approve', seen: draft.digest, revision: draft.revision }, m.editor))).reason).toBe('you_wrote')
  await m.takeRights(m.editor)
  // a program moves no entry to another area
  expect((await m.compare({ ...mine, 'company-map.yaml': 'format: nexgile.company-map/v1\nareas:\n  number/turnover: Board\n' }, personal)).counts).toEqual(counted({ same: 7 }))
  const reads = await m.token(m.editor, ['company_map:read'])
  const writes = await m.token(m.editor, ['company_map:write'])
  const asks = await m.token(m.editor, ['company_map:ask'], undefined, [{ id: 'turnover', by: [] }])
  const ofViewer = await m.token(m.viewer, ['company_map:read', 'company_map:write'])
  const narrow = async (who: string, method: string, path: string) => { const answer = await m.request(who, method, path, method === 'GET' ? undefined : zipOf(mine)); return [answer.status, answer.body.error.code, answer.headers.get('www-authenticate')] }
  const lacks = (scope: string) => [403, 'forbidden', `Bearer error="insufficient_scope", scope="${scope}"`]
  for (const who of [reads, asks]) for (const path of [m.path('/compare'), m.path(`?seen=sha256:${'0'.repeat(64)}`)]) expect(await narrow(who, 'POST', path)).toEqual(lacks('company_map:write'))
  for (const who of [writes, asks]) expect(await narrow(who, 'GET', m.path())).toEqual(lacks('company_map:read'))
  // a token never does more than its person
  expect((await narrow(ofViewer, 'POST', m.path('/compare'))).slice(0, 2)).toEqual([403, 'forbidden'])
  const [row] = (await m.w.t.admin`select actor_type, details from audit_events where org_id = ${m.c.orgA.id} and action = 'company_map.drafts_put' order by occurred_at desc limit 1`) as unknown as [{ actor_type: string; details: unknown }]
  expect(row).toMatchObject({ actor_type: 'api_token', details: { from: 'files' } })
})

test('a right that is lost while the files are read: nothing comes in', async () => {
  const files = { ...(await m.out(m.editor)), ...word('late') }
  const sql = m.w.t.admin
  const [org, editor] = [m.c.orgA.id, m.editor.userId]
  const role = (name: string) => sql`update memberships set role = ${name} where org_id = ${org} and user_id = ${editor}`
  const gone = [403, 'forbidden', 'You may not write in the company map any more.']
  // a role
  let take = await nothingComesIn(files, m.editor)
  before = { name: 'company_map_files.take', run: () => role('viewer') }
  expect(await take()).toEqual(gone)
  await role('editor')
  // the organisation
  take = await nothingComesIn(files, m.editor)
  before = { name: 'company_map_files.take', run: () => sql`delete from memberships where org_id = ${org} and user_id = ${editor}` }
  expect(await take()).toEqual(gone)
  await sql`insert into memberships (org_id, user_id, role) values (${org}, ${editor}, 'editor')`
  // the token
  const token = await m.token(m.editor, ['company_map:write'])
  take = await nothingComesIn(files, token)
  before = { name: 'company_map_files.take', run: () => sql`update api_tokens set revoked_at = now(), revoked_by = ${editor}, revoked_reason = 'revoked' where org_id = ${org} and user_id = ${editor} and revoked_at is null` }
  expect(await take()).toEqual(gone)
  // the source that one of the entries is from
  const number = { ...files, 'ontology/numbers/late.yaml': files['ontology/numbers/turnover.yaml']!.replaceAll('turnover', 'late') }
  take = await nothingComesIn(number, m.editor)
  before = { name: 'company_map_files.take', run: () => m.openFor('crm', []) }
  expect((await take()).slice(0, 2)).toEqual([409, 'conflict'])
  await m.openFor('crm', 'everyone')
  await m.take(number)
  expect((await m.entry('word/late')).state).toBe('draft')
})

test('somebody writes while the files are read: another entry does not matter, and the same one does', async () => {
  const files = { ...(await m.out(m.editor)), ...word('late', 'Late'), ...word('later') }
  const { seen } = await m.compare(files)
  const change = async (key: string) => { const now = await m.entry(key); await m.decide(key, { decision: 'change', revision: now.revision, content: { ...now.content, title: 'Of the admin' } }) }
  before = { name: 'company_map_files.take', run: () => change('word/client') }
  const taken = await m.takeAnswer(files, seen)
  expect([taken.status, taken.body.counts.new, taken.body.counts.changed, (await m.entry('word/client')).title, (await m.entry('word/late')).title]).toEqual([200, 1, 1, 'Of the admin', 'Late'])
  const again = { ...files, ...word('later', 'Later') }
  const second = await m.compare(again)
  before = { name: 'company_map_files.take', run: () => change('word/later') }
  const refused = await m.takeAnswer(again, second.seen)
  expect([refused.status, refused.body.error.details, (await m.entry('word/later')).title]).toEqual([409, { reason: 'changed' }, 'Of the admin'])
})

test('a document that somebody may not open is not in their files, neither its name nor a word of it, and stays when they bring them in', async () => {
  const env = { audit: m.w.deps.auditSink, now: m.w.deps.now }
  const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
  const source = { kind: 'document' as const, ref: 'handbook.md', quote: 'All that the board keeps' }
  const sources = [source, { kind: 'person' as const, ref: 'Olivia' }]
  await m.inA((tx) => putDrafts(env, tx, act, { userId: m.editor.userId, standing: { role: 'owner' }, isPerson: false }, {
    from: 'map-agent', finds: [
      { kind: 'word', content: { id: 'rest', title: 'Rest', description: 'What is left.', stands_for: { thing: 'customer' }, source } },
      // its words are the sentence, and the document stands before the person
      { kind: 'word', content: { id: 'rest-of-it', title: 'Rest of it', description: 'All that the board keeps', stands_for: { thing: 'customer' }, source: sources } },
    ], documents: { 'handbook.md': Bun.randomUUIDv7() },
    standing: { owner: 'role:sales-lead', valid: { from: '2026-05-01', until: null } }, writer: null,
  }))
  for (const key of ['word/rest', 'word/rest-of-it']) await m.approve(key)
  const files = await m.out(m.editor)
  expect([Object.keys(files).filter((name) => name.includes('/rest')).length, JSON.stringify(files).match(/board|handbook/), files['ontology/words/rest-of-it.yaml']!.includes('ref: Olivia'), files['ontology/words/rest-of-it.yaml']!.split('a document that you may not open').length]).toEqual([2, null, true, 3])
  expect(await m.compare(files)).toMatchObject({ counts: { changed: 0 }, mistakesTotal: 0 })
  const changed = { ...files, 'ontology/words/rest.yaml': files['ontology/words/rest.yaml']!.replace('What is left.', 'What is left over.') }
  const own = { ...changed, 'ontology/words/rest-of-it.yaml': files['ontology/words/rest-of-it.yaml']!.replace('title: Rest of it', 'title: All the rest') }
  expect((await m.compareAnswer(own)).text.match(/board|handbook/)).toBeNull()
  await m.take(own)
  const now = async (id: string) => ((await m.w.t.admin`select content from company_map_entries where org_id = ${m.c.orgA.id} and entry_id = ${id}`) as unknown as [{ content: Record<string, unknown> }])[0].content
  const { title, description, source: all } = await now('rest-of-it')
  expect([title, description, all]).toEqual(['All the rest', 'All that the board keeps', sources])
  const rest = await now('rest')
  expect([rest.description, rest.source]).toEqual(['What is left over.', source])
  // a program of nobody reads no document
  expect(JSON.stringify(await m.out(await m.token(m.owner, ['company_map:read'], 'admin'))).match(/board|handbook/)).toBeNull()
})

test('the switch closes every one of these doors', async () => {
  const files = await m.out()
  const flag = (rules: unknown) => m.w.t.admin`update feature_flags set rules = ${rules as never} where key = 'cloud.company_map'`.then(() => m.w.deps.flags.refresh())
  await flag({ enabled: false, percent: 0 })
  for (const answer of [await m.request(m.owner, 'GET', m.path()), await m.compareAnswer(files, m.owner), await m.takeAnswer(files, null, m.owner)]) expect([answer.status, answer.body.error.code]).toEqual([403, 'feature_disabled'])
  await flag({ enabled: true, percent: 100 })
  expect(await m.out()).toEqual(files)
})
