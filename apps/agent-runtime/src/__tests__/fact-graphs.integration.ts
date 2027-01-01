/**
 * The facts of a knowledge base in a Neo4j of the customer, over the routes of the real program (KNW-4, #2158, docs/agents/knowledge-facts.md): an
 * administrator connects it, everybody gets the same answers as before, whoever decides about facts settles what somebody has changed over there, and the
 * way back leaves nothing. The database is a made-up Neo4j that answers as the real one does. What happens in every bad moment is tested in
 * `packages/agent-runtime/src/knowledge-facts`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { FactGraphLines } from '@nexgile/agent-runtime/connectors/fact-graph'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { listFactGraphs, listTroubles, sayHowFactGraphIs } from '@nexgile/agent-runtime/store'
import { startNeo4j } from '../../../../infra/dev/fake-indexes/index.ts'
import type { AreaFeature } from '../features.ts'
import { type Asked, dataIn, type ScriptAnswer, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { factsModel } from './facts-model.ts'
import { newRelease } from './installed-release.ts'
import { createInstallation, quietSignInService, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
const AREA = '/api/v1/areas/finance'
const BASES = `${AREA}/knowledge-bases`
const WORD = `Word-MARKER-${crypto.randomUUID()}`
const ON: AreaFeature[] = ['knowledge', 'knowledge_facts', 'settings', 'connections', 'organization_rules']
const KINDS = {
  kinds: [{ id: 'part', title: 'Part' }, { id: 'unit', title: 'Unit' }, { id: 'order', title: 'Order' }],
  links: [{ id: 'built_into', title: 'is built into', back: 'contains', from: 'part', to: 'unit' }, { id: 'waited_for', title: 'is waited for by', back: 'waits for', from: 'unit', to: 'order' }],
}
const PARTS = '# Page 4\n\nPart P-20 is built into unit U-1. Part P-30 is built into unit U-2.'
const ORDERS = '# June\n\nUnit U-1 is waited for by order 4711. Unit U-2 is waited for by order 4712.'

let t: TestInstallation
let program: Program | null = null
let model: ScriptedModelServer
let neo: Awaited<ReturnType<typeof startNeo4j>>
let eyes: FactGraphLines
/** Ada and Max are administrators, Olga owns the bases, Eddie brings documents, Sven only searches, Nora works in another area, and `bot` is a program. */
let people: Record<'ada' | 'max' | 'olga' | 'eddie' | 'sven' | 'nora' | 'bot', TestCaller>

/** Reads documents and writes paths, and is the agent of the package too: it names every source that its read has given it. */
function careful(asked: Asked): ScriptAnswer {
  const { system, asked: [text = ''], answers } = asked
  const said = factsModel(system, text)
  if (said !== null) return { says: said }
  if (answers.length === 0) return { tool: 'ask-plant', input: { question: String(asked.input.question) } }
  const rows = answers[0]!.includes('<data-') ? (dataIn(answers[0]!) as unknown as Array<{ answer: string | null; title: string }>) : []
  const orders = rows.flatMap(({ answer }) => (answer === null ? [] : [answer]))
  return { says: { answer: orders.length === 0 ? 'I do not know.' : `${orders.join(', ')} after ${rows.map(({ title }) => title).join(' and ')}.`, orders } }
}

beforeAll(async () => {
  model = startScriptedModel()
  model.script = careful
  neo = await startNeo4j({ user: 'writer', password: WORD })
  eyes = new FactGraphLines({ connectionOf: async () => ({ settings: { base: 'none', store: 'neo4j', host: '127.0.0.1', port: neo.port, database: 'neo4j', user: 'writer', tls: 'off' }, secret: WORD }) })
  t = await createInstallation((text) => `${withFeatures(...ON)(text).replace(/^( {2}finance:\n)/m, `$1    connectionHosts: [127.0.0.1]\n    content: ${JSON.stringify({ classes: [{ scheme: 'pspf', rules: [{ from: 'protected', systems: [] }] }] })}\n`)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
`)
  await startWith(...ON)
})
afterAll(async () => {
  await t?.drop()
  await model?.stop()
  eyes?.close()
  await neo?.close()
})
/** One program at a time: the library of the engine allows one in a process. */
async function startWith(...features: AreaFeature[]): Promise<void> {
  await program?.stop()
  const settings = t.settings()
  program = await t.start({ fetch: (url, init) => (String(url).startsWith(model.url) ? fetch(url, init) : quietSignInService(url, init)) }, { ...settings, areas: settings.areas.map((area) => ({ ...area, features })) })
  people ??= {
    ada: await addPerson(program, 'Ada', { finance: ['administrator'] }), max: await addPerson(program, 'Max', { finance: ['administrator'] }),
    olga: await addPerson(program, 'Olga', { finance: ['operator', 'finance-head', 'clerk', 'employee'] }), eddie: await addPerson(program, 'Eddie', { finance: ['editors', 'clerk'] }), sven: await addPerson(program, 'Sven', { finance: ['clerk'] }),
    nora: await addPerson(program, 'Nora', { sales: ['administrator', 'operator', 'finance-head'] }), bot: await addKey(program, 'finance', 'builder'),
  }
}

type Who = keyof typeof people
const api = async (who: Who, method: string, path: string, body?: unknown): Promise<any> => {
  const { status, body: said } = await call(program!, people[who], method, `${AREA}${path}`, body)
  return { status, ...said }
}
let count = 0
async function newBase(texts: Record<string, string> = { parts: PARTS, orders: ORDERS }, id = `plant-${++count}`): Promise<string> {
  expect((await api('ada', 'POST', '/knowledge-bases', { id, title: 'The plant', owner: 'finance-head', editors: ['editors'], searchers: ['clerk'], agents: ['*'] })).status).toBe(201)
  expect((await api('olga', 'PUT', `/knowledge-bases/${id}/facts/kinds`, { ...KINDS, trusted: ['hand'], kindsVersion: 0 })).status).toBe(200)
  if (Object.keys(texts).length > 0) await bring(id, texts)
  return id
}
async function bring(id: string, texts: Record<string, string>): Promise<void> {
  expect((await api('eddie', 'POST', `/knowledge-bases/${id}/changes`, { put: Object.entries(texts).map(([name, text]) => ({ name, text })) })).status).toBe(201)
  const { number, status } = await api('eddie', 'POST', `/knowledge-bases/${id}/facts/readings`, { mostUsd: 5 })
  expect(status).toBe(201)
  await until('the documents are read', async () => (await api('eddie', 'GET', `/knowledge-bases/${id}/facts`)).readings.find((one: any) => one.number === number).state === 'done')
}
const settings = (more: JsonObject = {}): JsonObject => ({ store: 'neo4j', host: '127.0.0.1', port: neo.port, database: 'neo4j', user: 'writer', tls: 'off', keeps: { prefix: 'Nx_' }, ...more })
const page = (base: string, who: Who = 'ada') => api(who, 'GET', `/knowledge-bases/${base}/graph`)
const asked = async (base: string, more: JsonObject, secret: object | null) => ({ settings: settings(more), secret, replaces: (await page(base)).now?.change ?? null })
const tryIt = async (base: string, more: JsonObject = {}, secret: object | null = { password: WORD }, who: Who = 'ada') => api(who, 'POST', `/knowledge-bases/${base}/graph/test`, await asked(base, more, secret))
const look = async (base: string, more: JsonObject = {}, who: Who = 'ada') => api(who, 'POST', `/knowledge-bases/${base}/graph/there`, await asked(base, more, { password: WORD }))
const save = async (base: string, more: JsonObject = {}, secret: object | null = { password: WORD }, who: Who = 'ada') => api(who, 'PUT', `/knowledge-bases/${base}/graph`, { ...(await asked(base, more, secret)), reason: 'The plant asks its own graph' })
const takeAway = async (base: string, more: object = {}, who: Who = 'ada') => api(who, 'POST', `/knowledge-bases/${base}/graph/take-away`, { replaces: (await page(base)).now?.change ?? null, reason: 'We do not need it any more', ...more })
const ask = (base: string, question: string, who: Who = 'sven') => api(who, 'POST', `/knowledge-bases/${base}/facts/questions`, { question })
const agree = async (name: string, who: Who = 'max') => {
  const { proposals } = await api(who, 'GET', '/settings/proposals')
  const one = (proposals as Array<{ id: string; name: string; digest: string }>).find((proposal) => proposal.name === `connections.${name}`)!
  return api(who, 'POST', `/settings/proposals/${one.id}/approve`, { digest: one.digest })
}
/** As somebody who sits in front of the database. */
const there = (text: string): Promise<Array<Record<string, any>>> =>
  eyes.with({ areaId: 'finance', connection: 'eyes', timeoutMs: 5_000, mayWrite: true }, async (line, signal) => (await line.rows(text, {}, signal, true)).map((row) => row as Record<string, any>))
const ready = (base: string) => until('its facts lie there', async () => {
  const { state } = await page(base)
  return state?.state === 'ready' && state.waiting === 0 && state.facts === state.wanted
})
/** Its settings hold, whoever has to agree. */
async function connected(base: string, more: JsonObject = {}): Promise<string> {
  expect(await save(base, more)).toMatchObject({ status: 200 })
  const { connection, now } = await page(base)
  if (now === null || (await api('ada', 'GET', '/settings/proposals')).proposals.length > 0) expect(await agree(connection)).toMatchObject({ state: 'changed' })
  if ((await page(base)).now.secret === 'missing') expect((await api('ada', 'PUT', `/connections/${connection}/secret`, { parts: { password: WORD } })).status).toBe(200)
  return connection
}
const PLANT = { reads: { kinds: { machine: { label: 'Machine', name: 'serial', title: 'Machine' }, site: { label: 'Site', name: 'name', title: 'Site' }, unit: { label: 'Assembly', name: 'code', same_as: 'unit' } }, links: { runs_on: { type: 'RUNS', from: 'machine', to: 'unit', title: 'runs', back: 'runs on' }, stands_in: { type: 'AT', from: 'machine', to: 'site', title: 'stands in', back: 'has' } } } }
const plant = () => there("CREATE (m:Machine { serial: 'M-17', built: 2019 }), (s:Site { name: 'Hall 3' }), (a:Assembly { code: 'U-1' }), (m)-[:RUNS]->(a), (m)-[:AT]->(s)")

test('a test writes and reads something of its own, and leaves nothing. What does not work is said, and is not kept', async () => {
  const base = await newBase()
  expect(await page(base)).toMatchObject({ connection: `facts-${base}`, now: null, state: null, whyNot: null, title: 'Neo4j', parts: [{ name: 'password', isRequired: true }], kinds: [{ id: 'part', title: 'Part', usual: 'Part' }, { id: 'unit' }, { id: 'order' }], links: [{ id: 'built_into', usual: 'IS_BUILT_INTO' }, { id: 'waited_for' }] })
  expect(await tryIt(base)).toMatchObject({ status: 200, ok: true, code: null, message: null, wrote: { ms: expect.any(Number) }, read: null })
  expect(await there('MATCH (n) RETURN count(n) AS count')).toEqual([{ count: 0 }])
  expect(await tryIt(base, {}, { password: 'wrong' })).toMatchObject({ status: 200, ok: false, wrote: null, message: expect.stringContaining('Neo4j') })
  expect(await save(base, {}, { password: 'wrong' })).toMatchObject({ status: 409, error: { reason: 'test_failed' } })
  expect(await tryIt(base, { port: 1 })).toMatchObject({ status: 200, ok: false })
  expect(await tryIt(base, { host: '10.0.0.1' })).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.host' }] } })
  expect(await tryIt(base, { keeps: { prefix: '1x' } })).toMatchObject({ status: 400, error: { fields: [{ field: 'settings.keeps.prefix' }] } })
  expect(await tryIt(base, {}, null)).toMatchObject({ status: 400, error: { fields: [{ field: 'secret.password' }] } })
  // nodes of somebody else that are called like ours
  await there("CREATE (n:Nx_Thing { name: 'Of the works council' })")
  expect(await tryIt(base)).toMatchObject({ ok: false, code: 'cannot', message: expect.stringContaining('Write another prefix') })
  await there('MATCH (n:Nx_Thing) DETACH DELETE n')
  // only an administrator, and nobody of another area
  for (const who of ['sven', 'olga', 'bot'] as const) expect([(await page(base, who)).status, (await tryIt(base, {}, { password: WORD }, who)).status, (await save(base, {}, { password: WORD }, who)).status, (await takeAway(base, {}, who)).status]).toEqual([403, 403, 403, 403])
  expect((await page(base, 'nora')).status).toBe(404)
  expect((await page(base)).now).toBeNull()
})

test('the facts lie there, everybody gets the same answer, and somebody changes them over there', async () => {
  const base = await newBase()
  const before = await ask(base, 'Which orders wait because of P-20?')
  expect(before).toMatchObject({ cannot: null, answers: [{ thing: { name: '4711' } }], missing: null })
  const connection = await connected(base)
  await ready(base)
  expect(await page(base)).toMatchObject({ now: { kind: 'graph', secret: 'kept', settings: { store: 'neo4j', keeps: { prefix: 'Nx_' } } }, state: { state: 'ready', facts: 4, things: 6, wanted: 4, differences: 0, problem: null } })
  expect((await api('sven', 'GET', `/knowledge-bases/${base}/facts`))).toMatchObject({ graph: { title: 'Neo4j', state: 'ready', differences: 0 }, theirs: null })
  expect(await there('MATCH (:Nx_Part)-[r:Nx_IS_BUILT_INTO]->(:Nx_Unit) RETURN count(r) AS count')).toEqual([{ count: 2 }])
  const questions = neo.questions.length
  expect(await ask(base, 'Which orders wait because of P-20?')).toEqual(before)
  expect(neo.questions.length).toBeGreaterThan(questions)
  // the pages that look at connections know it, with the password nowhere
  const { connections } = await api('ada', 'GET', '/connections')
  expect(connections.find(({ name }: any) => name === connection)).toMatchObject({ kind: 'graph', system: 'Neo4j', usedBy: ['The plant'], lastTest: { ok: true } })
  expect((await api('ada', 'POST', `/connections/${connection}/test`))).toMatchObject({ ok: true, steps: expect.arrayContaining([expect.objectContaining({ question: 'can_read', state: 'yes', message: 'The database can be read.' })]) })
  expect((await api('ada', 'GET', `/connections/${connection}/uses`)).index).toEqual({ id: base, title: 'The plant' })
  expect(JSON.stringify([await page(base), connections, t.lines])).not.toContain(WORD)

  // somebody deletes a unit over there. Nobody gets less than before, and the first question that comes to it makes somebody look
  await there("MATCH (n:Nx_Unit { name: 'U-1' }) DETACH DELETE n")
  expect(await ask(base, 'Which orders wait because of P-20?')).toEqual(before)
  let list: any
  await until('it is noticed', async () => (list = await api('eddie', 'GET', `/knowledge-bases/${base}/graph/differences`)).differences.length > 0)
  expect(list).toMatchObject({ hidden: 0, next: null, differences: [{ what: 'thing', kind: 'gone', thing: { kind: 'unit', name: 'U-1' }, facts: 2, mayTakeOver: true }] })
  expect(await ask(base, 'Which orders wait because of P-20?')).toEqual(before)
  expect((await api('eddie', 'GET', `/knowledge-bases/${base}/facts`)).graph.differences).toBe(1)
  const [gone] = list.differences
  const those = [{ what: gone.what, id: gone.id, kind: gone.kind }]
  for (const who of ['sven', 'bot'] as const) expect((await api(who, 'POST', `/knowledge-bases/${base}/graph/differences/decisions`, { those, does: 'put_back' })).status).toBe(403)
  expect(await api('eddie', 'POST', `/knowledge-bases/${base}/graph/differences/decisions`, { those, does: 'put_back' })).toMatchObject({ status: 200, settled: 1 })
  await until('it is there again', async () => (await there("MATCH (n:Nx_Unit { name: 'U-1' })-[r]-() RETURN count(r) AS count"))[0]!.count === 2)
  expect((await api('eddie', 'GET', `/knowledge-bases/${base}/graph/differences`)).differences).toEqual([])
  // fifty are one page and the end of it; of one more there is a second page
  for (const [most, ...pages] of [[50, 50], [51, 50, 1]] as Array<[number, ...number[]]>) {
    await t.owner`insert into fact_graph_differences (area_id, graph_id, what, item_id, kind, theirs, seen_at)
      select area_id, id, 'thing', 900000 + n, 'held', '{"name":"X"}', '2027-01-01T00:00:00Z' from fact_graphs, generate_series(1, ${most}::int) n where base_id = ${base} on conflict do nothing`
    const turned: any[][] = []
    for (let next: string | null = ''; next !== null; ) {
      const answer = await api('olga', 'GET', `/knowledge-bases/${base}/graph/differences${next && `?after=${encodeURIComponent(next)}`}`)
      expect(answer.status).toBe(200)
      turned.push(answer.differences)
      next = answer.next
    }
    expect([turned.map((one) => one.length), new Set(turned.flat().map(({ id }) => id)).size]).toEqual([pages, most])
  }
  await t.owner`delete from fact_graph_differences where item_id > 900000`
  // once more, and this time it is right that it is gone
  await there("MATCH (n:Nx_Unit { name: 'U-1' }) DETACH DELETE n")
  await until('it is noticed again, also when nobody asks', async () => (await api('eddie', 'GET', `/knowledge-bases/${base}/graph/differences`)).differences.length === 1, 45_000)
  expect(await api('eddie', 'POST', `/knowledge-bases/${base}/graph/differences/decisions`, { those, does: 'take_over' })).toMatchObject({ status: 200, settled: 1 })
  expect((await ask(base, 'Which orders wait because of P-20?')).cannot).not.toBeNull()
  expect(await api('eddie', 'POST', `/knowledge-bases/${base}/graph/differences/decisions`, { those, does: 'take_over' })).toMatchObject({ settled: 0 })
  const events = (await t.owner`select type, details from area_events where type like 'base.graph%' order by at`) as Array<{ type: string }>
  expect(events.map(({ type }) => type)).toEqual(['base.graph_put_back', 'base.graph_taken_over'])
  expect(JSON.stringify(events)).not.toContain('U-1')
})

test('an administrator opens a graph that is there, and an agent joins it with a fact of a document and names both', async () => {
  await plant()
  const base = await newBase({ parts: PARTS, orders: ORDERS }, 'plant-documents')
  const seen = await look(base, { keeps: undefined as never })
  // a comparison with "expect.…" in it writes into what it compares
  expect(structuredClone(seen)).toMatchObject({ status: 200, ok: true, there: { isWhole: true, labels: expect.arrayContaining([{ label: 'Machine', nodes: 1, properties: expect.arrayContaining([{ name: 'serial', isName: true }, { name: 'built', isName: true }]) }]), types: expect.arrayContaining([{ type: 'RUNS', relations: 1, between: [{ from: 'Machine', to: 'Assembly' }], properties: [] }]) } })
  expect(JSON.stringify(seen)).not.toContain('M-17')
  expect(seen.there.labels.map(({ label }: any) => label).filter((label: string) => label.startsWith('Nx_'))).toEqual([])
  const only = { ...PLANT, keeps: undefined as never }
  expect(await tryIt(base, only)).toMatchObject({ ok: true, wrote: null, read: { kinds: [{ id: 'machine', nodes: 1, named: 1, names: ['M-17'], hasIndex: false, same: null }, { id: 'site' }, { id: 'unit', same: { known: 1, asked: 2 } }], links: [{ id: 'runs_on', relations: 1 }, { id: 'stands_in', relations: 1 }] } })
  expect(await tryIt(base, { ...only, reads: { kinds: { machine: { label: 'Robot', name: 'serial' } } } })).toMatchObject({ ok: false, code: 'no_index' })
  await connected(base, only)
  expect(await api('sven', 'GET', `/knowledge-bases/${base}/facts`)).toMatchObject({ graph: null, theirs: { title: 'Neo4j, database "neo4j"', kinds: [{ id: 'site' }, { id: 'machine', title: 'Machine' }], links: [{ id: 'runs_on' }, { id: 'stands_in' }], same: ['unit'] } })
  const joined = await ask(base, 'Which site does part P-20 belong to?')
  expect(joined).toMatchObject({ cannot: null, answers: [{ thing: { kind: 'site', name: 'Hall 3' } }], facts: [{ step: 1, document: { name: 'parts' }, graph: null }, { step: 2, document: null, graph: { title: 'Neo4j, database "neo4j"' }, from: { name: 'M-17' } }, { step: 3, document: null }] })

  const { release, status } = await api('olga', 'POST', '/releases', await newRelease({ files: exampleFiles('waiting-orders') }))
  expect(status).toBe(201)
  expect((await api('olga', 'POST', `/releases/${release.id}/activate`, { reason: 'It is tested' })).status).toBe(200)
  const { runId } = await api('olga', 'POST', '/workflows/part-question/runs', { input: { question: 'Which site does part P-20 belong to?' }, inMyName: true })
  await until('the run is over', async () => (await api('olga', 'GET', `/runs/${runId}`)).endedAt !== null)
  const { events } = await api('olga', 'GET', `/runs/${runId}/events`)
  expect(events.at(-1).event).toMatchObject({ type: 'run.finished', output: { answer: 'Hall 3 after parts and Neo4j, database "neo4j" and Neo4j, database "neo4j".' } })
  expect(await there('MATCH (n:Machine) RETURN count(n) AS count')).toEqual([{ count: 1 }])
  expect((await api('ada', 'DELETE', `/knowledge-bases/${base}`)).error).toMatchObject({ reason: expect.stringMatching(/has_graph/) })
})

test('the way back takes everything of ours away, and leaves what belongs to somebody else', async () => {
  await there("CREATE (n:Archive { name: 'Box 7' })")
  const base = await newBase()
  await connected(base)
  await ready(base)
  expect(await api('ada', 'DELETE', `/knowledge-bases/${base}`)).toMatchObject({ status: 409, error: { reason: 'has_graph' } })
  const ours = async (): Promise<number> => (await there('MATCH (n:Nx_Thing) RETURN count(n) AS count'))[0]!.count
  const withThis = await ours()
  // another address is refused as long as the facts lie at this one
  expect(await save(base, { database: 'handbooks' })).toMatchObject({ status: 409, error: { reason: 'lies_elsewhere' } })
  const before = await ask(base, 'Which orders wait because of P-20?')
  const answer = await takeAway(base)
  expect(answer).toMatchObject({ status: 200, state: 'goes' })
  expect(await ask(base, 'Which orders wait because of P-20?')).toEqual(before)
  await until('the connection is gone', async () => (await page(base)).now === null)
  expect([await ours(), await there('MATCH (n:Archive) RETURN count(n) AS count')]).toEqual([withThis - 6, [{ count: 1 }]])
  expect(await ask(base, 'Which orders wait because of P-20?')).toEqual(before)
  expect(await takeAway(base)).toMatchObject({ status: 409, error: { reason: 'unchanged' } })
  // and there again at once
  await connected(base)
  await ready(base)
  expect(await ours()).toBe(withThis)
})

test('a database that is away costs no answer. Whoever cannot wait leaves our nodes there, and the operators hear of it', async () => {
  const base = await newBase()
  const connection = await connected(base)
  await ready(base)
  const before = await ask(base, 'Which orders wait because of P-20?')
  neo.answers(false)
  try {
    expect(await ask(base, 'Which orders wait because of P-20?')).toEqual(before)
    expect(await takeAway(base)).toMatchObject({ status: 200, state: 'goes' })
    expect(await save(base, { keeps: { prefix: 'Other_' } })).toMatchObject({ status: 409, error: { reason: 'goes' } })
    await until('it is tried in vain', async () => (await page(base)).state?.problem != null)
    expect(await page(base)).toMatchObject({ now: { kind: 'graph' }, state: { state: 'goes' } })
    expect(await takeAway(base, { leave: true })).toMatchObject({ status: 200, state: 'changed' })
    expect(await page(base)).toMatchObject({ now: null, state: null })
    await until('somebody is told what is left', async () => (await program!.runtime.store.inArea('finance', (tx) => listTroubles(tx))).some(({ code, about }) => code === 'facts.graph_left' && about.base === base))
  } finally {
    neo.answers(true)
  }
  // connected once more, it goes on where it was
  await connected(base)
  await ready(base)
  expect(await ask(base, 'Which orders wait because of P-20?')).toEqual(before)
  // one that waits for its time goes on as soon as somebody gives the secret
  await program!.runtime.store.inArea('finance', async (tx) => {
    for (const { id } of await listFactGraphs(tx, base)) await sayHowFactGraphIs(tx, id, { problem: 'It has no secret yet.', nextAt: new Date(Date.now() + 3_600_000) })
  })
  await bring(base, { more: 'Unit U-1 is waited for by order 4713.' })
  expect((await page(base)).state).toMatchObject({ problem: 'It has no secret yet.', wanted: 5 })
  expect((await api('ada', 'PUT', `/connections/${connection}/secret`, { parts: { password: WORD } })).status).toBe(200)
  await until('it has gone on', async () => { const { state } = await page(base); return state?.problem === null && state.facts === 5 })
})

test('a document with a class that may not lie there takes our facts away (GRD-3), and they come back when it is erased', async () => {
  const base = await newBase()
  await connected(base)
  await ready(base)
  const ours = async (): Promise<number> => (await there("MATCH (n:Nx_Unit { name: 'U-9' }) RETURN count(n) AS count"))[0]!.count
  await bring(base, { more: '# May\n\nUnit U-9 is waited for by order 4790.' })
  await until('the new one lies there', async () => (await ours()) === 1)
  await bring(base, { plan: 'PROTECTED\n\n# July\n\nUnit U-9 is waited for by order 4791.\n\nPROTECTED' })
  await until('all of it is gone over there', async () => (await ours()) === 0)
  expect((await page(base)).state).toMatchObject({ state: 'classed', problem: null })
  expect((await api('sven', 'GET', `/knowledge-bases/${base}/facts`)).graph).toMatchObject({ state: 'classed', differences: 0 })
  const questions = neo.questions.length
  expect(await ask(base, 'Which orders wait because of P-20?')).toMatchObject({ cannot: null, answers: [{ thing: { name: '4711' } }] })
  expect(neo.questions.length).toBe(questions)

  expect((await api('ada', 'DELETE', `/knowledge-bases/${base}/document?name=plan`)).status).toBe(204)
  await ready(base)
  expect(await ours()).toBe(1)
}, 90_000)

test('without its switch nothing of it is there, and with it again the facts lie where they lay', async () => {
  const base = await newBase()
  await connected(base)
  await ready(base)
  const nodes = await there('MATCH (n:Nx_Thing) RETURN count(n) AS count')
  await startWith('knowledge', 'settings', 'connections')
  expect((await page(base)).status).toBe(404)
  expect((await api('sven', 'GET', `/knowledge-bases/${base}`)).status).toBe(200)
  const questions = neo.questions.length
  await Bun.sleep(1_000)
  expect(neo.questions.length).toBe(questions)
  expect(await there('MATCH (n:Nx_Thing) RETURN count(n) AS count')).toEqual(nodes)
  await startWith(...ON)
  await ready(base)
  expect(await ask(base, 'Which orders wait because of P-20?')).toMatchObject({ answers: [{ thing: { name: '4711' } }] })
  // a page that may not connect says so
  await startWith('knowledge', 'knowledge_facts')
  expect(await page(base)).toMatchObject({ whyNot: 'only_in_file', now: null })
  expect(await save(base)).toMatchObject({ status: 409, error: { reason: 'only_in_file' } })
})
