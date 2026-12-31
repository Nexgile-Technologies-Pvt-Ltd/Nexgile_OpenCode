/**
 * What goes into a step through its `with`, and the shape of what it gives, as the package says it. Here once for all who ask: the Runtime,
 * when a run or a try begins again at a step; the Studio, for the form of that step and for the names of what it got and gave; the pinned
 * answers of a try. No `default` in either: the compiler asks for the line of a new kind of step.
 */
import { outputOfComputer } from '../computers/output.ts'
import { outputOfWorkbench } from '../workbenches/output.ts'
import { outputOfPlan } from '../plans/output.ts'
import type { DataSchema, ObjectData } from '../schema/data.ts'
import { askShape } from '../schema/asks.ts'
import type { AgentPackage } from '../schema/package.ts'
import type { Step } from '../schema/workflows.ts'
import { outputOfClassify, outputOfImprove } from '../scores/output.ts'

export const NO_FIELDS: ObjectData = { type: 'object', properties: {} }

type Parts = Pick<AgentPackage, 'agents' | 'reads' | 'actions' | 'rules' | 'workflows'>
const own = <T>(entries: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(entries, id) ? entries[id] : undefined)

/** What a step gets with `with`. Null for one that has no such input: it takes what it needs in fields of its own. */
export function inputOfStep(pkg: Parts, step: Step): ObjectData | null {
  switch (step.kind) {
    case 'agent':
    case 'improve':
    case 'plan':
    case 'computer':
    case 'workbench':
      return own(pkg.agents, step.agent)?.input ?? NO_FIELDS
    case 'read':
      return own(pkg.reads, step.read)?.input ?? null
    case 'action':
      return own(pkg.actions, step.action)?.input ?? null
    case 'rule':
      return own(pkg.rules, step.rule)?.input ?? null
    case 'workflow':
      return step.package === undefined ? (own(pkg.workflows, step.workflow)?.input ?? null) : step.expects.input
    case 'script':
      return step.input ?? NO_FIELDS
    // the package names no fields for what a function or a file gets
    case 'code':
    case 'write-file':
    case 'ask':
    case 'choose':
    case 'parallel':
    case 'each':
    case 'repeat':
    case 'wait':
    case 'data':
    case 'remember':
    case 'keep-in-knowledge':
    case 'protect':
    case 'classify':
    case 'rank':
    case 'end':
      return null
  }
}

/** The shape that the package says for what a step gives. Null: it says none, because what the step works with, or the steps inside of it, make it. */
export function outputOfStep(pkg: Parts, step: Step): DataSchema | null {
  switch (step.kind) {
    case 'agent':
      return own(pkg.agents, step.agent)?.output ?? null
    case 'read':
      return own(pkg.reads, step.read)?.output ?? null
    case 'action':
      return own(pkg.actions, step.action)?.output ?? null
    case 'rule':
      return own(pkg.rules, step.rule)?.output ?? null
    case 'ask':
      return askShape(step)
    case 'script':
    case 'code':
      return step.output
    case 'wait':
      return step.output ?? null
    case 'classify':
      return outputOfClassify(step)
    case 'improve': {
      const agent = own(pkg.agents, step.agent)
      return agent ? outputOfImprove(step, agent) : null
    }
    case 'plan': {
      const agent = own(pkg.agents, step.agent)
      return agent ? outputOfPlan(agent) : null
    }
    case 'computer': {
      const agent = own(pkg.agents, step.agent)
      return agent ? outputOfComputer(agent) : null
    }
    case 'workbench': {
      const agent = own(pkg.agents, step.agent)
      return agent ? outputOfWorkbench(agent, step.workbench) : null
    }
    case 'workflow':
      return step.package === undefined ? null : (step.expects.output ?? null)
    case 'choose':
    case 'parallel':
    case 'each':
    case 'repeat':
    case 'data':
    case 'write-file':
    case 'remember':
    case 'keep-in-knowledge':
    case 'protect':
    case 'rank':
    case 'end':
      return null
  }
}
