/** What a page says about a project before anybody uses it: what it needs, what is in it, and its flow in a few steps. */
import { OWN_KINDS, walkSteps, type AgentPackage, type Step } from '../schema/index.ts'
import { rolesOfSteps } from '../scores/index.ts'

/** The areas of work, in the order in which a page offers them. */
export const STORE_AREAS = ['customer-service', 'sales', 'people', 'finance', 'it', 'operations', 'legal'] as const
export type StoreArea = (typeof STORE_AREAS)[number]

export interface SummaryNeeds {
  /** The business systems that have to be connected. The documents of the project itself are none. */
  connections: Array<{ name: string; title: string; kind: string }>
  /** The models that agents and steps ask, by the role that they have in the project, with those that stand in. */
  models: Array<{ name: string; description: string }>
  /** The roles of people who are asked something. Without a person in such a role, a run waits. */
  roles: string[]
}

export interface StoreSummary {
  needs: SummaryNeeds
  holds: { agents: number; workflows: number; rules: number; actions: number; documents: number; tests: number }
  /** The titles of the agents that people talk with. Left out when nobody talks with one. */
  talks?: string[]
  /** The first steps of the workflow with the most of them. `more`: how many come after these. */
  flow: { workflow: string; title: string; steps: Array<{ title: string; kind: Step['kind'] }>; more: number } | null
}

/** Steps in the small picture. */
const SHOWN = 8
const count = (part: object): number => Object.keys(part).length

export function summaryOf(pkg: AgentPackage): StoreSummary {
  const roles = new Set<string>()
  const ask = (who: string | undefined) => who?.startsWith('role:') && roles.add(who.slice('role:'.length))
  let largest: { id: string; steps: number } | null = null
  for (const [id, workflow] of Object.entries(pkg.workflows)) {
    let steps = 0
    walkSteps(workflow, (step) => {
      steps++
      const asking = step.kind === 'plan' ? step.approval : step.kind === 'computer' ? step.ask : step.kind === 'workbench' ? step.workbench.ask : step.kind === 'ask' ? step : undefined
      for (const who of [asking?.to, asking?.stand_in]) ask(who)
    })
    if (!largest || steps > largest.steps) largest = { id, steps }
  }
  for (const { approval } of Object.values(pkg.actions)) {
    if ('by' in approval) for (const who of [approval.by, approval.stand_in]) ask(who)
  }

  const asked = new Set<string>()
  const model = (name: string | undefined): void => {
    if (name === undefined || asked.has(name)) return
    asked.add(name)
    model(pkg.models?.models[name]?.reserve)
  }
  for (const agent of Object.values(pkg.agents)) {
    model(agent.model)
    model(agent.chat?.history?.model)
    model(agent.memory?.propose?.model)
    model(agent.sources?.model)
  }

  for (const role of rolesOfSteps(pkg)) model(role)

  const talks = Object.values(pkg.agents).filter(({ chat }) => chat !== undefined).map(({ title }) => title)
  const main = largest && pkg.workflows[largest.id]!
  return {
    needs: {
      connections: Object.entries(pkg.connections?.connections ?? {}).filter(([, { kind }]) => !OWN_KINDS.has(kind)).map(([name, { kind, title }]) => ({ name, title: title ?? name, kind })),
      models: [...asked].map((name) => ({ name, description: pkg.models?.models[name]?.description ?? '' })),
      roles: [...roles].sort(),
    },
    holds: { agents: count(pkg.agents), workflows: count(pkg.workflows), rules: count(pkg.rules), actions: count(pkg.actions), documents: count(pkg.documents), tests: count(pkg.tests) },
    ...(talks.length > 0 && { talks }),
    flow: main && { workflow: largest!.id, title: main.title, steps: main.steps.slice(0, SHOWN).map(({ title, kind }) => ({ title, kind })), more: Math.max(0, main.steps.length - SHOWN) },
  }
}
