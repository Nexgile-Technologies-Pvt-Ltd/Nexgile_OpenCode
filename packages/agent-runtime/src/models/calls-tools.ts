/** Whether a model calls tools, before a role gets it whose agents cannot work without: what its tests say (CNX-2, #2010), and else the list of its maker (BLD-1). */
import type { ModelTestRow, ModelTestState } from '../store/index.ts'
import { listedModel, type ListedModel } from './price-list.ts'
import type { ConnectionSettings, ModelChoice, ModelSettings } from './settings.ts'
import { digestOfTest } from './test-of.ts'

export interface ToolVerdict {
  calls: boolean
  at: Date
  /** No test of the area has found it out: this page of the maker says it. */
  page?: string
}

/** What the list says of a model that nobody here has asked yet. It counts only when it says no: whether it does it well is for a test. */
export const toolsInList = (listed: Pick<ListedModel, 'tools' | 'source'> | null): ToolVerdict | null =>
  listed?.tools === false && listed.source ? { calls: false, at: new Date(listed.source.day), page: listed.source.page } : null

/** Null: this test says nothing about it, because no answer came. */
export function toolsIn({ problem, lines, at }: Pick<ModelTestRow, 'problem' | 'lines' | 'at'>): ToolVerdict | null {
  const line = lines.tool
  if (line && line.state !== 'not_tested') return { calls: line.state === 'yes', at: new Date(line.at) }
  // a test from before the lines, or of somebody who asked nothing more
  return problem === null ? { calls: true, at } : problem.code === 'no_tool_call' ? { calls: false, at } : null
}

/** Of this model with these values, and else of its newest test with others: another temperature does not teach a model to call tools. Null: nobody has found it out. */
export function callsTools(states: readonly ModelTestState[], connection: ConnectionSettings | undefined, chosen: ModelChoice): ToolVerdict | null {
  const what = connection && digestOfTest(connection, chosen)
  const found = states.flatMap((state) => {
    const verdict = state.connection === chosen.connection && state.model === chosen.model && state.test ? toolsIn(state.test) : null
    return verdict ? [{ ...verdict, isSame: state.what === what }] : []
  })
  const [newest] = found.toSorted((a, b) => Number(b.isSame) - Number(a.isSame) || b.at.getTime() - a.at.getTime())
  return newest ? { calls: newest.calls, at: newest.at } : null
}

/** What is known of a model before a role gets it: its tests, and without any the list of its maker. Null: nothing speaks against it, and nobody knows it. */
export async function toolsOf(states: readonly ModelTestState[], connection: ConnectionSettings | undefined, chosen: ModelChoice): Promise<ToolVerdict | null> {
  const tested = callsTools(states, connection, chosen)
  if (tested || !connection || connection.kind === 'on-this-machine') return tested
  return toolsInList(await listedModel(connection, chosen.knownAs ?? chosen.model, chosen.model))
}

export type PlaceOfModel = 'first' | 'easy' | 'hard'
/** The models of a role that answer agents. Those that only step in are not among them: without a good test, and calling a tool is part of it, none does. */
export function answering({ thinking, temperature, topP, agentsMaySet, levels, next: _next, slowAfter: _slowAfter, keepsThinking: _keepsThinking, ...first }: ModelChoice): Array<{ place: PlaceOfModel; chosen: ModelChoice }> {
  const values = { thinking, temperature, topP, agentsMaySet }
  const more = levels?.on ? (['easy', 'hard'] as const).flatMap((place) => (levels[place] ? [{ place, chosen: { ...levels[place], ...values } }] : [])) : []
  return [{ place: 'first', chosen: { ...first, ...values } }, ...more]
}

/** Those of a role that call no tools, as their maker says, and that no test of the area has seen call one. A release whose agents have tools cannot work with them. */
export async function withoutTools(states: readonly ModelTestState[], connections: ModelSettings['connections'], choice: ModelChoice): Promise<Array<Pick<ModelChoice, 'connection' | 'model'>>> {
  const found = await Promise.all(answering(choice).map(async ({ chosen }) => ({ chosen, verdict: await toolsOf(states, connections[chosen.connection], chosen) })))
  return found.flatMap(({ chosen: { connection, model }, verdict }) => (verdict?.calls === false && verdict.page !== undefined ? [{ connection, model }] : []))
}
