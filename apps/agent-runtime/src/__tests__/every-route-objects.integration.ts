/**
 * Every route while the object store is not as it should be: it is away, its disk is full, or it has lost what a row names, or holds other bytes. `every-route-away` does
 * the same with the database.
 *
 * Whoever asks gets what they asked for, or hears that it is the object store: whether it comes back by itself, or somebody has to do something. "Something went wrong" is no
 * answer, because nobody knows what to do then. And nothing stays half done: afterwards the same request does what it did before.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { FolderObjects, inRow, type Role, ROLES, StoreError } from '@nexgile/agent-runtime/store'
import type { Route } from '../http/routes.ts'
import type { Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { madeUpChannels } from './made-up-channels.ts'
import { PARTS_IN_FILE, PARTS_TO_TURN, ROUTE_FIXTURES, withPeopleInMemory } from './route-fixtures.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { GRANT, workerConnection } from './worker-calls.ts'

/** What a route says by itself about something that is lost. All others say `value_lost`, or have an answer without it. */
const SAYS_LOST: Readonly<Record<string, string>> = {
  'knowledge_bases.document_file': 'file_lost', 'files.content': 'file_lost', 'files.pages': 'file_lost', 'files.page_picture': 'file_lost', 'files.table': 'file_lost', 'files.lines': 'file_lost',
  'files.text': 'file_lost', 'files.shown': 'file_lost', 'files.compare': 'file_lost', 'conversations.sheet_shown': 'sheet_lost', 'conversations.sheet_file': 'sheet_lost',
  'releases.changes': 'release_unusable',
}
/**
 * These show what they still have, and then there is nothing in it with which anything can be done: a test of which nobody can read a word, a sheet without text. The page has
 * no button for it then, and a program hears that there is no such thing.
 */
const NOTHING_LEFT: ReadonlySet<string> = new Set([
  'case_tests.replace', 'case_tests.ask', 'case_tests.return', 'case_tests.agree', 'case_sets.replace', 'releases.report', 'conversations.change_sheet',
])
/** They can be done once, and the second request of this test comes after the first one. What a `DELETE` has deleted is not there any more: that is so for all of them. */
const ONCE: Readonly<Record<string, number>> = { 'knowledge_bases.make': 409, 'recovery.open': 409, 'releases.delete': 404, 'releases.install': 200, 'runs.retry_step': 409 }

type State = 'well' | 'away' | 'full' | 'lost' | 'changed'
type Did = 'get' | 'put' | 'delete'
interface Asking {
  state: State
  did: Set<Did>
}
const asking = new AsyncLocalStorage<Asking>()
const real = { get: FolderObjects.prototype.get, put: FolderObjects.prototype.put, delete: FolderObjects.prototype.delete, deleteUnder: FolderObjects.prototype.deleteUnder }
/** What the store does for the request that goes now. What the program does by itself meanwhile finds it well. */
function now(did: Did): State {
  const one = asking.getStore()
  one?.did.add(did)
  if (one?.state === 'away') throw new StoreError('unreachable', 'The object store (folder) cannot be reached (ECONNREFUSED).', { objectStore: 'ECONNREFUSED' })
  return one?.state ?? 'well'
}
let current: Asking | undefined
const handles = ROUTES.map((route) => route.handle)
beforeAll(() => {
  // each value and each text about a person lies in the object store, and not only a large one
  inRow.mostBytes = 40
  FolderObjects.prototype.get = async function (key) {
    const state = now('get')
    const bytes = await real.get.call(this, key)
    // without the mark of the installation it is another store, and so it is away (`own-objects.ts`)
    if (bytes === null || key.startsWith('installation/') || (state !== 'lost' && state !== 'changed')) return bytes
    if (state === 'lost') return null
    bytes[0] = (bytes[0] ?? 0) ^ 1
    return bytes
  }
  FolderObjects.prototype.put = async function (...given) {
    if (now('put') === 'full') throw new StoreError('full', 'The disk of the object store is full. Nothing was written.', { objectStore: 'ENOSPC' })
    return real.put.apply(this, given)
  }
  FolderObjects.prototype.delete = async function (key) {
    now('delete')
    return real.delete.call(this, key)
  }
  FolderObjects.prototype.deleteUnder = async function (prefix) {
    now('delete')
    return real.deleteUnder.call(this, prefix)
  }
  ROUTES.forEach((route, index) => (route.handle = (ctx) => (current ? asking.run(current, () => handles[index]!(ctx)) : handles[index]!(ctx))))
})
afterAll(() => {
  inRow.mostBytes = 64 * 1024
  Object.assign(FolderObjects.prototype, real)
  ROUTES.forEach((route, index) => (route.handle = handles[index]!))
})

const DOOR = { package: 'no-package', agent: 'no-agent', workflow: 'no-workflow' }
let t: TestInstallation
let program: Program
let keys: Record<'worker' | 'outside_agent' | 'memory', TestCaller>
const people = new Map<string, TestCaller>()

async function open(): Promise<void> {
  t = await createInstallation((text) => withPeopleInMemory(withFeatures(...PARTS_IN_FILE)(text)).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n') + 'proxies: 1\n', undefined, { off: PARTS_TO_TURN })
  program = await t.start({ connectionsIn: 'database', channels: madeUpChannels(), runFileTimes: { roundMs: 20, takenMs: 100 } })
  people.clear()
  await workerConnection(program, 'finance')
  keys = {
    worker: await addKey(program, 'finance', 'worker', { worker: GRANT }),
    outside_agent: await addKey(program, 'finance', 'agent', { agent: DOOR }),
    memory: await addKey(program, 'finance', 'memory', { memory: { read: ['customer'], write: ['customer'] } }),
  }
}

/** Somebody who may ask for this. */
async function callerOf(id: string): Promise<{ caller: TestCaller; roles: readonly string[] }> {
  const { who, onlyFor, endsSession } = ROUTE_FIXTURES[id]!
  if (who === 'worker' || who === 'outside_agent' || who === 'memory') return { caller: keys[who], roles: [who] }
  const may = onlyFor ?? (typeof who === 'string' ? ROLES : who)
  const role: Role = may.includes('administrator') ? 'administrator' : may[0]!
  const known = people.get(role)
  if (known && !endsSession) return { caller: known, roles: [role] }
  const caller = await addPerson(program, endsSession ? `${role}-${id}-${crypto.randomUUID()}` : role, { finance: [role] })
  if (!endsSession) people.set(role, caller)
  return { caller, roles: [role] }
}

const requestOf = async ({ id }: Route) => {
  const { caller, roles } = await callerOf(id)
  return { caller, ...(await ROUTE_FIXTURES[id]!.request(program, roles, caller)) }
}
type Asked = Awaited<ReturnType<typeof requestOf>>
/** `null`: the answer broke off in the middle. */
const ask = ({ method }: Route, { caller, path, body, headers }: Asked) => call(program, caller, method, path, body, headers).catch(() => null)
async function askIn(state: State, route: Route, asked: Asked): Promise<{ answer: Awaited<ReturnType<typeof ask>>; did: ReadonlySet<Did> }> {
  const did = new Set<Did>()
  current = { state, did }
  try {
    return { answer: await ask(route, asked), did }
  } finally {
    current = undefined
  }
}

/** What an answer says, in one word. */
function said(id: string, normal: number, { answer }: Awaited<ReturnType<typeof askIn>>): string {
  if (answer === null) return 'broke off'
  const { code, reason, message = '' } = ((answer.body as { error?: { code?: string; reason?: string; message?: string } } | null)?.error ?? {})
  if (code === 'unavailable' && message.includes('its object store')) return 'away'
  if (code === 'unavailable' && reason === 'disk_full' && message.includes('object store')) return 'full'
  if (reason === 'value_lost' || (reason !== undefined && reason === SAYS_LOST[id])) return 'lost'
  if (answer.status === normal) return 'as always'
  return NOTHING_LEFT.has(id) && (answer.status === 404 || answer.status === 409) ? 'nothing left' : `${answer.status} ${code} ${reason}: ${message}`
}

// what is about one person by name first: the others fill the area with what they would find (see `every-route-away`)
const isAboutPerson = ({ id }: Route): boolean => /^(?:danger_reports|person_(?:asks|requests))\./.test(id)
const inOrder = [...ROUTES.filter(isAboutPerson), ...ROUTES.filter((route) => !isAboutPerson(route))]
const PARTS = 5
/** Their answers say by themselves how the object store is. */
const SAYS_HOW_IT_IS: ReadonlySet<string> = new Set(['health.ready', 'health.parts'])
const asks = new Set<string>()

describe.each(Array.from({ length: PARTS }, (_, part) => [part + 1, part] as const))('part %d', (_, part) => {
  const routes = inOrder.slice(Math.floor((inOrder.length * part) / PARTS), Math.floor((inOrder.length * (part + 1)) / PARTS)).filter(({ id }) => !SAYS_HOW_IT_IS.has(id))
  beforeAll(open, 60_000)
  afterAll(() => t.drop())

  test.each(routes.map((route) => [route.id, route] as const))('%s', async (id, route) => {
    const { status } = ROUTE_FIXTURES[id]!
    const well = await askIn('well', route, await requestOf(route))
    expect([id, said(id, status, well)]).toEqual([id, 'as always'])
    if (well.did.size === 0) return
    asks.add(id)
    for (const state of ['away', 'full', 'lost', 'changed'] as const) {
      if (state === 'full' ? !well.did.has('put') : state !== 'away' && !well.did.has('get')) continue
      const asked = await requestOf(route)
      const answer = said(id, status, await askIn(state, route, asked))
      const fine = state === 'lost' || state === 'changed' ? ['as always', 'lost', 'nothing left'] : ['as always', state]
      expect([id, state, fine.includes(answer) ? 'fine' : answer]).toEqual([id, state, 'fine'])
      const after = (await ask(route, asked))?.status
      const isSame = after === status || (answer === 'as always' && after === (ONCE[id] ?? (route.method === 'DELETE' ? 404 : undefined)))
      expect([id, state, 'and afterwards', isSame ? status : after]).toEqual([id, state, 'and afterwards', status])
    }
  }, 60_000)
})

/** It reads the packages of the area for its answer, and whether they are read already depends on the routes before it. Each new route moves the parts. */
const ASKS_SOMETIMES: ReadonlySet<string> = new Set(['knowledge_bases.make'])

test('so many routes need the object store, and no exception is left over', () => {
  // with `-t "part 2"` only some of them have asked
  if (asks.size < 50) return
  expect([...NOTHING_LEFT, ...Object.keys(SAYS_LOST), ...Object.keys(ONCE)].filter((id) => !asks.has(id) && !ASKS_SOMETIMES.has(id))).toEqual([])
})
