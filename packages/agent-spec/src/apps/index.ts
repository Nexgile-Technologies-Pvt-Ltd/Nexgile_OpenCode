/**
 * What the check has to know about the systems of the catalogue of ready connections (`kind: app` in `connections.yaml`). This package knows
 * no system by itself: whoever checks a package hands in the facts of the systems that it names. `@nexgile/agent-connectors` has them.
 */
import type { AgentPackage, AppCall, DataSchema, Json, ObjectData } from '../schema/index.ts'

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
  /** The action of the same system that takes it back, or null. */
  undo: string | null
  input: ObjectData
  output: DataSchema
  rights: Array<{ name: string; title: string }>
}

export interface AppStartFacts {
  version: string
  title: string
  input: ObjectData
  output: ObjectData
}

export interface AppFacts {
  /** For people: "Microsoft 365". */
  name: string
  /** How a connection to it can sign in. */
  access: ReadonlyArray<'person' | 'itself'>
  /** By id, the newest version first. */
  actions: Readonly<Record<string, readonly AppActionFacts[]>>
  starts: Readonly<Record<string, readonly AppStartFacts[]>>
}

/** The facts by the id of the system: what `app` in `connections.yaml` names. */
export type AppCatalogue = Readonly<Record<string, AppFacts>>

/** What a program that knows no system hands in. Every package with a ready connection is refused then. */
export const NO_APPS: AppCatalogue = {}

/** The systems of the catalogue that a package names, each once: whoever loads the catalogue system by system needs these. */
export const appsNamed = ({ connections }: Pick<Partial<AgentPackage>, 'connections'>): string[] => [...new Set(Object.values(connections?.connections ?? {}).flatMap(({ kind, app }) => (kind === 'app' && app !== undefined ? [app] : [])))].sort()

const own = <T>(all: Readonly<Record<string, T>> | undefined, id: string): T | undefined => (all && Object.hasOwn(all, id) ? all[id] : undefined)

export const appOf = (apps: AppCatalogue, id: string | undefined): AppFacts | undefined => (id === undefined ? undefined : own(apps, id))

/** The action that a call names, in its version. */
export const actionOf = (app: AppFacts | undefined, { action, version }: Pick<AppCall, 'action' | 'version'>): AppActionFacts | undefined => own(app?.actions, action)?.find((one) => one.version === version)

/**
 * What goes into the action: what `values` of the call says, and each field of the input that has the same name as one of the action.
 * The check of a package and the Runtime both ask here, so what was checked is what is sent.
 */
export function valuesFor({ values = {} }: Pick<AppCall, 'values'>, fields: readonly string[], { input }: Pick<AppActionFacts, 'input'>): Record<string, Json> {
  const byName = fields.filter((name) => Object.hasOwn(input.properties, name) && !Object.hasOwn(values, name))
  return { ...Object.fromEntries(byName.map((name) => [name, `\${input.${name}}`])), ...values }
}

/** The schema with only those fields that the other one has too, however deep. */
export function sharedFields(schema: DataSchema, other: DataSchema): DataSchema {
  if (schema.type === 'array' && other.type === 'array') return { ...schema, items: sharedFields(schema.items, other.items) }
  if (schema.type !== 'object' || other.type !== 'object') return schema
  const both = Object.entries(schema.properties).filter(([name]) => Object.hasOwn(other.properties, name))
  return { ...schema, properties: Object.fromEntries(both.map(([name, one]) => [name, sharedFields(one, other.properties[name]!)])), ...(schema.required && { required: schema.required.filter((name) => Object.hasOwn(other.properties, name)) }) }
}
