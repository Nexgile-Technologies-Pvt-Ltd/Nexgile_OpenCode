/**
 * A new read, action or start for something that a ready connection does. What follows from the catalogue stands in it: the call in its
 * newest version, what goes in and what comes back, how the key is sent, and whether something takes it back. Every decision is missing,
 * so the form and the check ask for it: how much an action may do, who approves it, how one sees that it has happened.
 */
import type { DataSchema, Json, ObjectData } from '../schema/index.ts'
import type { AppActionFacts, AppFacts, AppStartFacts } from './index.ts'
import { neededOwn, type OwnField, putOwn } from './own.ts'

export interface NewFromApp {
  /** The name in `connections.yaml`. */
  connection: string
  title: string
  /** The fields that go in, beside those that the system needs. All of them when nothing is said. */
  takes?: readonly string[]
  /** The fields that come back. All of them when nothing is said. */
  gives?: readonly string[]
  /**
   * The fields that the company has added over there, for an action that has a place for them. `kind`: of which kind of record they are, where the
   * input says it: then it takes no other one. `needs`: fields of the action itself that a new record has to have in this company (`neededInput`).
   * Without `own`, the places for them stay as they are in the catalogue.
   */
  own?: { kind?: string; takes: readonly OwnField[]; gives: readonly OwnField[]; needs?: readonly string[] }
  /** The most entries, for a list. */
  limit?: number
  /** The action of the package that takes this one back, when there is one: `takesBack` finds it. */
  undo?: string
  owner?: string
  /** The first day on which it holds: the year, the month and the day. */
  day: string
}

/** The newest version of an action, or nothing. */
export const newestOf = <Facts extends AppActionFacts | AppStartFacts>(all: Readonly<Record<string, readonly Facts[]>>, id: string): Facts | undefined => (Object.hasOwn(all, id) ? all[id]![0] : undefined)

/** Some fields of a group. Those that it cannot be without stay, unless `isFree`. */
function some(shape: ObjectData, names: readonly string[] | undefined, isFree = false): ObjectData {
  if (names === undefined) return shape
  const isWanted = (name: string) => names.includes(name) || (!isFree && shape.required?.includes(name) === true)
  return {
    ...shape,
    properties: Object.fromEntries(Object.entries(shape.properties).filter(([name]) => isWanted(name))),
    ...(shape.required && { required: shape.required.filter(isWanted) }),
  }
}
function someOf(shape: DataSchema, names: readonly string[] | undefined): DataSchema {
  if (shape.type === 'object') return some(shape, names, true)
  return shape.type === 'array' ? { ...shape, items: someOf(shape.items, names) } : shape
}
/** The names of what an action gives: of one entry, when it gives a list. */
export function givenFields({ output }: Pick<AppActionFacts, 'output'>): string[] {
  const one = output.type === 'array' ? output.items : output
  return one.type === 'object' ? Object.keys(one.properties) : []
}

function withOwnInput({ own: facts, input: whole }: AppActionFacts, input: ObjectData, own: NewFromApp['own']): ObjectData {
  if (!facts || !own) return input
  const group = facts.input === undefined ? undefined : whole.properties[facts.input]
  const needs = (own.needs ?? []).filter((name) => Object.hasOwn(input.properties, name) && input.required?.includes(name) !== true)
  const asked = needs.length === 0 ? input : { ...input, required: [...(input.required ?? []), ...needs] }
  const opened = group?.type === 'object' ? putOwn(asked, facts.input!, group, own.takes, 'input', neededOwn(own.takes, facts)) : asked
  const by = 'field' in facts.of ? opened.properties[facts.of.field] : undefined
  // the fields belong to one kind, so nobody can ask for another one with them
  return by?.type === 'string' && own.kind !== undefined ? { ...opened, properties: { ...opened.properties, [(facts.of as { field: string }).field]: { ...by, enum: [own.kind] } } } : opened
}
function withOwnOutput({ own: facts, output: whole }: AppActionFacts, output: DataSchema, own: NewFromApp['own']): DataSchema {
  if (!facts || !own || facts.output === undefined) return output
  if (output.type === 'array') return { ...output, items: withOwnOutput({ own: facts, output: whole.type === 'array' ? whole.items : whole } as AppActionFacts, output.items, own) }
  const group = whole.type === 'object' ? whole.properties[facts.output] : undefined
  return output.type === 'object' && group?.type === 'object' ? putOwn(output, facts.output, group, own.gives, 'output') : output
}

/** The value of a new read or action, for `addThing`. Null when the system has no such action. */
export function entryFromApp(app: AppFacts, id: string, action: string, wish: NewFromApp): { part: 'reads' | 'actions'; value: Json } | null {
  const facts = newestOf(app.actions, action)
  if (!facts) return null
  const { connection, title, takes, gives, limit, undo, owner, day, own } = wish
  const call = { action, version: facts.version, ...(facts.isList && limit !== undefined && { limit }) }
  const input = withOwnInput(facts, some(facts.input, takes), own)
  const given = withOwnOutput(facts, someOf(facts.output, gives), own)
  const output = given.type === 'array' && limit !== undefined ? { ...given, maxItems: Math.min(limit, given.maxItems ?? limit) } : given
  const hasOutput = output.type !== 'object' || Object.keys(output.properties).length > 0
  const last = { state: 'draft', source: { kind: 'service', ref: id, place: action }, ...(owner !== undefined && { owner }), valid: { from: day, until: null } }
  const value = facts.changes
    ? {
        title, connection, call, input, ...(hasOutput && { output }),
        ...(undo !== undefined ? { effect: 'reversible', undo } : facts.undo === null && { effect: 'final', undo: null }),
        key_sent_as: 'connection', ...last,
      }
    : { title, connection, call, input, output, ...last }
  // the schemas of the catalogue are shared by everybody who reads them
  return { part: facts.changes ? 'actions' : 'reads', value: structuredClone(value) as unknown as Json }
}

/** The value of a new start of a workflow, for the end of its `triggers`. What it looks for is a decision. */
export function startFromApp(app: AppFacts, start: string, { id, connection }: { id: string; connection: string }): Json | null {
  const facts = newestOf(app.starts, start)
  return facts ? { id, kind: 'app', connection, start, version: facts.version } : null
}

/** The action of a package that does `action` through this connection: the one that takes another one back. */
export function takesBack(actions: Readonly<Record<string, unknown>>, connection: string, action: string): string | undefined {
  return Object.keys(actions).find((id) => {
    const one = actions[id] as { connection?: unknown; call?: { action?: unknown } } | undefined
    return one?.connection === connection && one.call?.action === action
  })
}
