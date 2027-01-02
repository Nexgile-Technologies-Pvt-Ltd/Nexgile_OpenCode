/** The names that fit at a place: the things of the package that a field can name, and the fields that another thing has. */
import { actionOf, appOf, startOf, type AppActionFacts, type AppFacts, type AppStartFacts } from '../apps/index.ts'
import { connectionsReached } from '../changes/connections-reached.ts'
import { CHAT_STEP } from '../chats/index.ts'
import { nameOfQuestion } from '../content-rules/judged/names.ts'
import { questionsAt } from '../content-rules/judged/questions.ts'
import type { PackageModel } from '../files/read.ts'
import { type CalledKind, rangeFrom } from '../others/index.ts'
import { STEP_KINDS, TESTED, workflowsOf, type PartName, type ProblemPath } from '../schema/index.ts'
import { BASIS } from '../schema/variants.ts'
import { at, fieldsAt, Here, listAt, textAt, type Fields } from './here.ts'
import { isNamed } from './half-written.ts'
import { isFields } from './json-schema.ts'

export interface Name {
  name: string
  /** What a person calls it. */
  title?: string
  about?: string
  isRequired?: boolean
  /** For a field of an input or an output: what it holds (`Data`), as far as the file says it. */
  shape?: unknown
}

/** Above this, the titles are not read: they would cost more than they say. */
const MOST_TITLES = 300

const about = ({ title, description }: Fields): Partial<Name> => ({ ...(typeof title === 'string' && { title }), ...(typeof description === 'string' && { about: description }) })

function things(here: Here, part: PartName, before = ''): Name[] {
  const ids = here.ids(part)
  return ids.map((id) => ({ name: before + id, ...(ids.length <= MOST_TITLES && about(here.value(part, id))) }))
}
const connections = (here: Here, kind?: string): Name[] => Object.entries(fieldsAt(here.value('connections'), ['connections'])).flatMap(([name, value]) => {
  if (!isFields(value) || (kind !== undefined && value.kind !== kind)) return []
  return [{ name, title: textAt(value, ['kind']), ...about(value) }]
})
const models = (here: Here): Name[] => Object.entries(fieldsAt(here.value('models'), ['models'])).map(([name, value]) => ({ name, ...(isFields(value) && about(value)) }))
/** The system of the catalogue behind a connection of this package, as far as the page knows it. */
const systemOf = (here: Here, connection: string): AppFacts | undefined => {
  const found = here.connection(connection)
  return found?.kind === 'app' ? appOf(here.systems?.apps ?? {}, textAt(found, ['app'])) : undefined
}
const newestOf = <Facts extends AppActionFacts | AppStartFacts>(all: Readonly<Record<string, readonly Facts[]>>): [string, Facts][] => Object.entries(all).flatMap(([id, [newest]]) => (newest ? [[id, newest]] : []))
/** What a call of a read or an action names in the catalogue. Null when it goes to no system that the page knows. */
function calledIn(here: Here): { app: AppFacts; action: AppActionFacts | undefined; versions: string[] } | null {
  const app = systemOf(here, textAt(here.file, ['connection']))
  if (!app) return null
  const [action, version] = [textAt(here.file, ['call', 'action']), textAt(here.file, ['call', 'version'])]
  return { app, action: actionOf(app, { action, version }), versions: (Object.hasOwn(app.actions, action) ? app.actions[action]! : []).map((one) => one.version) }
}
function callName(here: Here, where: string): Name[] | null {
  const called = where === 'call.action' || where === 'call.version' ? calledIn(here) : null
  if (!called) return null
  if (where === 'call.version') return called.versions.map((name) => ({ name }))
  return newestOf(called.app.actions).filter(([, { changes }]) => changes === (here.part === 'actions')).map(([name, { title }]) => ({ name, title }))
}
/** The same for a start of a workflow, at `triggers.<n>`. */
function startIn(here: Here, trigger: ProblemPath): { app: AppFacts; start: AppStartFacts | undefined; versions: string[] } | null {
  const app = systemOf(here, textAt(here.file, [...trigger, 'connection']))
  if (!app) return null
  const [start, version] = [textAt(here.file, [...trigger, 'start']), textAt(here.file, [...trigger, 'version'])]
  return { app, start: startOf(app, { start, version }), versions: (Object.hasOwn(app.starts, start) ? app.starts[start]! : []).map((one) => one.version) }
}

/** The cells of a variant: of a row of the basis, whose id stands in the path, of a row of its own, and of what holds when no row fits. */
const IN_VARIANT = {
  when: /^table\.variants\.of\.\*\.(?:rows\.\*|cells\.[^.]+(?:\.basis)?)\.when$/,
  then: /^table\.variants\.of\.\*\.(?:rows\.\*|cells\.[^.]+(?:\.basis)?|otherwise(?:\.basis)?)\.then$/,
}
/** What a row of a decision table gives, as far as the file says it: of a rule that gives a list, one item, and nothing where the rows are counted (`givesOf`). */
function givenByRow(rule: Fields): unknown {
  const [fits, output] = [textAt(rule, ['table', 'fits']), at(rule, ['output'])]
  if (fits === 'count') return {}
  const [list, another] = fits.startsWith('list') ? Object.entries(fieldsAt(output, ['properties'])) : []
  if (!list || another) return output
  const items = fieldsAt(list[1], ['items'])
  return textAt(items, ['type']) === 'object' ? items : { properties: { [list[0]]: items }, required: [list[0]] }
}

/** The fields of an input or an output (`ObjectData`). */
function fieldsOf(shape: unknown): Name[] {
  const required = listAt(shape, ['required'])
  return Object.entries(fieldsAt(shape, ['properties'])).map(([name, value]) => ({ name, ...(isFields(value) && about(value)), isRequired: required.includes(name), shape: value }))
}
/** The fields of a business object. */
const fieldsOfObject = (here: Here, id: string, before = ''): Name[] => Object.entries(fieldsAt(here.value('objects', id), ['fields'])).map(([name, value]) => ({ name: before + name, ...(isFields(value) && about(value)), shape: value }))
/** The fields of a thing that lies in several sources, each once: by the names that the thing has for them (`schema/things.ts`). */
function fieldsOfThing(here: Here, thing: Fields): Name[] {
  const fields = new Map<string, Name>()
  for (const part of Object.values(fieldsAt(thing, ['in'])).filter(isFields)) {
    const renamed = new Map(Object.entries(fieldsAt(part, ['fields'])).map(([name, own]) => [own, name]))
    for (const one of fieldsOfObject(here, textAt(part, ['object']))) {
      const name = renamed.get(one.name) ?? one.name
      if (!fields.has(name)) fields.set(name, { ...one, name })
    }
  }
  return [...fields.values()]
}
/** The fields of what a side of a link or a number names: an object, or a thing. */
/** The texts of the tables that belong to a row of this one: a link leads to them, or they are another part of the same thing. Such as `order.currency` for the lines of an order. */
const textsOfLinked = (here: Here): Name[] => {
  const own = textAt(here.file, ['id'])
  const linked = here.ids('links').slice(0, MOST_TITLES).flatMap((id): Array<readonly [kind: string, id: string]> => {
    const sides = (['from', 'to'] as const).map((side) => (['thing', 'object'] as const).flatMap((kind) => { const name = textAt(here.value('links', id), [side, kind]); return name === '' ? [] : [[kind, name] as const] })[0])
    // a row that has several of the others has no one currency
    const isOne = (mine: 'from' | 'to'): boolean => ['none', mine].includes(textAt(here.value('links', id), ['many']) || 'from')
    return sides.flatMap((side, index) => (side && sides[1 - index]?.[0] === 'object' && sides[1 - index]![1] === own && isOne(index === 1 ? 'from' : 'to') ? [side] : []))
  })
  const beside = here.ids('things').slice(0, MOST_TITLES).flatMap((id) => {
    const objects = Object.values(fieldsAt(here.value('things', id), ['in'])).map((one) => textAt(one, ['object']))
    return objects.includes(own) ? objects.filter((object) => object !== own && object !== '').map((object) => ['object', object] as const) : []
  })
  return once([...linked, ...beside].flatMap(([kind, id]) => (kind === 'thing' ? fieldsOfThing(here, here.value('things', id)).map((one) => ({ ...one, name: `${id}.${one.name}` })) : fieldsOfObject(here, id, `${id}.`)))
    .filter(({ shape }) => isFields(shape) && shape.type === 'string' && shape.format === undefined).map(inNames))
}
const fieldsOfNamed = (here: Here, path: ProblemPath): Name[] => {
  const thing = textAt(here.file, [...path, 'thing'])
  return thing === '' ? fieldsOfObject(here, textAt(here.file, [...path, 'object'])) : fieldsOfThing(here, here.value('things', thing))
}
/** What a step, a test or a person gives to it. A field that is the person (`from_person`) nobody gives. */
const inputOf = (here: Here, part: PartName, id: string): Name[] => (id === '' ? [] : fieldsOf(here.value(part, id).input).filter(({ shape }) => part !== 'actions' || !isFields(shape) || shape.from_person === undefined))

const PART_OF: Readonly<Record<string, PartName>> = { agent: 'agents', read: 'reads', rule: 'rules', action: 'actions', workflow: 'workflows', object: 'objects' }
const tools = (here: Here) => (['read', 'action', 'rule', 'object'] as const).flatMap((kind) => things(here, PART_OF[kind]!, `${kind}:`))
/** The tools of this agent. All of the package, as long as nobody has said which agent. */
function toolsOf(here: Here, id: string): Name[] {
  const own = listAt(here.value('agents', id), ['tools'])
  return id === '' ? tools(here) : tools(here).filter(({ name }) => own.includes(name))
}

/** What an agent can use, as the run writes it down. */
const usable = (here: Here) => (['reads', 'actions', 'rules'] as const).flatMap((part) => things(here, part))

/** The reads that an answer of an agent can rest on: its own and those of its helpers. All of the package, as long as it has none. */
function sourcesOf(here: Here, id: string): Name[] {
  const agent = here.value('agents', id)
  const used = new Set([agent, ...listAt(agent, ['team', 'helpers']).map((helper) => here.value('agents', textAt(helper, ['agent'])))].flatMap((one) => listAt(one, ['tools'])))
  const all = things(here, 'reads', 'read:')
  const own = all.filter(({ name }) => used.has(name))
  return own.length > 0 ? own : all
}

const steps = (value: unknown): Fields[] => [
  ...listAt(value, []).filter(isFields).flatMap((step) => [step, ...listAt(step, ['branches']).flatMap((branch) => steps(at(branch, ['steps']))), ...steps(at(step, ['otherwise', 'steps'])), ...steps(step.steps), ...steps(at(step, ['on_failure', 'steps']))]),
]
const stepsOf = (workflow: Fields): Fields[] => [...steps(workflow.steps), ...steps(at(workflow, ['on_failure', 'steps']))]
/** The steps at which a person can answer in a run of this workflow, its own first: those of the workflows that it starts are asked there too. */
function askingSteps(here: Here, workflow: string): Fields[] {
  const asks = ({ kind, rule }: Fields) => ['ask', 'action', 'agent', 'improve', 'plan', 'computer', 'workbench'].includes(String(kind)) || (kind === 'rule' && textAt(here.value('rules', String(rule)), ['decided_by']) !== '')
  const ids = new Set<string>()
  return [...workflowsOf(here.known.workflows!, workflow).values()].flatMap((one) => stepsOf(one as unknown as Fields)).filter((step) => {
    if (!asks(step) || typeof step.id !== 'string' || !isNamed(step.id) || ids.has(step.id)) return false
    ids.add(step.id)
    return true
  })
}
/** The connections to which a workflow of this package comes, with everything that it uses. Null: there is no such workflow. */
const reachedBy = (here: Here, workflow: string): ReadonlySet<string> | null =>
  here.ids('workflows').includes(workflow) ? connectionsReached({ ...here.known, connections: here.value('connections') } as unknown as PackageModel, { part: 'workflows', id: workflow }) : null

/** The steps that wait for an event, each once, also in the workflows that this one starts. */
const waitingSteps = (here: Here, workflow: string): Fields[] => [...new Map([...workflowsOf(here.known.workflows!, workflow).values()].flatMap((one) => stepsOf(one as unknown as Fields)).filter(({ kind, event }) => kind === 'wait' && typeof event === 'string').map((step) => [step.id, step])).values()]
const named = (step: Fields): Name[] => (typeof step.id === 'string' ? [{ name: step.id, ...about(step) }] : [])

/** What a test tests. */
function tested({ file }: Here): { part: PartName; id: string } | null {
  for (const kind of ['workflow', 'agent', 'rule', 'action']) {
    const id = textAt(file, [kind])
    if (id !== '') return { part: PART_OF[kind]!, id }
  }
  return null
}

/** What a workflow keeps for its next run. */
const keptIn = (workflow: unknown): Name[] => Object.entries(fieldsAt(workflow, ['kept'])).map(([name, value]) => ({ name, ...(isFields(value) && { ...about(value), shape: value.schema ?? value.entries }) }))

/** `steps.*.with` for a path: every list has the same places. */
const patternOf = (path: ProblemPath) => path.map((name) => (typeof name === 'number' ? '*' : name)).join('.')

/** The tables that agents may be asked about. */
const askedAbout = (here: Here): Name[] => things(here, 'objects').filter(({ name }) => isFields(here.value('objects', name).questions))

/** The other packages that offer something to this one, and what each of them offers in its newest release. */
const offering = (here: Here, kind: CalledKind): Name[] => (here.systems?.packages ?? []).flatMap(({ name, title, releases }) => (releases.some(({ offers }) => offers.some((one) => one.kind === kind)) ? [{ name, title }] : []))
const releasesOf = (here: Here, name: string) => here.systems?.packages?.find((one) => one.name === name)?.releases ?? []
/** The flows or agents that a package offers, the newest release first. */
function offered(here: Here, name: string, kind: CalledKind): Name[] {
  const found = new Map<string, Name>()
  for (const { offers } of releasesOf(here, name)) for (const offer of offers) if (offer.kind === kind && !found.has(offer.id)) found.set(offer.id, { name: offer.id, ...about(offer as unknown as Fields) })
  return [...found.values()]
}
/** `^3.2` for 3.2.0, and the release alone, for each release that has what is called. */
const rangesOf = (here: Here, name: string, kind: CalledKind, id: string): Name[] => {
  const versions = releasesOf(here, name).filter(({ offers }) => id === '' || offers.some((one) => one.kind === kind && one.id === id)).map(({ version }) => version)
  return [...new Set([...versions.slice(0, 1).map(rangeFrom), ...versions])].map((one) => ({ name: one }))
}
/** What the steps and helpers of this package call in other packages. */
const callsOf = (here: Here): Array<{ package: string; kind: CalledKind; id: string; expects: unknown }> => [
  ...here.ids('workflows').flatMap((id) => stepsOf(here.value('workflows', id))).flatMap((step) => (step.kind === 'workflow' && textAt(step, ['package']) !== '' ? [{ package: textAt(step, ['package']), kind: 'workflow' as const, id: textAt(step, ['workflow']), expects: step.expects }] : [])),
  ...here.ids('agents').flatMap((id) => listAt(here.value('agents', id), ['team', 'helpers'])).flatMap((helper) => (textAt(helper, ['package']) !== '' ? [{ package: textAt(helper, ['package']), kind: 'agent' as const, id: textAt(helper, ['agent']), expects: at(helper, ['expects']) }] : [])),
]
const once = (names: Name[]): Name[] => [...new Map(names.map((one) => [one.name, one])).values()]

const isKind = (kind: string) => (STEP_KINDS as readonly string[]).includes(kind)

/** The fields of an input that can choose a variant, also one inside another: `customer.plan`. */
const choosing = (input: unknown, before = '', deep = 1): Name[] => fieldsOf(input).flatMap(({ name, title, shape }): Name[] => {
  const type = textAt(shape, ['type'])
  if (type === 'object') return deep < 4 ? choosing(shape, `${before}${name}.`, deep + 1) : []
  return ['string', 'integer', 'boolean'].includes(type) && textAt(shape, ['format']) === '' ? [{ name: `${before}${name}`, ...(title !== undefined && { title }) }] : []
})
const fieldAt = (input: unknown, path: string): unknown => path.split('.').reduce((shape, name) => at(shape, ['properties', name]), input)
/** What such a field can be, when its shape says so. */
const valuesOf = (shape: unknown): Name[] | null => (listAt(shape, ['enum']).length === 0 ? null : listAt(shape, ['enum']).map((value) => ({ name: String(value) })))
const rowsOfBasis = (rule: unknown): Name[] => listAt(rule, ['table', 'rows']).flatMap((row) => (textAt(row, ['id']) === '' ? [] : [{ name: textAt(row, ['id']), ...(textAt(row, ['note']) !== '' && { title: textAt(row, ['note']) }) }]))
/** The variants of the table that a test is about, and its basis. */
const variantsOfTest = (here: Here): Name[] => {
  const all = listAt(here.value('rules', textAt(here.file, ['rule'])), ['table', 'variants', 'of'])
  return all.length === 0 ? [] : [{ name: BASIS, title: 'The table without its variants' }, ...all.flatMap((one) => (isFields(one) ? named(one) : []))]
}

/** The kind of connection that a field takes when it takes no other: a base for a step that keeps a document, the web for a browser. */
export function connectionKindAt({ part, file }: Pick<Here, 'part' | 'file'>, path: ProblemPath): string | undefined {
  if (path.at(-1) !== 'connection') return undefined
  const where = patternOf(path)
  switch (part) {
    case 'agents': return where === 'workbench.network.connection' ? 'web' : where === 'workbench.repositories.*.connection' ? 'git' : undefined
    case 'objects': return where === 'questions.connection' ? 'sql' : undefined
    case 'workflows':
      if (where === 'triggers.*.connection') return 'app'
      if (/(?:^|\.)steps\.\*\.(?:browser|workbench\.network)\.connection$/.test(where)) return 'web'
      if (/(?:^|\.)steps\.\*\.workbench\.repositories\.\*\.connection$/.test(where)) return 'git'
      if (!/(?:^|\.)steps\.\*\.connection$/.test(where)) return undefined
      return textAt(file, [...path.slice(0, -1), 'kind']) === 'keep-in-knowledge' ? 'knowledge' : 'worker'
    default: return undefined
  }
}

/** The names for a value. Null when this place takes no name of the package. */
export function namesAt(here: Here, path: ProblemPath): Name[] | null {
  const { file } = here
  const beside = (...names: string[]) => textAt(file, [...path.slice(0, -1), ...names])
  const where = patternOf(path)
  const last = path.at(-1)
  // The names of the fields that have to be there, beside the fields themselves
  if (path.at(-2) === 'required' && typeof last === 'number') return fieldsOf(at(file, path.slice(0, -2))).filter(({ name }) => !listAt(file, path.slice(0, -1)).includes(name))
  // An amount whose currency, or a number whose unit, stands in another field of the same group
  if (last === 'currency_field' || last === 'unit_field') {
    const beside = fieldsOf({ properties: at(file, path.slice(0, -2)) }).filter(({ name, shape }) => name !== path.at(-2) && isFields(shape) && shape.type === 'string').map(({ isRequired: _, ...name }) => name)
    return here.part === 'objects' ? [...beside, ...textsOfLinked(here)] : beside
  }
  const kindOfConnection = connectionKindAt(here, path)
  if (kindOfConnection !== undefined) return connections(here, kindOfConnection)
  switch (here.part) {
    // the ready questions of a law that are not in its list yet (GRD-4)
    case 'manifest': return questionsAt(path)?.filter(({ id }) => !listAt(file, path.slice(0, -1)).includes(id)).map(({ id, rule }) => ({ name: id, title: nameOfQuestion(id, 'en'), about: rule })) ?? null
    case 'agents':
      if (where === 'model' || where === 'chat.history.model' || where === 'memory.propose.model' || where === 'sources.model') return models(here)
      if (/^(?:tools|knows|team\.tools)\.\*$/.test(where)) return tools(here)
      // the tools that the agent has and that are not named for visitors yet. An action is none of them
      if (where === 'chat.public.tools.*.use') return tools(here).filter(({ name }) => /^(?:read|rule):/.test(name) && listAt(file, ['tools']).includes(name) && !listAt(file, path.slice(0, -2)).some((one, index) => index !== path.at(-2) && textAt(one, ['use']) === name))
      if (where === 'chat.public.tools.*.proof.email' || where === 'chat.public.tools.*.proof.number') return fieldsOf(at(here.value('reads', textAt(file, [...path.slice(0, -2), 'use']).slice('read:'.length)), ['output'])).map(({ isRequired: _, ...name }) => name)
      if (where === 'chat.public.hand_over.workflow') return things(here, 'workflows')
      if (/^chat\.public\.hand_over\.(?:contact|message|talk)$/.test(where)) return fieldsOf(at(here.value('workflows', beside('workflow')), ['input'])).map(({ isRequired: _, ...name }) => name)
      // a text stands in one of the two lists
      if (where === 'skills.*' || where === 'always_read.*') return things(here, 'skills').filter(({ name }) => !listAt(file, [where === 'skills.*' ? 'always_read' : 'skills']).includes(name))
      if (where === 'prompts.*.read') return things(here, 'reads').filter(({ name }) => textAt(here.value('reads', name), ['call', 'prompt']) !== '')
      if (where === 'write_files.templates.*.template') return things(here, 'templates')
      if (where === 'memory.about') return fieldsOf(at(file, ['input']))
      if (where === 'team.helpers.*.package') return offering(here, 'agent')
      if (where === 'team.helpers.*.release') return rangesOf(here, beside('package'), 'agent', beside('agent'))
      if (where === 'team.helpers.*.agent') return beside('package') === '' ? things(here, 'agents').filter(({ name }) => name !== here.id) : offered(here, beside('package'), 'agent')
      return where === 'team.helpers.*.hands_over.*' ? things(here, 'objects') : null
    case 'workflows': {
      if (where === 'triggers.*.start' || where === 'triggers.*.version') {
        const begun = startIn(here, path.slice(0, -1))
        if (!begun) return null
        return last === 'version' ? begun.versions.map((name) => ({ name })) : newestOf(begun.app.starts).map(([name, { title }]) => ({ name, title }))
      }
      if (/(?:^|\.)steps\.\*\.score\.judges\.\*$/.test(where)) return things(here, 'judges')
      if (/(?:^|\.)steps\.\*\.score\.rule$/.test(where)) return things(here, 'rules')
      if (/(?:^|\.)steps\.\*\.score\.field$/.test(where)) return fieldsOf(here.value('rules', beside('rule')).output)
      if (/(?:^|\.)steps\.\*\.(?:sources|worker)\.model$/.test(where)) return models(here)
      // a list or a picture that a block of a document names
      if (/(?:^|\.)steps\.\*\.blocks\.\*\.(?:table|picture)$/.test(where)) return Object.keys(fieldsAt(file, [...path.slice(0, -3), 'with'])).map((name) => ({ name }))
      if (!/(?:^|\.)steps\.\*\.[a-z_]+(?:\.\*)?$/.test(where)) return null
      // the workers of a plan use what its agent may use, and nothing else
      if (path.at(-2) === 'tools') return toolsOf(here, textAt(at(file, path.slice(0, -2)), ['agent']))
      if (path.at(-2) === 'after') {
        const own = at(file, path.slice(0, -2))
        return listAt(file, path.slice(0, -3)).filter((step) => step !== own && isFields(step)).flatMap((step) => named(step as Fields))
      }
      if (last === 'package') return offering(here, 'workflow')
      if (last === 'release') return rangesOf(here, beside('package'), 'workflow', beside('workflow'))
      if (last === 'workflow' && beside('package') !== '') return offered(here, beside('package'), 'workflow')
      if (last === 'script') return things(here, beside('language') === 'javascript' ? 'javascript' : 'python')
      if (last === 'template') return things(here, 'templates')
      if (last === 'name' && beside('kind') === 'remember') return keptIn(file)
      if (last === 'model') return models(here)
      if (last === 'agent' && ['improve', 'plan', 'computer', 'workbench'].includes(beside('kind'))) return things(here, 'agents')
      // While the kind of the step is not whole, the name of the field says enough
      const kind = beside('kind')
      return typeof last === 'string' && last !== 'object' && PART_OF[last] && (last === kind || !isKind(kind)) ? things(here, PART_OF[last]) : null
    }
    case 'objects':
      if (where === 'rates.currency' || where === 'rates.since' || where === 'rates.rate') return Object.keys(fieldsAt(file, ['fields'])).map((name) => ({ name }))
      return where === 'key.*' ? Object.entries(fieldsAt(file, ['fields'])).map(([name, value]) => ({ name, ...(isFields(value) && about(value)) })).filter(({ name }) => !listAt(file, ['key']).includes(name)) : null
    case 'numbers':
      if (where === 'object') return askedAbout(here)
      if (where === 'thing') return things(here, 'things')
      if (where === 'rates.object') return askedAbout(here).filter(({ name }) => isFields(here.value('objects', name).rates))
      return where === 'day' || where === 'rates.day' ? fieldsOfNamed(here, []).filter(({ shape }) => /^date(?:-time)?$/.test(textAt(shape, ['format']))) : null
    case 'facts': {
      if (path.length === 3 && path[0] === 'things' && last === 'kind') return things(here, 'objects')
      if (where === 'facts.*.link') return things(here, 'links')
      return where === 'facts.*.from' || where === 'facts.*.to' ? Object.entries(fieldsAt(file, ['things'])).map(([name, value]) => ({ name, ...(isFields(value) && textAt(value, ['name']) !== '' && { title: textAt(value, ['name']) }) })) : null
    }
    case 'connections':
      if (path.length === 4 && path[2] === 'test_documents') return things(here, 'documents')
      return path.length === 3 && last === 'app' && here.systems?.all ? here.systems.all.map((one) => ({ ...one })) : null
    case 'models': return path.length === 3 && last === 'reserve' ? models(here).filter(({ name }) => name !== path[1]) : null
    case 'reads':
      if (where === 'call.question.*') {
        const [asked, taken] = [[textAt(file, ['connection']), ...listAt(file, ['call', 'across'])], listAt(file, path.slice(0, -1))]
        return askedAbout(here).filter(({ name }) => !taken.includes(name) && (asked[0] === '' || asked.includes(textAt(here.value('objects', name), ['questions', 'connection']))))
      }
      if (where === 'call.things.*') return things(here, 'things').filter(({ name }) => !listAt(file, path.slice(0, -1)).includes(name))
      if (where === 'call.across.*') {
        const taken = [textAt(file, ['connection']), ...listAt(file, path.slice(0, -1))]
        return [...connections(here, 'sql'), ...connections(here, 'tables')].filter(({ name }) => !taken.includes(name))
      }
      return where === 'object' ? things(here, 'objects') : where === 'connection' ? connections(here) : callName(here, where)
    case 'actions':
      if (where === 'object') return things(here, 'objects')
      if (where === 'connection') return connections(here)
      if (where === 'undo') return things(here, 'actions').filter(({ name }) => name !== here.id)
      if (where === 'check.read') return things(here, 'reads')
      if (where === 'depends_on.*') {
        const own = textAt(file, ['object'])
        return [...fieldsOfObject(here, own), ...here.ids('objects').filter((id) => id !== own).slice(0, MOST_TITLES).flatMap((id) => fieldsOfObject(here, id, `${id}.`))]
      }
      return callName(here, where)
    case 'links':
      if (where === 'from.object' || where === 'to.object') return things(here, 'objects')
      if (where === 'from.thing' || where === 'to.thing') return things(here, 'things')
      if (where === 'from.fields.*' || where === 'to.fields.*') return fieldsOfNamed(here, [path[0]!])
      return where === 'when.field' ? fieldsOfNamed(here, ['from']) : null
    case 'things': {
      if (where === 'leading' || (path.length === 2 && path[0] === 'leads')) return Object.keys(fieldsAt(file, ['in'])).map((name) => ({ name }))
      if (path[0] !== 'in') return null
      const own = (): Name[] => fieldsOfObject(here, textAt(file, [...path.slice(0, 2), 'object']))
      if (path.length === 3) return last === 'source' ? connections(here) : last === 'object' ? things(here, 'objects') : last === 'match' ? things(here, 'matches') : last === 'key' || last === 'first_by' ? own() : last === 'moved_to' ? own().filter(({ name }) => name !== textAt(file, [...path.slice(0, 2), 'key'])) : null
      if (path.length !== 4) return null
      return path[2] === 'fields' ? own() : path[2] === 'key' ? own().filter(({ name }) => !listAt(file, path.slice(0, -1)).includes(name)) : null
    }
    case 'matches': {
      if (where === 'from.object' || where === 'to.object') return things(here, 'objects').filter(({ name }) => name !== textAt(file, [path[0] === 'from' ? 'to' : 'from', 'object']))
      const side = path[0] === 'compare' ? path[2] : path[0]
      if (side !== 'from' && side !== 'to') return null
      const own = (): Name[] => fieldsOfObject(here, textAt(file, [side, 'object']))
      return where === `${side}.changed` ? own() : path[0] === 'compare' && path.length === 4 ? own().filter(({ name }) => !listAt(file, path.slice(0, -1)).includes(name)) : null
    }
    case 'words': return where === 'stands_for.thing' ? things(here, 'things') : where === 'stands_for.number' ? things(here, 'numbers') : null
    case 'rules':
      if (where === 'table.variants.by') return choosing(at(file, ['input']))
      // the rows of the basis, without those that the variant names already
      if (where === 'table.variants.of.*.without.*') return rowsOfBasis(file).filter(({ name }) => !listAt(file, path.slice(0, -1)).includes(name))
      if (where === 'table.variants.of.*.rows.*.before') return rowsOfBasis(file)
      return where.startsWith('table.variants.of.*.values.') ? valuesOf(fieldAt(at(file, ['input']), textAt(file, ['table', 'variants', 'by']))) : null
    case 'tests': {
      if (where === 'variants.in' || where === 'variants.in.*') return [...(where === 'variants.in' ? [{ name: 'all' }] : []), ...variantsOfTest(here).filter(({ name }) => !listAt(file, ['variants', 'in']).includes(name))]
      if (path.length === 1 && ['workflow', 'agent', 'rule', 'action'].includes(String(last))) return things(here, PART_OF[last!]!)
      if (where === 'memory.*.agent') return things(here, 'agents').filter(({ name }) => isFields(at(here.value('agents', name), ['memory'])))
      if (/^(?:expect\.)?kept\.\*\.workflow$/.test(where)) return things(here, 'workflows').filter(({ name }) => keptIn(here.value('workflows', name)).length > 0)
      if (/^(?:expect\.)?kept\.\*\.name$/.test(where)) return keptIn(here.value('workflows', beside('workflow') || textAt(file, ['workflow'])))
      if (where === 'expect.systems.*.read') return things(here, 'reads')
      if (where === 'expect.actions.*.action') return things(here, 'actions')
      if (where === 'faults.*.connection' || where === 'expect.other_changes.*.connection') return connections(here)
      if (where === 'faults.*.tool') return [...things(here, 'reads'), ...things(here, 'actions')]
      if (where === 'recorded.*.read') return things(here, 'reads')
      if (where === 'talk.*.answer.sources.*') return sourcesOf(here, textAt(file, ['agent']))
      if (where === 'recorded.*.action') return things(here, 'actions')
      if (where === 'others.*.package') return once(callsOf(here).map((call) => ({ name: call.package })))
      if (where === 'others.*.workflow' || where === 'others.*.agent') return once(callsOf(here).flatMap((call) => (call.kind === last && [call.package, ''].includes(beside('package')) ? [{ name: call.id }] : [])))
      if (/^expect\.alike\.cases\.\*(?:\.test)?$/.test(where)) return things(here, 'tests').filter(({ name }) => name !== textAt(file, ['id']) && TESTED.every((kind) => textAt(here.value('tests', name), [kind]) === textAt(file, [kind])))
      if (where === 'expect.judges.*.judge') return things(here, 'judges')
      if (/^expect\.judges\.\*\.check\.(?:tool|tools\.\*)$/.test(where)) return usable(here)
      const workflow = textAt(file, ['workflow'])
      // an agent, an action or a rule alone is a run with one step, which has the name of its kind
      if (where === 'answers.*.step' && at(file, ['talk', 0]) !== undefined) return [{ name: CHAT_STEP }]
      if (where === 'answers.*.step' && workflow === '') return ['agent', 'action', 'rule'].filter((kind) => textAt(file, [kind]) !== '').map((name) => ({ name }))
      if (workflow === '') return null
      if (where === 'answers.*.step') return askingSteps(here, workflow).flatMap(named)
      if (where === 'events.*.step') return waitingSteps(here, workflow).flatMap(named)
      return where === 'expect.result' ? [...new Set(stepsOf(here.value('workflows', workflow)).flatMap(({ kind, result }) => (kind === 'end' && typeof result === 'string' ? [result] : [])))].map((name) => ({ name })) : null
    }
    case 'judges':
      if (where === 'model') return models(here)
      if (where === 'code.script') return things(here, textAt(file, ['code', 'language']) === 'javascript' ? 'javascript' : 'python')
      return where === 'check.tool' || where === 'check.tools.*' ? usable(here) : null
    case 'wishes':
      if (where === 'with.agent') return things(here, 'agents').filter(({ name }) => isFields(at(here.value('agents', name), ['chat'])))
      if (where === 'with.workflow') return things(here, 'workflows')
      if (where === 'with.letter') return Object.entries(fieldsAt(here.value('workflows', textAt(file, ['with', 'workflow'])), ['input', 'properties'])).flatMap(([name, value]) => (isFields(value) && value.type === 'string' ? [{ name }] : []))
      return where === 'must_not.do.*' ? things(here, 'actions') : null
    case 'notes':
      if (where === 'at.workflow') return things(here, 'workflows')
      return where === 'at.step' ? stepsOf(here.value('workflows', textAt(file, ['at', 'workflow']))).flatMap(named) : null
    default: return null
  }
}

export interface RowNames {
  columns: Name[]
  isFormula: boolean
  hasPerson: boolean
  /** The other numbers of the map, by their names in a formula over a thing. */
  numbers: Name[]
  /** The other tables and things, by the names that stand in front of their columns. */
  tables: Name[]
  columnsOf: (table: string) => Name[]
}
const inNames = (one: Name): Name => ({ ...one, name: one.name.replaceAll('-', '_') })

/** What a condition over rows or a formula can name here: the columns of its table, by their bare names. Null for every other place. */
export function columnsAt(here: Here, path: ProblemPath): RowNames | null {
  const where = patternOf(path)
  const none = { numbers: [], tables: [], columnsOf: () => [] }
  const isOfRoles = here.part === 'objects' && where === 'questions.rows.*.where'
  if (isOfRoles || (here.part === 'objects' && where === 'rates.where')) return { ...none, columns: Object.entries(fieldsAt(here.file, ['fields'])).map(([name, value]) => ({ name, ...(isFields(value) && about(value)), shape: value })), isFormula: false, hasPerson: isOfRoles }
  if (here.part !== 'numbers' || !['formula', 'where', 'known.where'].includes(where)) return null
  const own = { ...none, columns: fieldsOfNamed(here, []), isFormula: where === 'formula', hasPerson: false }
  const thing = textAt(here.file, ['thing'])
  if (thing === '') return own
  const id = textAt(here.file, ['id'])
  return {
    ...own,
    numbers: own.isFormula ? things(here, 'numbers').filter(({ name }) => name !== id).map(inNames) : [],
    // a thing comes before an object of the same name, as in the check
    tables: [...things(here, 'things').filter(({ name }) => name !== thing), ...askedAbout(here)].filter(({ name }, index, all) => all.findIndex((one) => one.name === name) === index).map(inNames),
    columnsOf: (table) => {
      const named = (part: 'things' | 'objects'): string | undefined => here.ids(part).find((one) => one.replaceAll('-', '_') === table)
      const fields = [...(named('things') === undefined ? [] : fieldsOfThing(here, here.value('things', named('things')!))), ...(named('objects') === undefined ? [] : fieldsOfObject(here, named('objects')!))]
      return fields.filter(({ name }, index) => fields.findIndex((one) => one.name === name) === index)
    },
  }
}

/** What a call to a ready connection can say itself. A field of the input that has the same name goes in by itself, so it is not asked for here. */
function valuesOfCall(here: Here): Name[] | null {
  const action = calledIn(here)?.action
  if (!action) return null
  const [byInput, said] = [fieldsAt(here.file, ['input', 'properties']), fieldsAt(here.file, ['call', 'values'])]
  return fieldsOf(action.input).flatMap((field) => {
    const isGiven = Object.hasOwn(byInput, field.name)
    return isGiven && !Object.hasOwn(said, field.name) ? [] : [{ ...field, isRequired: field.isRequired === true && !isGiven }]
  })
}

/** A sentence for each language. Other languages can be written too, by their two or three letters. */
const SAID_TO_PEOPLE: ReadonlySet<string> = new Set(['content_rules.only_topics.says', 'content_rules.sense.says'])

/** The names of the fields of a group that belongs to something else: the input of what a step uses. Null when the names are free. */
export function fieldNamesAt(here: Here, path: ProblemPath): Name[] | null {
  const { file } = here
  const where = patternOf(path)
  const last = path.at(-1)
  switch (here.part) {
    case 'manifest': return SAID_TO_PEOPLE.has(where) ? [{ name: 'en', title: 'English' }, { name: 'de', title: 'German' }, { name: 'any', title: 'Every other language' }] : null
    case 'agents':
      // what a program fills of a file, out of the fields of its shape
      if (where === 'write_files.data.*.with') return fieldsOf(at(file, [...path.slice(0, -1), 'shape']))
      return where === 'prompts.*.with' ? inputOf(here, 'reads', textAt(file, [...path.slice(0, -1), 'read'])) : null
    case 'workflows': {
      if (where === 'triggers.*.input') return fieldsOf(at(file, ['input']))
      if (where === 'triggers.*.with') {
        const start = startIn(here, path.slice(0, -1))?.start
        return start ? fieldsOf(start.input) : null
      }
      // what a file of JSON has to hold, at every depth of its shape
      const valueAt = path.lastIndexOf('value')
      if (valueAt >= 2 && typeof path[valueAt - 1] === 'number' && fieldsAt(file, path.slice(0, valueAt)).kind === 'write-file') {
        const inside = path.slice(valueAt + 1).reduce<unknown>((shape, name) => at(shape, typeof name === 'number' ? ['items'] : ['properties', name]), at(file, [...path.slice(0, valueAt), 'shape']))
        return fieldsOf(inside)
      }
      if (last === 'connections') {
        const { package: other, workflow } = fieldsAt(file, path.slice(0, -1))
        const reached = other === undefined && typeof workflow === 'string' ? reachedBy(here, workflow) : null
        return reached && connections(here).filter(({ name }) => reached.has(name))
      }
      if (last !== 'with') return null
      const step = fieldsAt(file, path.slice(0, -1))
      if (path.at(-2) === 'score') return inputOf(here, 'rules', textAt(step, ['rule']))
      if (step.kind === 'improve' || step.kind === 'plan' || step.kind === 'computer' || step.kind === 'workbench') return inputOf(here, 'agents', textAt(step, ['agent']))
      if (step.kind === 'workflow' && textAt(step, ['package']) !== '') return fieldsOf(at(step, ['expects', 'input']))
      const part = PART_OF[String(step.kind)]
      return part ? inputOf(here, part, textAt(step, [String(step.kind)])) : null
    }
    case 'reads': return where === 'call.values' ? valuesOfCall(here) : null
    case 'actions':
      // what has to stand there as it was sent, and what may differ: both by the names of the action's own fields, and none of them has to be there
      if (where === 'check.same' || where === 'check.may_differ') return fieldsOf(at(file, ['input'])).map((field) => ({ ...field, isRequired: false }))
      return where === 'check.with' ? inputOf(here, 'reads', textAt(file, ['check', 'read'])) : where === 'call.values' ? valuesOfCall(here) : null
    case 'rules':
      if (where === 'table.variants.of.*.cells') return rowsOfBasis(file)
      if (where === 'table.rows.*.when' || IN_VARIANT.when.test(where)) return fieldsOf(at(file, ['input']))
      if (where === 'table.rows.*.then' || where === 'table.otherwise' || where === 'table.order' || IN_VARIANT.then.test(where)) return fieldsOf(givenByRow(fieldsAt(file, [])))
      return where === 'expressions' ? fieldsOf(at(file, ['output'])) : null
    case 'tests': {
      if (where === 'variants.but') return variantsOfTest(here)
      if (where === 'start') return connections(here)
      if (where === 'expect.systems.*.with') return inputOf(here, 'reads', textAt(file, [...path.slice(0, -1), 'read']))
      if (where === 'recorded.*.with' || where === 'recorded.*.gave') {
        const [read, action] = ['read', 'action'].map((kind) => textAt(file, [...path.slice(0, -1), kind])) as [string, string]
        const asked = read === '' ? here.value('actions', action) : here.value('reads', read)
        return fieldsOf(where === 'recorded.*.with' ? asked.input : asked.output)
      }
      if (where === 'others.*.with' || where === 'others.*.gave') {
        const [other, workflow, agent] = ['package', 'workflow', 'agent'].map((field) => textAt(file, [...path.slice(0, -1), field])) as [string, string, string]
        const call = callsOf(here).find((one) => one.package === other && one.id === (one.kind === 'agent' ? agent : workflow))
        return fieldsOf(at(call?.expects, [where === 'others.*.with' ? 'input' : 'output']))
      }
      if (where === 'events.*.brings') return fieldsOf(waitingSteps(here, textAt(file, ['workflow'])).find(({ id }) => id === textAt(file, [...path.slice(0, -1), 'step']))?.output)
      if (where === 'answers.*.value') {
        const rule = textAt(file, ['rule'])
        if (rule !== '') return fieldsOf(here.value('rules', rule).output)
        const step = askingSteps(here, textAt(file, ['workflow'])).find(({ id }) => id === textAt(file, [...path.slice(0, -1), 'step']))
        if (step?.kind === 'rule') return fieldsOf(here.value('rules', String(step.rule)).output)
        return listAt(step, ['form']).filter(isFields).flatMap(({ id, label, help, required, kind, types }) => (typeof id === 'string' ? [{ name: id, ...about({ title: label, description: help }), isRequired: required === true, ...(kind === 'file' && { shape: { type: 'string', format: 'file', ...(Array.isArray(types) && { types }) } }) }] : []))
      }
      const what = tested(here)
      return where === 'input' && what ? inputOf(here, what.part, what.id) : null
    }
    default: return null
  }
}

const IN_CEDAR = /\b(Agent|Workflow|Action)::"([^"\n]*)$/
/** What a policy can name, when the cursor stands between the quotes of `Agent::"…"`. */
export function namesInPolicy(here: Here, before: string): { word: string; names: Name[] } | null {
  const [, type, word] = IN_CEDAR.exec(before) ?? []
  if (type === undefined || word === undefined) return null
  return { word, names: type === 'Action' ? [...things(here, 'reads'), ...things(here, 'actions')] : things(here, type === 'Agent' ? 'agents' : 'workflows') }
}
