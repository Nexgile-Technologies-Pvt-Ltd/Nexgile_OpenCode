/**
 * What an example has to know of the package itself (TLK-3): the fields, the starts and the first question of one workflow, or how one agent works. The Runtime
 * reads it of the active release and Studio of a version of a project, so both show the same code. It stands beside `program-code`, because it needs the whole format and a page that writes the code does not.
 */
import { personNeedOf } from '../changes/index.ts'
import { fieldsOfWorkflow } from '../places/index.ts'
import { type AgentPackage, askShape, type AskStep, type ObjectData, walkSteps } from '../schema/index.ts'

export interface PackageFacts {
  title: string
  description: string | null
  packageTitle: string
  /** Of the package, as its manifest says. */
  version: string
  /** The fields of the input and of the result, as the package has them. Null for an agent: it takes a message and gives an answer. */
  input: ObjectData | null
  output: ObjectData | null
  /** The starts of the workflow that programs use, and those by hand, with their names. */
  starts: { api: string[]; manual: string[] }
  /** The workflow uses the access or a limit of a person, so it only works in the name of one. What it uses of other packages is not looked at. */
  needsPerson: boolean
  /** The first question that the workflow asks: its title, the fields of its answer, and who is asked. */
  question: { title: string; to: string; form: ObjectData } | null
  /** Of an agent: the workflows in which it works. */
  workflows: Array<{ name: string; title: string }>
  /** People talk with this agent. */
  talks: boolean
  /** What the package of an agent gives people to begin with, in its own words. */
  examples: readonly string[]
}

const firstQuestion = (pkg: AgentPackage, id: string): AskStep | null => {
  let found: AskStep | null = null
  walkSteps(pkg.workflows[id]!, (step) => {
    if (found === null && step.kind === 'ask') found = step
  })
  return found
}
/** The workflows in which an agent works, those that programs start first. */
function workflowsWith(pkg: AgentPackage, agent: string): Array<{ name: string; title: string }> {
  const all = Object.values(pkg.workflows).filter((workflow) => {
    let works = false
    walkSteps(workflow, (step) => {
      if ('agent' in step && step.agent === agent) works = true
    })
    return works
  })
  const rank = ({ triggers }: (typeof all)[number]) => (triggers.some(({ kind }) => kind === 'api') ? 0 : triggers.some(({ kind }) => kind === 'manual') ? 1 : 2)
  return all.sort((one, other) => rank(one) - rank(other) || one.title.localeCompare(other.title, 'en')).map(({ id, title }) => ({ name: id, title }))
}

/** Null: the package has no such workflow or agent. */
export function packageFacts(pkg: AgentPackage, { kind, name }: { kind: 'workflow' | 'agent'; name: string }): PackageFacts | null {
  const isAgent = kind === 'agent'
  if (!Object.hasOwn(isAgent ? pkg.agents : pkg.workflows, name)) return null
  const { title, description } = (isAgent ? pkg.agents[name] : pkg.workflows[name])!
  const workflow = isAgent ? null : pkg.workflows[name]!
  const chat = isAgent ? pkg.agents[name]!.chat : undefined
  const startsOf = (wanted: 'api' | 'manual'): string[] => workflow?.triggers.filter((one) => one.kind === wanted).map((one) => one.id) ?? []
  const question = workflow && firstQuestion(pkg, name)
  return {
    title, description: description ?? null, packageTitle: pkg.manifest.title, version: pkg.manifest.version, input: workflow?.input ?? null, output: workflow && fieldsOfWorkflow(pkg, name),
    starts: { api: startsOf('api'), manual: startsOf('manual') }, needsPerson: workflow !== null && personNeedOf(pkg, name) !== null, question: question && { title: question.title, to: question.to, form: askShape(question) },
    workflows: isAgent ? workflowsWith(pkg, name) : [], talks: chat !== undefined, examples: chat?.examples ?? [],
  }
}
