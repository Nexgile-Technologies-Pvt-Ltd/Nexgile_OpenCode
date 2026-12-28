/**
 * The budget that a workflow has for a whole case (TMS-1). Every agent of the run takes from it, and so does every agent of the runs that a
 * step of it starts. A person who lets a failed run go again gives it the budget once more: otherwise a run that ended because its budget was
 * used up could never go on.
 */
import { chatAgentOf } from '@nexgile/agent-spec/chats'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { SharedBudget } from '../agent-step/index.ts'
import { budgetOfChat, chatTurnOf } from './chat-turn.ts'
import type { AgentRequests, HeldBudget, RunStart } from './services.ts'

export function budgetsOver(start: RunStart, pkg: AgentPackage, retries: number): HeldBudget[] {
  const { scope: { runId }, workflow, budgets = [] } = start
  const turn = chatTurnOf(start)
  if (turn) return [budgetOfChat(turn, workflow)]
  const held = retries === 0 ? budgets : budgets.map((budget) => ({ ...budget, key: `${budget.key}+${retries}@${runId}` }))
  return pkg.workflows[workflow]!.budget ? [...held, { runId, workflow, key: `case@${retries}` }] : [...held]
}

export function sharedBudgets(held: readonly HeldBudget[], pkg: AgentPackage, agents: AgentRequests): SharedBudget[] {
  return held.map(({ runId, workflow, key }) => ({ runId, key, owner: chatAgentOf(workflow) === null ? `The case, by the workflow "${workflow}",` : 'This conversation', ...agents.budgetOf(pkg.workflows[workflow]!.budget!) }))
}
