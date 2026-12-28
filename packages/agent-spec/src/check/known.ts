/** What a package holds, for the checks that go from one file to another. */
import { PACKAGE_PARTS, filePath, partOfPath, toolOf, walkSteps, type Action, type Agent, type AgentPackage, type PartName, type Read, type Rule, type Step, type StepPath, type Workflow } from '../schema/index.ts'

type Named = 'agents' | 'workflows' | 'objects' | 'links' | 'reads' | 'rules' | 'actions' | 'skills' | 'documents' | 'facts' | 'policies' | 'tests' | 'judges'

export interface PlacedStep {
  step: Step
  path: StepPath
  /** The list in which it stands. */
  list: readonly Step[]
}

export class Known {
  private readonly steps = new Map<string, PlacedStep[]>()

  readonly pkg: AgentPackage
  /** The files that are there and cannot be read. What they hold is not known, so nothing is said about it a second time. */
  readonly broken: ReadonlySet<string>

  constructor(pkg: AgentPackage, broken: ReadonlySet<string>) {
    this.pkg = pkg
    this.broken = broken
  }

  /** `broken`: there is such a file, and it has mistakes of its own. */
  is(part: Named, id: string): 'there' | 'broken' | 'absent' {
    if (Object.hasOwn(this.pkg[part], id)) return 'there'
    return this.broken.has(filePath(part, id)) ? 'broken' : 'absent'
  }

  ids(part: Named): string[] {
    const { before } = PACKAGE_PARTS[part]
    const broken = [...this.broken].flatMap((file) => (file.startsWith(before) ? [partOfPath(file)?.id ?? []].flat() : []))
    return [...new Set([...Object.keys(this.pkg[part]), ...broken])].sort()
  }

  isBroken(part: PartName): boolean {
    return this.broken.has(filePath(part))
  }

  private get<T>(all: Readonly<Record<string, T>>, id: string): T | undefined {
    return Object.hasOwn(all, id) ? all[id] : undefined
  }
  agent = (id: string): Agent | undefined => this.get(this.pkg.agents, id)
  action = (id: string): Action | undefined => this.get(this.pkg.actions, id)
  read = (id: string): Read | undefined => this.get(this.pkg.reads, id)
  rule = (id: string): Rule | undefined => this.get(this.pkg.rules, id)
  workflow = (id: string): Workflow | undefined => this.get(this.pkg.workflows, id)

  /** Every step of a workflow, those inside others too. */
  stepsOf(workflow: Workflow): PlacedStep[] {
    let steps = this.steps.get(workflow.id)
    if (!steps) {
      const all: PlacedStep[] = []
      walkSteps(workflow, (step, path, list) => all.push({ step, path, list }))
      this.steps.set(workflow.id, (steps = all))
    }
    return steps
  }

  /** The actions that an agent may use. One in `mode: read` may use none. */
  actionsOf(agent: Agent): string[] {
    return agent.mode === 'act' ? agent.tools.map(toolOf).flatMap(({ kind, id }) => (kind === 'action' ? [id] : [])) : []
  }

  /** An agent and the helpers that it can ask, as far as they can be read. */
  teamOf(agent: Agent): Agent[] {
    return [agent, ...(agent.team?.helpers ?? []).flatMap(({ agent: id }) => (id === agent.id ? [] : (this.agent(id) ?? [])))]
  }
}
