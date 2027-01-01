/** What a package holds, for the checks that go from one file to another. */
import { actionOf, appOf, NO_APPS, type AppActionFacts, type AppCatalogue } from '../apps/index.ts'
import type { PackageFiles } from '../files/read.ts'
import { filePath, isAppCall, partOfPath, toolOf, walkSteps, type Action, type Agent, type AgentPackage, type Connection, type PartName, type Read, type Rule, type ScriptLanguage, type Step, type StepPath, type Workflow, agentsOfTeam } from '../schema/index.ts'

type Named = 'agents' | 'workflows' | 'objects' | 'links' | 'things' | 'words' | 'matches' | 'reads' | 'rules' | 'actions' | 'numbers' | 'skills' | 'documents' | 'facts' | 'policies' | 'tests' | 'judges' | 'templates' | ScriptLanguage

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

  /** The systems of ready connections, as whoever checks has handed them in. */
  readonly apps: AppCatalogue
  /** The files themselves, where somebody has them. */
  readonly files: PackageFiles | undefined

  constructor(pkg: AgentPackage, broken: ReadonlySet<string>, apps: AppCatalogue = NO_APPS, files?: PackageFiles) {
    this.pkg = pkg
    this.broken = broken
    this.apps = apps
    this.files = files
  }

  /** `broken`: there is such a file, and it has mistakes of its own. */
  is(part: Named, id: string): 'there' | 'broken' | 'absent' {
    if (Object.hasOwn(this.pkg[part], id)) return 'there'
    return this.broken.has(filePath(part, id)) ? 'broken' : 'absent'
  }

  ids(part: Named): string[] {
    const broken = [...this.broken].flatMap((file) => {
      const named = partOfPath(file)
      return named?.part === part && named.id !== undefined ? [named.id] : []
    })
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
  connection = (id: string): Connection | undefined => this.get(this.pkg.connections?.connections ?? {}, id)

  /** What the catalogue knows of the action that a read or an action calls. Undefined for every other call too. */
  appAction = ({ connection, call }: Pick<Read | Action, 'connection' | 'call'>): AppActionFacts | undefined => {
    const one = this.connection(connection)
    return isAppCall(call) && one?.kind === 'app' ? actionOf(appOf(this.apps, one.app), call) : undefined
  }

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

  /** The place in the team of an agent through which another one works for it, or -1. */
  placeInTeam(agent: Agent, member: string): number {
    return agent.team?.helpers.findIndex((helper) => helper.package === undefined && helper.agent !== agent.id && agentsOfTeam(this.pkg.agents, helper.agent).includes(member)) ?? -1
  }

  /** An agent and the helpers of this package that work for it, also through others, as far as they can be read. */
  teamOf(agent: Agent): Agent[] {
    return [agent, ...agentsOfTeam({ ...this.pkg.agents, [agent.id]: agent }, agent.id).slice(1).map((id) => this.pkg.agents[id]!)]
  }
}
