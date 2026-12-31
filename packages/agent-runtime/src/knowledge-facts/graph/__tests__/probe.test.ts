/** What an administrator sees of a Neo4j before they keep it (KNW-4): against a made-up one, or the real one that `NEXGILE_FACTS_NEO4J` names. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { startNeo4j } from '../../../../../../infra/dev/fake-indexes/index.ts'
import { FactGraphLines } from '../../../connectors/fact-graph/index.ts'
import type { GraphLine } from '../../../search/stores/index.ts'
import { lookAtGraph, seesGraph, tryToKeep, tryToRead } from '../probe.ts'
import type { GraphReads } from '../said.ts'

const REAL = process.env.NEXGILE_FACTS_NEO4J
/** Of this test alone, because a real one can have nodes of others. */
const OF = `P${Bun.randomUUIDv7().slice(-8)}_`
let fake: Awaited<ReturnType<typeof startNeo4j>> | null = null
let lines: FactGraphLines
const run = <T>(work: (line: GraphLine, signal: AbortSignal) => Promise<T>, mayWrite = true): Promise<T> => lines.with({ areaId: 'finance', connection: 'one', timeoutMs: 20_000, ...(mayWrite && { mayWrite: true as const }) }, work)
const there = (text: string) => run((line, signal) => line.rows(text, {}, signal, true))
const problemOf = (work: Promise<unknown>): Promise<unknown> => work.then(() => null, ({ code, message }: { code: string; message: string }) => [code, message.replaceAll(OF, '')])

beforeAll(async () => {
  fake = REAL === undefined ? await startNeo4j({ user: 'writer' }) : null
  const url = new URL(fake?.url ?? REAL!)
  lines = new FactGraphLines({ connectionOf: async () => ({ settings: { base: 'plant', store: 'neo4j', host: url.hostname, port: Number(url.port), database: 'neo4j', user: decodeURIComponent(url.username), tls: 'off' }, secret: decodeURIComponent(url.password) }) })
  await there(`CREATE (m:${OF}Machine { serial: 'M-17', built: 2019, tags: ['a', 'b'], zone: 'B' }), (:${OF}Machine { serial: 'M-18', site: 'Hall 3' }), (:${OF}Machine { site: 'Hall 4' }), (a:${OF}Assembly { code: 4711 }), (m)-[:${OF}RUNS { since: '2021' }]->(a), (a)-[:${OF}SELF]->(a)`)
})
afterAll(async () => {
  await there(`MATCH (n) WHERE any(one IN labels(n) WHERE one CONTAINS '${OF}') DETACH DELETE n`)
  lines.close()
  await fake?.close()
})

test('the labels, relations and properties that are there are listed without a value, and ours are left out', async () => {
  await there(`CREATE (:Ours${OF}Thing:Ours${OF}Part { name: 'P-20' })-[:Ours${OF}IN]->(:Ours${OF}Thing { name: 'U-1' })`)
  const seen = await run((line, signal) => lookAtGraph(line, `Ours${OF}`, signal), false)
  const mine = { labels: seen.labels.filter(({ label }) => label.includes(OF)), types: seen.types.filter(({ type }) => type.includes(OF)) }
  expect(mine).toEqual({
    labels: [{ label: `${OF}Assembly`, nodes: 1, properties: [{ name: 'code', isName: true }] }, { label: `${OF}Machine`, nodes: 3, properties: [{ name: 'serial', isName: true }, { name: 'site', isName: true }, { name: 'zone', isName: true }, { name: 'built', isName: true }, { name: 'tags', isName: false }] }],
    types: [{ type: `${OF}RUNS`, relations: 1, between: [{ from: `${OF}Machine`, to: `${OF}Assembly` }], properties: ['since'] }, { type: `${OF}SELF`, relations: 1, between: [{ from: `${OF}Assembly`, to: `${OF}Assembly` }], properties: [] }],
  })
  expect(JSON.stringify(mine)).not.toMatch(/M-17|Hall|P-20/)
})

test('whether facts can lie there is tried with nodes that are gone afterwards, and labels of somebody else are not mixed up with ours', async () => {
  const all = async () => [(await there('MATCH (n) RETURN count(n) AS count'))[0]!.count, (await there('SHOW CONSTRAINTS YIELD name, labelsOrTypes')).length]
  const before = await all()
  await run((line, signal) => tryToKeep(line, OF, 'abcd', signal))
  expect(await all()).toEqual(before)
  await there(`CREATE (:${OF}Thing { name: 'Of the works council' })`)
  expect(await problemOf(run((line, signal) => tryToKeep(line, OF, 'abcd', signal)))).toEqual(['cannot', 'A node of somebody else has the label "Thing" already. Write another prefix, so that nobody mixes them up.'])
  await there(`MATCH (n:${OF}Thing) DELETE n`)
  // whoever only reads is told so, and nothing is left
  expect(await problemOf(run((line, signal) => tryToKeep(line, OF, 'abcd', signal), false))).not.toBeNull()
  expect(await all()).toEqual(before)
})

test('of what agents would see it says how many there are, some names, and how many of our things it knows', async () => {
  const reads: GraphReads = { kinds: { machine: { label: `${OF}Machine`, name: 'serial' }, unit: { label: `${OF}Assembly`, name: 'code', same_as: 'unit' } }, links: { runs: { type: `${OF}RUNS`, from: 'machine', to: 'unit' } } }
  const asked: string[] = []
  const ours = async (kind: string) => (asked.push(kind), [['4711', 4711], ['U-9', 'u-9']])
  expect(await run((line, signal) => tryToRead(line, reads, ours, signal), false)).toEqual({ kinds: [{ id: 'machine', nodes: 3, named: 2, names: expect.arrayContaining(['M-17', 'M-18']), hasIndex: false, same: null }, { id: 'unit', nodes: 1, named: 1, names: ['4711'], hasIndex: false, same: { known: 1, asked: 2 } }], links: [{ id: 'runs', relations: 1 }] })
  expect(asked).toEqual(['unit'])
  const wrong: Array<[GraphReads, unknown]> = [
    [{ ...reads, kinds: { ...reads.kinds, machine: { label: `${OF}Robot`, name: 'serial' } } }, ['no_index', 'No node has the label "Robot", or this account may not see it.']],
    [{ ...reads, kinds: { ...reads.kinds, machine: { label: `${OF}Machine`, name: 'nummer' } } }, ['no_field', 'No node with the label "Machine" has the property "nummer", so nobody can call it by a name.']],
    [{ ...reads, links: { runs: { type: `${OF}RUNS`, from: 'unit', to: 'machine' } } }, ['no_field', 'No relation "RUNS" leads from "Assembly" to "Machine", or this account may not see it.']],
  ]
  for (const [those, problem] of wrong) expect(await problemOf(run((line, signal) => tryToRead(line, those, ours, signal), false))).toEqual(problem)
  if (!fake) {
    await there(`CREATE INDEX ${OF}serial FOR (n:${OF}Machine) ON (n.serial)`)
    expect((await run((line, signal) => tryToRead(line, reads, ours, signal), false)).kinds.map(({ hasIndex }) => hasIndex)).toEqual([true, false])
    await there(`DROP INDEX ${OF}serial`)
  }
})

test('the test of the connection only asks whether it is all there', async () => {
  const reads = (label: string): GraphReads => ({ kinds: { machine: { label, name: 'serial' }, unit: { label: `${OF}Assembly`, name: 'code' } }, links: {} })
  expect(await run((line, signal) => seesGraph(line, null, signal), false)).toEqual({ message: 'The database can be read.' })
  expect(await run((line, signal) => seesGraph(line, reads(`${OF}Machine`), signal), false)).toEqual({ message: 'The database can be read, and it has nodes with each of the 2 labels that agents may see.' })
  expect(await problemOf(run((line, signal) => seesGraph(line, reads(`${OF}Robot`), signal), false))).toEqual(['no_index', 'No node has the label "Robot", or this account may not see it.'])
})
