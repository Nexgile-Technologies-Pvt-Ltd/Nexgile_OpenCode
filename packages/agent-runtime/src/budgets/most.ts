/**
 * The most that a run may use, by the limits that its package has (ORG-2, #2054). It is set aside when the run begins. A workflow with a
 * budget of its own says it in one number; without one, it is the sum of its steps, each as often as it can be done.
 */
import type { Agent, AgentPackage, Step, StepBudget, Workflow } from '@nexgile/agent-spec/schema'
import { asMoney, moneyToBillionths } from '../agent-step/limits.ts'
import type { Decimal } from '../contracts/index.ts'
import type { MostUse } from '../store/index.ts'

export interface LimitsOfPackages {
  /** What a budget of a package holds in US dollars. `blocked`: nobody wrote down what its currency is worth, and then no call may start at all. */
  budgetOf(budget: StepBudget): { costUsd: Decimal | null; tokens: number | null; blocked?: unknown }
  /** The most tokens that one step of this agent can use for its money and its calls. Asked when its budget names none. */
  mostTokens(agent: Agent, usd: Decimal): number
}

export interface MostOfRun extends MostUse {
  /** Of each agent that the run can ask, by its id. */
  agents: Record<string, MostUse>
}

/** In billionths of a US dollar, and in tokens. */
interface Use {
  usd: number
  tokens: number
}
interface Uses extends Use {
  agents: Map<string, Use>
}

/** A million dollars, and as many tokens as a number holds exactly: a list of 100,000 items gives no larger ones. */
const MOST: Use = { usd: 1e15, tokens: 1e15 }
const NOTHING: Uses = { usd: 0, tokens: 0, agents: new Map() }

const plus = (a: Use, b: Use): Use => ({ usd: Math.min(MOST.usd, a.usd + b.usd), tokens: Math.min(MOST.tokens, a.tokens + b.tokens) })
const larger = (a: Use, b: Use): Use => ({ usd: Math.max(a.usd, b.usd), tokens: Math.max(a.tokens, b.tokens) })
const times = (a: Use, n: number): Use => ({ usd: Math.min(MOST.usd, a.usd * n), tokens: Math.min(MOST.tokens, a.tokens * n) })
const within = (a: Use, limit: Use): Use => ({ usd: Math.min(a.usd, limit.usd), tokens: Math.min(a.tokens, limit.tokens) })

const both = (join: (a: Use, b: Use) => Use) => (a: Uses, b: Uses): Uses => {
  const agents = new Map(a.agents)
  for (const [id, use] of b.agents) agents.set(id, agents.has(id) ? join(agents.get(id)!, use) : use)
  return { ...join(a, b), agents }
}
const add = both(plus)
const dearer = both(larger)
const each = (of: (a: Use) => Use) => (uses: Uses): Uses => ({ ...of(uses), agents: new Map([...uses.agents].map(([id, use]) => [id, of(use)])) })

/** The most of a run of this workflow, with the runs that its steps start. */
export function mostOfRun(pkg: Pick<AgentPackage, 'agents' | 'workflows'>, workflow: string, limits: LimitsOfPackages): MostOfRun {
  const { usd, tokens, agents } = ofWorkflow(workflow, [])
  return { usd: asMoney(usd), tokens, agents: Object.fromEntries([...agents].map(([id, use]) => [id, { usd: asMoney(use.usd), tokens: use.tokens }])) }

  function ofWorkflow(id: string, above: readonly string[]): Uses {
    // no workflow can start itself: the check of a package refuses it
    if (above.includes(id) || !Object.hasOwn(pkg.workflows, id)) return NOTHING
    const { steps, on_failure, budget }: Workflow = pkg.workflows[id]!
    const all = add(ofSteps(steps, [...above, id]), on_failure ? ofSteps(on_failure.steps, [...above, id]) : NOTHING)
    if (!budget) return all
    const { costUsd, tokens: most } = limits.budgetOf(budget)
    const limit: Use = { usd: costUsd === null ? MOST.usd : moneyToBillionths(costUsd), tokens: most ?? MOST.tokens }
    return each((use) => within(use, limit))(all)
  }

  function ofSteps(steps: readonly Step[], above: readonly string[]): Uses {
    return steps.reduce((sum, step) => {
      const failed = step.kind !== 'end' && typeof step.on_failure === 'object' ? ofSteps(step.on_failure.steps, above) : NOTHING
      return add(add(sum, ofStep(step, above)), failed)
    }, NOTHING)
  }

  function ofStep(step: Step, above: readonly string[]): Uses {
    switch (step.kind) {
      case 'agent':
        return each((use) => times(use, step.retry?.attempts ?? 1))(ofAgent(step.agent))
      // whatever an answer and its judges cost, the step has no more than its own budget
      case 'improve':
        return each((use) => within(use, limitOf(step.budget)))(add(each((use) => times(use, step.max))(ofAgent(step.agent)), { ...limitOf(step.budget), agents: new Map() }))
      // however many workers it has, they share the budget of the step
      case 'plan':
        return { ...limitOf(step.budget), agents: new Map([[step.agent, limitOf(step.budget)]]) }
      case 'classify':
      case 'rank':
        return { ...limitOf(step.budget), agents: new Map() }
      case 'workflow':
        return ofWorkflow(step.workflow, above)
      // only one branch is taken
      case 'choose':
        return [...step.branches.map((branch) => branch.steps), step.otherwise?.steps ?? []].map((branch) => ofSteps(branch, above)).reduce(dearer, NOTHING)
      case 'parallel':
        return step.branches.map((branch) => ofSteps(branch.steps, above)).reduce(add, NOTHING)
      case 'each':
      case 'repeat':
        return each((use) => times(use, step.max))(ofSteps(step.steps, above))
      default:
        return NOTHING
    }
  }

  function limitOf(budget: StepBudget): Use {
    const { costUsd, tokens, blocked } = limits.budgetOf(budget)
    return blocked ? { usd: 0, tokens: 0 } : { usd: moneyToBillionths(costUsd ?? '0'), tokens: tokens ?? MOST.tokens }
  }

  /** One step of an agent, together with its helpers: they work with its budget. */
  function ofAgent(id: string): Uses {
    const agent = Object.hasOwn(pkg.agents, id) ? pkg.agents[id] : undefined
    if (!agent) return NOTHING
    const { costUsd, tokens, blocked } = limits.budgetOf(agent.budget)
    const usd = blocked ? '0' : costUsd ?? '0'
    const use: Use = { usd: moneyToBillionths(usd), tokens: blocked ? 0 : tokens ?? Math.min(MOST.tokens, limits.mostTokens(agent, usd)) }
    const agents = new Map<string, Use>()
    const ask = (one: string): void => {
      if (agents.has(one) || !Object.hasOwn(pkg.agents, one)) return
      agents.set(one, use)
      for (const helper of pkg.agents[one]!.team?.helpers ?? []) ask(helper.agent)
    }
    ask(id)
    return { ...use, agents }
  }
}
