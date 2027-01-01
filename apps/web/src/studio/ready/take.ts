/**
 * Something that a ready connection does, taken into a project (CNX-3): the connection when it is a new one, the read or the action, and the
 * action that takes it back. All of it is one change, so one undo takes it away again.
 */
import { entryFromApp, newestOf, startFromApp, takesBack, type AppFacts, type NewFromApp } from '@nexgile/agent-spec/apps'
import type { Command } from '@nexgile/agent-spec/edit'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, type Json } from '@nexgile/agent-spec/schema'
import { idOf, idsOf, newThing } from '../edit/new-things'
import { ownerOf } from '../edit/owner'
import type { Thing } from '../edit/things'

export interface What {
  /** The id of the system. */
  app: string
  kind: 'action' | 'start'
  /** The id of what it does. */
  id: string
}

export interface Taken extends What {
  connection: string
  /** Who signs in, for a connection that is not there yet. */
  isNew: false | 'itself' | 'person'
}
export interface TakenAction extends Taken {
  /** The name in the files, and what people call it. */
  name: string
  title: string
  takes: readonly string[]
  gives: readonly string[]
  /** The fields of the company, for what has a place for them. */
  own?: NewFromApp['own']
  limit?: number
  /** Also the action that takes it back, when the project does not have it yet. */
  withBack: boolean
}

/** The connections of a project that go to a system, with who signs in. */
export function connectionsOf(files: PackageFiles, app: string): { name: string; title: string; access: 'itself' | 'person' }[] {
  const { connections } = (lookAt(files, filePath('connections'))?.value ?? {}) as { connections?: unknown }
  if (typeof connections !== 'object' || connections === null) return []
  return Object.entries(connections as Record<string, { kind?: unknown; app?: unknown; title?: unknown; access?: unknown } | null>).flatMap(([name, one]) =>
    one?.kind === 'app' && one.app === app ? [{ name, title: typeof one.title === 'string' && one.title !== '' ? one.title : name, access: one.access === 'person' ? ('person' as const) : ('itself' as const) }] : [],
  )
}

const actionsOf = (files: PackageFiles) => Object.fromEntries(idsOf(files, 'actions').map((id) => [id, lookAt(files, filePath('actions', id))?.value]))
/** What takes an action back: a name of the project, or the id of the system's action that nobody has taken in yet. */
export function backOf(files: PackageFiles, facts: AppFacts, connection: string, action: string): { name: string } | { missing: string } | null {
  const undo = newestOf(facts.actions, action)?.undo
  if (!undo) return null
  const name = takesBack(actionsOf(files), connection, undo)
  return name === undefined ? { missing: undo } : { name }
}

const connect = (files: PackageFiles, facts: AppFacts, { app, connection, isNew }: Taken): Command[] =>
  isNew === false || idsOf(files, 'connections').includes(connection) ? [] : [{ do: 'addThing', part: 'connections', id: connection, value: { title: facts.name, kind: 'app', app, access: isNew } }]

/** Every package has a head, and nobody should have to know that before the first thing in it. */
export function headFor(files: PackageFiles, title: string, day: string): Command[] {
  if (files.has(filePath('manifest'))) return []
  return [{ do: 'setField', file: filePath('manifest'), path: [], value: newThing('manifest', idOf(title, 'manifest', new Set()), { title, files, day }) }]
}

export function takeAction(files: PackageFiles, facts: AppFacts, taken: TakenAction, day: string): { commands: Command[]; made: Thing } | null {
  const { app, id: action, connection, name, title, takes, gives, own, limit, withBack } = taken
  const owner = ownerOf(files)
  const back = backOf(files, facts, connection, action)
  const missing = back && 'missing' in back && withBack ? back.missing : null
  const backName = back && 'name' in back ? back.name : missing === null ? undefined : idOf(newestOf(facts.actions, missing)!.title, 'actions', new Set([...idsOf(files, 'actions'), name]))
  const entry = entryFromApp(facts, app, action, { connection, title, takes, gives, day, ...(own && { own }), ...(limit !== undefined && { limit }), ...(backName !== undefined && { undo: backName }), ...(owner !== undefined && { owner }) })
  if (!entry) return null
  const commands: Command[] = [...connect(files, facts, taken)]
  if (missing !== null) {
    const other = newestOf(facts.actions, missing)!
    // some go both ways: what finishes a task and what opens it again
    const itself = other.undo === action ? name : other.undo === null ? undefined : takesBack(actionsOf(files), connection, other.undo)
    commands.push({ do: 'addThing', part: 'actions', id: backName!, value: entryFromApp(facts, app, missing, { connection, title: other.title, day, ...(itself !== undefined && { undo: itself }), ...(owner !== undefined && { owner }) })!.value })
  }
  commands.push({ do: 'addThing', part: entry.part, id: name, value: entry.value })
  return { commands, made: { part: entry.part, id: name } }
}

export function takeStart(files: PackageFiles, facts: AppFacts, taken: Taken, workflow: string): { commands: Command[]; made: Thing } | null {
  const file = filePath('workflows', workflow)
  const { triggers } = (lookAt(files, file)?.value ?? {}) as { triggers?: unknown }
  const there = Array.isArray(triggers) ? (triggers as ({ id?: unknown } | null)[]) : []
  const ids = new Set(there.map((one) => String(one?.id)))
  const value: Json | null = startFromApp(facts, taken.id, { id: idOf(taken.id, 'workflows', ids), connection: taken.connection })
  if (value === null) return null
  return { commands: [...connect(files, facts, taken), { do: 'setField', file, path: ['triggers', there.length], value }], made: { part: 'workflows', id: workflow } }
}
