/** An agent with a computer of its own that has a shell, in code: commands, a folder and named packages in a sealed box (docs/agents/workbench.md). */
import type { WorkbenchImage } from '@nexgile/agent-spec/schema'
import { outputOfWorkbench } from '@nexgile/agent-spec/workbenches'
import type { AgentEntry } from './agent.ts'
import { objectOf, type Duration, type Shape } from './data.ts'
import { DescriptionError, inWords, isGroup, needs, only, said, type Role } from './entry.ts'
import { isExpr, passedOn, type ListExpr, type NamedExpr, type ObjectExpr } from './expr.ts'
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
  ask?: { to: Role; deadline: Duration; standIn?: Role; giveUp?: Duration }
}
export interface WorkbenchWork {
  /** What has to be done: 'Repair the files that do not fit, and hand out a table of them.' */
  goal: string
  workbench: WorkbenchSpec
  budget: StepBudgetSpec
  /** The longest time of the work. The time in which it waits for people does not count. */
  timeout: Duration
}
/** What a step `workbench` gives: the output of the agent, and the files that it handed out. */
export type WorkedAt<Output extends Shape> = NamedExpr<{ result: ObjectExpr<Output>; files: ListExpr<'file'> }>

export const WORKBENCH_WORK_FIELDS = ['goal', 'workbench', 'budget'] as const
export const WORKBENCH_FIELDS = ['image', 'network', 'commands', 'commandSeconds', 'processors', 'memoryMb', 'diskMb', 'keep', 'ask'] as const
export const WORKBENCH_NETWORK_FIELDS = ['connection', 'sites', 'packages'] as const

export function workbenchFields(id: string, agent: AgentEntry, input: unknown, how: Record<string, unknown>): Written {
  needs(how, 'goal', 'workbench', 'budget', 'timeout')
  const { goal, workbench, budget } = how
  return {
    fields: said({
      agent: agent.id,
      goal,
      with: isGroup(input) && !isExpr(input) && Object.keys(input).length === 0 ? undefined : passedOn(input, `the input of the step "${id}"`),
      workbench: workbenchOf(workbench, `"workbench" of the step "${id}"`),
      budget: budgetOf(id, budget),
    }),
    output: outputOfWorkbench({ output: objectOf(agent.output) }),
  }
}

/** `where`: `"workbench"` of an agent, or of a step by its name. */
export function workbenchOf(workbench: unknown, where: string): object {
  if (!isGroup(workbench) || isExpr(workbench)) throw new DescriptionError(`${where} says what the computer of the agent is like: { image: 'python', keep: '14d' }. This is ${inWords(workbench)}.`)
  only(workbench, where, WORKBENCH_FIELDS)
  needs(workbench, 'image', 'keep')
  const { image, network, commands, commandSeconds, processors, memoryMb, diskMb, keep, ask } = workbench
  return said({
    image, network: network === undefined ? undefined : networkOf(network, where), commands, command_seconds: commandSeconds, processors, memory_mb: memoryMb, disk_mb: diskMb, keep,
    ask: ask === undefined ? undefined : asksOf(ask, where),
  })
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
  only(ask, `"ask" in ${where}`, ['to', 'deadline', 'standIn', 'giveUp'])
  needs(ask, 'to', 'deadline')
  const { to, deadline, standIn, giveUp } = ask
  return said({ to, deadline, stand_in: standIn, give_up: giveUp })
}
