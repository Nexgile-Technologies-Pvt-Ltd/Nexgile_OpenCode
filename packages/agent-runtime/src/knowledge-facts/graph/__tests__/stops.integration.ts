/** What happens to the facts in a Neo4j of the customer when something goes wrong (KNW-4): the database is away, a program ends in the middle, somebody presses Stop, or the setting is gone. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { listFactGraphs, writeFactGraphsAgain } from '../../../store/index.ts'
import { careful, KINDS } from '../../__tests__/company.ts'
import { REAL } from '../../__tests__/graph-world.ts'
import { approveAll } from '../../__tests__/measure.ts'
import { ADA, AREA, EDDIE, type FactsWorld, factsWorld, OLGA, SVEN } from '../../__tests__/world.ts'
import { makeRules } from '../ours.ts'
import { FACT_GRAPH_TROUBLES } from '../writer.ts'

let w: FactsWorld
let count = 0
const g = () => w.graph!
const { signal } = new AbortController()
beforeAll(async () => {
  w = await factsWorld({ facts: 'in Neo4j' })
})
afterAll(() => w.drop())
beforeEach(() => {
  Object.assign(g().breaks, { at: null, isAfter: false, seen: 0 })
  g().problems.length = 0
  g().held.is = false
  w.stopped.clear()
  w.says.now = careful
})

const page = (...lines: string[]): string => `# Title\n\n${lines.join('\n\n')}`
const FORTY = [{ key: 'one', text: page('Part P-40 is built into unit U-3.', 'Supplier Alder AG delivers part P-40.') }, { key: 'two', text: page('Unit U-3 is waited for by order 4714.') }]
const Q = 'Which orders wait because of part P-40?'
async function approved(documents = FORTY): Promise<string> {
  const base = await w.company(`base-${++count}`, documents)
  await w.facts.begin(AREA, EDDIE, base, { sources: null, names: null, again: false }, 5)
  await w.readFacts()
  await approveAll(w, base)
  return base
}
const rowOf = async (base: string) => (await w.t.store.inArea(AREA, (tx) => listFactGraphs(tx, base)))[0] ?? null
const there = async (base: string): Promise<string[]> => [
  ...(await g().sees('MATCH (n) WHERE n.base = $base AND any(one IN labels(n) WHERE one STARTS WITH $prefix) RETURN n.name AS name', { base, prefix: g().prefix })).map(({ name }) => String(name)), ...(await g().sees('MATCH (a)-[r]->(b) WHERE r.base = $base AND type(r) STARTS WITH $prefix RETURN a.name AS a, b.name AS b, type(r) AS type', { base, prefix: g().prefix })).map(({ a, b, type }) => `${String(a)} ${String(type).slice(g().prefix.length)} ${String(b)}`),
].sort()
const WHOLE = ['4714', 'Alder AG', 'Alder AG DELIVERS P-40', 'P-40', 'P-40 IS_BUILT_INTO U-3', 'U-3', 'U-3 IS_WAITED_FOR_BY 4714']
const troubles = async (code: string, base: string): Promise<string[]> => ((await w.sql`select message from troubles where code = ${code} and message like ${`%"${base}"%`}`) as Array<{ message: string }>).map(({ message }) => message)
/** Without the waiting of `ask`. */
const answers = async (base: string) => {
  const { base: row, day } = { base: { id: base, settings: null }, day: '2026-12-01' }
  const said = await w.facts.questions.ask({ areaId: AREA, base: row, version: (await w.facts.view(AREA, EDDIE, base)).version, reader: ['person:sven', 'role:clerk'], question: Q, day })
  return said.answers.map(({ thing }) => thing.name)
}

test('While the database is away, whoever asks gets the same answer from here, an operator hears of it, and afterwards nothing is missing', async () => {
  const base = await approved()
  const down = () => (g().fake ? g().fake!.answers(false) : g().connect(base, { port: 1 }))
  const up = () => (g().fake ? g().fake!.answers(true) : g().connect(base))
  await g().settle()
  expect(await there(base)).toEqual(WHOLE)
  down()
  const before = g().answered.count
  expect(await answers(base)).toEqual(['4714'])
  if (g().fake) expect([g().problems, g().answered.count]).toEqual([['away'], before])
  await w.bases.change(AREA, EDDIE, base, { remove: ['one'] })
  await w.read()
  for (let times = 0; times < 3; times++) {
    w.later(10 * 60_000)
    await g().settle(1)
  }
  if (g().fake) {
    expect(await rowOf(base)).toMatchObject({ state: 'ready', failures: 3, problem: expect.any(String) as never, nextAt: expect.any(Date) as never })
    const [said] = await troubles(FACT_GRAPH_TROUBLES.away, base)
    expect(said).toContain('the Runtime answers questions from its own database. It tries again by itself.')
    expect(await g().writer().now(AREA, base)).toMatchObject({ state: 'ready', waiting: expect.any(Number) as never, problem: expect.any(String) as never })
  }
  up()
  // whoever has put something right does not wait for the next time
  await g().writer().hurry(AREA, base)
  await g().settle()
  expect(await there(base)).toEqual(['4714', 'U-3', 'U-3 IS_WAITED_FOR_BY 4714'])
  expect(await troubles(FACT_GRAPH_TROUBLES.away, base)).toEqual([])
  expect(await rowOf(base)).toMatchObject({ failures: 0, problem: null })
}, 60_000)

test('A line that breaks at any change, before the database has heard of it or after it has made it, leaves nothing half: one round later everything is there once', async () => {
  const seen: number[] = []
  for (const isAfter of [false, true]) {
    for (let at = 1; ; at++) {
      const base = await approved()
      Object.assign(g().breaks, { at, isAfter, seen: 0 })
      await g().settle(2)
      // the same facts, and one of the documents goes
      await w.bases.change(AREA, EDDIE, base, { remove: ['two'] })
      await w.read()
      await g().settle(2)
      const didBreak = g().breaks.seen >= at
      const failed = (await rowOf(base))?.failures ?? 0
      for (let more = 0; more < 3; more++) {
        w.later(60_000)
        await g().settle(1)
      }
      expect([at, isAfter, await there(base)]).toEqual([at, isAfter, ['Alder AG', 'Alder AG DELIVERS P-40', 'P-40', 'P-40 IS_BUILT_INTO U-3', 'U-3']])
      expect(await rowOf(base)).toMatchObject({ state: 'ready', failures: 0 })
      expect((await w.sql`select count(*)::int as count from fact_graph_differences`)[0].count).toBe(0)
      // what was begun is known here before it is there, so nothing of ours is ever found by going through everything
      expect(w.lines.filter(([event, details]) => event === 'fact_graph_differs' && details.base === base)).toEqual([])
      g().settings.delete(base)
      await w.bases.remove(AREA, ADA, base)
      await w.sql`delete from fact_graphs`
      await g().sees('MATCH (n) WHERE n.base = $base DETACH DELETE n', { base })
      if (!didBreak) {
        seen.push(at - 1)
        break
      }
      expect(failed).toBeLessThanOrEqual(1)
    }
  }
  // the rules, nodes, relations, and what is taken away again
  expect(Math.min(...seen)).toBeGreaterThan(8)
}, 110_000)

test('Taking everything away goes on where it was stopped, and the setting changes only with the last node', async () => {
  for (const isAfter of [false, true]) {
    const base = await approved()
    await g().settle()
    Object.assign(g().breaks, { at: 3, isAfter, seen: 0 })
    const before = g().taken.length
    expect(await g().writer().takeAway(AREA, base, { by: 'ada', reason: 'We move.', replaces: 7 })).toBe(true)
    // from this moment on the answers come from here
    const answered = g().answered.count
    expect([await answers(base), g().answered.count]).toEqual([['4714'], answered])
    await g().settle(1)
    expect([g().taken.length, g().settings.has(base)]).toEqual([before, true])
    w.later(60_000)
    await g().settle(1)
    expect([g().taken.length, g().settings.has(base), await there(base)]).toEqual([before + 1, false, []])
    // it waits until every program knows it, and then nothing is left of it
    expect(await rowOf(base)).toMatchObject({ state: 'goes', taken: { by: 'ada', reason: 'We move.', replaces: 7, isGone: true } })
    w.later(11_000)
    await g().settle(1)
    expect(await rowOf(base)).toBeNull()
    expect(await answers(base)).toEqual(['4714'])
  }
})

test('Stop, and a connection that a person holds back: nothing leaves, and afterwards it goes on', async () => {
  const base = await approved()
  await g().settle()
  await w.bases.change(AREA, EDDIE, base, { remove: ['one'] })
  await w.read()
  const quiet = async (): Promise<void> => {
    g().breaks.seen = 0
    const answered = g().answered.count
    await g().settle()
    await answers(base)
    expect([g().breaks.seen, g().answered.count]).toEqual([0, answered])
  }
  w.stopped.add(AREA)
  g().breaks.seen = 0
  await g().settle()
  expect(g().breaks.seen).toBe(0)
  w.stopped.delete(AREA)
  g().held.is = true
  await quiet()
  g().held.is = false
  await g().settle()
  expect(await there(base)).toEqual(['4714', 'U-3', 'U-3 IS_WAITED_FOR_BY 4714'])
})

test('What lies where no setting leads any more is named to a person, with the way to find it, and goes on when the setting comes back', async () => {
  const base = await approved()
  await g().settle()
  const { key } = (await rowOf(base))!
  g().settings.delete(base)
  await g().settle()
  const [said] = await troubles(FACT_GRAPH_TROUBLES.left, base)
  expect(said).toContain(`Delete the nodes with the label "${g().prefix}Thing" whose "id" begins with "${key}".`)
  expect(await rowOf(base)).toMatchObject({ state: 'left' })
  expect(await answers(base)).toEqual(['4714'])
  await w.bases.change(AREA, EDDIE, base, { remove: ['two'] })
  await w.read()
  g().connect(base)
  await g().settle()
  expect([await there(base), (await rowOf(base))!.key, await troubles(FACT_GRAPH_TROUBLES.left, base)]).toEqual([['Alder AG', 'Alder AG DELIVERS P-40', 'P-40', 'P-40 IS_BUILT_INTO U-3', 'U-3'], key, []])
  // a month later nobody can still do anything about it
  g().settings.delete(base)
  await g().settle()
  w.later(31 * 86_400_000)
  await g().settle()
  expect(await rowOf(base)).toBeNull()
})

test('The database comes back from a backup and the graph does not: all is written once more, what came since then goes, and what the customer has hung on a node stays with this one', async () => {
  const base = await approved()
  await g().settle()
  const { key, names } = (await rowOf(base))!
  const prefix = g().prefix
  await g().sees('MATCH (n { name: $name, base: $base }) CREATE (:Machine { id: 12 })-[:USES]->(n)', { name: 'Alder AG', base })
  // since the copy somebody has chosen another prefix, one relation joins two others, and a document has come, with a thing on which something of the customer hangs
  const later = { all: `${prefix}Since_Thing`, kinds: { part: `${prefix}Since_Piece` }, links: { gone: `${prefix}SINCE_GONE` } }
  await makeRules({ rows: (text, values) => g().sees(text, values) }, later, signal)
  await g().sees(`MATCH (n:\`${names!.all}\` { base: $base }) SET n:\`${later.all}\` REMOVE n:\`${names!.all}\``, { base })
  await g().sees(`MATCH (n:\`${later.all}\` { base: $base, name: 'P-40' }) SET n:\`${later.kinds.part}\``, { base })
  const [moved] = await g().sees(`MATCH (:\`${later.all}\`)-[r:\`${prefix}IS_BUILT_INTO\`]->() WHERE r.base = $base WITH r, r.id AS id DELETE r RETURN id`, { base })
  await g().sees(`MATCH (a:\`${later.all}\` { base: $base, name: 'P-40' }) MATCH (b:\`${later.all}\` { base: $base, name: '4714' }) CREATE (a)-[:\`${prefix}IS_BUILT_INTO\` { id: $id, base: $base }]->(b)`, { base, id: moved!.id })
  for (const [number, name] of [[7_000_001, 'Since AG'], [7_000_002, 'P-41']] as const) await g().sees(`CREATE (:\`${later.all}\`:\`${later.kinds.part}\` { id: $id, number: ${number}, name: $name, base: $base })`, { id: `${key}-${number}`, name, base })
  await g().sees(`MATCH (a:\`${later.all}\` { base: $base, name: 'Since AG' }) MATCH (b:\`${later.all}\` { base: $base, name: 'P-41' }) CREATE (a)-[:\`${later.links.gone}\` { id: $id, base: $base }]->(b) CREATE (:Machine { id: 13 })-[:USES]->(a)`, { base, id: `${key}-7000003` })

  const highest = async () => Number((await w.sql`select max(id) as id from knowledge_things`)[0].id)
  const before = await highest()
  expect(await w.t.store.asAdministrator((tx) => writeFactGraphsAgain(tx, w.clock.now()))).toBeGreaterThan(0)
  expect(await rowOf(base)).toMatchObject({ state: 'begins', comparedAt: null })
  expect(await answers(base)).toEqual(['4714'])
  // it is stopped in the middle, too
  Object.assign(g().breaks, { at: 5, isAfter: true, seen: 0 })
  await g().settle(1)
  Object.assign(g().breaks, { at: null })
  w.later(15 * 60_000)
  await g().settle()
  expect(await rowOf(base)).toMatchObject({ state: 'ready', failures: 0, names })
  expect(await there(base)).toEqual([...WHOLE, 'Since AG'].sort())
  const labels = await g().sees('MATCH (n) WHERE n.base = $base RETURN DISTINCT labels(n) AS labels', { base })
  expect(labels.flatMap(({ labels }) => labels as string[]).filter((one) => one.startsWith(`${prefix}Since`))).toEqual([])
  expect(await g().sees('MATCH (m:Machine)-[:USES]->(n) WHERE m.id IN [12, 13] RETURN m.id AS id, n.name AS name ORDER BY id')).toEqual([{ id: 12, name: 'Alder AG' }, { id: 13, name: 'Since AG' }])
  // whose the node is that nobody here knows any more, a person says
  expect((await w.there!.differences(AREA, OLGA, base)).differences).toMatchObject([{ kind: 'held', held: { name: 'Since AG', by: ['USES'], relations: 1 } }])
  // a new thing never gets the number of one that had come since the copy
  await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'three', text: page('Supplier Birch AG delivers part P-40.') }] })
  await w.read()
  await w.facts.begin(AREA, EDDIE, base, { sources: null, names: null, again: false }, 5)
  await w.readFacts()
  expect(await highest()).toBeGreaterThan(before + 100_000_000)
})

test('A base that is deleted takes what lies there along', async () => {
  const base = await approved()
  await g().settle()
  await w.bases.remove(AREA, ADA, base)
  await g().settle()
  expect(await there(base)).toEqual([])
  expect(await rowOf(base)).toBeNull()
})

test('Two programs at once write everything once, and one that lost its turn writes nothing down any more', async () => {
  const base = await approved()
  const both = [g().writer(), g().writer(), g().writer()]
  for (let round = 0; round < 3; round++) await Promise.all(both.map((one) => one.round(AREA, signal)))
  expect([await there(base), (await w.sql`select count(*)::int as count from fact_graphs where base_id = ${base}`)[0].count]).toEqual([WHOLE, 1])
  // somebody else has taken over while this one was writing
  await w.facts.setMap(AREA, OLGA, base, { kinds: KINDS.kinds, links: KINDS.links.filter(({ id }) => id !== 'delivers'), trusted: [], version: 1 })
  const slow = g().writer({ mayLeave: async (_area, value) => { await w.sql`update fact_graphs set held_by = 'somebody', held_until = now() + interval '1 hour' where base_id = ${base}`; return value } })
  await slow.round(AREA, signal)
  expect(await rowOf(base)).toMatchObject({ state: 'fills' })
  expect((await w.sql`select count(*)::int as count from fact_graph_changes c join fact_graphs g on g.id = c.graph_id where g.base_id = ${base}`)[0].count).toBeGreaterThan(0)
  await w.sql`update fact_graphs set held_until = now() - interval '1 hour' where base_id = ${base}`
  await g().settle()
  expect(await there(base)).toEqual(['4714', 'P-40', 'P-40 IS_BUILT_INTO U-3', 'U-3', 'U-3 IS_WAITED_FOR_BY 4714'])
})

test('A clock over there that is wrong says nothing: no time of that database is ever used', async () => {
  const base = await approved()
  await g().settle()
  const [one] = await g().sees('MATCH ()-[r]->() WHERE r.base = $base RETURN r.confirmed_at AS at LIMIT 1', { base })
  expect(Math.abs(new Date(String(one!.at)).getTime() - w.clock.now().getTime())).toBeLessThan(60_000)
  if (!REAL) expect(g().fake!.questions.filter((text) => /\b(timestamp|datetime|date)\s*\(/i.test(text))).toEqual([])
})

test('An account that may only read cannot write, and says so in a whole sentence', async () => {
  if (REAL) return
  // only this base has something to do there
  g().settings.clear()
  const base = await approved()
  g().fake!.fail('Neo.ClientError.Security.Forbidden', 1)
  await g().settle(1)
  const row = await rowOf(base)
  expect(row).toMatchObject({ state: 'begins', failures: 1 })
  expect(row!.problem).toMatch(/\.$/)
  expect(await answers(base)).toEqual(['4714'])
  expect((await w.facts.ask(AREA, SVEN, base, Q)).cannot).toBeNull()
})
