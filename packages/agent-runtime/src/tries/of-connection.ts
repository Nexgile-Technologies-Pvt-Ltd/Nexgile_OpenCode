/**
 * The package of one try of a ready connection: one action of its system and nothing else. A person tries it on the page of the system before any
 * package has it. It runs as every try of a draft does (`tries.ts`), so the settings of the connection, the content checks, the questions that a
 * system asks a person first and the record hold for it by themselves.
 */
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { type AppFacts, entryFromApp, newestOf } from '@nexgile/agent-spec/apps'
import { packPackage } from '@nexgile/agent-spec/release'
import type { AgentPackage, ObjectData } from '@nexgile/agent-spec/schema'

/** The name of every such package. */
export const CALL_PACKAGE = 'try-of-a-connection'
/** An action has to name a read that shows it. A try of an action alone does not ask it (`isAloneAction`). */
const SHOWS = 'shows-it'
/** The same day for every try: the same action of the same connection is the same draft. */
const DAY = '2026-01-01'
/** So many entries of a list are enough to see what comes back. */
const ENTRIES = 20
/** Who has to be asked before some actions. In a try, made-up people stand for this role, and whoever tries it answers for them. */
const OWNER = 'role:whoever-tries-it'
const OWNED = { state: 'approved', owner: OWNER }

export interface TriedCall {
  /** The system, by its id in the catalogue. */
  app: string
  action: string
  /** Its name in the area. */
  connection: string
  /** Each person works with an account of their own. */
  isOfPeople: boolean
}
export interface CallToTry {
  kind: 'read' | 'action'
  id: string
  archive: Uint8Array
  input: ObjectData
}

/** Null: the system has no such action. */
export function packageOfCall({ app, action, connection, isOfPeople }: TriedCall, facts: AppFacts | undefined = Object.hasOwn(ALL_FACTS, app) ? ALL_FACTS[app] : undefined): CallToTry | null {
  const known = facts && newestOf(facts.actions, action)
  if (!known) return null
  const wish = { connection, title: known.title, day: DAY, limit: ENTRIES }
  const { part, value } = entryFromApp(facts, app, action, wish)!
  const made = { id: action, ...(value as object), ...OWNED }
  const files: Record<string, unknown> = {
    ...around({ [connection]: { kind: 'app', app, title: facts.name, access: isOfPeople ? 'person' : 'itself' } }),
    'ontology/objects/thing.yaml': { id: 'thing', title: 'Thing', description: 'What the action is about.', key: ['id'], fields: { id: { type: 'string' } }, source: { kind: 'service', ref: connection }, ...OWNED, valid: { from: DAY, until: null } },
  }
  if (part === 'reads') files[`ontology/reads/${action}.yaml`] = { ...made, object: 'thing' }
  else {
    files[`ontology/actions/${action}.yaml`] = {
      ...made, object: 'thing', effect: 'final', undo: null, key: ['${run.id}'], check: { read: SHOWS, expect: 'true' },
      limit: { max: 'none', reason: 'A person tries it once.' }, approval: { when: 'never', reason: 'A person has pressed the button for it.' },
    }
    const look = lookOf(facts)
    if (look !== null) files[`ontology/reads/${SHOWS}.yaml`] = { id: SHOWS, ...(entryFromApp(facts, app, look, { ...wish, title: 'It is there' })!.value as object), ...OWNED, object: 'thing' }
  }
  return { kind: part === 'reads' ? 'read' : 'action', id: action, archive: packed(files, `${app}/${action}`), input: (value as unknown as { input: ObjectData }).input }
}

/** What every such package has beside the one action. */
const around = (connections: Record<string, unknown>): Record<string, unknown> => ({
  'agent-package.yaml': { format: 'nexgile.agents/v1', name: CALL_PACKAGE, version: '1.0.0', title: 'A try of a connection', description: 'One action that a person tries on the page of its system.', owner: OWNER },
  'connections.yaml': { connections },
  // who may try something is asked before this package is there
  'policies/try.cedar': 'permit (principal is Workflow, action, resource);\npermit (principal is Person, action, resource);\n',
})
function packed(files: Record<string, unknown>, what: string): Uint8Array {
  const text = new TextEncoder()
  const made = packPackage(new Map(Object.entries(files).map(([path, value]) => [path, text.encode(typeof value === 'string' ? value : JSON.stringify(value))])))
  if (!made.ok) throw new Error(`tries: the package of "${what}" cannot be packed: ${made.problems[0]?.message}`)
  return made.archive
}

/** The package of one read that no catalogue knows. */
export const readToTry = (read: { id: string; input: ObjectData } & Record<string, unknown>, connections: Record<string, unknown>): CallToTry => ({
  kind: 'read', id: read.id, input: read.input,
  archive: packed({ ...around(connections), [`ontology/reads/${read.id}.yaml`]: { ...read, ...OWNED, source: { kind: 'person', ref: 'Whoever tries it' }, valid: { from: DAY, until: null } } }, read.id),
})

/** The read of the system that asks for least. */
const lookOf = ({ actions }: AppFacts): string | null => {
  const needs = (id: string): number => newestOf(actions, id)!.input.required?.length ?? 0
  return Object.keys(actions).filter((id) => !newestOf(actions, id)!.changes).sort((a, b) => needs(a) - needs(b))[0] ?? null
}

/** Whether these files are such a package, and of this connection. */
export const isCallOf = ({ manifest, connections }: Pick<AgentPackage, 'manifest' | 'connections'>, connection: string): boolean => manifest.name === CALL_PACKAGE && Object.hasOwn(connections?.connections ?? {}, connection)
