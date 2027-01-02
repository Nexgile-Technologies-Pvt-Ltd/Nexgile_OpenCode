/**
 * The answer of an agent that a later step of the workflow sends as it stands. Nobody writes it anew there, so the agent hears now when whoever gets it writes in
 * another language (docs/agents/their-language.md), when something in it is for colleagues (docs/agents/for-colleagues.md), or when an amount in it is another one than it says (docs/agents/right-amounts.md). Who that is, and what else the action gets, this looks up as the later step would do it.
 */
import { type ActionStep, listsInside, type Step } from '@nexgile/agent-spec/schema'
import type { AgentStepRequest } from '../agent-step/index.ts'
import type { UnfinishedText } from '../contracts/index.ts'
import type { Work } from './work.ts'
import type { WorkflowRun } from './workflow-run.ts'

/** More letters out of one answer are no letters to one person. */
const MOST_ACTIONS = 10

const namesStep = (id: string): RegExp => new RegExp(String.raw`(?<![\w-])steps\.${id}(?![\w-])`, 'u')
/** The actions of this workflow that say `steps.<id>` in what they are done with. */
function actionsWith(steps: readonly Step[], id: string): ActionStep[] {
  const names = namesStep(id)
  return steps.flatMap((step) => [...(step.kind === 'action' && names.test(JSON.stringify(step.with ?? null)) ? [step] : []), ...listsInside(step).flatMap(({ steps: inside }) => actionsWith(inside, id))])
}

/** Nothing: no step sends it, or nobody here can tell. What a later step needs beside it and does not have yet, such as an item of a list, nobody can look up now. */
export function sentLater(run: WorkflowRun, { step, frame }: Pick<Work, 'step' | 'frame'>, { scope, agent }: Pick<AgentStepRequest, 'scope' | 'agent'>): Pick<AgentStepRequest, 'sentLater'> {
  const { gateway } = run.services
  const actions = gateway.wrongForReader ? actionsWith(run.checked.workflow.steps, step.id).slice(0, MOST_ACTIONS) : []
  if (actions.length === 0) return {}
  return {
    sentLater: async (answer, observationIds) => {
      const found: UnfinishedText[] = []
      for (const action of actions) {
        const input = run.inputWith(action, frame, step.id, answer)
        // the fields into which it puts something of this answer
        const chosenByAi = Object.entries(action.with ?? {}).flatMap(([name, one]) => (namesStep(step.id).test(JSON.stringify(one)) ? [name] : []))
        if (input) found.push(...(await gateway.wrongForReader!({ scope, tool: { kind: 'action', id: action.action }, input: input.value, observationIds: [...new Set([...input.rests, ...observationIds])], agentId: agent.id, chosenByAi })))
      }
      return found
    },
  }
}
