/**
 * Things in several sources and the words of the company (CMP-2, #2434) in the business map of a project: the same review, the same rights, the same audit
 * log as every other entry. Run by `bun run test:platform studio-map-things` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { ENTRY_KINDS } from '@nexgile/agent-ontology'
import type { StudioFileInput } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { AUDIT_ACTIONS } from '../../../audit/catalogue.ts'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { example, mapWorld, type MapWorld } from './map-world.ts'

setDefaultTimeout(120_000)
const DRAFTS: StudioFileInput[] = example('one-customer').map((file) => ({ ...file, content: file.content.replace(/^state: approved$/m, 'state: draft').replace(/^approved: .*$/m, '') }))
const [CUSTOMER, WORD, LINK] = ['thing/customer', 'word/customer', 'link/invoice-customer']
const CUSTOMER_FILE = 'ontology/things/customer.yaml'

let m: MapWorld
beforeAll(async () => { m = await mapWorld('cmp2') }, 120_000)
beforeEach(() => { m.w.clock.now += 130_000 })
afterAll(() => m?.w.close(), 60_000)

test('every kind of entry has its place in the audit log and for the tool that reads the map', () => {
  for (const kind of ENTRY_KINDS) {
    const entry = kind === 'variant' ? 'variant/customer.austria' : `${kind}/customer`
    const { sample, details } = AUDIT_ACTIONS['studio.entry.approved']
    expect([entry, details.safeParse({ ...sample, entry }).success]).toEqual([entry, true])
    expect([entry, SPECS_MCP_TOOLS.read_business_map.input.safeParse({ entries: [entry] }).success]).toEqual([entry, true])
  }
})

test('a thing and a word are found, and approved by who may, one after the other', async () => {
  const id = await m.project(DRAFTS)
  const map = await m.map(id)
  expect(map.entries.map(({ kind, id: name }) => `${kind}/${name}`)).toEqual(expect.arrayContaining([CUSTOMER, 'thing/order-line', 'thing/plant', WORD, LINK]))
  expect(map.facets.kinds).toEqual(expect.arrayContaining([{ value: 'thing', count: 3 }, { value: 'word', count: 4 }]))
  expect(await m.entry(id, CUSTOMER)).toMatchObject({ title: 'Customer', file: CUSTOMER_FILE, state: 'draft', problems: [] })

  // whoever may not decide is refused, and nothing of it is in the other organisation
  const now = await m.entry(id, CUSTOMER)
  const body = { decision: 'approve' as const, seen: now.digest!, revision: now.revision }
  for (const role of ['viewer', 'editor'] as const) expect([role, (await m.send(id, CUSTOMER, body, m.c.members.A[role])).status]).toEqual([role, 403])
  expect((await m.w.call(m.c.members.B.owner, 'GET', m.url(id, `/entries/${CUSTOMER}`, m.c.orgB.id))).status).toBe(404)
  expect((await m.w.call(m.c.members.B.owner, 'GET', m.url(id, `/entries/${CUSTOMER}`))).status).toBe(404)
  expect(await m.file(id, CUSTOMER_FILE)).toContain('state: draft')

  for (const key of [CUSTOMER, WORD, LINK]) await m.approve(id, key)
  expect(await m.file(id, CUSTOMER_FILE)).toContain('state: approved')
  expect(await m.file(id, 'ontology/words/customer.yaml')).toContain('state: approved')
  const log = (await auditRows(m.w.t.admin, m.c.orgA.id, 'studio.entry.approved')).filter((row) => row.target_id === id)
  expect(log.map(({ details }) => (details as { entry: string }).entry).sort()).toEqual([LINK, CUSTOMER, WORD].sort())
  // the log names the entry, and holds no rule and no text of it
  expect(JSON.stringify(log)).not.toMatch(/kunnr|C-|zeros|buys from us/)
})

test('a match is found, approved like every other entry, and a change of what it compares takes the approval away (#2511)', async () => {
  const MATCH = 'match/callers-and-accounts'
  const file = 'ontology/matches/callers-and-accounts.yaml'
  const id = await m.project(example('client-by-name').map((one) => ({ ...one, content: one.content.replace(/^state: approved$/m, 'state: draft').replace(/^approved: .*$/m, '') })))
  expect((await m.map(id)).facets.kinds).toEqual(expect.arrayContaining([{ value: 'match', count: 1 }]))
  expect(await m.entry(id, MATCH)).toMatchObject({ title: 'Callers and accounts', file, state: 'draft', problems: [] })
  await m.approve(id, MATCH)
  expect(await m.file(id, file)).toContain('state: approved')
  const log = (await auditRows(m.w.t.admin, m.c.orgA.id, 'studio.entry.approved')).filter((row) => row.target_id === id)
  expect(log.map(({ details }) => (details as { entry: string }).entry)).toEqual([MATCH])
  expect(JSON.stringify(log)).not.toMatch(/company|0\.9/)
  await m.save(id, [{ path: file, content: (await m.file(id, file))!.replace('sure: "0.9"', 'sure: "0.7"') }])
  expect((await m.entry(id, MATCH)).state).not.toBe('approved')
})

test('another key rule is another meaning: the approval is gone, and so are the results of the checks', async () => {
  const id = await m.project(DRAFTS)
  const entry = await m.entry(id, CUSTOMER)
  const results = [{ name: 'common key', outcome: 'passed' }, { name: 'partners', outcome: 'passed', note: '10 of 100 keys (10%) of "erp" are not in "crm".' }]
  const checked = await m.w.call(m.c.members.A.editor, 'POST', m.url(id, '/checks'), { from: 'map-check', at: new Date(m.w.clock.now).toISOString(), entries: [{ kind: 'thing', id: 'customer', digest: entry.digest, results }] })
  expect([checked.status, checked.text]).toEqual([200, expect.stringContaining('"passed":1')])
  expect(await m.entry(id, CUSTOMER)).toMatchObject({ state: 'tested', checks: { results } })
  await m.approve(id, CUSTOMER)

  const before = (await m.file(id, CUSTOMER_FILE))!
  await m.save(id, [{ path: CUSTOMER_FILE, content: before.replace('kunnr, zeros: none', 'kunnr, strip: "00", zeros: none') }])
  const after = await m.entry(id, CUSTOMER)
  expect(after).toMatchObject({ state: 'draft', checks: null, approved: { changes: [{ path: ['in', 'erp', 'strip'], after: '00' }] } })
  expect(after.digest).not.toBe(entry.digest)
})

test('nobody approves a thing that is not complete', async () => {
  const broken = (was: string, is: string) => DRAFTS.map((file) => (file.path === CUSTOMER_FILE ? { ...file, content: file.content.replace(was, is) } : file))
  for (const [was, is, says] of [['leading: crm\n', '', /Nobody says which part leads/], ['leads: { name: crm,', 'leads: { name: sales,', /"sales" is no part of this thing/]] as const) {
    const id = await m.project(broken(was, is))
    const entry = await m.entry(id, CUSTOMER)
    expect(entry.problems.map(({ message }) => message).join(' ')).toMatch(says)
    expect(entry.blocks).toContain('not_complete')
    expect((await m.send(id, CUSTOMER, { decision: 'approve', seen: entry.digest!, revision: entry.revision })).status).toBe(409)
  }
})

test('a number over a thing is complete when each row counts once, and the map says why it does not', async () => {
  const said = async (formula: string, more = '') => {
    const id = await m.project(DRAFTS.map((file) => (file.path === 'ontology/numbers/freight-cost.yaml' ? { ...file, content: file.content.replace('formula: sum(cost)', `formula: ${formula}${more}`) } : file)))
    return [(await m.entry(id, 'number/freight-cost')).problems.map(({ path, message }) => `${path.join('.')}: ${message}`), (await m.entry(id, 'number/freight-share')).problems.length] as const
  }
  expect(await said('sum(cost)')).toEqual([[], 0])
  // over the link from an invoice to its line, and never the other way
  expect(await said('sum(cost, country == "DE")')).toEqual([[], 0])
  const [[several], depends] = await said('sum(cost, invoice.state == "open")')
  expect([several, depends]).toEqual([expect.stringMatching(/^formula: One row of .+ can have several of .+, so it would count once for each of them/), 1])
  expect((await said('sum(kost)'))[0]).toEqual(['formula: The thing "order-line" has no field "kost". Did you mean "cost"?'])
  expect((await said('sum(cost)', '\nwhere: nobody.knows == "1"'))[0]).toEqual(['where: There is no thing and no object "nobody" in the map.'])
})

test('numbers and examples over a part that only a match finds are complete, and say so when the match is gone (#2511)', async () => {
  const papers = 'state: draft\nsource: { kind: person, ref: The head of the support }\nowner: role:sales-head\nvalid: { from: 2027-01-01, until: null }\n'
  const FILE = 'ontology/matches/callers-and-accounts.yaml'
  const files: StudioFileInput[] = [
    ...example('client-by-name'),
    ...[['callers', 'object: caller\nformula: count()'], ['accounts', 'object: account\nformula: count()'], ['callers-per-account', 'thing: customer\nformula: callers / accounts']]
      .map(([name, rest]) => ({ path: `ontology/numbers/${name}.yaml`, content: `id: ${name}\ntitle: ${name}\n${rest}\n${papers}` })),
    { path: 'ontology/examples/callers-by-town.yaml', content: `id: callers-by-town\ntitle: Callers by town\nquestion: How many callers and accounts are there in each town?\nquery: SELECT town, callers, accounts FROM customer GROUP BY town\n${papers}` },
  ]
  const said = async (id: string) => Promise.all(['number/callers-per-account', 'example/callers-by-town'].map(async (key) => (await m.entry(id, key)).problems.map(({ message }) => message).join(' ')))
  const id = await m.project(files)
  expect(await said(id)).toEqual(['', ''])
  // without the match nobody knows which caller is which account, so the callers have no town of an account. Both are still counted, each for itself
  await m.save(id, [], [FILE])
  expect(await said(id)).toEqual(['', expect.stringContaining('only by the match "callers-and-accounts", and that one cannot be used here: it is not in the map')])
  await m.save(id, [files.find(({ path }) => path === FILE)!])
  expect(await said(id)).toEqual(['', ''])
})

test('two organisations write the same customer at the same time, and nothing of the one is with the other', async () => {
  const base = (org: string) => `/api/v1/orgs/${org}/studio/projects`
  const [a, b] = await Promise.all([
    m.w.call(m.c.members.A.editor, 'POST', base(m.c.orgA.id), { title: 'Lamps', files: DRAFTS }),
    m.w.call(m.c.members.B.owner, 'POST', base(m.c.orgB.id), { title: 'Lamps', files: DRAFTS.map((file) => (file.path === CUSTOMER_FILE ? { ...file, content: file.content.replace('title: Customer', 'title: Patron') } : file)) }),
  ])
  expect([a.status, b.status]).toEqual([201, 201])
  const titleIn = async (who: typeof m.c.members.B.owner, id: string, org: string) => (await m.w.call(who, 'GET', m.url(id, `/entries/${CUSTOMER}`, org))).body.title as string
  expect([await titleIn(m.c.members.A.admin, a.body.id, m.c.orgA.id), await titleIn(m.c.members.B.owner, b.body.id, m.c.orgB.id)]).toEqual(['Customer', 'Patron'])
  expect((await m.w.call(m.c.members.A.admin, 'GET', m.url(b.body.id, `/entries/${CUSTOMER}`))).status).toBe(404)
})
