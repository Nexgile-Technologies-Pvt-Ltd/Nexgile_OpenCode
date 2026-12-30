/** The flows and agents of other packages that a package uses, and whether a release of the other package gives what they are used for. */
import { fieldsOfWorkflow } from '../places/index.ts'
import { type Agent, type AgentPackage, agentOfStep, changesBase, type Expects, filePath, nameOfHelper, NOTHING_EXPECTED, type ObjectData, ownWorkflowOf, type StepPath, walkSteps } from '../schema/index.ts'
import { isInRange } from './ranges.ts'
import { whyNotTaken } from './shapes.ts'

export const CALLED_KINDS = ['workflow', 'agent'] as const
export type CalledKind = (typeof CALLED_KINDS)[number]

/** One place of a package that uses another one. */
export interface OtherCall {
  package: string
  release: string
  kind: CalledKind
  /** The name of the flow or of the agent in the other package. */
  id: string
  expects: Expects
  /** Where it stands: the file, and the place in it. */
  file: string
  path: StepPath
  /** The flow or the agent of this package that uses it. */
  by: { kind: CalledKind; id: string }
}

export function otherCalls({ workflows, agents }: Pick<AgentPackage, 'workflows' | 'agents'>): OtherCall[] {
  const found: OtherCall[] = []
  for (const workflow of Object.values(workflows)) {
    walkSteps(workflow, (step, path) => {
      if (step.kind !== 'workflow' || step.package === undefined) return
      found.push({ package: step.package, release: step.release, kind: 'workflow', id: step.workflow, expects: step.expects, file: filePath('workflows', workflow.id), path, by: { kind: 'workflow', id: workflow.id } })
    })
  }
  for (const agent of Object.values(agents)) {
    agent.team?.helpers.forEach((helper, index) => {
      if (helper.package === undefined) return
      found.push({ package: helper.package, release: helper.release, kind: 'agent', id: helper.agent, expects: helper.expects, file: filePath('agents', agent.id), path: ['team', 'helpers', index], by: { kind: 'agent', id: agent.id } })
    })
  }
  return found
}

/** What one flow or agent of a package uses, also through the flows and helpers of the same package: every place once. */
export function callsFrom(pkg: Pick<AgentPackage, 'workflows' | 'agents'>, from: { kind: CalledKind; id: string }): OtherCall[] {
  const { workflows, agents } = usedBy(pkg, from)
  const only = <T>(all: Readonly<Record<string, T>>, names: ReadonlySet<string>) => Object.fromEntries(Object.entries(all).filter(([name]) => names.has(name)))
  return otherCalls({ workflows: only(pkg.workflows, workflows), agents: only(pkg.agents, agents) })
}

/** The flows and agents of the same package that work for one of them, with it. */
export function usedBy({ workflows, agents }: Pick<AgentPackage, 'workflows' | 'agents'>, from: { kind: CalledKind; id: string }): { workflows: ReadonlySet<string>; agents: ReadonlySet<string> } {
  const [flows, helpers] = [new Set<string>(), new Set<string>()]
  const agent = (id: string): void => {
    if (helpers.has(id) || !Object.hasOwn(agents, id)) return
    helpers.add(id)
    for (const helper of agents[id]!.team?.helpers ?? []) if (helper.package === undefined) agent(helper.agent)
  }
  const flow = (id: string): void => {
    if (flows.has(id) || !Object.hasOwn(workflows, id)) return
    flows.add(id)
    walkSteps(workflows[id]!, (step) => {
      const [inside, works] = [ownWorkflowOf(step), agentOfStep(step)]
      if (inside !== null) flow(inside)
      if (works !== null) agent(works)
    })
  }
  if (from.kind === 'workflow') flow(from.id)
  else agent(from.id)
  return { workflows: flows, agents: helpers }
}

/** Whether a flow or an agent may change something in a business system or in a knowledge base, by itself or through others that work for it. */
export function mayChange(pkg: Pick<AgentPackage, 'workflows' | 'agents'>, from: { kind: CalledKind; id: string }): boolean {
  const used = usedBy(pkg, from)
  if ([...used.agents].some((id) => pkg.agents[id]!.mode === 'act')) return true
  let can = false
  for (const id of used.workflows) walkSteps(pkg.workflows[id]!, (step) => void (can ||= step.kind === 'action' || (step.kind === 'keep-in-knowledge' && changesBase(step)) || (step.kind === 'workflow' && step.package !== undefined && step.expects.changes === true)))
  return can
}

/** What a package offers to others, as they can write it into `expects`. Null: there is no such flow or agent. */
export function offerOf(pkg: AgentPackage, { kind, id }: { kind: CalledKind; id: string }): { title: string; description?: string; openTo: readonly string[]; expects: Expects } | null {
  const own = kind === 'workflow' ? pkg.workflows : pkg.agents
  if (!Object.hasOwn(own, id)) return null
  const { title, description, open_to: openTo = [], input = NOTHING_EXPECTED } = own[id]!
  const output = kind === 'workflow' ? fieldsOfWorkflow(pkg, id) : pkg.agents[id]!.output
  const changes = mayChange(pkg, { kind, id })
  return {
    title, ...(description !== undefined && { description }), openTo,
    expects: { input, ...(Object.keys(output.properties).length > 0 && { output }), ...(changes && { changes }) },
  }
}

/** A flow or an agent of a package that others may use, with the names of these packages. */
export type PackageOffer = { kind: CalledKind; id: string } & NonNullable<ReturnType<typeof offerOf>>

/** Every flow and every agent of a package that says who else may use it. */
export const allOffersOf = (pkg: AgentPackage): PackageOffer[] =>
  CALLED_KINDS.flatMap((kind) => Object.values(kind === 'workflow' ? pkg.workflows : pkg.agents).flatMap(({ id, open_to: openTo }) => (openTo ? [{ kind, id, ...offerOf(pkg, { kind, id })! }] : [])))

/** Those of them that one package may use. */
export const offersFor = (offers: readonly PackageOffer[], caller: string): Array<Omit<PackageOffer, 'openTo'>> => offers.flatMap(({ openTo, ...offer }) => (openTo.includes(caller) ? [offer] : []))

/** Every flow and every agent that this package may use of another one. */
export const offersTo = (pkg: AgentPackage, caller: string): Array<Omit<PackageOffer, 'openTo'>> => offersFor(allOffersOf(pkg), caller)

/** Another package as a page shows it to whoever writes a package that may use it: its releases, the newest first, with what each one offers. */
export interface OtherPackage {
  name: string
  title: string
  releases: Array<{ version: string; offers: ReturnType<typeof offersTo> }>
}

export const MISFIT_CODES = ['not_in_range', 'not_there', 'not_open', 'other_input', 'other_output', 'changes_something'] as const
export interface Misfit {
  code: (typeof MISFIT_CODES)[number]
  message: string
}

const WORDS: Record<CalledKind, string> = { workflow: 'workflow', agent: 'agent' }

/** Why a release does not give what a call of the package `caller` expects of it, or null. */
export function misfitOf(call: Pick<OtherCall, 'release' | 'kind' | 'id' | 'expects'>, caller: string, release: AgentPackage): Misfit | null {
  const { name, version } = release.manifest
  const { kind, id, release: range } = call
  if (!isInRange(version, range)) return { code: 'not_in_range', message: `${name} ${version} is none of the releases "${range}".` }
  const offer = offerOf(release, { kind, id })
  if (!offer) return { code: 'not_there', message: `${name} ${version} has no ${WORDS[kind]} "${id}".` }
  if (!offer.openTo.includes(caller)) return { code: 'not_open', message: `The owner of ${whatOf(call, name, version)} does not let "${caller}" use it: "open_to" does not name it.` }
  return misfitOfOffer(call, caller, { name, version }, offer.expects)
}
const whatOf = ({ kind, id }: Pick<OtherCall, 'kind' | 'id'>, name: string, version: string): string => `the ${WORDS[kind]} "${id}" of ${name} ${version}`

/** The same for an offer whose package is not at hand, as Studio knows it: whether what a release offers is what the call expects. */
export function misfitOfOffer(call: Pick<OtherCall, 'kind' | 'id' | 'expects'>, caller: string, { name, version }: { name: string; version: string }, offered: Expects): Misfit | null {
  const what = whatOf(call, name, version)
  const { expects } = call
  const input = whyNotTaken(expects.input, offered.input, 'refused')
  if (input) return { code: 'other_input', message: `What ${what} is given does not fit: ${lower(input)}` }
  const output = expects.output && whyNotTaken(offered.output ?? NOTHING_EXPECTED, expects.output, 'left_out')
  if (output) return { code: 'other_output', message: `What ${what} gives back is not what "${caller}" expects: ${lower(output)}` }
  if (offered.changes && !expects.changes) return { code: 'changes_something', message: `${what.charAt(0).toUpperCase()}${what.slice(1)} may change something in a business system, and "${caller}" expects that it only reads.` }
  return null
}
const lower = (sentence: string): string => `${sentence.charAt(0).toLowerCase()}${sentence.slice(1)}`

/** A name for what a call uses, the same wherever it is used: `credit-check/workflow/check-customer`. */
export const calledName = ({ package: name, kind, id }: Pick<OtherCall, 'package' | 'kind' | 'id'>): string => `${name}/${kind}/${id}`

/** How many levels the team of an agent has, with the agent itself. `over`: how many a helper of another package has. A circle counts as endless. */
export function levelsOf(agents: Readonly<Record<string, Agent>>, id: string, over: (helper: string) => number = () => 1): number {
  // each agent is counted once, however many others ask it. One that is still being counted is in a circle
  const known = new Map<string, number>()
  const levels = (agent: string): number => {
    const before = known.get(agent)
    if (before !== undefined) return before
    known.set(agent, Number.POSITIVE_INFINITY)
    const helpers = (Object.hasOwn(agents, agent) ? agents[agent]!.team?.helpers : undefined) ?? []
    const found = 1 + Math.max(0, ...helpers.map((helper) => (helper.package === undefined ? levels(helper.agent) : over(nameOfHelper(helper)))))
    known.set(agent, found)
    return found
  }
  return levels(id)
}
