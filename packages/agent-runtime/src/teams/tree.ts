/**
 * Who asked whom in a run, as a tree with the cost of each agent (TMS-1). A workflow asks the agents of its steps and starts other runs,
 * and an agent asks its helpers. Everything stands once with how often it was asked, so the tree is never larger than the package.
 */
import type { Decimal } from '../contracts/json.ts'
import { sum } from '../models/decimal.ts'
import { listAsked, type AreaTx, type AskedRow } from '../store/index.ts'

export interface Asked {
  /** Names the place in this tree: `credit`, `credit:assess` for the agent of the step `assess`, `credit:assess/payments` for its helper. */
  id: string
  /** The place that asked. Null for the run itself. */
  askedBy: string | null
  kind: 'workflow' | 'agent' | 'helper'
  /** The workflow in which it happened. */
  workflow: string
  /** The step of the workflow whose agent this is, or whose agent asked. Null for a workflow. */
  step: string | null
  /** Null for a workflow, and for the agent of a step that has not done anything yet. */
  agent: string | null
  /** How often it was asked, and how that ended. `canceled`: the run around it was over before. */
  times: number
  done: number
  failed: number
  canceled: number
  open: number
  /** The calls of models that it made itself. */
  calls: number
  /** Those for whose model nobody had set a price. They are in none of the costs. */
  callsWithoutPrice: number
  /** What its own calls did cost, in US dollars. */
  costUsd: Decimal
  /** The same with everybody that it asked. */
  totalUsd: Decimal
}

/** Each place comes behind the one that asked, and those that one place asked in the order in which it asked them first. Empty: there is no such run. */
export async function whoAskedWhom(tx: AreaTx, runId: string): Promise<Asked[]> {
  return treeOf(await listAsked(tx, runId))
}

export function treeOf(rows: readonly AskedRow[]): Asked[] {
  const inside = Map.groupBy(rows.map(placed), ({ askedBy }) => askedBy)
  const from = (askedBy: string | null): Asked[] =>
    (inside.get(askedBy) ?? []).flatMap((one) => {
      const below = from(one.id)
      return [{ ...one, totalUsd: sum([one.costUsd, ...below.map(({ costUsd }) => costUsd)]) }, ...below]
    })
  return from(null)
}

function placed({ workflows, place, agent, ...counts }: AskedRow): Asked {
  const run = workflows.join('>')
  const workflow = workflows.at(-1)!
  const more = { workflow, ...counts, totalUsd: counts.costUsd }
  if (place === null) return { id: run, askedBy: workflows.length === 1 ? null : workflows.slice(0, -1).join('>'), kind: 'workflow', step: null, agent: null, ...more }
  const [step = '', ...helpers] = place.split('/')
  const askedBy = helpers.length === 0 ? run : `${run}:${[step, ...helpers.slice(0, -1)].join('/')}`
  return { id: `${run}:${place}`, askedBy, kind: helpers.length === 0 ? 'agent' : 'helper', step, agent, ...more }
}
