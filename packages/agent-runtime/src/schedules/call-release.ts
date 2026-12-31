/**
 * The release of a schedule that calls a web address (STP-6, #2174). A call is a run like every other one, so the same gateway looks at its connection, its
 * stops, its content and its record. A run needs a release. This one is made by the program itself: one read or one action over one connection, and nothing
 * else. All calls with the same connection, longest time and key share it, and its digest says what is in it.
 *
 * What is asked and sent is the input of the run. A file of a package cannot say `plain`: its reader refuses the word.
 */
import { packPackage } from '@nexgile/agent-spec/release'
import type { ActionCall, AgentPackage, ObjectData, ReadCall, Workflow } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../contracts/json.ts'
import type { PlainCall } from '../connectors/http/plain.ts'
import { sha256 } from '../store/index.ts'
import { CALL_PACKAGE, CALL_TITLES, CALL_WORKFLOW, type CallWay } from './call.ts'

const TITLE = CALL_TITLES.workflow
/** Its read, its action and its step. */
const ONE = 'call'
/** An action has to name a read that shows it. Nobody asks this one: the connector says that a plain call leaves nothing to look at. */
const SHOWS = 'shows-it'
/** The same day for every release, so the same way of a call gives the same digest. */
const DAY = '2026-01-01'
const OWNER = 'role:administrator'
const ownedOver = (connection: string) => ({ state: 'approved', owner: OWNER, valid: { from: DAY, until: null }, source: { kind: 'service', ref: connection } })
/** Nothing in it waits, but a rule of the area can ask a person before it leaves. */
const DEADLINE = '7d'

const INPUT: ObjectData = {
  type: 'object',
  properties: {
    method: { type: 'string', title: 'Method' }, path: { type: 'string', title: 'Path' },
    headers: { type: 'array', title: 'Headers', items: { type: 'object', properties: { name: { type: 'string' }, value: { type: 'string' } }, required: ['name', 'value'] } },
    body: { type: 'string', title: 'Body' }, good_from: { type: 'integer', title: 'Expected from' }, good_to: { type: 'integer', title: 'Expected to' }, contains: { type: 'string', title: 'Contains' },
  },
  required: ['method', 'path', 'headers', 'good_from', 'good_to'],
}
/** What stands in the record of the run. The beginning of the answer is not there: only operators see it, on the page of the schedule. */
const OUTPUT: ObjectData = { type: 'object', properties: { status: { type: 'integer', title: 'Status' }, took_ms: { type: 'integer', title: 'Took, in milliseconds' } }, required: ['status', 'took_ms'] }

const given = Object.fromEntries(Object.keys(INPUT.properties).map((name) => [name, `\${input.${name}}`]))

/** Its files, as `statement` of its row keeps them: a later version of the program may write others, and the runs of today still find theirs. */
function filesOf({ connection, changes, within, keyHeader }: CallWay): Record<string, string> {
  const owned = ownedOver(connection)
  const read = { title: TITLE, connection, object: 'answer', input: INPUT, output: OUTPUT, call: { method: 'GET', path: '/' }, ...owned }
  const step = { id: ONE, title: TITLE, kind: changes ? 'action' : 'read', [changes ? 'action' : 'read']: ONE, with: given, timeout: `${within + 60}s` }
  const files: Record<string, unknown> = {
    'agent-package.yaml': { format: 'nexgile.agents/v1', name: 'call-an-address', version: '1.0.0', title: TITLE, description: 'A schedule calls a web address by itself.', owner: OWNER },
    'connections.yaml': { connections: { [connection]: { kind: 'http', title: connection, access: 'itself' } } },
    'ontology/objects/answer.yaml': { id: 'answer', title: 'Answer', description: 'What the service answers.', key: ['status'], fields: { status: { type: 'integer' } }, ...owned },
    'policies/call.cedar': 'permit (principal is Workflow, action, resource);\n',
    [`workflows/${ONE}.yaml`]: {
      id: ONE, title: TITLE, time_zone: 'UTC', case: { key: '${run.id}' }, triggers: [{ id: 'by-the-clock', kind: 'schedule', cron: '0 0 1 1 *', input: { method: 'GET', path: '/', headers: [], good_from: 200, good_to: 299 } }],
      input: INPUT, steps: [step], output: { answer: `\${steps.${ONE}.output}` }, deadline: DEADLINE,
    },
    [`ontology/reads/${changes ? SHOWS : ONE}.yaml`]: { id: changes ? SHOWS : ONE, ...read },
    ...(changes && {
      [`ontology/actions/${ONE}.yaml`]: {
        id: ONE, title: TITLE, object: 'answer', connection, effect: 'final', undo: null, input: INPUT, output: OUTPUT, call: { method: 'POST', path: '/' }, key: ['${run.id}'], key_sent_as: keyHeader === null ? 'none' : { header: keyHeader }, check: { read: SHOWS, expect: 'true' },
        limit: { max: 'none', reason: 'The times of the schedule say how often it happens.' }, approval: { when: 'never', reason: 'Somebody with the role that the area names for it has made the schedule.' }, ...owned,
      },
    }),
  }
  return Object.fromEntries(Object.entries(files).map(([path, value]) => [path, typeof value === 'string' ? value : JSON.stringify(value)]))
}

function packed(files: Record<string, string>): Uint8Array {
  const text = new TextEncoder()
  const result = packPackage(new Map(Object.entries(files).map(([path, value]) => [path, text.encode(value)])))
  if (!result.ok) throw new Error(`schedules: the release of a call cannot be packed: ${result.problems[0]?.message}`)
  return result.archive
}

export interface CallRelease {
  /** What its row keeps. */
  statement: JsonObject
  digest: string
  version: string
  archive: { digest: string; size: number }
}
/** Another digest than that of a release with the same files, so nobody who asks for a release by its digest ever finds a call. */
const digestOf = (way: CallWay, files: Record<string, string>): string => sha256(`call ${JSON.stringify([way.connection, way.changes, way.within, way.keyHeader])} ${JSON.stringify(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)))}`)

const made = new Map<string, CallRelease>()
/** So many different ones are remembered: 2,000 schedules of an area have only a few. */
const MOST_MADE = 500
export function releaseOfCall(way: CallWay): CallRelease {
  const name = JSON.stringify([way.connection, way.changes, way.within, way.keyHeader])
  const known = made.get(name)
  if (known) return known
  const files = filesOf(way)
  const digest = digestOf(way, files)
  const release: CallRelease = { statement: { way: { ...way }, files }, digest, version: `1.0.0+call.${digest.slice(0, 16)}`, archive: { digest: sha256(packed(files)), size: 0 } }
  if (made.size >= MOST_MADE) made.clear()
  made.set(name, release)
  return release
}

/** The files of a row as an archive, for whoever reads packages. Null: they are not what the digest says. */
export function archiveOfCall(statement: unknown, digest: string): { archive: Uint8Array; way: CallWay } | null {
  const { way, files } = statement as { way: CallWay; files: Record<string, string> }
  return digestOf(way, files) === digest ? { archive: packed(files), way } : null
}

/** What the program makes of the package that its reader has given back: the names that no file can have, and the call as it is. */
export function asCalled(pkg: AgentPackage, { within, changes }: CallWay): AgentPackage {
  const plain = { plain: { within } satisfies PlainCall }
  const workflow = pkg.workflows[ONE]!
  const read = Object.entries(pkg.reads).map(([id, one]): [string, typeof one] => [id, { ...one, call: plain as unknown as ReadCall }])
  return {
    ...pkg,
    manifest: { ...pkg.manifest, name: CALL_PACKAGE },
    workflows: { [CALL_WORKFLOW]: { ...workflow, id: CALL_WORKFLOW } satisfies Workflow },
    reads: Object.fromEntries(read),
    ...(changes && { actions: { [ONE]: { ...pkg.actions[ONE]!, call: plain as unknown as ActionCall } } }),
  }
}
