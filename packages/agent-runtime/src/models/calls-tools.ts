/** What the tests of the models know about whether one calls tools (CNX-2, #2010), before a role gets it whose agents cannot work without. */
import type { ModelTestRow, ModelTestState } from '../store/index.ts'
import type { ConnectionSettings, ModelChoice } from './settings.ts'
import { digestOfTest } from './test-of.ts'

export interface ToolVerdict {
  calls: boolean
  at: Date
}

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
