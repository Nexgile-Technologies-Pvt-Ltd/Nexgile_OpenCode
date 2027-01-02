/**
 * A large map in parts (GRF-5, docs/cloud/company-map-graph.md; docs/security/company-map.md: S1, S2): it comes short, and what is in some of its entries comes when somebody asks for it. Each
 * part is the same as in the whole graph of that person, and one that is not for them is not there, without a word.
 *
 * `GRAPH_TEST_BOXES=10000` measures it with 20,000 entries.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { FAR, graphKey, namedIn } from '@nexgile/agent-ontology/graph'
import { CompanyMapGraph, type CompanyMapGraphEntry, CompanyMapGraphFound, CompanyMapGraphParts } from '@nexgile/platform-client'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { companyWorld, from, type CompanyWorld } from '../../__tests__/company-world.ts'
import { type CompanyFind, putDrafts } from '../../drafts.ts'

const BOXES = Number(process.env.GRAPH_TEST_BOXES ?? 1_100)
const KINDS = ['crm', 'erp', 'shop', 'payroll']
let m: CompanyWorld
let at = 11
const random = (below: number): number => Math.floor(((at = (at * 16807) % 2147483647) / 2147483647) * below)

async function put(finds: CompanyFind[]): Promise<void> {
  const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
  await m.inA((tx) => putDrafts({ audit: m.w.deps.auditSink, now: m.w.deps.now }, tx, act, { userId: m.owner.userId, standing: { role: 'owner' }, isPerson: false }, { from: 'from-sql', finds, standing: { owner: 'role:sales-lead', valid: { from: '2027-01-01', until: null } } } as never))
}
const find = (kind: string, id: string, content: Record<string, unknown>, area?: string): CompanyFind => ({ kind, content: { id, description: 'Made up for a test.', ...content }, area: area ?? null }) as never
const said = { kind: 'person', ref: 'somebody' }

beforeAll(async () => {
  m = await companyWorld('graphparts')
  for (const name of ['CRM', 'ERP', 'Shop']) await m.source(name)
  await m.source('Payroll', [])
  const fields = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`field_${i}`, { type: 'string', title: `Field ${i}`, description: 'What stands in it.' }]))
  const objects = Math.round(BOXES / 2)
  const finds: CompanyFind[] = []
  for (let n = 0; n < objects; n++) finds.push(find('object', `table-${n}`, { title: `Table ${n}`, table: `sales.table_${n}`, key: ['field_0'], fields, source: from(KINDS[n % 4]!, `t.table_${n}`), questions: { also: [`Name ${n}`] } }, ['Sales', 'Finance', 'Stock'][n % 3]!))
  // numbers that only a person has said stand where their table stands
  for (let n = objects; n < BOXES; n++) finds.push(find('number', `number-${n}`, { title: `Number ${n}`, object: `table-${random(objects)}`, formula: 'count()', source: n % 2 ? from(KINDS[random(4)]!) : said }))
  for (let n = 0; n < BOXES; n++) finds.push(find('link', `link-${n}`, { title: 'belongs to', from: { object: `table-${n % objects}`, fields: ['field_1'] }, to: { object: `table-${Math.floor((n % objects) / 7)}`, fields: ['field_0'] }, many: 'from', source: said }))
  await put(finds)
  await m.w.t.admin`analyze company_map_entries, company_map_texts, company_map_places`
}, 170_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const graph = async (who: Person): Promise<CompanyMapGraph> => {
  const answer = await m.w.call(who, 'GET', m.url('/graph'))
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  return CompanyMapGraph.parse(answer.body)
}
const ask = (who: Person, query: string, orgId?: string) => m.w.call(who, 'GET', m.url(`/graph/parts${query}`, orgId))
const parts = async (who: Person, of: readonly string[], near = false): Promise<CompanyMapGraphParts> => {
  const answer = await ask(who, `?of=${encodeURIComponent(of.join(','))}${near ? '&near=true' : ''}`)
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  return CompanyMapGraphParts.parse(answer.body)
}
const shortOf = ({ fields, also: _also, papers: _papers, place: _place, ...entry }: CompanyMapGraphEntry) => ({ ...entry, ...(fields && { fieldCount: fields.length }) })
/** What changes in the graph with one of these. */
function around(entries: readonly CompanyMapGraphEntry[], of: readonly string[]): Set<string> {
  const all = new Set(of)
  for (let far = 0; far < FAR; far++) for (const entry of entries) if (namedIn(entry).some((key) => all.has(key))) all.add(graphKey(entry))
  return all
}

describe('a map with more than 2,000 entries', () => {
  test('comes short: what each is and what it names, and how many fields it has', async () => {
    const whole = await graph(m.admin)
    expect([whole.short, whole.entries.length]).toEqual([true, 2 * BOXES])
    expect(whole.entries.find(({ id }) => id === 'table-7')).toEqual({ kind: 'object', id: 'table-7', title: 'Table 7', state: 'draft', owner: 'role:sales-lead', area: 'Finance', sources: ['payroll'], fieldCount: 12 })
    expect(whole.entries.some((entry) => 'fields' in entry || 'also' in entry || 'papers' in entry || 'place' in entry)).toBe(false)
    // whoever sees only a part of it has a small map, which comes with everything
    const { entries, short } = await graph(m.editor)
    expect(entries.length).toBeLessThan(2 * BOXES)
    expect(short).toBe(entries.length > 2_000 ? true : undefined)
  })

  test('each part is the same as in the whole graph, for everybody, and only that', async () => {
    for (const who of [m.admin, m.editor]) {
      const { entries, short } = await graph(who)
      const there = new Map(entries.map((entry) => [graphKey(entry), entry]))
      for (let n = 0; n < 12; n++) {
        const of = [...new Set(Array.from({ length: 1 + random(40) }, () => graphKey(entries[random(entries.length)]!)))]
        const got = await parts(who, of)
        expect(got.entries.map(graphKey).sort()).toEqual([...of].sort())
        for (const entry of got.entries) expect(short ? shortOf(entry) : entry).toEqual(there.get(graphKey(entry))!)
        expect(Object.keys(got.sources).sort()).toEqual([...new Set(got.entries.flatMap(({ sources }) => sources))].sort())
      }
    }
    const { entries: [table], sources } = await parts(m.admin, ['object/table-7'])
    expect([table!.fields!.length, table!.also, table!.place, sources]).toEqual([12, ['Name 7'], 'sales.table_7', { payroll: 'Payroll' }])
  })

  test('with what names them, when somebody asks for that', async () => {
    for (const who of [m.admin, m.editor]) {
      const { entries } = await graph(who)
      for (const key of ['object/table-0', 'object/table-9', 'object/table-17', 'number/number-' + (BOXES - 1)]) {
        if (!entries.some((entry) => graphKey(entry) === key)) continue
        const got = new Set((await parts(who, [key], true)).entries.map(graphKey))
        // no source, no name and no state of another one hangs on it: those that name one that does are enough
        const direct = entries.filter((entry) => graphKey(entry) === key || namedIn(entry).includes(key)).map(graphKey)
        expect(direct.filter((one) => !got.has(one))).toEqual([])
        expect([...got].filter((one) => !around(entries, [key]).has(one))).toEqual([])
      }
    }
  })

  test('what is not for somebody is left out like what is nowhere: its name, its links, and its source', async () => {
    const got = await parts(m.editor, ['object/table-3', 'object/table-7', 'object/nowhere', 'object/table-1'], true)
    expect(got.entries.some(({ id }) => id === 'table-3' || id === 'table-7')).toBe(false)
    expect(got.entries.map(graphKey)).toContain('object/table-1')
    expect(JSON.stringify(got)).not.toMatch(/payroll|table-3"|table-7"/i)
    const { entries: _all, ...nothing } = await parts(m.editor, ['object/table-3'], true)
    expect([_all, nothing]).toEqual([[], { people: {}, sources: {}, places: { none: [], source: [], area: [], owner: [] } }])
    expect(await parts(m.editor, ['object/nowhere'], true)).toEqual({ entries: [], ...nothing })
    // these are drafts, which whoever only reads does not see
    expect((await parts(m.viewer, ['object/table-1'], true)).entries).toEqual([])
  })

  test('with the places that somebody has kept, in the groups in which they stand', async () => {
    const own = [{ key: 'object/table-1', x: 5, y: 6 }]
    for (const view of ['none', 'area']) expect((await m.w.call(m.admin, 'PUT', m.url('/graph/places'), { view, places: [...own, { key: 'object/table-3', x: 1, y: 1 }] })).status).toBe(204)
    expect((await parts(m.editor, ['object/table-1', 'object/table-3'])).places).toEqual({ none: own, source: [], area: own, owner: [] })
  })
})

describe('what is found in a map that came short', () => {
  const found = async (who: Person, words: string): Promise<string[]> => {
    const answer = await m.w.call(who, 'GET', m.url(`/graph/find?words=${encodeURIComponent(words)}`))
    expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
    return CompanyMapGraphFound.parse(answer.body).keys
  }
  test('by the name of a field, of a table, and by what people also say', async () => {
    await m.add('object/refunds', { title: 'Refunds', table: 'erp.money_back', source: from('crm', 'erp.money_back'), fields: { number: { type: 'string', title: 'Straßenname' }, customer: { type: 'string', title: 'Customer' }, amount: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Amount' }, day: { type: 'string', format: 'date', title: 'Day' } } })
    for (const words of ['strassen', 'STRASSENNAME', 'money_back', 'refu']) expect([words, await found(m.admin, words)]).toEqual([words, ['object/refunds']])
    expect(await found(m.admin, 'name 7')).toContain('object/table-7')
    expect(await found(m.admin, '100 %')).toEqual([])
  })
  test('only in what somebody may see: a table of a closed source is not found, and nothing says so', async () => {
    expect(await found(m.admin, 'sales.table_7')).toContain('object/table-7')
    expect((await found(m.editor, 'sales.table_7')).filter((key) => key === 'object/table-7' || key === 'object/table-3')).toEqual([])
    expect(await found(m.editor, 'payroll')).toEqual([])
    expect(await found(m.viewer, 'table')).toEqual([])
  })
  test('with words that are words, by whoever may read', async () => {
    for (const query of ['', '?words=', '?words=%20', `?words=${'x'.repeat(201)}`, '?words=a&in=b']) expect([query.slice(0, 20), (await m.w.call(m.admin, 'GET', m.url(`/graph/find${query}`))).status]).toEqual([query.slice(0, 20), 400])
    expect((await m.w.call(m.c.members.B.owner, 'GET', m.url('/graph/find?words=table'))).status).toBe(404)
  })
})

describe('what somebody else changes', () => {
  test('an entry that comes back brings the links to it that were there, and what stands somewhere only because of it', async () => {
    const source = { source: said }
    await m.add('object/late', { title: 'Late', source: from('crm', 't.late') })
    await m.add('link/early', { title: 'belongs to', from: { object: 'late', fields: ['customer'] }, to: { object: 'table-1', fields: ['field_0'] }, many: 'from', ...source })
    await m.add('number/first', { title: 'First', object: 'late', formula: 'sum(amount)', ...source })
    await m.add('thing/late', { title: 'Late thing', in: { crm: { object: 'late', key: 'number' }, erp: { object: 'table-1', key: 'field_0' } }, leading: 'crm', ...source })
    const four = ['link/early', 'number/first', 'object/late', 'thing/late']
    const said4 = async () => (await parts(m.admin, four)).entries.map(({ kind, id, from: a, about, parts: made, sources }) => [`${kind}/${id}`, a ?? about ?? made, sources])
    const before = await said4()
    expect(before).toEqual([['link/early', 'object/late', ['crm', 'erp']], ['number/first', ['object/late'], ['crm']], ['object/late', undefined, ['crm']], ['thing/late', ['object/late', 'object/table-1'], ['crm', 'erp']]])
    await m.decide('object/late', { decision: 'take_out', revision: (await m.entry('object/late')).revision, note: 'by mistake' }, m.editor)
    expect(await said4()).toEqual([['link/early', undefined, ['erp']], ['number/first', undefined, []], ['thing/late', ['object/table-1'], ['crm', 'erp']]])
    await m.decide('object/late', { decision: 'bring_back', revision: (await m.entry('object/late')).revision }, m.editor)
    const { entries } = await parts(m.admin, ['object/late'], true)
    expect(entries.map(graphKey).sort()).toEqual(four)
    expect(await said4()).toEqual(before)
  })
  test('when more name it than one answer holds, it says so, and nothing is left out in silence', async () => {
    await put([find('object', 'middle', { title: 'Middle', table: 't.middle', key: ['id'], fields: { id: { type: 'string' } }, source: from('crm', 't.middle') })])
    for (const from of [0, 500, 1_000]) await put(Array.from({ length: 500 }, (_, n) => from + n).map((n) => find('number', `of-middle-${n}`, { title: `Of the middle ${n}`, object: 'middle', formula: 'count()', source: said })))
    const got = await parts(m.admin, ['object/middle'], true)
    expect([got.more, got.entries.map(graphKey)]).toEqual([true, ['object/middle']])
    expect((await parts(m.admin, ['object/middle'])).more).toBeUndefined()
  }, 60_000)
})

describe('who may ask', () => {
  test('whoever may read the map, also with a token for it, and nobody of another organisation', async () => {
    expect((await ask(m.viewer, '?of=object/table-1')).status).toBe(200)
    const [other, nowhere] = [await ask(m.c.members.B.owner, '?of=object/table-1'), await ask(m.c.members.B.owner, '?of=object/table-1', crypto.randomUUID())]
    expect([other.status, nowhere.status]).toEqual([404, 404])
    expect(other.body.error.code).toBe(nowhere.body.error.code)
    expect(other.text).not.toContain('table')
  })
  test('only for keys of entries, and not for too many', async () => {
    for (const query of ['', '?of=', '?of=table', '?of=object/a&near=1', '?of=object/a&also=1', `?of=${Array.from({ length: 41 }, (_, n) => `object/o${n}`).join(',')}`, `?of=object/${'x'.repeat(400)}`]) expect([query.slice(0, 40), (await ask(m.admin, query)).status]).toEqual([query.slice(0, 40), 400])
    expect((await ask(m.admin, `?of=${Array.from({ length: 40 }, (_, n) => `object/o${n}`).join(',')}`)).status).toBe(200)
  })
  test('with the switch off there are no parts, and nothing is found', async () => {
    for (const rules of [{ enabled: false }, { enabled: true, percent: 100 }]) {
      await m.w.t.admin`update feature_flags set rules = ${rules} where key = 'cloud.company_map'`
      await m.w.deps.flags.refresh()
      for (const path of ['/graph/parts?of=object/table-1', '/graph/find?words=table']) {
        const { status, body } = await m.w.call(m.admin, 'GET', m.url(path))
        expect([status, body.error?.code]).toEqual(rules.enabled ? [200, undefined] : [403, 'feature_disabled'])
      }
    }
  })
})

test('a large answer goes out packed to whoever takes that, and says the same', async () => {
  const get = (takes: string) => m.w.fetch(`${BASE}${m.url('/graph')}`, { headers: { cookie: m.admin.cookie, 'accept-encoding': takes } })
  const [plain, packed, refused] = [await get('identity'), await get('br, gzip'), await get('gzip;q=0')]
  expect([plain, packed, refused].map(({ headers }) => [headers.get('content-encoding'), headers.get('vary')])).toEqual([[null, 'Accept-Encoding'], ['gzip', 'Accept-Encoding'], [null, 'Accept-Encoding']])
  const bytes = new Uint8Array(await packed.arrayBuffer())
  const text = await plain.text()
  expect(bytes.length).toBeLessThan(text.length / 8)
  expect(new TextDecoder().decode(Bun.gunzipSync(bytes)) === text).toBe(true)
})

test.if(BOXES > 5_000)('how long it takes', async () => {
  for (const who of [m.admin, m.editor]) for (let i = 0; i < 4; i++) {
    const started = performance.now()
    const { text } = await m.w.call(who, 'GET', m.url('/graph'))
    const read = performance.now()
    const got = await ask(who, `?of=${Array.from({ length: 40 }, (_, n) => `object/table-${n * 4 + 1 + i}`).join(',')}`)
    const some = performance.now()
    await ask(who, '?of=object/table-1&near=true')
    console.info(`[graph] ${who === m.admin ? 'admin' : 'editor'}: all ${Math.round(read - started)} ms, ${text.length} bytes, packed ${Bun.gzipSync(Buffer.from(text), { level: 1 }).length}; 40 parts ${Math.round(some - read)} ms, ${got.text.length} bytes; one with its names ${Math.round(performance.now() - some)} ms`)
  }
}, 120_000)
