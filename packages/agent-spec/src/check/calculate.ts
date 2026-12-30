/** Agents that calculate with code (docs/agents/calculate.md), also on a workbench (docs/agents/workbench.md): an amount of money for an action comes from a rule or a system, said before the release. */
import { type Action, type Agent, agentOfStep, type DataSchema, filePath } from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known, PlacedStep } from './known.ts'

export function checkCalculations(known: Known, add: Add): void {
  for (const agent of Object.values(known.pkg.agents)) checkAgent(known, agent, add)
  for (const workflow of Object.values(known.pkg.workflows)) checkSteps(known, filePath('workflows', workflow.id), known.stepsOf(workflow), add)
}

const calculates = (known: Known, agent: Agent): boolean => known.teamOf(agent).some((one) => one.calculate !== undefined || one.workbench !== undefined)

/** The fields of the input that hold money, and whose action no person looks at anyway. */
const moneyOf = (action: Action | undefined): string[] => (action === undefined || action.approval.when === 'always' ? [] : moneyIn(action.input).map(([field]) => field!))
const moneyIn = (schema: DataSchema): string[][] => {
  if (schema.type === 'string') return schema.currency !== undefined || schema.currency_field !== undefined ? [[]] : []
  if (schema.type === 'array') return moneyIn(schema.items)
  return schema.type === 'object' ? Object.entries(schema.properties).flatMap(([name, one]) => moneyIn(one).map((way) => [name, ...way])) : []
}

function checkAgent(known: Known, agent: Agent, add: Add): void {
  if (!calculates(known, agent)) return
  const refs = known.actionsOf(agent).filter((id) => moneyOf(known.action(id)).length > 0).map((id) => `action:${id}`)
  if (refs.length === 0) return
  add({
    code: 'ACTS_ON_CALCULATION', file: filePath('agents', agent.id), path: ['tools', agent.tools.findIndex((ref) => refs.includes(ref))],
    message: `The agent "${agent.id}" calculates with code and moves money itself (${listed(refs, 5)}). When no rule and no system says the same amount, a person is asked every time.`,
    fix: `Give the agent a rule that says the amount. Or take ${listed(refs, 5)} out of "tools" ${HERE}, and let the next step of the workflow act by a rule. Or leave it so, when a person shall look at such an amount.`,
  })
}

/** An action that takes its amount from the answer of such an agent, word for word. */
function checkSteps(known: Known, file: string, steps: readonly PlacedStep[], add: Add): void {
  const from = new Map(steps.flatMap(({ step }) => {
    const at = agentOfStep(step)
    const agent = at === null ? undefined : known.agent(at)
    return agent && (step.kind === 'workbench' || calculates(known, agent)) ? [[step.id, agent] as const] : []
  }))
  if (from.size === 0) return
  for (const { step, path } of steps) {
    if (step.kind !== 'action') continue
    for (const field of new Set(moneyOf(known.action(step.action)))) {
      const names = [...JSON.stringify(step.with?.[field] ?? null).matchAll(/\$\{\s*steps\s*\.\s*([a-z0-9-]+)/g)].map(([, id]) => id!)
      const taken = names.find((id) => from.has(id))
      if (taken === undefined) continue
      add({
        code: 'ACTS_ON_CALCULATION', file, path: [...path, 'with', field],
        message: `"${field}" of the step "${step.id}" is what the agent "${from.get(taken)!.id}" has said, and that one calculates with code. When no rule and no system says the same amount, a person is asked every time.`,
        fix: `Take the amount from a rule or a read ${HERE}: "\${steps.<step>.output…}". Or leave it so, when a person shall look at such an amount.`,
      })
    }
  }
}
