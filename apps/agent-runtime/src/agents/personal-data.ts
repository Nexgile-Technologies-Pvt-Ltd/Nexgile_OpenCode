/**
 * Which personal data an agent may read, as its package says it (FIN-3, docs/agents/console.md#which-agents-read-personal-data). A business
 * object marks a field with `personal: true`, and a read or an action names the object whose fields it gives. They reach an agent in two
 * ways: it uses the read itself, or a step of a workflow did and hands the answer on, also through a list or a calculation.
 *
 * What stands in a free text, such as a letter, or in what another agent answers, no package can say. The pages say so beside the list, and
 * the content rules of the area look at each such text.
 */
import { partsOfResult } from '@nexgile/agent-spec/data-step'
import { checkExpression, checkValue, type Json, type Reference } from '@nexgile/agent-spec/expr'
import { type Agent, type AgentPackage, agentOfStep, type DataSchema, type DataStep, listsInside, promptReadsOf, type Step, toolOf } from '@nexgile/agent-spec/schema'

/** The personal fields of one business object. */
export interface PersonalData {
  /** Of the object. */
  id: string
  title: string
  /** As people call them, or the names of the package. */
  fields: string[]
  /** The reads and actions that give them, by their titles. */
  from: string[]
}

export interface PersonalReading {
  may: PersonalData[]
  /** Its own reads that say nothing about a business object, by their titles: nobody can tell from the package whether they give personal data. */
  unsaid: string[]
}

type Tool = AgentPackage['reads'][string] | AgentPackage['actions'][string]
/** Fields of an object with the name of the package, and the tool that gives them. */
interface Hit { object: string; fields: string[]; from: string }

const own = <T>(all: Readonly<Record<string, T>>, id: string | undefined): T | undefined => (id !== undefined && Object.hasOwn(all, id) ? all[id] : undefined)

/** The names of the fields on this way into an answer and of all below it. Null: the answer has no such part. A list is passed through. */
function namesAt(schema: DataSchema, path: readonly string[]): Set<string> | null {
  const inside = (one: DataSchema): DataSchema => (one.type === 'array' ? inside(one.items) : one)
  let at = schema
  for (const name of path) {
    if (at.type === 'array' && /^\d+$/.test(name)) {
      at = at.items
      continue
    }
    const group = inside(at)
    if (group.type !== 'object' || !Object.hasOwn(group.properties, name)) return null
    at = group.properties[name]!
  }
  const found = new Set(path)
  const look = (one: DataSchema): void => {
    const group = inside(one)
    if (group.type !== 'object') return
    for (const [name, field] of Object.entries(group.properties)) {
      found.add(name)
      look(field)
    }
  }
  look(at)
  return found
}

/** What this tool gives of its answer at `path`. Null: there is no such part. */
function givenBy(pkg: AgentPackage, tool: Tool, path: readonly string[]): Hit[] | null {
  if ('call' in tool && 'question' in tool.call) {
    // a question goes over tables, and only the columns that agents may use come back
    return tool.call.question.map((id) => {
      const fields = Object.entries(own(pkg.objects, id)?.fields ?? {}).filter(([, field]) => field.personal === true && Array.isArray(field.agents_may) && field.agents_may.length > 0)
      return { object: id, fields: fields.map(([name]) => name), from: tool.title }
    })
  }
  const names = tool.output ? namesAt(tool.output, path) : null
  if (names === null) return null
  const personal = Object.entries(own(pkg.objects, tool.object)?.fields ?? {}).filter(([name, field]) => field.personal === true && names.has(name))
  return tool.object === undefined ? [] : [{ object: tool.object, fields: personal.map(([name]) => name), from: tool.title }]
}

const referencesIn = (value: unknown): Reference[] => (value === undefined ? [] : checkValue(value as Json, { steps: {} }).references.map(({ reference }) => reference))

/** Follows the values of one workflow back to the reads and actions that gave them. */
class Flow {
  /** Each step, with the `each` in which it stands. */
  private readonly steps = new Map<string, { step: Step; each: string | null }>()

  constructor(private readonly pkg: AgentPackage, workflow: AgentPackage['workflows'][string]) {
    const walk = (list: readonly Step[], each: string | null): void => {
      for (const step of list) {
        this.steps.set(step.id, { step, each })
        for (const inside of listsInside(step)) walk(inside.steps, step.kind === 'each' && inside.path[0] === 'steps' ? step.id : each)
      }
    }
    walk(workflow.steps, null)
    walk(workflow.on_failure?.steps ?? [], null)
  }

  /** What the steps of this agent are given. */
  givenTo(agent: string): Hit[] {
    return [...this.steps.values()].flatMap(({ step, each }) => (agentOfStep(step) === agent && 'with' in step ? this.behind(referencesIn(step.with), each) : []))
  }

  private behind(references: readonly Reference[], each: string | null, seen: ReadonlySet<string> = new Set()): Hit[] {
    return references.flatMap((reference) => this.behindOne(reference, each, seen))
  }

  private behindOne(reference: Reference, each: string | null, seen: ReadonlySet<string>): Hit[] {
    if (reference.root === 'item') {
      const list = each === null ? undefined : this.steps.get(each)
      // an item is a part of the list that the step goes through
      return list?.step.kind === 'each' ? this.behind(referencesIn(list.step.items).map((one) => withRest(one, reference.path)), list.each, seen) : []
    }
    if (reference.root !== 'steps') return []
    const [found, key] = [this.steps.get(reference.step), `${reference.step} ${reference.path.join('.')}`]
    if (!found || seen.has(key)) return []
    const { step, each: around } = found
    const known = new Set([...seen, key])
    if (step.kind === 'read' || step.kind === 'action') {
      const tool = step.kind === 'read' ? own(this.pkg.reads, step.read) : own(this.pkg.actions, step.action)
      // a part that nobody finds is as good as the whole answer: rather one line too many than one too few
      return tool ? givenBy(this.pkg, tool, reference.path) ?? givenBy(this.pkg, tool, []) ?? [] : []
    }
    if (step.kind === 'data') {
      const [name, ...rest] = reference.path
      return Object.entries(step.results).flatMap(([one, result]) => (name === undefined || one === name ? this.behind(partsOf(one, result, rest), around, known) : []))
    }
    if (step.kind === 'each' || step.kind === 'repeat') return this.behind(referencesIn(step.output), step.kind === 'each' ? step.id : around, known)
    if (step.kind === 'script') return this.behind(referencesIn(step.with), around, known)
    if (step.kind === 'write-file') return this.behind(referencesIn([step.with ?? {}, step.rows ?? null]), around, known)
    return []
  }
}

const inExpression = (text: string): Reference[] => checkExpression(text, { steps: {} }).references.map(({ reference }) => reference)

/** What a result of a step `data` is worked out from, for its part at `path`. */
function partsOf(name: string, result: DataStep['results'][string], path: readonly string[]): Reference[] {
  if (typeof result === 'string' || !('each' in result)) return partsOfResult(name, result).flatMap(({ text }) => inExpression(text)).map((one) => withRest(one, path))
  // a list with new fields: "item" is one of the list that is named beside them
  const [field, ...rest] = path.filter((part) => !/^\d+$/.test(part))
  const texts = field !== undefined && Object.hasOwn(result.fields, field) ? [result.fields[field]!] : Object.values(result.fields)
  const list = inExpression(result.each)
  return texts.flatMap(inExpression).flatMap((one) => (one.root === 'item' ? list.map((from) => withRest(from, [...one.path, ...rest])) : [withRest(one, rest)]))
}

const withRest = (reference: Reference, rest: readonly string[]): Reference => ('path' in reference ? { ...reference, path: [...reference.path, ...rest] } : reference)

function readingOf(pkg: AgentPackage, agent: Agent): PersonalReading {
  const tools = [...new Set([...agent.tools, ...promptReadsOf(agent), ...(agent.team?.tools ?? [])])].map(toolOf).flatMap(({ kind, id }): Array<{ kind: string; tool: Tool }> => {
    const tool = kind === 'read' ? own(pkg.reads, id) : kind === 'action' ? own(pkg.actions, id) : undefined
    return tool ? [{ kind, tool }] : []
  })
  const hits = [...tools.flatMap(({ tool }) => givenBy(pkg, tool, []) ?? []), ...Object.values(pkg.workflows).flatMap((workflow) => new Flow(pkg, workflow).givenTo(agent.id))]
  const byObject = Map.groupBy(hits.filter(({ fields }) => fields.length > 0), ({ object }) => object)
  return {
    may: [...byObject].map(([id, all]) => {
      const object = pkg.objects[id]!
      const names = new Set(all.flatMap(({ fields }) => fields))
      // in the order of the object, as whoever wrote it did
      return { id, title: object.title, fields: Object.entries(object.fields).flatMap(([name, { title }]) => (names.has(name) ? [title ?? name] : [])), from: [...new Set(all.map(({ from }) => from))] }
    }).sort((a, b) => a.title.localeCompare(b.title, 'en')),
    unsaid: [...new Set(tools.flatMap(({ kind, tool }) => (kind === 'read' && tool.object === undefined && !('call' in tool && 'question' in tool.call) ? [tool.title] : [])))],
  }
}

/** The package behind a digest never changes, so each agent is looked at once. */
const known = new WeakMap<AgentPackage, Map<string, PersonalReading>>()

export function personalDataOf({ pkg, agent }: { pkg: AgentPackage; agent: Agent }): PersonalReading {
  let agents = known.get(pkg)
  if (!agents) known.set(pkg, (agents = new Map()))
  let reading = agents.get(agent.id)
  if (!reading) agents.set(agent.id, (reading = readingOf(pkg, agent)))
  return reading
}
