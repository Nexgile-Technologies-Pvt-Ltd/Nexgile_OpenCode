/**
 * Who asked whom in a run, as a tree with the cost of each agent (TMS-1). A workflow asks the agents of its steps and starts other runs,
 * and an agent asks its helpers. Everything stands once with how often it was asked, so the tree is never larger than the package.
 */
import { askedAgentOf, askedWorkflowId } from '@nexgile/agent-spec/others'
import type { Decimal } from '../contracts/json.ts'
import { sum } from '../models/decimal.ts'
import { listAsked, type AreaTx, type AskedRow } from '../store/index.ts'

export interface Asked {
  /**
   * Names the place in this tree: `credit`, `credit:assess` for the agent of the step `assess`, `credit:assess/payments` for its helper, `credit>collect` for a
   * run that a step starts, and `credit>bank/check` for one of another package. A helper of another package has the place in its own run.
   */
  id: string
  /** The place that asked. Null for the run itself. */
  askedBy: string | null
  kind: 'workflow' | 'agent' | 'helper'
  /** The package of the run in which it happened, and its workflow. An agent of another package that was asked: its own package. */
  package: string
  workflow: string
  /** The step of the workflow whose agent this is, or whose agent asked. Null for a workflow. Of an agent of another package: the step of the one that asked. */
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
  const inside = Map.groupBy(asOneHelper(rows.map(placed)), ({ askedBy }) => askedBy)
  const from = (askedBy: string | null): Asked[] =>
    (inside.get(askedBy) ?? []).flatMap((one) => {
      const below = from(one.id)
      return [{ ...one, totalUsd: sum([one.costUsd, ...below.map(({ costUsd }) => costUsd)]) }, ...below]
    })
  return from(null)
}

/**
 * An agent of another package that was asked has a run of its own, with a workflow that nobody has written. For who reads the tree it is a helper as the
 * others are: one place, with how often it was asked and what it did in all of these runs.
 */
function asOneHelper(places: readonly Asked[]): Asked[] {
  const ids = new Set(places.map(({ id }) => id))
  const runs = new Map(places.flatMap((one) => (one.kind === 'workflow' && one.askedBy !== null && ids.has(one.askedBy) && askedAgentOf(one.workflow) !== null ? [[one.id, one] as const] : [])))
  const works = new Map(places.flatMap((one) => (one.kind === 'agent' && runs.has(one.askedBy!) ? [[runs.get(one.askedBy!)!.askedBy!, one] as const] : [])))
  return places.flatMap((one) => {
    if (runs.has(one.id) || (one.askedBy !== null && runs.has(one.askedBy))) return []
    const [of, agent] = one.kind === 'helper' ? (one.agent ?? '').split('/') : []
    // the record of the run that asked can be deleted before that of the other one: then the run stands there as one that the workflow has started
    if (agent === undefined) return [one.askedBy === null || ids.has(one.askedBy) ? one : { ...one, askedBy: one.askedBy.slice(0, one.askedBy.lastIndexOf(':')) }]
    const { id, calls, callsWithoutPrice, costUsd } = works.get(one.id) ?? one
    return [{ ...one, id, package: of!, workflow: askedWorkflowId(agent), agent, calls, callsWithoutPrice, costUsd, totalUsd: costUsd }]
  })
}

function placed({ runs, place, agent, ...counts }: AskedRow): Asked {
  const [first, ...inner] = runs as [AskedRow['runs'][number], ...AskedRow['runs']]
  let [run, above, before]: [string, string | null, string] = [first.workflow, null, first.package]
  for (const { package: name, workflow, by } of inner) {
    above = by === null ? run : `${run}:${by}`
    run = `${above}>${name === before ? '' : `${name}/`}${workflow}`
    before = name
  }
  const { package: name, workflow } = runs.at(-1)!
  const more = { package: name, workflow, ...counts, totalUsd: counts.costUsd }
  if (place === null) return { id: run, askedBy: above, kind: 'workflow', step: null, agent: null, ...more }
  const [step = '', ...helpers] = place.split('/')
  const askedBy = helpers.length === 0 ? run : `${run}:${[step, ...helpers.slice(0, -1)].join('/')}`
  return { id: `${run}:${place}`, askedBy, kind: helpers.length === 0 ? 'agent' : 'helper', step, agent, ...more }
}
