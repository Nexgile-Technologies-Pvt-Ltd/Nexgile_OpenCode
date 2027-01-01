/**
 * The most that a run may use, by the limits that its package has (ORG-2, #2054). It is set aside when the run begins. A workflow with a
 * budget of its own says it in one number; without one, it is the sum of its steps, each as often as it can be done.
 */
import { type Agent, type AgentPackage, agentsOfTeam, type Step, type StepBudget, type Workflow } from '@nexgile/agent-spec/schema'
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

type Parts = Pick<AgentPackage, 'manifest' | 'agents' | 'workflows'>
/** The release of another package that was chosen for a call. Null: there is none, and the step fails before anything is used. */
export type ChosenOther = (call: { package: string; release: string }) => Parts | null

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

/**
 * The most of a run of this workflow, with the runs that its steps start, also of other packages: what they use belongs to this run as well. An
 * agent of another package that an agent asks works with the budget of the one that asks, and is no part of its own.
 */
export function mostOfRun(pkg: Parts, workflow: string, limits: LimitsOfPackages, other: ChosenOther = () => null): MostOfRun {
  const { usd, tokens, agents } = ofWorkflow(pkg, workflow, [])
  return { usd: asMoney(usd), tokens, agents: Object.fromEntries([...agents].map(([id, use]) => [id, { usd: asMoney(use.usd), tokens: use.tokens }])) }

  function ofWorkflow(pkg: Parts, id: string, above: readonly string[]): Uses {
    const name = `${pkg.manifest.name}/${id}`
    // no workflow can start itself: the check of a package refuses it, and across packages the start of the run
    if (above.includes(name) || !Object.hasOwn(pkg.workflows, id)) return NOTHING
    const { steps, on_failure, budget }: Workflow = pkg.workflows[id]!
    const all = add(ofSteps(pkg, steps, [...above, name]), on_failure ? ofSteps(pkg, on_failure.steps, [...above, name]) : NOTHING)
    if (!budget) return all
    const { costUsd, tokens: most } = limits.budgetOf(budget)
    const limit: Use = { usd: costUsd === null ? MOST.usd : moneyToBillionths(costUsd), tokens: most ?? MOST.tokens }
    return each((use) => within(use, limit))(all)
  }

  function ofSteps(pkg: Parts, steps: readonly Step[], above: readonly string[]): Uses {
    return steps.reduce((sum, step) => {
      const failed = step.kind !== 'end' && typeof step.on_failure === 'object' ? ofSteps(pkg, step.on_failure.steps, above) : NOTHING
      return add(add(sum, ofStep(pkg, step, above)), failed)
    }, NOTHING)
  }

  function ofStep(pkg: Parts, step: Step, above: readonly string[]): Uses {
    switch (step.kind) {
      case 'agent':
        return each((use) => times(use, step.retry?.attempts ?? 1))(ofAgent(pkg, step.agent))
      // whatever an answer and its judges cost, the step has no more than its own budget
      case 'improve':
        return each((use) => within(use, limitOf(step.budget)))(add(each((use) => times(use, step.max))(ofAgent(pkg, step.agent)), { ...limitOf(step.budget), agents: new Map() }))
      // however many workers it has, they share the budget of the step
      case 'plan':
      // and however often the agent begins on a new computer
      case 'computer':
      case 'workbench':
        return { ...limitOf(step.budget), agents: new Map([[step.agent, limitOf(step.budget)]]) }
      case 'classify':
      case 'rank':
        return { ...limitOf(step.budget), agents: new Map() }
      case 'workflow':
        return step.package === undefined ? ofWorkflow(pkg, step.workflow, above) : ofOther(step, above)
      // only one branch is taken
      case 'choose':
        return [...step.branches.map((branch) => branch.steps), step.otherwise?.steps ?? []].map((branch) => ofSteps(pkg, branch, above)).reduce(dearer, NOTHING)
      case 'parallel':
        return step.branches.map((branch) => ofSteps(pkg, branch.steps, above)).reduce(add, NOTHING)
      case 'each':
      case 'repeat':
        return each((use) => times(use, step.max))(ofSteps(pkg, step.steps, above))
      // they ask no model and hold no steps. A new kind that does either needs its line above, or nothing is set aside for it
      case 'read':
      case 'rule':
      case 'action':
      case 'ask':
      case 'wait':
      case 'data':
      case 'script':
      case 'write-file':
      case 'code':
      case 'remember':
      case 'keep-in-knowledge':
      case 'protect':
      case 'end':
        return NOTHING
    }
  }

  /** Its agents are none of this package: a budget of one of them is asked when the other package begins. */
  function ofOther(step: Extract<Step, { kind: 'workflow'; package: string }>, above: readonly string[]): Uses {
    const theirs = other(step)
    return theirs ? { ...ofWorkflow(theirs, step.workflow, above), agents: new Map() } : NOTHING
  }

  function limitOf(budget: StepBudget): Use {
    const { costUsd, tokens, blocked } = limits.budgetOf(budget)
    return blocked ? { usd: 0, tokens: 0 } : { usd: moneyToBillionths(costUsd ?? '0'), tokens: tokens ?? MOST.tokens }
  }

  /** One step of an agent, together with its helpers: they work with its budget. */
  function ofAgent(pkg: Parts, id: string): Uses {
    const agent = Object.hasOwn(pkg.agents, id) ? pkg.agents[id] : undefined
    if (!agent) return NOTHING
    const { costUsd, tokens, blocked } = limits.budgetOf(agent.budget)
    const usd = blocked ? '0' : costUsd ?? '0'
    const use: Use = { usd: moneyToBillionths(usd), tokens: blocked ? 0 : tokens ?? Math.min(MOST.tokens, limits.mostTokens(agent, usd)) }
    const agents = new Map(agentsOfTeam(pkg.agents, id).map((one) => [one, use]))
    return { ...use, agents }
  }
}
