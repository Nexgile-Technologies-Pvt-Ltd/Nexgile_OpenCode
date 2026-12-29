/**
 * Where a form asks for something that a company has set up in one of its systems (CNX-7): the state in the start of a workflow, the project in a
 * step, the states that an agent may name. What there is, only the system knows, and a connected Runtime asks it. This says which question to ask
 * and what of it stands in the package already: the states are those of the project beside them.
 */
import { actionOf, appOf, type AppActionFacts, type AppFacts, type KnownSystems, startOf, valuesFor } from '../apps/index.ts'
import { at, isFields } from '../edit/raw.ts'
import { lookAt, type PackageFiles } from '../files/index.ts'
import type { AppCall, AppTrigger } from '../schema/index.ts'
import { filePath, partOfPath } from '../schema/package.ts'
import type { StepPath } from '../schema/workflows.ts'

export interface ChoiceHere {
  /** The ids of the system and of what is chosen: "jira", "state". */
  app: string
  choice: string
  /** The connection of the package. */
  connection: string
  /** The place takes several of them. */
  isMany: boolean
  /** Which other choices the package names in fixed values for the same call, by their ids: the project of these states. */
  within: Readonly<Record<string, string>>
}

type Values = Readonly<Record<string, unknown>>
const isFixed = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '' && !value.includes('${')
/** The one value that it can only have. */
const onlyOne = (value: unknown): string | null => (isFixed(value) ? value : Array.isArray(value) && value.length === 1 && isFixed(value[0]) ? value[0] : null)
/** Which field of the package's own input a value takes as it is. */
const referredTo = (value: unknown): string | null => (typeof value === 'string' ? (/^\$\{\s*input\.([A-Za-z_][\w-]*)\s*\}$/.exec(value)?.[1] ?? null) : null)

function systemOf(files: PackageFiles, connection: unknown, systems: KnownSystems): { id: string; facts: AppFacts } | null {
  const all = (lookAt(files, filePath('connections'))?.value ?? {}) as { connections?: unknown }
  const one = typeof connection === 'string' && isFields(all.connections) && Object.hasOwn(all.connections, connection) ? all.connections[connection] : undefined
  const id = isFields(one) && one.kind === 'app' && typeof one.app === 'string' ? one.app : undefined
  const facts = appOf(systems.apps, id)
  return id !== undefined && facts ? { id, facts } : null
}

interface Called {
  app: string
  connection: string
  facts: AppActionFacts
  /** What goes into the action over there, by its own names. */
  values: Values
  /** The fields that the package has for it. */
  input: Values
}
function calledBy(files: PackageFiles, thing: unknown, systems: KnownSystems): Called | null {
  if (!isFields(thing) || !isFields(thing.call) || typeof thing.call.action !== 'string') return null
  const system = systemOf(files, thing.connection, systems)
  const call = thing.call as unknown as AppCall
  const facts = system && actionOf(system.facts, { action: call.action, version: String(call.version) })
  if (!facts) return null
  const input = isFields(thing.input) && isFields(thing.input.properties) ? thing.input.properties : {}
  return { app: system.id, connection: String(thing.connection), facts, values: valuesFor(isFields(call.values) ? call : { ...call, values: {} }, Object.keys(input), facts), input }
}

/** What the package lets this field be, when it is one thing: a value written there, or the only one of a list. */
function valueOf({ values, input }: Called, given: Values | null, field: string): string | null {
  const [value, name] = [values[field], referredTo(values[field])]
  if (name === null) return onlyOne(value)
  if (given && Object.hasOwn(given, name)) return onlyOne(given[name])
  const shape = Object.hasOwn(input, name) ? input[name] : undefined
  const one = isFields(shape) && isFields(shape.items) ? shape.items : shape
  return isFields(one) ? onlyOne(one.enum) : null
}

function hereWith(app: string, connection: string, choices: Readonly<Record<string, string>> | undefined, field: string, isMany: boolean, valueAt: (field: string) => string | null): ChoiceHere | null {
  if (!choices || !Object.hasOwn(choices, field)) return null
  const within: Record<string, string> = {}
  for (const [other, choice] of Object.entries(choices)) {
    const value = other === field ? null : valueAt(other)
    if (value !== null && !Object.hasOwn(within, choice)) within[choice] = value
  }
  return { app, choice: choices[field]!, connection, isMany, within }
}
const takesMany = (facts: Pick<AppActionFacts, 'input'>, field: string): boolean => facts.input.properties[field]?.type === 'array'
/** The field over there that a field of the package goes into. */
const goesInto = ({ values, facts }: Called, name: string): string | undefined => Object.keys(values).find((field) => referredTo(values[field]) === name && Object.hasOwn(facts.choices ?? {}, field))

/**
 * What can be chosen at this place of a file, or null. It is a value of a call or of a start, a value that a step gives, or the values that a field
 * of the input may have (`enum`): one of them, or the whole list where there can be several.
 */
export function choiceAt(files: PackageFiles, file: string, path: StepPath, systems: KnownSystems): ChoiceHere | null {
  const { part } = partOfPath(file) ?? {}
  if (part !== 'reads' && part !== 'actions' && part !== 'workflows') return null
  const whole = lookAt(files, file)?.value
  const field = String(path.at(-1))
  if (part !== 'workflows') {
    const called = calledBy(files, whole, systems)
    if (!called) return null
    const { app, connection, facts } = called
    const valueAt = (other: string) => valueOf(called, null, other)
    if (path.length === 3 && path[0] === 'call' && path[1] === 'values') return hereWith(app, connection, facts.choices, field, takesMany(facts, field), valueAt)
    const isAllowed = path[0] === 'input' && path[1] === 'properties' && field === 'enum' && (path.length === 4 || (path.length === 5 && path[3] === 'items'))
    const into = isAllowed ? goesInto(called, String(path[2])) : undefined
    return into === undefined ? null : hereWith(app, connection, facts.choices, into, true, valueAt)
  }
  if (path.at(-2) !== 'with') return null
  const owner = at(whole, path.slice(0, -2))
  if (!isFields(owner)) return null
  const given = isFields(owner.with) ? owner.with : {}
  if (path[0] === 'triggers') {
    const system = owner.kind === 'app' ? systemOf(files, owner.connection, systems) : null
    const facts = system && startOf(system.facts, { start: String(owner.start), version: String(owner.version) } as Pick<AppTrigger, 'start' | 'version'>)
    return facts ? hereWith(system.id, String(owner.connection), facts.choices, field, facts.input.properties[field]?.type === 'array', (other) => onlyOne(given[other])) : null
  }
  const [uses, id] = typeof owner.action === 'string' ? ['actions' as const, owner.action] : typeof owner.read === 'string' ? ['reads' as const, owner.read] : [null, '']
  const called = uses && calledBy(files, lookAt(files, filePath(uses, id))?.value, systems)
  const into = called ? goesInto(called, field) : undefined
  return called && into !== undefined ? hereWith(called.app, called.connection, called.facts.choices, into, takesMany(called.facts, into), (other) => valueOf(called, given, other)) : null
}
