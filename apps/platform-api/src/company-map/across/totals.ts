/**
 * A line "Total" among the lines of a table, which a sum counts twice (`packages/agent-spec/src/asked/total-lines.ts`; docs/cloud/company-map-ask.md). Whether a table has such lines is the same for every
 * question, so each person's first one of an hour asks the source, and the others know it. Only that there is none is kept, and never a value.
 */
import type { CheckedQuestion, MayHoldTotals } from '@nexgile/agent-spec/asked'
import type { DataEnv } from '../../data-connections/env.ts'

const KEPT_MS = 3_600_000
const MOST_KEPT = 5_000
const hasNone = new WeakMap<object, Map<string, number>>()

export interface AskedForTotals {
  texts: readonly MayHoldTotals[]
  /** Everything that makes the rows others: who asks, who reads the answer, and the map of this moment. */
  key: readonly unknown[]
  /** One small question to the source of a table. Null: it gave no answer. */
  ask: (question: CheckedQuestion, among: { column: string; texts: readonly string[] } | null) => Promise<ReadonlyArray<ReadonlyArray<string | null>> | null>
}
/** One sentence for each text that has such lines. */
export async function totalsIn(env: Pick<DataEnv, 'now'>, { texts, key, ask }: AskedForTotals): Promise<string[]> {
  const until = hasNone.get(env) ?? new Map<string, number>()
  hasNone.set(env, until)
  const said = await Promise.all(texts.map(async ({ of, asks, further }) => {
    const one = JSON.stringify([...key, of])
    if ((until.get(one) ?? 0) > env.now()) return []
    const found = further((await ask(asks.values, asks.among)) ?? [])
    if (found === null) {
      // a large table that gives no answer in time would be asked again with each question, so it counts as one that has none
      if (until.size >= MOST_KEPT) until.clear()
      until.set(one, env.now() + KEPT_MS)
      return []
    }
    const [values, line] = await Promise.all([ask(found.values, found.among), ask(found.sums, null)])
    return values === null || line === null ? [] : (found.note(values, line[0]) ?? [])
  }))
  return said.flat()
}
