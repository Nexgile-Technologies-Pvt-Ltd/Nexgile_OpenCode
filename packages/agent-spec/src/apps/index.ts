/**
 * What the check has to know about the systems of the catalogue of ready connections (`kind: app` in `connections.yaml`). This package knows
 * no system by itself: whoever checks a package hands in the facts of the systems that it names. `@nexgile/agent-connectors` has them.
 */
import type { DataSchema, ObjectData } from '../schema/index.ts'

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
