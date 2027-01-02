/** An agent with a computer of its own that has a shell, in code: commands, a folder and named packages in a sealed box (docs/agents/workbench.md). */
import type { Workbench, WorkbenchImage } from '@nexgile/agent-spec/schema'
import { outputOfWorkbench } from '@nexgile/agent-spec/workbenches'
import type { AgentEntry } from './agent.ts'
import { objectOf, type AnswerClock, type Duration, type Shape } from './data.ts'
import { DescriptionError, inWords, isGroup, needs, only, said, type Role } from './entry.ts'
import { isExpr, passedOn, templateText, type AnyExpr, type ListExpr, type NamedExpr, type ObjectExpr } from './expr.ts'
import { budgetOf, type StepBudgetSpec, type Written } from './scores.ts'

/** What the computer is like: what is installed, what it may reach, how much it may use, and how long its folder is kept. */
export interface WorkbenchSpec {
  /** "general" has a shell with the usual tools, git, unzip and jq. "python", "node" and "java" have the language and its tools beside them. */
  image: WorkbenchImage
  /** What it may reach, when the area allows it too. Without it, nothing. */
  network?: {
    /** A connection of the kind "web". The settings of the area say there what programs may reach, and from where packages come. */
    connection: string
    /** What the commands may reach by https: ['files.example.com']. A command can also send something there, so the agent needs `mode: 'act'`. */
    sites?: readonly string[]
    /** What may be installed, by its name: `{ pypi: ['pandas'] }`. What such a package needs itself comes with it. "*" is every package that the area allows. */
    packages?: { npm?: readonly string[]; pypi?: readonly string[]; maven?: readonly string[] }
  }
  /**
   * Git repositories that lie in /work when the agent begins, each in a folder with its name. It works on a branch of its own. What it makes goes out only by
   * the actions `{ git: 'push' }` and `{ git: 'open_pull_request' }` that it has as tools, and the key of the server is never on the workbench.
   */
  repositories?: readonly RepositorySpec[]
  /** What happens after a push while the server tests it: `{ within: '2h', tries: 3 }`, which also holds when nothing is said. */
  checks?: {
    /** How long the agent waits for the checks of one push. The workbench is closed meanwhile. */
    within: Duration
    /** How often it may repair what a red check has found, and push again: 3 when nothing is said. */
    tries?: number
  }
  /** The most commands of one step: 200 when nothing is said. */
  commands?: number
  /** The longest time of one command: 600 when nothing is said. */
  commandSeconds?: number
  /** 2 when nothing is said. */
  processors?: number
  /** The most memory of everything that runs on it together: 2048 when nothing is said. */
  memoryMb?: number
  /** The most that its folder holds: 1024 when nothing is said. */
  diskMb?: number
  /** How long people can open the folder at the case after the step: '14d'. What the agent hands out stays with the case. */
  keep: Duration
  /** Who says yes when the agent needs a package that is not named here. They can also take the workbench over. Without it, such a package is refused. */
  ask?: { to: Role; deadline: Duration; standIn?: Role; giveUp?: Duration; clock?: AnswerClock }
}
export interface RepositorySpec {
  /** A connection of the kind "git". The settings of the area say which server it is, which repositories agents may work in, and how their branches begin. */
  connection: string
  /** The name of the repository: 'acme/shop', or a field of the run. A list there gives several. */
  repository: string | AnyExpr
  /** The branch from which the agent begins, and into which its pull request goes. The main one when nothing is said, or when the run has no value for it. */
  from?: string | AnyExpr
  /** How the branch of the agent is called: `agent/issue-${issue.output.number}`. When nothing is said, the agent finds a name. */
  branch?: string | AnyExpr
}
export interface WorkbenchWork<Bench extends WorkbenchSpec = WorkbenchSpec> {
  /** What has to be done: 'Repair the files that do not fit, and hand out a table of them.' */
  goal: string
  workbench: Bench
  budget: StepBudgetSpec
  /** The longest time of the work. The time in which it waits for people does not count. */
  timeout: Duration
}
/** What became of one repository. `branch` and what follows are left out when nothing was pushed. */
export type RepositoryAfter = {
  repository: 'text'
  /** 'unchanged', 'changed' (it has commits that have not left), 'pushed', 'open' (with a pull request) or 'failed'. */
  state: 'text'
  /** 'not_asked', 'none', 'running', 'green', 'red' or 'not_answered'. */
  checks: 'text'
  branch: 'text'
  commit: 'text'
  pull_request: 'text'
  address: 'text'
  why: 'text'
}
/** What a step `workbench` gives: the output of the agent, the files that it handed out, and what became of each repository. */
export type WorkedAt<Output extends Shape, Bench extends WorkbenchSpec = WorkbenchSpec> = NamedExpr<
  { result: ObjectExpr<Output>; files: ListExpr<'file'> } & (Bench extends { repositories: readonly unknown[] } ? { repositories: ListExpr<RepositoryAfter> } : unknown)
>

export const WORKBENCH_WORK_FIELDS = ['goal', 'workbench', 'budget'] as const
export const WORKBENCH_FIELDS = ['image', 'network', 'commands', 'commandSeconds', 'processors', 'memoryMb', 'diskMb', 'keep', 'ask', 'repositories', 'checks'] as const
export const WORKBENCH_NETWORK_FIELDS = ['connection', 'sites', 'packages'] as const
export const WORKBENCH_REPOSITORY_FIELDS = ['connection', 'repository', 'from', 'branch'] as const
export const WORKBENCH_CHECKS_FIELDS = ['within', 'tries'] as const

export function workbenchFields(id: string, agent: AgentEntry, input: unknown, how: Record<string, unknown>): Written {
  needs(how, 'goal', 'workbench', 'budget', 'timeout')
  const { goal, workbench, budget } = how
  const written = workbenchOf(workbench, `"workbench" of the step "${id}"`)
  return {
    fields: said({
      agent: agent.id,
      goal,
      with: isGroup(input) && !isExpr(input) && Object.keys(input).length === 0 ? undefined : passedOn(input, `the input of the step "${id}"`),
      workbench: written,
      budget: budgetOf(id, budget),
    }),
    output: outputOfWorkbench({ output: objectOf(agent.output) }, written),
  }
}

/** `where`: `"workbench"` of an agent, or of a step by its name. */
export function workbenchOf(workbench: unknown, where: string): Record<string, unknown> & Pick<Workbench, 'repositories'> {
  if (!isGroup(workbench) || isExpr(workbench)) throw new DescriptionError(`${where} says what the computer of the agent is like: { image: 'python', keep: '14d' }. This is ${inWords(workbench)}.`)
  only(workbench, where, WORKBENCH_FIELDS)
  needs(workbench, 'image', 'keep')
  const { image, network, commands, commandSeconds, processors, memoryMb, diskMb, keep, ask, repositories, checks } = workbench
  return said({
    image, network: network === undefined ? undefined : networkOf(network, where), commands, command_seconds: commandSeconds, processors, memory_mb: memoryMb, disk_mb: diskMb, keep,
    ask: ask === undefined ? undefined : asksOf(ask, where),
    repositories: repositories === undefined ? undefined : repositoriesOf(repositories, where),
    checks: checks === undefined ? undefined : checksOf(checks, where),
  })
}

function repositoriesOf(repositories: unknown, where: string): Workbench['repositories'] {
  if (!Array.isArray(repositories)) throw new DescriptionError(`"repositories" in ${where} is a list: [{ connection: 'code', repository: 'acme/shop' }]. This is ${inWords(repositories)}.`)
  return repositories.map((one: unknown, index) => {
    const its = `"repositories[${index}]" in ${where}`
    if (!isGroup(one) || isExpr(one)) throw new DescriptionError(`${its} says which repository it is: { connection: 'code', repository: 'acme/shop' }. This is ${inWords(one)}.`)
    only(one, its, WORKBENCH_REPOSITORY_FIELDS)
    needs(one, 'connection', 'repository')
    const text = (field: 'repository' | 'from' | 'branch') => (one[field] === undefined ? undefined : templateText(one[field], `repositories[${index}].${field}`))
    return said({ connection: one.connection, repository: text('repository'), from: text('from'), branch: text('branch') }) as NonNullable<Workbench['repositories']>[number]
  })
}

function checksOf(checks: unknown, where: string): object {
  if (!isGroup(checks)) throw new DescriptionError(`"checks" in ${where} says how long the agent waits for the checks of the server, and how often it repairs: { within: '2h', tries: 3 }. This is ${inWords(checks)}.`)
  only(checks, `"checks" in ${where}`, WORKBENCH_CHECKS_FIELDS)
  needs(checks, 'within')
  return said({ within: checks.within, tries: checks.tries })
}

function networkOf(network: unknown, where: string): object {
  if (!isGroup(network)) throw new DescriptionError(`"network" in ${where} says what its commands may reach: { connection: 'computers', packages: { pypi: ['pandas'] } }. This is ${inWords(network)}.`)
  only(network, `"network" in ${where}`, WORKBENCH_NETWORK_FIELDS)
  needs(network, 'connection')
  const { connection, sites, packages } = network
  if (packages !== undefined) {
    if (!isGroup(packages)) throw new DescriptionError(`"packages" in ${where} names what may be installed: { npm: ['typescript'], pypi: ['pandas'] }. This is ${inWords(packages)}.`)
    only(packages, `"packages" in ${where}`, ['npm', 'pypi', 'maven'])
  }
  return said({ connection, sites, packages: packages && said({ ...packages }) })
}

function asksOf(ask: unknown, where: string): object {
  if (!isGroup(ask)) throw new DescriptionError(`"ask" in ${where} says who allows one more package: { to: role('platform-team'), deadline: '4h' }. This is ${inWords(ask)}.`)
  only(ask, `"ask" in ${where}`, ['to', 'deadline', 'standIn', 'giveUp', 'clock'])
  needs(ask, 'to', 'deadline')
  const { to, deadline, standIn, giveUp, clock } = ask
  return said({ to, deadline, stand_in: standIn, give_up: giveUp, clock })
}
