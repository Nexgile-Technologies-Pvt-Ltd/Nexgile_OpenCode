/** What the browser tests about the facts of a base in a Neo4j of the company (KNW-4, #2158) have in common: a made-up one for each test, the form as somebody fills it, and what lies there. */
import { type APIRequestContext, expect, type Locator, type Page } from '@playwright/test'
import type { Bench } from './bench.ts'
import { FACT_AREA, main } from './facts.ts'
import { fieldOf, unfold } from './indexes.ts'

/** What `bench.tell('graph')` answers. In it are two machines, two halls and a person. */
export interface GivenGraph {
  host: string
  port: string
  database: string
  user: string
  password: string
}
export const PASSWORD = 'Password, never shown again'
/** What agents may read of it: which machine stands in which hall. A machine is what the documents call a unit. */
export const READS = {
  kinds: { machine: { label: 'Machine', name: 'tag', same_as: 'unit', shows: ['built'] }, hall: { label: 'Hall', name: 'name' } },
  links: { stands_in: { type: 'STANDS_IN', from: 'machine', to: 'hall', title: 'stands in' } },
}
export const KEEPS = { prefix: 'Nx_' }

export const newGraph = (bench: Bench): Promise<GivenGraph> => bench.tell('graph') as Promise<GivenGraph>
/** Somebody of the company types this there. */
export const typed = async (bench: Bench, { port }: GivenGraph, says: string): Promise<Array<Record<string, any>>> => (await bench.tell('graph', { port, says })).rows
/** The names of our nodes that lie there, and how many relations of ours. */
export async function liesThere(bench: Bench, graph: GivenGraph, prefix = 'Nx_'): Promise<{ names: string[]; relations: number }> {
  const nodes = await typed(bench, graph, `MATCH (n:${prefix}Thing) RETURN n.name AS name ORDER BY name`)
  const [count] = await typed(bench, graph, `MATCH (:${prefix}Thing)-[r]->(:${prefix}Thing) RETURN count(r) AS relations`)
  return { names: nodes.map(({ name }) => name), relations: count!.relations }
}
/** The nodes of the company, which nobody may change. */
export const theirs = (bench: Bench, graph: GivenGraph): Promise<Array<Record<string, any>>> =>
  typed(bench, graph, "MATCH (n) WHERE n.base IS NULL OPTIONAL MATCH (n)-[r]->(m) RETURN labels(n) AS labels, properties(n) AS its, type(r) AS type, properties(r) AS says, m.name AS to ORDER BY labels, to, n.tag")

export async function typeGraph(page: Page, { host, port, database, user, password }: GivenGraph): Promise<void> {
  await fieldOf(page, 'Machine').fill(host)
  await fieldOf(page, 'Port').fill(port)
  await fieldOf(page, 'Database').fill(database)
  await fieldOf(page, 'Name of the account').fill(user)
  await fieldOf(page, PASSWORD).fill(password)
  await unfold(page)
  await fieldOf(page, 'Encryption').selectOption({ value: 'off' })
}
export const worksWell = (page: Page): Promise<void> => expect(main(page).getByText(/^(It works: two nodes|Agents would find)/)).toBeVisible({ timeout: 20_000 })
export const panel = (page: Page): Locator => main(page).locator('[data-where-facts]')

/** As an administrator has connected it on the page. Until the facts lie there, when they are to. */
export async function connectGraph(bench: Bench, request: APIRequestContext, base: string, { host, port, database, user, password }: GivenGraph, about: { keeps?: object; reads?: object } = { keeps: KEEPS, reads: READS }): Promise<void> {
  const at = `${bench.address}/api/v1/areas/${FACT_AREA}/knowledge-bases/${base}/graph`
  const saved = await request.put(at, { headers: { origin: new URL(bench.address).origin }, data: { settings: { store: 'neo4j', host, port: Number(port), database, user, tls: 'off', ...about }, secret: { password }, replaces: null, reason: 'For a test' } })
  if (!saved.ok()) throw new Error(await saved.text())
  if (!about.keeps) return
  await expect.poll(async () => { const { state } = await (await request.get(at)).json(); return state && [state.state, state.waiting] }, { timeout: 20_000 }).toEqual(['ready', 0])
}
