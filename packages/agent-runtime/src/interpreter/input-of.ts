import type { AgentPackage, ObjectData, Step } from '@nexgile/agent-spec/schema'

const NOTHING: ObjectData = { type: 'object', properties: {} }

/** What a step gets with `with`, or null for one that has no such input. */
export function inputOf(pkg: AgentPackage, step: Step): ObjectData | null {
  switch (step.kind) {
    case 'agent':
    case 'improve':
    case 'plan':
      return pkg.agents[step.agent]?.input ?? NOTHING
    case 'read':
      return pkg.reads[step.read]?.input ?? null
    case 'action':
      return pkg.actions[step.action]?.input ?? null
    case 'rule':
      return pkg.rules[step.rule]?.input ?? null
    case 'workflow':
      return step.package === undefined ? (pkg.workflows[step.workflow]?.input ?? null) : step.expects.input
    case 'script':
      return step.input ?? NOTHING
    default:
      return null
  }
}
