/**
 * Which of the fields that a company has in its system go in and come back (CNX-8): chosen from what a connected Runtime says, or written by hand,
 * for something new and for a read or an action that is there already. Pure.
 */
import { actionOf, appOf, dataOfOwn, neededInput, neededOwn, whyNotOwn, type AppActionFacts, type AppFacts, type KnownSystems, type NewFromApp, type OwnField, type OwnFieldsFacts, type OwnWay } from '@nexgile/agent-spec/apps'
import type { Command } from '@nexgile/agent-spec/edit'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, type DataSchema, type Json, type ObjectData, type StepPath } from '@nexgile/agent-spec/schema'

export interface OwnChoice {
  /** The kind of record that they belong to, as the system calls it. Empty: nobody has said it yet. */
  kind: string
  /** All that are known: what a Runtime said, what the person wrote, and what stands in the package. */
  fields: readonly OwnField[]
  takes: ReadonlySet<string>
  gives: ReadonlySet<string>
}
const NONE: ReadonlySet<string> = new Set()

/** Nothing is chosen. What was chosen for one kind of record belongs to no other one. */
export const nothingOf = (kind: string): OwnChoice => ({ kind, fields: [], takes: NONE, gives: NONE })
export const firstChoice = ({ of }: OwnFieldsFacts): OwnChoice => nothingOf('kind' in of ? of.kind : '')

const isChosen = ({ takes, gives }: OwnChoice, name: string): boolean => takes.has(name) || gives.has(name)
/** The ways that this action has for fields of the company. */
export const waysOf = ({ input, output }: OwnFieldsFacts): OwnWay[] => [...(input === undefined ? [] : (['input'] as const)), ...(output === undefined ? [] : (['output'] as const))]

/**
 * With what a Runtime has said now. Chosen fields stay, also those that the system does not name, and one that can be chosen no more goes. What a new
 * record needs is chosen, unless the person has taken it out before.
 */
export function withRead(choice: OwnChoice, read: readonly OwnField[], own: OwnFieldsFacts): OwnChoice {
  const [names, before] = [new Set(read.map(({ name }) => name)), new Set(choice.fields.map(({ name }) => name))]
  const fields = [...choice.fields.filter(({ name }) => !names.has(name) && isChosen(choice, name)), ...read]
  const can = (way: OwnWay, chosen: Iterable<string>) => { const wanted = new Set(chosen); return new Set(fields.filter((one) => wanted.has(one.name) && whyNotOwn(one, way, own) === null).map(({ name }) => name)) }
  const needed = own.input === undefined ? [] : neededOwn(read, own).filter((name) => !before.has(name))
  return { ...choice, fields, takes: can('input', [...choice.takes, ...needed]), gives: can('output', choice.gives) }
}

/** Without what nobody has chosen: another account of the same system can have other fields. */
export const onlyChosen = (choice: OwnChoice): OwnChoice => ({ ...choice, fields: choice.fields.filter(({ name }) => isChosen(choice, name)) })

/** With one that the person has written. It stands first, where they see it. */
export const withWritten = (choice: OwnChoice, field: OwnField, ways: readonly OwnWay[]): OwnChoice => ({
  ...choice, fields: [field, ...choice.fields],
  takes: ways.includes('input') ? new Set([...choice.takes, field.name]) : choice.takes, gives: ways.includes('output') ? new Set([...choice.gives, field.name]) : choice.gives,
})

export const chooseOwn = (choice: OwnChoice, way: OwnWay, name: string, isWanted: boolean): OwnChoice => {
  const side = way === 'input' ? 'takes' : 'gives'
  return { ...choice, [side]: new Set(isWanted ? [...choice[side], name] : [...choice[side]].filter((one) => one !== name)) }
}

const chosenOf = ({ fields }: OwnChoice, chosen: ReadonlySet<string>): OwnField[] => fields.filter(({ name }) => chosen.has(name))
/** As the new entry takes it. `takes`: the fields of the action itself that go in. */
export const ownOf = (choice: OwnChoice, own: OwnFieldsFacts, takes: ReadonlySet<string>): NonNullable<NewFromApp['own']> => ({
  ...(choice.kind !== '' && { kind: choice.kind }), takes: chosenOf(choice, choice.takes), gives: chosenOf(choice, choice.gives), needs: neededInput(choice.fields, own).filter((name) => takes.has(name)),
})

/** What a new record needs over there and does not get: the titles, in the order of the system. */
export function missingOwn({ fields, takes }: OwnChoice, own: OwnFieldsFacts, action: Pick<AppActionFacts, 'input'>, ownTakes: ReadonlySet<string>): string[] {
  const left = new Set(neededOwn(fields, own).filter((name) => !takes.has(name)))
  return [...neededInput(fields, own).filter((name) => !ownTakes.has(name)).map((name) => action.input.properties[name]?.title ?? name), ...fields.filter(({ name }) => left.has(name)).map(({ title }) => title)]
}

/** The action does nothing without a field of the company, and there is none. */
export const lacksOwn = ({ takes }: OwnChoice, own: OwnFieldsFacts, { input }: Pick<AppActionFacts, 'input'>): boolean => own.input !== undefined && input.required?.includes(own.input) === true && takes.size === 0

// --- What is there already ----------------------------------------------------------------------------------------------------------------

const isFields = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const inside = (value: unknown, ...path: string[]): unknown => path.reduce<unknown>((at, name) => (isFields(at) && Object.hasOwn(at, name) ? at[name] : undefined), value)

/** The path of the object that holds a group: of one entry, when a read gives a list. */
const outputAt = (value: unknown): StepPath => (inside(value, 'output', 'type') === 'array' ? ['output', 'items'] : ['output'])
const at = (value: unknown, path: StepPath): unknown => inside(value, ...path.map(String))

/** A field that stands in a package, as it is shown: nobody has asked the system about it. */
function fieldIn(name: string, shape: unknown): OwnField {
  const { title, type, format, enum: only } = (isFields(shape) ? shape : {}) as { title?: unknown; type?: unknown; format?: unknown; enum?: unknown }
  const kinds: Readonly<Record<string, OwnField['type']>> = { integer: 'integer', boolean: 'boolean', array: 'choices', number: 'decimal' }
  const kind = format === 'decimal' || format === 'date' || format === 'date-time' ? format : Array.isArray(only) ? 'choice' : (kinds[String(type)] ?? 'text')
  return { name, title: typeof title === 'string' && title !== '' ? title : name, type: kind }
}

export interface OwnOf {
  /** The id of the system. */
  app: string
  system: AppFacts
  action: AppActionFacts
  own: OwnFieldsFacts
}
/** What a read or an action does with a ready connection, when that has a place for fields of the company. */
export function ownIn(files: PackageFiles, value: unknown, systems: KnownSystems | undefined): OwnOf | null {
  const [connection, action, version] = [inside(value, 'connection'), inside(value, 'call', 'action'), inside(value, 'call', 'version')]
  if (!systems || typeof connection !== 'string' || typeof action !== 'string' || typeof version !== 'string') return null
  const one = inside(lookAt(files, filePath('connections'))?.value, 'connections', connection)
  const app = inside(one, 'kind') === 'app' ? inside(one, 'app') : undefined
  const system = typeof app === 'string' ? appOf(systems.apps, app) : undefined
  const facts = actionOf(system, { action, version })
  return system && facts?.own ? { app: app as string, system, action: facts, own: facts.own } : null
}

/** What an entry has now. */
export function choiceIn(value: unknown, own: OwnFieldsFacts): OwnChoice {
  const group = (path: StepPath, name: string | undefined) => { const found = name === undefined ? undefined : at(value, [...path, 'properties', name, 'properties']); return isFields(found) ? Object.entries(found) : [] }
  const [takes, gives] = [group(['input'], own.input), group(outputAt(value), own.output)]
  // what goes in says more about a field: the choices and the length
  const fields = new Map([...gives, ...takes].map(([name, shape]) => [name, fieldIn(name, shape)]))
  const only = 'field' in own.of ? at(value, ['input', 'properties', own.of.field, 'enum']) : undefined
  const kind = 'kind' in own.of ? own.of.kind : Array.isArray(only) && only.length === 1 && typeof only[0] === 'string' ? only[0] : ''
  return { kind, fields: [...fields.values()], takes: new Set(takes.map(([name]) => name)), gives: new Set(gives.map(([name]) => name)) }
}

/** The shape with these fields in its group. A field that stays keeps its own shape, because somebody may have written more into it. */
function sideWith(shape: ObjectData, name: string, whole: ObjectData, chosen: readonly OwnField[], way: OwnWay, needed: readonly string[]): ObjectData {
  const [old, group] = [shape.properties[name], whole.properties[name]]
  if (group?.type !== 'object') return shape
  const was: ObjectData['properties'] = old?.type === 'object' ? old.properties : {}
  if (chosen.length === 0) {
    if (old === undefined || whole.required?.includes(name)) return shape
    const { [name]: _group, ...properties } = shape.properties
    const { required, ...rest } = shape
    const others = required?.filter((one) => one !== name) ?? []
    return { ...rest, properties, ...(others.length > 0 && { required: others }) }
  }
  const stays = Object.keys(was).filter((one) => chosen.some((field) => field.name === one))
  const added = chosen.filter((field) => !Object.hasOwn(was, field.name))
  const { required, ...head } = old?.type === 'object' ? old : group
  const must = [...(required ?? []).filter((one) => stays.includes(one)), ...added.filter((field) => needed.includes(field.name)).map((field) => field.name)]
  const next: ObjectData = { ...head, properties: { ...Object.fromEntries(stays.map((one) => [one, was[one]!])), ...Object.fromEntries(added.map((field) => [field.name, dataOfOwn(field, way)])) }, ...(must.length > 0 && { required: must }) }
  const isNeeded = shape.required?.includes(name) === true || (must.length === 0 && !whole.required?.includes(name))
  return { ...shape, properties: { ...shape.properties, [name]: next }, ...(!isNeeded && { required: [...(shape.required ?? []), name] }) }
}

/** What the choice of the person changes in an entry. Nothing, when it is the same as before. */
export function changeOwn(file: string, value: unknown, { own, action }: Pick<OwnOf, 'own' | 'action'>, choice: OwnChoice): Command[] {
  const commands: Command[] = []
  const side = (path: StepPath, whole: DataSchema, change: (shape: ObjectData, whole: ObjectData) => ObjectData) => {
    const shape = at(value, path)
    if (whole.type !== 'object' || !isFields(shape) || !isFields(shape.properties)) return
    const next = change(shape as unknown as ObjectData, whole)
    if (JSON.stringify(next) !== JSON.stringify(shape)) commands.push({ do: 'setField', file, path, value: next as unknown as Json })
  }
  side(['input'], action.input, (shape, whole) => {
    const next = own.input === undefined ? shape : sideWith(shape, own.input, whole, chosenOf(choice, choice.takes), 'input', neededOwn(choice.fields, own))
    const by = 'field' in own.of ? next.properties[own.of.field] : undefined
    return by?.type === 'string' && choice.kind !== '' ? { ...next, properties: { ...next.properties, [(own.of as { field: string }).field]: { ...by, enum: [choice.kind] } } } : next
  })
  if (own.output !== undefined) side(outputAt(value), action.output.type === 'array' ? action.output.items : action.output, (shape, whole) => sideWith(shape, own.output!, whole, chosenOf(choice, choice.gives), 'output', []))
  return commands
}
