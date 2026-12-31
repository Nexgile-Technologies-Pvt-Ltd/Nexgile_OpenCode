/** What an administrator sees of a Neo4j before they keep it (KNW-4): whether the Runtime may write there, and what stands in a graph that is there already. */
import { type GraphLine, listOf, StoreProblem } from '../../search/stores/index.ts'
import { check, quoted, rows, TITLE } from '../../search/stores/neo4j-ask.ts'
import type { GraphReads } from './said.ts'
import { strangersIn } from './ours.ts'

/** More of them nobody reads through. */
export const MOST_SHOWN = 200
const nobodyHas = (label: string): string => `No node has the label "${label}", or this account may not see it.`
/** Of each label and each type, to see what is in it. */
const LOOKED_AT = 1_000
const NAMES_SHOWN = 3

export interface GraphLabel { label: string; nodes: number; /** The ones that most of its nodes have come first. `texts`: how many of the values that were looked at are texts or whole numbers. */ properties: Array<{ name: string; isName: boolean }> }
export interface GraphType { type: string; relations: number; /** Between which labels it was seen, the most frequent first. */ between: Array<{ from: string; to: string }>; properties: string[] }
export interface GraphThere { labels: GraphLabel[]; types: GraphType[]; isWhole: boolean }

const countOf = async (line: GraphLine, text: string, signal: AbortSignal, values: Record<string, unknown> = {}): Promise<number> => Number((await rows(line, text, values, signal))[0]?.count ?? 0)

const isEvery = (kinds: unknown, kind: RegExp): boolean => listOf(kinds).every((one) => kind.test(String(one)))
/** Labels, types and properties of what is there. Nothing of the values but their kind leaves the database. `ours`: how our own labels begin. */
export async function lookAtGraph(line: GraphLine, ours: string | null, signal: AbortSignal): Promise<GraphThere> {
  await check(line, signal)
  const isTheirs = (name: string): boolean => ours === null || !name.startsWith(ours)
  const names = async (text: string): Promise<string[]> => (await rows(line, text, {}, signal)).map(({ name }) => String(name)).filter(isTheirs).sort()
  const [labels, types]: [GraphLabel[], GraphType[]] = [[], []]
  const [allLabels, allTypes] = [await names('CALL db.labels() YIELD label RETURN label AS name'), await names('CALL db.relationshipTypes() YIELD relationshipType RETURN relationshipType AS name')]
  for (const label of allLabels.slice(0, MOST_SHOWN)) {
    const nodes = await countOf(line, `MATCH (n:${quoted(label)}) RETURN count(n) AS count`, signal)
    // the database still knows labels that nothing has any more
    if (nodes === 0) continue
    const found = await rows(line, `MATCH (n:${quoted(label)}) WITH n LIMIT ${LOOKED_AT} UNWIND keys(n) AS name WITH name, valueType(n[name]) AS kind RETURN name, count(*) AS count, collect(DISTINCT kind) AS kinds ORDER BY count DESC, name`, {}, signal)
    const properties = found.map(({ name, count, kinds }) => ({ name: String(name), count: Number(count), isText: isEvery(kinds, /^STRING/), isName: isEvery(kinds, /^(STRING|INTEGER)/) }))
    // of two that all nodes have, the text is more likely what people call them by
    labels.push({ label, nodes, properties: properties.sort((a, b) => b.count - a.count || Number(b.isText) - Number(a.isText)).map(({ name, isName }) => ({ name, isName })) })
  }
  for (const type of allTypes.slice(0, MOST_SHOWN)) {
    const relations = await countOf(line, `MATCH ()-[r:${quoted(type)}]->() RETURN count(r) AS count`, signal)
    if (relations === 0) continue
    const between = await rows(line, `MATCH (a)-[r:${quoted(type)}]->(b) WITH a, b LIMIT ${LOOKED_AT} UNWIND labels(a) AS f UNWIND labels(b) AS t RETURN f, t, count(*) AS count ORDER BY count DESC, f, t`, {}, signal)
    const properties = await rows(line, `MATCH ()-[r:${quoted(type)}]->() WITH r LIMIT ${LOOKED_AT} UNWIND keys(r) AS name RETURN name, count(*) AS count ORDER BY count DESC, name`, {}, signal)
    types.push({ type, relations, between: between.map(({ f, t }) => ({ from: String(f), to: String(t) })).filter(({ from, to }) => isTheirs(from) && isTheirs(to)), properties: properties.map(({ name }) => String(name)) })
  }
  return { labels, types: types.filter(({ between }) => between.length > 0), isWhole: allLabels.length <= MOST_SHOWN && allTypes.length <= MOST_SHOWN }
}

/** Everything that the writer does, once, with a label of its own that is gone again at the end. */
export async function tryToKeep(line: GraphLine, prefix: string, chance: string, signal: AbortSignal): Promise<void> {
  await check(line, signal)
  const strangers = await strangersIn(line, { all: `${prefix}Thing` }, signal)
  if (strangers > 0) throw new StoreProblem('cannot', `${strangers === 1 ? 'A node' : `${strangers} nodes`} of somebody else ${strangers === 1 ? 'has' : 'have'} the label "${prefix}Thing" already. Write another prefix, so that nobody mixes them up.`)
  const [label, type, rule] = [`${prefix}Test_${chance}`, `${prefix}TEST_${chance}`, `nexgile_test_${chance}`]
  try {
    await rows(line, `CREATE CONSTRAINT ${quoted(rule)} IF NOT EXISTS FOR (n:${quoted(label)}) REQUIRE n.id IS UNIQUE`, {}, signal, true)
    await rows(line, `CREATE CONSTRAINT ${quoted(`${rule}_r`)} IF NOT EXISTS FOR ()-[r:${quoted(type)}]-() REQUIRE r.id IS UNIQUE`, {}, signal, true)
    await rows(line, `MERGE (a:${quoted(label)} { id: 'one' }) MERGE (b:${quoted(label)} { id: 'two' }) MERGE (a)-[r:${quoted(type)} { id: 'three' }]->(b)`, {}, signal, true)
    const [found] = await rows(line, `MATCH (:${quoted(label)} { id: 'one' })-[r:${quoted(type)}]->(b) RETURN b.id AS id`, {}, signal)
    if (found?.id !== 'two') throw new StoreProblem('strange', `${TITLE} took what was written, and does not find it.`)
  } finally {
    await rows(line, `MATCH (n:${quoted(label)}) DETACH DELETE n`, {}, signal, true).catch(() => undefined)
    for (const name of [rule, `${rule}_r`]) await rows(line, `DROP CONSTRAINT ${quoted(name)} IF EXISTS`, {}, signal, true).catch(() => undefined)
  }
}

/** For the test of a connection: whether it answers, and what agents may see of it is still there. Nothing is counted. */
export async function seesGraph(line: GraphLine, reads: GraphReads | null, signal: AbortSignal): Promise<{ message: string }> {
  await check(line, signal)
  const labels = Object.values(reads?.kinds ?? {}).map(({ label }) => label)
  for (const label of labels) {
    const [some] = await rows(line, `MATCH (n:${quoted(label)}) RETURN 1 AS one LIMIT 1`, {}, signal)
    if (!some) throw new StoreProblem('no_index', nobodyHas(label))
  }
  return { message: labels.length === 0 ? 'The database can be read.' : `The database can be read, and it has nodes with ${labels.length === 1 ? 'the label' : `each of the ${labels.length} labels`} that agents may see.` }
}

export interface TriedKind { id: string; nodes: number; /** Of them, so many have a name. */ named: number; /** Some of those names. */ names: string[]; /** Without an index over the names each question goes over all of its nodes. */ hasIndex: boolean; /** Of a kind of ours: so many of our things are known there by their name, of so many that were looked for. */ same: { known: number; asked: number } | null }
export interface TriedLink { id: string; relations: number }
/** What came of a test before anything is kept. */
export interface TriedGraph {
  ok: boolean
  /** Why it cannot be kept like this. */
  code: string | null
  message: string | null
  /** Two nodes and a relation were written, read, and taken away again. Null: no facts are to lie there, or it did not work. */
  wrote: { ms: number } | null
  /** Null: nothing of a graph that is there is to be read, or it did not work. */
  read: { kinds: TriedKind[]; links: TriedLink[] } | null
}
/** What agents would see of it. `ours`: names of things of a kind of ours, as they may leave. */
export async function tryToRead(line: GraphLine, { kinds, links }: GraphReads, ours: (kind: string) => Promise<ReadonlyArray<readonly (string | number)[]>>, signal: AbortSignal): Promise<{ kinds: TriedKind[]; links: TriedLink[] }> {
  await check(line, signal)
  const indexes = await rows(line, "SHOW INDEXES YIELD type, entityType, labelsOrTypes, properties WHERE entityType = 'NODE' AND type IN ['RANGE', 'TEXT'] RETURN type, labelsOrTypes, properties", {}, signal)
  const tried: TriedKind[] = []
  for (const [id, { label, name, same_as: same }] of Object.entries(kinds)) {
    const [node, its] = [`MATCH (n:${quoted(label)})`, `n.${quoted(name)}`]
    const nodes = await countOf(line, `${node} RETURN count(n) AS count`, signal)
    if (nodes === 0) throw new StoreProblem('no_index', nobodyHas(label))
    const named = await countOf(line, `${node} WHERE ${its} IS NOT NULL RETURN count(n) AS count`, signal)
    if (named === 0) throw new StoreProblem('no_field', `No node with the label "${label}" has the property "${name}", so nobody can call it by a name.`)
    const names = (await rows(line, `${node} WHERE ${its} IS NOT NULL WITH n LIMIT ${NAMES_SHOWN} RETURN ${its} AS name`, {}, signal)).map((one) => String(one.name))
    const asked = same === undefined ? [] : await ours(same)
    let known = 0
    if (asked.length > 0) {
      const there = new Set((await rows(line, `${node} WHERE ${its} IN $names RETURN DISTINCT ${its} AS name`, { names: asked.flat() }, signal)).map((one) => one.name))
      known = asked.filter((forms) => forms.some((form) => there.has(form))).length
    }
    tried.push({ id, nodes, named, names, hasIndex: indexes.some(({ labelsOrTypes, properties }) => listOf(labelsOrTypes)[0] === label && listOf(properties)[0] === name), same: same === undefined ? null : { known, asked: asked.length } })
  }
  const triedLinks: TriedLink[] = []
  for (const [id, { type, from, to }] of Object.entries(links)) {
    const [a, b] = [kinds[from]!, kinds[to]!]
    const relations = await countOf(line, `MATCH (a:${quoted(a.label)})-[r:${quoted(type)}]->(b:${quoted(b.label)}) RETURN count(r) AS count`, signal)
    if (relations === 0) throw new StoreProblem('no_field', `No relation "${type}" leads from "${a.label}" to "${b.label}", or this account may not see it.`)
    triedLinks.push({ id, relations })
  }
  return { kinds: tried, links: triedLinks }
}
