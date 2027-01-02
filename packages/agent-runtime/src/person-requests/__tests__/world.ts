/** An area in which something of made-up people stands in every place that the Runtime has, on PostgreSQL (GRD-2, #2180). */
import type { JsonObject, RunScope } from '../../contracts/index.ts'
import { createContentChecks, parseContentPolicy, storedHiddenValues } from '../../content-checks/index.ts'
import { MemoryDesk } from '../../agent-memory/index.ts'
import { newMemoryId, writeEntry } from '../../agent-memory/memory.ts'
import { type KeptMessage, sealMessage } from '../../event-addresses/kept.ts'
import { KeptDesk, StoredKeptValues } from '../../kept-values/index.ts'
import type { Asker } from '../../knowledge-bases/index.ts'
import { ADA, AREA, type BasesWorld, basesWorld, DAY, EDDIE, KEYS, OLGA, RULES } from '../../knowledge-bases/__tests__/world.ts'
import { finished } from '../../record/__tests__/db.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { newListKey, sealLine } from '../../start-lists/sealed.ts'
import { addEventArrival, addEventMessage, addMemoryProposal, addStartList, getRun, holdMemory, listAreaEvents, putTrigger, sha256 } from '../../store/index.ts'
import { addTestRelease, addTestRun } from '../../store/testing/index.ts'
import type { KeptValue } from '@nexgile/agent-spec/schema'
import { documentKey, type NewRequest, RequestDesk, type RequestDeskOptions, RequestWork, type RequestWorkOptions, type ShownRequest, todayIn } from '../index.ts'

export { ADA, AREA, DAY, OLGA }
/** She answers the requests of people. */
export const PETRA = { kind: 'person', id: 'petra' } as const
/** Who looks after the area, and after every knowledge base in it. */
export const asAda: Asker = { ...ADA, roles: new Set(['administrator', 'operator']) }
/** Who answers requests, and looks after no knowledge base. */
export const asOperator: Asker = { kind: 'person', id: 'petra', roles: new Set(['operator']) }

const LIST = { entries: { type: 'string', maxLength: 200 }, keep: '90d' } as unknown as KeptValue
const TEXT = { schema: { type: 'string' }, keep: '90d' } as unknown as KeptValue

export interface RequestsWorld {
  w: BasesWorld
  desk: RequestDesk
  work: RequestWork
  lines: Array<[string, Record<string, string | number>]>
  deskWith(more: Partial<RequestDeskOptions>): RequestDesk
  workWith(more: Partial<RequestWorkOptions>): RequestWork
  memory: MemoryDesk
  kept: KeptDesk
  /** Does what is to be done now, as the program does it. */
  round(work?: RequestWork): Promise<void>
  add(request?: Partial<NewRequest>): Promise<number>
  get(number: number): Promise<ShownRequest>
  /** What was found, as `place state about`. */
  finds(number: number, asker?: Asker): Promise<string[]>
  /** The version that a person sees now. */
  version(number: number): Promise<number>
  /** A case with this value in its record. `isOpen`: its run still works. */
  addCase(value: JsonObject, isOpen?: boolean): Promise<RunScope>
  addMemory(subject: string, texts: readonly string[]): Promise<string>
  addProposal(memory: string, scope: RunScope, text: string): Promise<void>
  addKept(scope: RunScope, name: string, value: string): Promise<void>
  addToList(scope: RunScope, entry: string): Promise<void>
  addDocument(base: string, key: string, text: string): Promise<void>
  addChannelPerson(id: string, name: string): Promise<void>
  /** What another system has sent to the address `shop`, as the program keeps it. `began`: the run that came of it. */
  addMessage(id: string, kept: Pick<KeptMessage, 'body' | 'text'> & Partial<KeptMessage>, began?: RunScope): Promise<void>
  /** A list of starts that petra has begun, with these lines. None of them has its run. */
  addList(id: string, name: string, lines: readonly JsonObject[]): Promise<void>
  events(): Promise<Array<{ type: string; actor: string; details: Record<string, unknown> }>>
  drop(): Promise<void>
}

export async function requestsWorld(): Promise<RequestsWorld> {
  const w = await basesWorld()
  const { store } = w.t
  await w.sql`insert into people (id, issuer, subject, email, name, created_at) values ('petra', 'https://id.example.com', 'petra', 'petra@acme.test', 'petra', now()) on conflict do nothing`
  const releaseId = await addTestRelease(store, AREA)
  const record = new StoredRunRecord({ store, clock: w.clock, keys: KEYS })
  const content = createContentChecks({ values: storedHiddenValues({ store, keys: KEYS }), policyOf: () => parseContentPolicy(undefined) })
  const memory = new MemoryDesk({ store, clock: w.clock, content, keys: KEYS })
  const keptParts = { store, clock: w.clock, content, keys: KEYS }
  const kept = new KeptDesk({ ...keptParts, shapeOf: async () => null })
  const keeps = new StoredKeptValues(keptParts)
  const lines: RequestsWorld['lines'] = []
  const log = { info: (event: string, details: Record<string, string | number>) => void lines.push([event, details]), warn: (event: string, details: Record<string, string | number>) => void lines.push([event, details]) }
  const deskParts: RequestDeskOptions = {
    store, clock: w.clock, keys: KEYS, timeZoneOf: () => 'Europe/Berlin', connectionsOf: async () => ['crm'], ring: () => {},
    erasable: async (area, asker, documents) => new Set((await w.bases.erasable(area, asker, documents)).map(documentKey)), ownersOf: async (_area, bases) => new Map(bases.map((id) => [id, RULES.owner])),
  }
  const workParts: RequestWorkOptions = { store, clock: w.clock, keys: KEYS, areas: () => [AREA], timeZoneOf: () => 'Europe/Berlin', memory, kept, bases: w.bases, log }
  const [desk, work] = [new RequestDesk(deskParts), new RequestWork(workParts)]
  let count = 0
  const world: RequestsWorld = {
    w, desk, work, lines, memory, kept,
    deskWith: (more) => new RequestDesk({ ...deskParts, ...more }),
    workWith: (more) => new RequestWork({ ...workParts, ...more }),
    round: (one = work) => one.workIn(AREA, new AbortController().signal),
    add: async (request = {}) =>
      (await desk.add(AREA, { key: Bun.randomUUIDv7(), what: 'delete', laws: ['ccpa'], came: todayIn('Europe/Berlin', w.clock.now()), by: 'letter', who: { name: 'Ada Example', contact: 'ada@example.test', texts: ['Ada Example', 'ada@example.test'] }, ...request }, PETRA)).number,
    get: async (number) => (await desk.get(AREA, number))!.request,
    version: async (number) => (await desk.get(AREA, number))!.request.version,
    finds: async (number, asker = asAda) =>
      (await desk.finds(AREA, number, { place: null, state: null, after: null, limit: 1000 }, asker))!.map(({ place, state, why, about, owner }) => {
        const what = about === null ? `of ${owner}` : about.in === 'case' ? about.where.join('+') : about.in === 'document' ? about.name : about.in === 'channel' ? about.name : about.in === 'memory' ? `entry ${about.entry}` : about.in === 'proposal' ? 'proposal' : about.in === 'message' ? about.address : about.in === 'question' ? about.question : about.in === 'entry' ? `${about.name}: ${about.entry}` : about.name
        return `${place} ${state}${why === null ? '' : ` ${why}`}: ${what}`
      }),
    async addCase(value, isOpen = false) {
      const runId = await addTestRun(store, AREA, { releaseId })
      const { caseId } = (await store.inArea(AREA, (tx) => getRun(tx, runId)))!
      const scope = { areaId: AREA, runId, caseId, releaseDigest: sha256('refunds 1.0.0') }
      await record.append(finished(scope, 'read', value))
      if (!isOpen) await w.sql`update runs set state = 'done', ended_at = ${w.clock.now()} where id = ${runId}`
      return scope
    },
    addMemory: (subject, texts) => store.inArea(AREA, async (tx) => {
      const { id } = (await holdMemory(tx, { package: 'refunds', agent: 'helper', field: 'customer', subjects: [subject], tryCase: null }, newMemoryId()))!
      const now = w.clock.now()
      for (const text of texts) await writeEntry(tx, id, { text, by: { person: 'petra', reason: 'It stands in the test.' }, at: now, until: new Date(now.getTime() + 300 * DAY) }, null)
      return id
    }),
    addProposal: (id, { runId, caseId }, text) => store.inArea(AREA, async (tx) => {
      const at = w.clock.now()
      await addMemoryProposal(tx, id, { id: `proposal-${++count}`, runId, requestKey: `ask-${count}`, caseId, kind: 'fact', text, sentence: text, place: '', said: sha256(text), keepMs: DAY, overAt: null, against: null, at, expiresAt: new Date(at.getTime() + 7 * DAY) })
    }),
    async addKept(scope, name, value) {
      const result = await keeps.change({ scope, package: 'refunds', workflow: 'refund', startedAt: w.clock.now().toISOString() }, { name, is: TEXT, key: null }, { way: 'set', value, keepMs: 30 * DAY, requestKey: `kept-${++count}`, observationIds: [], personalReads: [] })
      if ('refused' in result) throw new Error(result.says)
    },
    async addToList(scope, entry) {
      const result = await keeps.change({ scope, package: 'refunds', workflow: 'refund', startedAt: w.clock.now().toISOString() }, { name: 'seen', is: LIST, key: null }, { way: 'add', value: entry, keepMs: 30 * DAY, requestKey: `kept-${++count}`, observationIds: [], personalReads: [] })
      if ('refused' in result) throw new Error(result.says)
    },
    async addDocument(base, key, text) {
      await w.bases.make(AREA, ADA, { id: base, ...RULES }).catch((err: { code?: string }) => {
        if (err.code !== 'exists') throw err
      })
      await w.bases.change(AREA, EDDIE, base, { put: [{ key, text }], remove: [] })
      await w.read()
    },
    async addChannelPerson(id, name) {
      await w.sql`insert into channels (area_id, kind, state_at) values (${AREA}, 'chat', now()) on conflict do nothing`
      await w.sql`insert into channel_people (area_id, id, kind, outside_id, name, first_at, last_at) values (${AREA}, ${id}, 'chat', ${`T1/${id}`}, ${name}, now(), now())`
    },
    addMessage: (id, kept, began) => store.inArea(AREA, async (tx) => {
      const at = w.clock.now()
      await putTrigger(tx, { id: 'shop', package: 'refunds', workflow: 'refund', kind: 'event', settings: {}, nextAt: null, at })
      await addEventMessage(tx, 'shop', { id, at, size: 9, ...sealMessage(KEYS, AREA, id, { headers: {}, type: 'application/json', ...kept }) })
      await addEventArrival(tx, 'shop', {
        id: `arrival-${id}`, at, messageId: id, part: 1, event: 'order.returned', eventId: `what the shop calls ${id}`, outcome: began ? 'started' : 'refused', why: began ? null : 'mapping', place: null, field: null,
        status: began ? 202 : 422, times: 1, secret: 1, runId: began?.runId ?? null, cameAs: null, againOf: null, by: null, isExample: false,
      })
    }),
    addList: async (id, name, inputs) => {
      const { key, sealed } = newListKey(KEYS, AREA, id)
      await store.inArea(AREA, (tx) => addStartList(tx, {
        id, name, start: 'refunds.refund.by_hand', package: 'refunds', workflow: 'refund', madeBy: 'petra', madeAt: w.clock.now(), inTheirName: false, class: null, connections: null, columns: [], first: null, key: sealed,
        lines: inputs.map((input, n) => ({ line: n + 2, input: sealLine(key, AREA, id, n + 2, input), fields: [] })),
      }))
    },
    events: async () => (await store.inArea(AREA, (tx) => listAreaEvents(tx, { limit: 1000 }))).toReversed().map(({ type, actor, details }) => ({ type, actor: 'id' in actor ? actor.id : actor.kind, details: details as Record<string, unknown> })),
    drop: () => w.drop(),
  }
  return world
}
