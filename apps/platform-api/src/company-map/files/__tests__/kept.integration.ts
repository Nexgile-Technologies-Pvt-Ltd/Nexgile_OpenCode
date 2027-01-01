/** What an organisation keeps in code about its map, one entry after the other (USE-9): what the code says waits for a person, what it reads back, and who gets what. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { CompanyMapKept } from '@nexgile/platform-client'
import { putDrafts } from '../../drafts.ts'
import { forgetPaper } from '../../papers/forget.ts'
import { filesWorld, smallMap, type FilesWorld, type Sender } from './files-world.ts'

let m: FilesWorld
/** The token of the editor, with which the code of the organisation speaks. */
let code: string
beforeAll(async () => {
  m = await filesWorld('kept')
  await smallMap(m)
  code = await m.token(m.editor, ['company_map:write', 'company_map:read'])
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

type Content = Record<string, unknown>
const word = (more: Content = {}): Content => ({ title: 'A word', description: 'What people say.', stands_for: { thing: 'customer' }, source: { kind: 'person', ref: 'Sales' }, owner: 'role:head-of-sales', valid: { from: '2026-01-01', until: null }, ...more })
const at = (key: string, orgId?: string) => m.path(`/entries/${key}`, orgId)
const json = { 'content-type': 'application/json' }
const put = (key: string, content: unknown, who: Sender = code, orgId?: string) => m.request(who, 'PUT', at(key, orgId), new TextEncoder().encode(JSON.stringify({ content })), json)
const drop = (key: string, who: Sender = code) => m.request(who, 'DELETE', at(key))
const get = (key: string, who: Sender = code) => m.request(who, 'GET', at(key))
const kept = (answer: { status: number; text: string; body: unknown }): CompanyMapKept => {
  if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text}`)
  return CompanyMapKept.parse(answer.body)
}
const why = ({ status, body }: { status: number; body: any }) => [status, body?.error?.details?.reason ?? body?.error?.code]
const everyone = async (who: Sender = code, limit = 100): Promise<CompanyMapKept[]> => {
  const all: CompanyMapKept[] = []
  let cursor: string | null = null
  do {
    const page: { items: CompanyMapKept[]; nextCursor: string | null } = (await m.request(who, 'GET', m.path(`/entries?limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`))).body
    all.push(...page.items)
    cursor = page.nextCursor
  } while (cursor)
  return all
}
const audited = async (action: string): Promise<number> => Number((await m.w.t.admin`select count(*)::int as n from audit_events where org_id = ${m.c.orgA.id} and action = ${action}`)[0]!.n)
const edit = async (key: string, more: Content, who = m.admin) => {
  const { content, revision } = await m.entry(key, who)
  await m.decide(key, { decision: 'change', content: { ...content, ...more }, revision, note: '' }, who)
}

test('what the code says is a draft, it reads it back, and nothing counts before a person approved it', async () => {
  const first = kept(await put('word/one', word()))
  expect(first).toMatchObject({ kind: 'word', id: 'one', title: 'A word', file: 'ontology/words/one.yaml', state: 'waits', content: { id: 'one', ...word() } })
  expect(await m.entry('word/one')).toMatchObject({ state: 'draft', counts: false })
  expect(kept(await get('word/one'))).toEqual(first)
  // the same again changes nothing
  const writes = await m.writes()
  expect(kept(await put('word/one', { valid: { until: null, from: '2026-01-01' }, ...word() }))).toEqual(first)
  expect(await m.writes()).toBe(writes)
  await m.approve('word/one')
  expect(kept(await get('word/one'))).toEqual({ ...first, state: 'approved' })
  // another text waits beside it, and is what the code reads
  const second = kept(await put('word/one', word({ title: 'Another' })))
  expect(second).toMatchObject({ state: 'waits', title: 'Another' })
  expect(await m.entry('word/one')).toMatchObject({ state: 'approved', title: 'A word', proposals: [{ changes: [{ path: ['title'] }] }] })
  // what it says next takes the place of that: two of them would be a question that nobody asked
  kept(await put('word/one', word({ title: 'A third' })))
  expect((await m.entry('word/one')).proposals.map(({ changes }) => changes.map(({ after }) => after))).toEqual([['A third']])
  // and saying what counts takes all of it back
  expect(kept(await put('word/one', word()))).toMatchObject({ state: 'approved', title: 'A word' })
  expect(await m.entry('word/one')).toMatchObject({ state: 'approved', proposals: [] })
})

test('somebody approved something newer: that is what the map says now, and the code is behind', async () => {
  kept(await put('word/two', word()))
  await edit('word/two', { title: 'By hand' })
  // what somebody is writing is not told, and what the code said is no mistake of it
  expect(kept(await get('word/two'))).toMatchObject({ state: 'in_work', title: 'A word' })
  await m.approve('word/two', m.owner)
  expect(kept(await get('word/two'))).toMatchObject({ state: 'approved', title: 'By hand', content: { title: 'By hand' } })
  // the code insists: it waits beside what was approved
  expect(kept(await put('word/two', word()))).toMatchObject({ state: 'waits', title: 'A word' })
  const { proposals, revision } = await m.entry('word/two')
  await m.decide('word/two', { decision: 'turn_down', proposal: proposals[0]!.digest, revision, note: 'No.' })
  // somebody said no: the map says what it said, and the same again is refused with the reason
  expect(kept(await get('word/two'))).toMatchObject({ state: 'approved', title: 'By hand' })
  expect(why(await put('word/two', word()))).toEqual([409, 'refused'])
  expect(kept(await put('word/two', word({ title: 'By hand' })))).toMatchObject({ state: 'approved' })
  // what was approved once comes in again when the code says so: nobody else would mean it
  kept(await put('word/two', word({ title: 'Newer' })))
  const waiting = (await m.entry('word/two')).proposals[0]!
  await m.decide('word/two', { decision: 'take', proposal: waiting.digest, revision: (await m.entry('word/two')).revision })
  await m.approve('word/two', m.owner)
  expect(kept(await get('word/two'))).toMatchObject({ state: 'approved', title: 'Newer' })
  expect(kept(await put('word/two', word({ title: 'By hand' })))).toMatchObject({ state: 'waits', title: 'By hand' })
})

test('the code gives an entry up: what counts stays until a person takes it out', async () => {
  const wanted = await audited('company_map.entry_wanted_out')
  kept(await put('word/three', word()))
  await m.approve('word/three')
  kept(await put('word/three', word({ title: 'Waits' })))
  expect((await drop('word/three')).body).toEqual({ waits: true })
  expect(await m.entry('word/three')).toMatchObject({ state: 'approved', counts: true, leaving: true, leave: { by: null, byCode: true, note: '' }, proposals: [] })
  expect(await audited('company_map.entry_wanted_out')).toBe(wanted + 1)
  expect((await get('word/three')).status).toBe(404)
  expect((await drop('word/three')).status).toBe(404)
  expect((await everyone()).some(({ id }) => id === 'three')).toBe(false)
  // somebody decides against it: it is an entry of the map like the others
  await m.decide('word/three', { decision: 'keep', revision: (await m.entry('word/three')).revision, note: '' })
  expect(kept(await get('word/three'))).toMatchObject({ state: 'approved', title: 'A word' })
  // the file is there again before anybody decided
  await drop('word/three')
  expect(kept(await put('word/three', word()))).toMatchObject({ state: 'approved' })
  expect(await m.entry('word/three')).toMatchObject({ leaving: false, leave: null })
  // and a person takes it out: it stays out, whatever the code says
  await drop('word/three')
  await m.decide('word/three', { decision: 'take_out', revision: (await m.entry('word/three')).revision, note: '' } as never)
  expect((await get('word/three')).status).toBe(404)
  expect(why(await put('word/three', word()))).toEqual([409, 'taken_out'])
})

test('what nobody approved goes with its file, and comes back with it', async () => {
  kept(await put('word/four', word()))
  expect((await drop('word/four')).body).toEqual({ waits: false })
  expect((await get('word/four')).status).toBe(404)
  expect((await m.entry('word/four')).state).toBe('removed')
  expect(kept(await put('word/four', word({ title: 'Back' })))).toMatchObject({ state: 'waits', title: 'Back' })
  expect(await m.entry('word/four')).toMatchObject({ state: 'draft', title: 'Back' })
  // a person writes on with it: that is theirs, and stays
  await edit('word/four', { title: 'Mine' })
  expect((await drop('word/four')).body).toEqual({ waits: false })
  expect(await m.entry('word/four')).toMatchObject({ state: 'draft', title: 'Mine' })
  expect((await get('word/four')).status).toBe(404)
  // and what the code says now waits beside it
  expect(kept(await put('word/four', word({ title: 'Of the code' })))).toMatchObject({ state: 'waits', title: 'Of the code' })
  expect(await m.entry('word/four')).toMatchObject({ title: 'Mine', proposals: [{ changes: [{ path: ['title'] }] }] })
  expect((await drop('word/four')).body).toEqual({ waits: false })
  expect(await m.entry('word/four')).toMatchObject({ title: 'Mine', proposals: [] })
})

test('what another program or a person wrote is not there for the code, and not taken out by it', async () => {
  await m.add('word/five', { title: 'Of a person' })
  expect((await get('word/five')).status).toBe(404)
  expect((await drop('word/five')).status).toBe(404)
  await m.take({ 'ontology/words/six.yaml': `title: From a file\ndescription: What people say.\nstands_for: { thing: customer }\nsource: { kind: person, ref: Sales }\nowner: role:head-of-sales\nvalid: { from: 2026-01-01, until: null }\n` }, code)
  expect((await get('word/six')).status).toBe(404)
  expect(kept(await put('word/six', word({ title: 'From a file' })))).toMatchObject({ state: 'waits' })
  expect((await drop('word/six')).body).toEqual({ waits: false })
  expect((await m.entry('word/six')).state).toBe('draft')
})

test('a content with a mistake changes nothing, and the answer names the field', async () => {
  const writes = await m.writes()
  const fields = async (key: string, content: unknown) => { const { status, body } = await put(key, content); return [status, body.error.code, ...body.error.details.map(({ path }: { path: string }) => path)] }
  expect(await fields('word/seven', word({ title: 7 }))).toEqual([400, 'validation_failed', 'body.content.title'])
  expect(await fields('word/seven', word({ id: 'eight' }))).toEqual([400, 'validation_failed', 'body.content.id'])
  expect(await fields('word/seven', word({ stands_for: { thing: 'nothing' } }))).toEqual([400, 'validation_failed', 'body.content.stands_for.thing'])
  expect(await fields('word/seven', word({ colour: 'red' }))).toEqual([400, 'validation_failed', 'body.content.colour'])
  expect(await fields('word/seven', word({ owner: 'person:nobody@acme.test' }))).toEqual([400, 'validation_failed', 'body.content.owner'])
  expect(await fields('word/Seven%20', word())).toEqual([400, 'validation_failed', 'body.content.id'])
  expect(await fields('word/seven', word({ description: 'a\u202eb' }))).toEqual([400, 'validation_failed', 'body.content'])
  expect((await put('nothing/seven', word())).status).toBe(400)
  expect((await put('word/seven', 'text')).status).toBe(400)
  expect(await m.writes()).toBe(writes)
  // an approval in it is no approval
  expect(kept(await put('word/seven', word({ state: 'approved', approved: { by: 'person:x', at: '2026-01-01' } })))).toMatchObject({ state: 'waits' })
  expect(await m.entry('word/seven')).toMatchObject({ state: 'draft', counts: false })
})

test('a day that Terraform made a moment of is a day, and a person is kept by their id', async () => {
  const answer = kept(await put('word/nine', word({ valid: { from: '2026-01-01T00:00:00Z', until: '2027-06-30T00:00:00Z' }, owner: `person:${m.admin.email}` })))
  expect(answer.content).toMatchObject({ valid: { from: '2026-01-01', until: '2027-06-30' }, owner: `person:${m.admin.userId}` })
  expect(JSON.stringify((await m.w.t.admin`select about from company_map_entries where entry_id = 'nine'`)[0])).not.toContain(m.admin.email)
})

test('who gets what: a reader what counts, a token without the right nothing, and nobody anything of a source that is not for them', async () => {
  const reads = await m.token(m.editor, ['company_map:read'])
  expect((await put('word/ten', word(), reads)).status).toBe(403)
  expect((await drop('word/one', reads)).status).toBe(403)
  kept(await put('word/ten', word()))
  // whoever may not write is not told what waits
  expect((await get('word/ten', m.viewer)).status).toBe(404)
  expect((await put('word/ten', word(), m.viewer)).status).toBe(403)
  expect((await everyone(m.viewer)).every(({ state }) => state === 'approved')).toBe(true)
  expect((await everyone(m.viewer)).map(({ id }) => id)).not.toContain('ten')
  // the ERP is for the owner and the admin
  const ofAdmin = await m.token(m.admin, ['company_map:write', 'company_map:read'])
  expect(kept(await get('number/in-stock', ofAdmin)).state).toBe('approved')
  expect((await get('number/in-stock')).status).toBe(404)
  expect((await drop('number/in-stock')).status).toBe(404)
  expect((await everyone()).map(({ id }) => id)).not.toContain('in-stock')
  expect(JSON.stringify(await everyone())).not.toMatch(/erp|stock/i)
  // what the code said with the rights of the admin rests on a source that the editor may not ask
  const { content } = kept(await get('number/turnover', ofAdmin))
  kept(await put('number/turnover', { ...content, object: 'order' }, ofAdmin))
  expect(kept(await get('number/turnover', ofAdmin))).toMatchObject({ state: 'waits', content: { object: 'order' } })
  expect(kept(await get('number/turnover'))).toMatchObject({ state: 'approved', content: { object: 'invoice' } })
  // another organisation
  expect((await put('word/one', word(), m.c.members.B.owner)).status).toBe(404)
  // and in their own one the name is theirs: the answer is the same whether somebody else has such an entry
  const before = await m.entry('word/one')
  const alone = word({ stands_for: undefined })
  const [theirs, free] = [await put('word/one', alone, m.c.members.B.owner, m.c.orgB.id), await put('word/nobody-has-this', alone, m.c.members.B.owner, m.c.orgB.id)]
  expect([theirs.status, kept(theirs).state]).toEqual([free.status, kept(free).state])
  expect(await m.entry('word/one')).toEqual(before)
})

test('a document that is not for the code is not in what it reads, and stays in the entry when the code says it again', async () => {
  const env = { audit: m.w.deps.auditSink, now: m.w.deps.now }
  const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
  const source = { kind: 'document' as const, ref: 'handbook.md', quote: 'All that the board keeps' }
  const fileId = Bun.randomUUIDv7()
  await m.inA((tx) => putDrafts(env, tx, act, { userId: m.editor.userId, standing: { role: 'owner' }, isPerson: false }, {
    from: 'map-agent', finds: [{ kind: 'word', content: { id: 'rest', title: 'Rest', description: 'All that the board keeps', stands_for: { thing: 'customer' }, source } as never }], documents: { 'handbook.md': fileId },
    standing: { owner: 'role:sales-lead', valid: { from: '2026-05-01', until: null } }, writer: null,
  }))
  await m.approve('word/rest')
  const first = await get('word/rest')
  expect(first.text).not.toMatch(/board|handbook/)
  const { content, digest } = kept(first)
  // said again it is the same, and says so
  const writes = await m.writes()
  expect(kept(await put('word/rest', content))).toMatchObject({ state: 'approved', content, digest })
  expect((await m.entry('word/rest')).proposals).toEqual([])
  expect(await m.writes() - writes).toBeLessThanOrEqual(1)
  const changed = await put('word/rest', { ...content, title: 'The rest' })
  expect(changed.text).not.toMatch(/board|handbook/)
  expect(kept(changed)).toMatchObject({ state: 'waits', title: 'The rest' })
  const [row] = (await m.w.t.admin`select content, about from company_map_entries where org_id = ${m.c.orgA.id} and entry_id = 'rest'`) as unknown as [{ content: Content; about: { proposals: { content: Content }[] } }]
  expect(row.content).toMatchObject({ title: 'Rest', description: 'All that the board keeps', source })
  expect(JSON.stringify(row.about)).toContain('All that the board keeps')
  // the document had to go: nothing of it is left in what the code said either
  await m.w.t.admin`insert into company_map_papers (org_id, ref, file_id, read_version) values (${m.c.orgA.id}, 'handbook.md', ${fileId}, 1) on conflict do nothing`
  await m.inA((tx) => forgetPaper(tx, fileId, { now: new Date(m.w.deps.now()), isGone: true }))
  const [{ said, whole }] = (await m.w.t.admin`select (about->'inCode')::text as said, content::text || about::text as whole from company_map_entries where org_id = ${m.c.orgA.id} and entry_id = 'rest'`) as unknown as [{ said: string; whole: string }]
  expect(said).toContain('The rest')
  expect(whole).not.toMatch(/board|handbook/)
  expect(kept(await get('word/rest'))).toMatchObject({ state: 'waits', title: 'The rest' })
})

test('all of them in pages, each once', async () => {
  const all = await everyone()
  expect(all.length).toBeGreaterThan(8)
  const names = all.map(({ kind, id }) => `${kind}-${id}`)
  expect(names).toEqual([...new Set(names)].sort())
  expect(await everyone(code, 2)).toEqual(all)
  for (const one of all.slice(0, 4)) expect(kept(await get(`${one.kind}/${one.id}`))).toEqual(one)
  for (const cursor of ['x', 'bm9uZQ', `${Buffer.from("word-'; drop").toString('base64url')}`]) expect((await m.request(code, 'GET', m.path(`/entries?cursor=${cursor}`))).status).toBe(400)
})

test('two copies say something about the same entry at once: both are heard, and one of them waits', async () => {
  const answers = await Promise.all(Array.from({ length: 8 }, (_, n) => put('word/race', word({ title: `Title ${n % 4}` }))))
  expect(answers.map(({ status }) => status)).toEqual(Array.from({ length: 8 }, () => 200))
  const now = kept(await get('word/race'))
  expect(now.state).toBe('waits')
  expect((await m.entry('word/race')).content.title).toBe(now.title)
  await m.approve('word/race')
  await Promise.all([put('word/race', word({ title: 'A' })), put('word/race', word({ title: 'B' })), drop('word/race')])
  expect((await m.entry('word/race')).proposals.length).toBeLessThanOrEqual(1)
  expect((await m.entry('word/race')).counts).toBe(true)
})
