/**
 * Which personal data an agent may read, as its package says it (FIN-3, docs/agents/console.md#which-agents-read-personal-data). A business
 * object marks a field with `personal: true`, and a read or an action names the object whose fields it gives. They reach an agent in two
 * ways: it uses the read itself, or a step of a workflow did and hands the answer on, also through a list, a calculation, a workflow that another
 * one starts, or what a workflow remembers.
 *
 * What stands in a free text, such as a letter, or in what another agent answers, no package can say. The pages say so beside the list, and
 * the content rules of the area look at each such text.
 */
import { partsOfResult } from '@nexgile/agent-spec/data-step'
import { checkExpression, checkValue, type Json, type Reference } from '@nexgile/agent-spec/expr'
import { type Agent, type AgentPackage, agentOfStep, type DataSchema, type DataStep, type KeepStep, listsInside, objectsAsked, ownWorkflowOf, promptReadsOf, type Step, toolOf } from '@nexgile/agent-spec/schema'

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
    return objectsAsked({ connection: tool.connection, call: tool.call }, pkg).map(({ id }) => {
      const fields = Object.entries(own(pkg.objects, id)?.fields ?? {}).filter(([, field]) => field.personal === true && Array.isArray(field.agents_may) && field.agents_may.length > 0)
      return { object: id, fields: fields.map(([name]) => name), from: tool.title }
    })
  }
  const names = tool.output ? namesAt(tool.output, path) : null
  if (names === null) return null
  const personal = Object.entries(own(pkg.objects, tool.object)?.fields ?? {}).filter(([name, field]) => field.personal === true && names.has(name))
  return tool.object === undefined ? [] : [{ object: tool.object, fields: personal.map(([name]) => name), from: tool.title }]
}

/** What somebody adds to a conversation can hold personal data, and no package knows of it. A question about tables of the package alone is said above. */
const saysNothing = (tool: Tool): boolean => !('call' in tool && 'question' in tool.call) || tool.call.given_tables === true

const referencesIn = (value: unknown): Reference[] => (value === undefined ? [] : checkValue(value as Json, { steps: {} }).references.map(({ reference }) => reference))

/** The references in the part of these fields that stands at `path`: `{ customer: "${steps.one.output}" }` at `customer.name`. */
function referencesAt(fields: Readonly<Record<string, unknown>> | undefined, [field, ...rest]: readonly string[]): Reference[] {
  if (field === undefined) return referencesIn(fields)
  return referencesIn(own(fields ?? {}, field)).map((one) => withRest(one, rest))
}

/** Follows the values of one workflow back to the reads and actions that gave them, also through the workflows that start it or that it starts. */
class Flow {
  /** Each step, with the `each` in which it stands. */
  private readonly steps = new Map<string, { step: Step; each: string | null }>()

  /** `all`: the flows of all workflows of the package by their ids, this one among them. */
  constructor(private readonly pkg: AgentPackage, private readonly workflow: AgentPackage['workflows'][string], private readonly all: ReadonlyMap<string, Flow>) {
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
    const key = `${this.workflow.id} ${JSON.stringify(reference)}`
    if (seen.has(key)) return []
    const known = new Set([...seen, key])
    if (reference.root === 'item') {
      const list = each === null ? undefined : this.steps.get(each)
      // an item is a part of the list that the step goes through
      return list?.step.kind === 'each' ? this.behind(referencesIn(list.step.items).map((one) => withRest(one, reference.path)), list.each, known) : []
    }
    if (reference.root === 'input') {
      // what the steps hand on that start this workflow
      return [...this.all.values()].flatMap((flow) =>
        [...flow.steps.values()].flatMap(({ step, each: around }) => (ownWorkflowOf(step) === this.workflow.id && 'with' in step ? flow.behind(referencesAt(step.with, reference.path), around, known) : [])))
    }
    if (reference.root === 'kept') return this.keptAs(reference.name, known)
    if (reference.root !== 'steps') return []
    const found = this.steps.get(reference.step)
    if (!found) return []
    const { step, each: around } = found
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
    if (step.kind === 'rank') {
      // the entries as they came: `best.name`, and `entries.0.entry.name` with their places beside them
      const inside = reference.path[0] === 'best' ? reference.path.slice(1) : reference.path.slice(1).filter((part) => !/^\d+$/.test(part) && part !== 'entry')
      return this.behind(referencesIn(step.items).map((one) => withRest(one, inside)), around, known)
    }
    if (step.kind === 'workflow') {
      // of a workflow of another package, only that package knows what it reads
      const started = this.all.get(ownWorkflowOf(step) ?? '')
      return started ? started.behind(referencesAt(started.workflow.output, reference.path), null, known) : []
    }
    if (step.kind === 'remember') return this.keptAs(step.name, known)
    if (step.kind === 'keep-in-knowledge') return this.behind(ofItems(step, [step.key]), around, known).concat(step.look ? this.titlesIn(step.connection, known) : [])
    if (step.kind === 'script' || step.kind === 'code') return this.behind(referencesIn(step.with), around, known)
    // what stood in a locked field stands in the open one, and a signature stands beside what it is about
    if (step.kind === 'protect') {
      // an agent reads a sign in place of what was opened, unless the step lets it read it
      if (reference.path[0] !== 'value' || (step.do === 'decrypt' && step.agents_may_read === undefined && step.fields === undefined)) return []
      return this.behind(referencesIn(step.value ?? null).map((one) => withRest(one, reference.path.slice(1))), around, known)
    }
    if (step.kind === 'write-file') return this.behind(referencesIn([step.with ?? {}, step.rows ?? null, step.value ?? null]), around, known)
    return []
  }

  /** What the documents are called that the steps of this package put into the base behind this connection. */
  private titlesIn(connection: string, seen: ReadonlySet<string>): Hit[] {
    return [...this.all.values()].flatMap((flow) => [...flow.steps.values()].flatMap(({ step, each }) => (step.kind === 'keep-in-knowledge' && step.connection === connection && step.name !== undefined ? flow.behind(ofItems(step, [step.name]), each, seen) : [])))
  }

  /** What the steps of this workflow remember under a name, in whichever run it was. */
  private keptAs(name: string, seen: ReadonlySet<string>): Hit[] {
    return [...this.steps.values()].flatMap(({ step, each }) => (step.kind === 'remember' && step.name === name ? this.behind(referencesIn([step.set ?? null, step.add ?? null, step.put ?? null]), each, seen) : []))
  }
}

/** The references in texts of a step that is done for each entry of its own list: `item` is one of those. */
const ofItems = ({ items }: KeepStep, texts: string[]): Reference[] =>
  referencesIn(texts).flatMap((one) => (one.root === 'item' && items !== undefined ? referencesIn(items).map((list) => withRest(list, one.path)) : [one]))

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
  const flows = new Map<string, Flow>()
  for (const [id, workflow] of Object.entries(pkg.workflows)) flows.set(id, new Flow(pkg, workflow, flows))
  const hits = [...tools.flatMap(({ tool }) => givenBy(pkg, tool, []) ?? []), ...[...flows.values()].flatMap((flow) => flow.givenTo(agent.id))]
  const byObject = Map.groupBy(hits.filter(({ fields }) => fields.length > 0), ({ object }) => object)
  return {
    may: [...byObject].map(([id, all]) => {
      const object = pkg.objects[id]!
      const names = new Set(all.flatMap(({ fields }) => fields))
      // in the order of the object, as whoever wrote it did
      return { id, title: object.title, fields: Object.entries(object.fields).flatMap(([name, { title }]) => (names.has(name) ? [title ?? name] : [])), from: [...new Set(all.map(({ from }) => from))] }
    }).sort((a, b) => a.title.localeCompare(b.title, 'en')),
    unsaid: [...new Set(tools.flatMap(({ kind, tool }) => (kind === 'read' && tool.object === undefined && saysNothing(tool) ? [tool.title] : [])))],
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
