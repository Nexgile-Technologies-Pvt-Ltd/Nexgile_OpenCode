/**
 * What the check has to know about the systems of the catalogue of ready connections (`kind: app` in `connections.yaml`). This package knows
 * no system by itself: whoever checks a package hands in the facts of the systems that it names. `@nexgile/agent-connectors` has them.
 */
import type { OtherPackage } from '../others/index.ts'
import type { AgentPackage, AppCall, AppTrigger, DataSchema, Json, ObjectData } from '../schema/index.ts'

export interface AppActionFacts {
  /** What `version` of a call names. */
  version: string
  title: string
  /** True: an action of a package can call it. False: a read can. */
  changes: boolean
  /** It gives a list, so a read says how many entries it wants. */
  isList: boolean
  /** The system knows our key, so the same work is not done twice when an answer is lost. */
  takesKey: boolean
  /** How long the system may need until it finds what is new: `check.late` of an action that says nothing about it. */
  late?: string
  /** The action of the same system that takes it back, or null. */
  undo: string | null
  input: ObjectData
  output: DataSchema
  /** Fields that a company has added over there: the package names them by itself. */
  own?: OwnFieldsFacts
  /** Which `choices` of the system a field of the input takes: a state, a project. */
  choices?: Readonly<Record<string, string>>
  /** Files of these fields go over as an address, where the system gets them by itself. */
  fetches?: readonly string[]
  /** A field with pictures, and the field that says what they show for people who cannot see them. */
  toldOf?: Readonly<Record<string, string>>
  rights: Array<{ name: string; title: string }>
}

/** `input` and `output` are fields of the action, which hold the company's fields as an object. */
export interface OwnFieldsFacts {
  /** Of which kind of record they are: the one that a field of the input names, or always the same one. */
  of: { field: string } | { kind: string }
  input?: string
  output?: string
  /** Nobody can list the kinds, so a person writes which one, such as the address of a list. */
  byName?: true
  /** The action makes a new record: what the company needs in one is needed here. */
  isNew?: true
  /** The fields over there that other fields of the input fill, by the names of those. The system refuses one that comes twice. */
  filled?: Readonly<Record<string, string>>
}

export interface AppStartFacts {
  version: string
  title: string
  /** What a package can choose, such as only one project. */
  input: ObjectData
  /** What is known of each thing that has happened. */
  output: ObjectData
  /** As at an action. */
  choices?: Readonly<Record<string, string>>
  rights: Array<{ name: string; title: string }>
}

/** What a company has set up over there and what an input names, such as the states of a project. A connected Runtime can say which there are. */
export interface AppChoiceFacts {
  /** What one of them is called: "State". */
  title: string
  /** Of which other choices they are, and whether nobody can say them without. */
  within?: Readonly<Record<string, 'needed' | 'optional'>>
}

export interface AppFacts {
  /** For people: "Microsoft 365". */
  name: string
  /** How a connection to it can sign in. */
  access: ReadonlyArray<'person' | 'itself'>
  /** By id, the newest version first. */
  actions: Readonly<Record<string, readonly AppActionFacts[]>>
  starts: Readonly<Record<string, readonly AppStartFacts[]>>
  /** What a sister system does for a program and this one does not, each with why. */
  notHere?: Readonly<Record<string, string>>
  choices?: Readonly<Record<string, AppChoiceFacts>>
}

/** The facts by the id of the system: what `app` in `connections.yaml` names. */
export type AppCatalogue = Readonly<Record<string, AppFacts>>

/** What a program that knows no system hands in. Every package with a ready connection is refused then. */
export const NO_APPS: AppCatalogue = {}

/** The systems of the catalogue that a package names, each once: whoever loads the catalogue system by system needs these. */
export const appsNamed = ({ connections }: Pick<Partial<AgentPackage>, 'connections'>): string[] => [...new Set(Object.values(connections?.connections ?? {}).flatMap(({ kind, app }) => (kind === 'app' && app !== undefined ? [app] : [])))].sort()

/**
 * What a page knows of the catalogue while somebody writes: the systems that the package names in full, and the names of all of them. Without
 * it, the places of ready connections take any text.
 */
export interface KnownSystems {
  apps: AppCatalogue
  /** `name` is the id. */
  all?: ReadonlyArray<{ name: string; title: string; about?: string }>
  /** The packages that let this one use a flow or an agent (docs/agents/other-packages.md). */
  packages?: readonly OtherPackage[]
}

const own = <T>(all: Readonly<Record<string, T>> | undefined, id: string): T | undefined => (all && Object.hasOwn(all, id) ? all[id] : undefined)

export const appOf = (apps: AppCatalogue, id: string | undefined): AppFacts | undefined => (id === undefined ? undefined : own(apps, id))

/** The action that a call names, in its version. */
export const actionOf = (app: AppFacts | undefined, { action, version }: Pick<AppCall, 'action' | 'version'>): AppActionFacts | undefined => own(app?.actions, action)?.find((one) => one.version === version)

/** What has to happen for a start of the kind `app`, in its version. */
export const startOf = (app: AppFacts | undefined, { start, version }: Pick<AppTrigger, 'start' | 'version'>): AppStartFacts | undefined => own(app?.starts, start)?.find((one) => one.version === version)

/** What has happened is an email when it has both of them, and then `from` is the address of whoever has sent it. In other systems `from` can be a list or a state. */
export const OF_A_MAIL = ['mail', 'from'] as const

/**
 * The input of a run that such a start begins: what `input` of the start says, and each field of the workflow that has the same name as one of
 * what has happened. The check of a package and the Runtime both ask here.
 */
export function inputFrom({ input = {} }: Pick<AppTrigger, 'input'>, fields: readonly string[], given: readonly string[]): Record<string, Json> {
  const byName = fields.filter((name) => given.includes(name) && !Object.hasOwn(input, name))
  return { ...Object.fromEntries(byName.map((name) => [name, `\${output.${name}}`])), ...input }
}

/**
 * What goes into the action: what `values` of the call says, and each field of the input that has the same name as one of the action.
 * The check of a package and the Runtime both ask here, so what was checked is what is sent.
 */
export function valuesFor({ values = {} }: Pick<AppCall, 'values'>, fields: readonly string[], { input }: Pick<AppActionFacts, 'input'>): Record<string, Json> {
  const byName = fields.filter((name) => Object.hasOwn(input.properties, name) && !Object.hasOwn(values, name))
  return { ...Object.fromEntries(byName.map((name) => [name, `\${input.${name}}`])), ...values }
}

/** The company's fields that a package names within one of its schemas. Null: it names none. */
export function ownIn(schema: DataSchema | null, name: string | undefined): ObjectData['properties'] | null {
  const one = schema?.type === 'array' ? schema.items : schema
  const group = name !== undefined && one?.type === 'object' && Object.hasOwn(one.properties, name) ? one.properties[name] : undefined
  return group?.type === 'object' ? group.properties : null
}

/** The schema of an action with these fields in the group that is open for the company's own ones. */
export function withOwn<Schema extends DataSchema>(schema: Schema, name: string | undefined, fields: ObjectData['properties'] | null): Schema {
  if (name === undefined || fields === null) return schema
  if (schema.type === 'array') return { ...schema, items: withOwn(schema.items, name, fields) }
  if (schema.type !== 'object' || schema.properties[name]?.type !== 'object') return schema
  return { ...schema, properties: { ...schema.properties, [name]: { ...schema.properties[name], properties: fields } } }
}

/** The schema with only those fields that the other one has too, however deep. */
export function sharedFields(schema: DataSchema, other: DataSchema): DataSchema {
  if (schema.type === 'array' && other.type === 'array') return { ...schema, items: sharedFields(schema.items, other.items) }
  if (schema.type !== 'object' || other.type !== 'object') return schema
  const both = Object.entries(schema.properties).filter(([name]) => Object.hasOwn(other.properties, name))
  return { ...schema, properties: Object.fromEntries(both.map(([name, one]) => [name, sharedFields(one, other.properties[name]!)])), ...(schema.required && { required: schema.required.filter((name) => Object.hasOwn(other.properties, name)) }) }
}

export * from './entry.ts'
export * from './own.ts'
