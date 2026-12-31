/**
 * What the Runtime writes into a Neo4j of the customer (KNW-4, docs/agents/knowledge-facts.md): a node for each thing, and a relation for each fact of
 * each document. Everything of ours has an `id` that begins with the key of this one graph, and only that is ever changed or deleted here.
 */
import { createHash } from 'node:crypto'
import { type GraphLine, listOf } from '../../search/stores/index.ts'
import { quoted, rows } from '../../search/stores/neo4j-ask.ts'
import type { GraphNames } from '../../store/index.ts'
import { prefixOf } from './names.ts'

export type Values = Record<string, unknown>
export interface NodeThere { id: string; /** Its label. Empty: its kind is not approved any more. */ called: string; values: Values }
export interface RelationThere extends NodeThere { from: string; to: string }

/** So many go at once, so that no change becomes too large for its memory. */
const GO_AT_ONCE = 10_000
const OUR_RULES = 'nexgile_facts_'
const ofNode = ['number', 'name', 'also', 'base'] as const
const ofRelation = ['number', 'words', 'place', 'document', 'document_name', 'address', 'version', 'confirmed', 'confirmed_by', 'confirmed_at', 'readers', 'base'] as const

export const idThere = (key: string, id: string): string => `${key}-${id}`
/** Null: it is not one of these. */
export const idHere = (key: string, there: unknown): string | null => (typeof there === 'string' && there.startsWith(`${key}-`) && /^\d{1,19}$/.test(there.slice(key.length + 1)) ? there.slice(key.length + 1) : null)

/** Without the values that are not there, and in one order. Whoever adds a value or a label of their own changes nothing of ours. */
const digestOf = (names: readonly string[], ends: readonly string[], { called, values }: Pick<NodeThere, 'called' | 'values'>): string =>
  createHash('sha256').update(JSON.stringify([called, ends, names.map((name) => values[name] ?? null)])).digest('base64url').slice(0, 22)
export const digestOfNode = (node: Pick<NodeThere, 'called' | 'values'>): string => digestOf(ofNode, [], node)
export const digestOfRelation = (one: Pick<RelationThere, 'called' | 'values' | 'from' | 'to'>): string => digestOf(ofRelation, [one.from, one.to], one)

const ruleOf = (named: string): string => `${OUR_RULES}${createHash('sha256').update(named).digest('hex').slice(0, 16)}`
/** No two of ours have the same id, and each is found by it at once. Two bases with the same names share them. */
export async function makeRules(line: GraphLine, { all, links }: GraphNames, signal: AbortSignal): Promise<void> {
  await rows(line, `CREATE CONSTRAINT ${quoted(ruleOf(all))} IF NOT EXISTS FOR (n:${quoted(all)}) REQUIRE n.id IS UNIQUE`, {}, signal, true)
  for (const type of new Set(Object.values(links))) await rows(line, `CREATE CONSTRAINT ${quoted(ruleOf(`-${type}`))} IF NOT EXISTS FOR ()-[r:${quoted(type)}]-() REQUIRE r.id IS UNIQUE`, {}, signal, true)
  await rows(line, 'CALL db.awaitIndexes(60)', {}, signal)
}
/** Those that are there: each label and each type under which something of ours lies, or once lay. */
async function rulesThere(line: GraphLine, signal: AbortSignal): Promise<Array<{ name: string; isNode: boolean; called: string }>> {
  const found = await rows(line, 'SHOW CONSTRAINTS YIELD name, entityType, labelsOrTypes WHERE name STARTS WITH $begins RETURN name, entityType, labelsOrTypes', { begins: OUR_RULES }, signal, true)
  return found.flatMap(({ name, entityType, labelsOrTypes }) => { const [called] = listOf(labelsOrTypes).map(String); return called === undefined ? [] : [{ name: String(name), isNode: entityType === 'NODE', called }] })
}
/** Those of ours that nothing over there needs any more. */
export async function dropRules(line: GraphLine, keeps: readonly GraphNames[], signal: AbortSignal): Promise<void> {
  const wanted = new Set(keeps.flatMap(({ all, links }) => [ruleOf(all), ...Object.values(links).map((type) => ruleOf(`-${type}`))]))
  for (const { name, isNode, called } of await rulesThere(line, signal)) {
    if (wanted.has(name)) continue
    // another Runtime can have something under this name
    const [some] = await rows(line, isNode ? `MATCH (n:${quoted(called)}) RETURN 1 AS one LIMIT 1` : `MATCH ()-[r:${quoted(called)}]->() RETURN 1 AS one LIMIT 1`, {}, signal, true)
    if (!some) await rows(line, `DROP CONSTRAINT ${quoted(name)} IF EXISTS`, {}, signal, true)
  }
}

const back = (item: string, names: readonly string[]): string => `[${names.map((name) => `${item}.${quoted(name)}`).join(', ')}]`
const valuesOf = (names: readonly string[], values: unknown): Values => Object.fromEntries(listOf(values).flatMap((value, at) => (value === null ? [] : [[names[at]!, value]])))
const ids = (key: string, numbers: readonly string[]): string[] => numbers.map((one) => idThere(key, one))

/** `labels`: those that one of them can have, also when no kind is called like that any more. */
export async function readNodes(line: GraphLine, { all, kinds }: GraphNames, key: string, numbers: readonly string[], labels: readonly string[], signal: AbortSignal): Promise<Map<string, NodeThere>> {
  if (numbers.length === 0) return new Map()
  const ours = new Set([...Object.values(kinds), ...labels])
  const found = await rows(line, `MATCH (n:${quoted(all)}) WHERE n.id IN $ids RETURN n.id AS id, labels(n) AS labels, ${back('n', ofNode)} AS values`, { ids: ids(key, numbers) }, signal)
  return new Map(found.map(({ id, labels, values }) => {
    const its = listOf(labels).map(String).filter((label) => ours.has(label)).sort()
    return [idHere(key, id)!, { id: idHere(key, id)!, called: its.join(' '), values: valuesOf(ofNode, values) }]
  }))
}
export async function readRelations(line: GraphLine, type: string, key: string, numbers: readonly string[], signal: AbortSignal): Promise<Map<string, RelationThere>> {
  if (numbers.length === 0) return new Map()
  const found = await rows(line, `MATCH (a)-[r:${quoted(type)}]->(b) WHERE r.id IN $ids RETURN r.id AS id, a.id AS from, b.id AS to, ${back('r', ofRelation)} AS values`, { ids: ids(key, numbers) }, signal)
  return new Map(found.map(({ id, from, to, values }) => [idHere(key, id)!, { id: idHere(key, id)!, called: type, from: idHere(key, from) ?? '', to: idHere(key, to) ?? '', values: valuesOf(ofRelation, values) }]))
}

/** Nodes are found by their label for all of ours, so what the customer has made is never one of them, whatever it is called. */
export async function putNodes(line: GraphLine, { all, kinds }: GraphNames, key: string, nodes: readonly NodeThere[], signal: AbortSignal): Promise<void> {
  const others = [...new Set(Object.values(kinds))]
  for (const [called, those] of Map.groupBy(nodes, (node) => node.called)) {
    const wrong = others.filter((label) => label !== called)
    await rows(line, `UNWIND $nodes AS one MERGE (n:${quoted(all)} { id: one.id }) SET n += one.values${called === '' ? '' : `, n:${quoted(called)}`}${wrong.length === 0 ? '' : ` REMOVE ${wrong.map((label) => `n:${quoted(label)}`).join(', ')}`}`,
      { nodes: those.map(({ id, values }) => ({ id: idThere(key, id), values: whole(ofNode, values) })) }, signal, true)
  }
}
/** What a value is not any more goes. */
const whole = (names: readonly string[], values: Values): Values => Object.fromEntries(names.map((name) => [name, values[name] ?? null]))

/** The ones that were written. Without a node at each end there is nothing that could be joined. */
export async function putRelations(line: GraphLine, { all }: GraphNames, key: string, relations: readonly RelationThere[], signal: AbortSignal): Promise<Set<string>> {
  const written = new Set<string>()
  for (const [called, those] of Map.groupBy(relations, (one) => one.called)) {
    const found = await rows(line, `UNWIND $relations AS one MATCH (a:${quoted(all)} { id: one.from }) MATCH (b:${quoted(all)} { id: one.to }) MERGE (a)-[r:${quoted(called)} { id: one.id }]->(b) SET r += one.values RETURN one.id AS id`,
      { relations: those.map(({ id, from, to, values }) => ({ id: idThere(key, id), from: idThere(key, from), to: idThere(key, to), values: whole(ofRelation, values) })) }, signal, true)
    for (const { id } of found) written.add(idHere(key, id)!)
  }
  return written
}
export async function removeRelations(line: GraphLine, type: string, key: string, numbers: readonly string[], signal: AbortSignal): Promise<void> {
  if (numbers.length > 0) await rows(line, `MATCH ()-[r:${quoted(type)}]->() WHERE r.id IN $ids DELETE r`, { ids: ids(key, numbers) }, signal, true)
}
/** An `id` of the customer can be a number. */
const isOurs = (item: string): string => `coalesce(${item}.id STARTS WITH $begins, false)`
export interface HeldThere { id: string; values: Values; /** The first types of the relations that hold it. */ by: string[]; relations: number }
/** A node with a relation that is not ours stays, and comes back here. `withTheirs`: a person has said that those relations go, too. */
export async function removeNodes(line: GraphLine, { all }: GraphNames, key: string, numbers: readonly string[], { withTheirs }: { withTheirs: boolean }, signal: AbortSignal): Promise<HeldThere[]> {
  if (numbers.length === 0) return []
  const which = `MATCH (n:${quoted(all)}) WHERE n.id IN $ids`
  await rows(line, `${which}${withTheirs ? '' : ' AND NOT EXISTS { (n)--() }'} DETACH DELETE n`, { ids: ids(key, numbers) }, signal, true)
  if (withTheirs) return []
  // one of ours that is still there is on its way out, and then somebody looks again
  const left = await rows(line, `${which} MATCH (n)-[r]-() WHERE NOT ${isOurs('r')} WITH n, collect(DISTINCT type(r)) AS types, count(r) AS relations RETURN n.id AS id, ${back('n', ofNode)} AS values, types, relations`, { ids: ids(key, numbers), begins: `${key}-` }, signal, true)
  return left.map(({ id, values, types, relations }) => ({ id: idHere(key, id)!, values: valuesOf(ofNode, values), by: listOf(types).map(String).sort().slice(0, 5), relations: Number(relations) }))
}
/** Nothing of ours is on it any more but its name and what kind of thing it is, so nobody here asks for it again: it is a node of the customer now. */
const given = ({ all }: Pick<GraphNames, 'all'>): string => `SET ${['id', ...ofNode].filter((name) => name !== 'name').map((name) => `n.${quoted(name)} = null`).join(', ')} REMOVE n:${quoted(all)}`
export async function giveNodes(line: GraphLine, names: GraphNames, key: string, numbers: readonly string[], signal: AbortSignal): Promise<void> {
  if (numbers.length > 0) await rows(line, `MATCH (n:${quoted(names.all)}) WHERE n.id IN $ids ${given(names)}`, { ids: ids(key, numbers) }, signal, true)
}

/** So many of this graph are there now, whoever has made them. */
export async function countThere(line: GraphLine, { all, links }: GraphNames, key: string, signal: AbortSignal): Promise<{ nodes: number; relations: number }> {
  const begins = `${key}-`
  const [nodes] = await rows(line, `MATCH (n:${quoted(all)}) WHERE n.id STARTS WITH $begins RETURN count(n) AS count`, { begins }, signal)
  let relations = 0
  for (const type of new Set(Object.values(links))) relations += Number((await rows(line, `MATCH ()-[r:${quoted(type)}]->() WHERE r.id STARTS WITH $begins RETURN count(r) AS count`, { begins }, signal))[0]?.count ?? 0)
  return { nodes: Number(nodes?.count ?? 0), relations }
}
/** The ids that are there, in the order of their text. `type`: null for nodes. */
export async function idsAfter(line: GraphLine, { all }: GraphNames, type: string | null, key: string, after: string, most: number, signal: AbortSignal): Promise<string[]> {
  const found = await rows(line, `MATCH ${type === null ? `(x:${quoted(all)})` : `()-[x:${quoted(type)}]->()`} WHERE x.id STARTS WITH $begins AND x.id > $after RETURN x.id AS id ORDER BY id LIMIT ${Math.trunc(most)}`, { begins: `${key}-`, after }, signal)
  return found.map(({ id }) => String(id))
}

/** In pieces, until nothing is left of it. How many it were. Null: somebody has pressed Stop. */
async function inPieces(line: GraphLine, text: string, key: string, signal: AbortSignal, mayGoOn: () => Promise<boolean>): Promise<number | null> {
  let all = 0
  for (let done = GO_AT_ONCE; done === GO_AT_ONCE; all += done) {
    if (!(await mayGoOn())) return null
    done = Number((await rows(line, text, { begins: `${key}-` }, signal, true))[0]?.done ?? 0)
  }
  return all
}
const always = async (): Promise<boolean> => true
const relationsGo = (type: string): string => `MATCH ()-[r:${quoted(type)}]->() WHERE r.id STARTS WITH $begins WITH r LIMIT ${GO_AT_ONCE} DELETE r RETURN count(*) AS done`

/** Everything of this graph gets the other label. What somebody has stopped in the middle goes on where it was. */
export async function relabel(line: GraphLine, was: Pick<GraphNames, 'all'>, is: Pick<GraphNames, 'all'>, key: string, signal: AbortSignal): Promise<void> {
  if (was.all !== is.all) await inPieces(line, `MATCH (n:${quoted(was.all)}) WHERE n.id STARTS WITH $begins WITH n LIMIT ${GO_AT_ONCE} SET n:${quoted(is.all)} REMOVE n:${quoted(was.all)} RETURN count(n) AS done`, key, signal, always)
}
/** A kind of ours had this label once. */
export async function takeLabel(line: GraphLine, { all }: Pick<GraphNames, 'all'>, label: string, key: string, numbers: readonly string[], signal: AbortSignal): Promise<void> {
  await rows(line, `MATCH (n:${quoted(all)}) WHERE n.id IN $ids REMOVE n:${quoted(label)}`, { ids: ids(key, numbers) }, signal, true)
}

/**
 * Nobody here knows what of this graph lies there: our own database came back from a backup. So all of our relations go, and the nodes stay for now with what
 * the customer has hung on them, under the label that all of them have now. False: somebody has pressed Stop.
 */
export async function beginAgain(line: GraphLine, names: GraphNames, key: string, signal: AbortSignal, mayGoOn: () => Promise<boolean>): Promise<boolean> {
  const labels: string[] = []
  for (const { isNode, called } of await rulesThere(line, signal)) {
    if (isNode) labels.push(called)
    else if ((await inPieces(line, relationsGo(called), key, signal, mayGoOn)) === null) return false
  }
  for (const label of labels) {
    await relabel(line, { all: label }, names, key, signal)
    // without a prefix nobody knows which of the other labels are ours
    const prefix = prefixOf(label)
    if (prefix === '') continue
    const its = await rows(line, `MATCH (n:${quoted(names.all)}) WHERE n.id STARTS WITH $begins RETURN DISTINCT labels(n) AS labels`, { begins: `${key}-` }, signal, true)
    for (const other of new Set(its.flatMap(({ labels }) => listOf(labels).map(String)))) {
      if (other === names.all || !other.startsWith(prefix)) continue
      if ((await inPieces(line, `MATCH (n:${quoted(names.all)}:${quoted(other)}) WHERE n.id STARTS WITH $begins WITH n LIMIT ${GO_AT_ONCE} REMOVE n:${quoted(other)} RETURN count(n) AS done`, key, signal, mayGoOn)) === null) return false
    }
  }
  return true
}

/**
 * All of this graph goes. A node to which a relation of the customer leads becomes theirs, so that nothing of theirs is lost. How many those are. Null: somebody has pressed Stop.
 * `types`: also those that no kind has any more.
 */
export async function dropAll(line: GraphLine, names: GraphNames, types: readonly string[], key: string, signal: AbortSignal, mayGoOn: () => Promise<boolean>): Promise<number | null> {
  const rules = await rulesThere(line, signal)
  const of = (isNode: boolean): string[] => rules.flatMap((one) => (one.isNode === isNode ? [one.called] : []))
  for (const type of new Set([...Object.values(names.links), ...types, ...of(false)])) if ((await inPieces(line, relationsGo(type), key, signal, mayGoOn)) === null) return null
  let left = 0
  for (const all of new Set([names.all, ...of(true)])) {
    const node = `MATCH (n:${quoted(all)}) WHERE n.id STARTS WITH $begins`
    if ((await inPieces(line, `${node} AND NOT EXISTS { (n)--() } WITH n LIMIT ${GO_AT_ONCE} DELETE n RETURN count(*) AS done`, key, signal, mayGoOn)) === null) return null
    const theirs = await inPieces(line, `${node} WITH n LIMIT ${GO_AT_ONCE} ${given({ all })} RETURN count(*) AS done`, key, signal, mayGoOn)
    if (theirs === null) return null
    left += theirs
  }
  return left
}

/** Before anything is written: nodes with our label that are not ours would stand in the way. */
export async function strangersIn(line: GraphLine, { all }: Pick<GraphNames, 'all'>, signal: AbortSignal): Promise<number> {
  return Number((await rows(line, `MATCH (n:${quoted(all)}) WHERE n.id IS NULL OR n.base IS NULL RETURN count(n) AS count`, {}, signal))[0]?.count ?? 0)
}
