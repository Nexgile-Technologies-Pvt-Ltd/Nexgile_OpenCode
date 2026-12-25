/** A small company with a database of its own, a clock that only the test moves, and an engine that writes down what it is told. */
import { SQL } from 'bun'
import type { ApprovalRequest, Json, QuestionRequest } from '../../contracts/index.ts'
import { appendRunEvent, listRunEvents, sha256, type Kept, type RunEventRow } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { PostgresApprovals, PostgresQuestions, type PeopleDeps, type RecordInTx } from '../index.ts'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE

/** Who has which roles in `finance`. Sam starts the runs. */
const PEOPLE: Record<string, string[]> = {
  ada: ['finance-lead'],
  ben: ['finance-lead'],
  cora: ['finance-head'],
  sam: ['support', 'finance-lead'],
  otto: ['operator'],
  // lead and stand-in at the same time, in a role of their own
  dora: ['one-lead', 'one-head'],
  // an account without a role here
  nils: [],
}

export interface PeopleWorld {
  t: TestStore
  /** The owner's connection: for looking at rows, and for what an administrator does. */
  sql: SQL
  deps: PeopleDeps
  approvals: PostgresApprovals
  questions: PostgresQuestions
  clock: { at: number; now(): Date; forward(ms: number): void }
  /** What the runs were told. While `isDown` holds, telling fails. */
  engine: { told: Array<{ runId: string; name: string; signalId: string; value: Json }>; isDown: boolean; unknown: boolean; signal: PeopleDeps['engine']['signal'] }
  /** While it holds, no event can be written. */
  record: RecordInTx & { isDown: boolean }
  warnings: Array<{ event: string; details: unknown }>
  newRun(area?: string): Promise<string>
  give(person: string, role: string): Promise<void>
  take(person: string, role: string): Promise<void>
  events(runId: string): Promise<Array<{ type: string; actor: RunEventRow['actor']; details: { [name: string]: Json } }>>
  notices(aboutId: string): Promise<string[]>
  drop(): Promise<void>
}

const inline = (kept: Kept | undefined): Json => (kept !== undefined && 'inline' in kept ? kept.inline : null)

export async function peopleWorld(options: { connections?: number } = {}): Promise<PeopleWorld> {
  const t = await createTestStore({ connections: options.connections ?? 20, acquireTimeoutMs: 60_000 })
  const sql = new SQL(t.ownerUrl, { max: 2 })
  const releases: Record<string, string> = {}
  for (const area of ['finance', 'sales']) releases[area] = await addTestRelease(t.store, area)
  const clock = {
    at: Date.UTC(2027, 0, 4, 9),
    now: () => new Date(clock.at),
    forward(ms: number) {
      clock.at += ms
    },
  }
  const give = async (person: string, role: string, area = 'finance') => {
    await sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${area}, ${person}, ${role}, 'hand', 'test', now()) on conflict do nothing`
  }
  for (const [id, roles] of Object.entries(PEOPLE)) {
    await sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values (${id}, 'https://id.example.com', ${id}, ${`${id}@acme.test`}, ${id[0]!.toUpperCase() + id.slice(1)}, now(), now())`
    for (const role of roles) await give(id, role)
  }
  const engine: PeopleWorld['engine'] = {
    told: [],
    isDown: false,
    unknown: false,
    async signal(input) {
      if (engine.isDown) throw new Error('the engine does not answer')
      if (engine.unknown) throw Object.assign(new Error('no such run'), { name: 'UnknownRun' })
      if (engine.told.some(s => s.runId === input.runId && s.signalId === input.signalId)) return 'repeated'
      engine.told.push(input)
      return 'taken'
    },
  }
  // The rows are the real ones; RTM-8 puts the digests over them
  const record: PeopleWorld['record'] = {
    isDown: false,
    async append(tx, { scope, eventKey, actor, event }) {
      if (record.isDown) throw new Error('the record cannot be written')
      const { type, v, ...details } = event
      return await appendRunEvent(tx, scope.runId, eventKey, place => ({
        at: clock.now(), type, v, actor, releaseDigest: scope.releaseDigest, details: { inline: details as unknown as Json }, digest: sha256(`${place.previousDigest} ${JSON.stringify(event)}`),
      }))
    },
  }
  const warnings: PeopleWorld['warnings'] = []
  const deps: PeopleDeps = { store: t.store, record, engine, clock, log: { warn: (event, details) => void warnings.push({ event, details }) } }
  return {
    t, sql, deps, clock, engine, record, warnings, give,
    approvals: new PostgresApprovals(deps),
    questions: new PostgresQuestions(deps),
    newRun: (area = 'finance') => addTestRun(t.store, area, { releaseId: releases[area]! }),
    async take(person, role) {
      await sql`delete from area_roles where person_id = ${person} and role = ${role}`
    },
    async events(runId) {
      const rows = await t.store.inArea('finance', tx => listRunEvents(tx, runId))
      return rows.map(row => ({ type: row.type, actor: row.actor, details: inline(row.details) as { [name: string]: Json } }))
    },
    async notices(aboutId) {
      const rows = (await sql`select kind, person_id from notices where about_id = ${aboutId} order by created_at, kind, person_id`) as Array<{ kind: string; person_id: string }>
      return rows.map(row => `${row.kind} ${row.person_id}`)
    },
    async drop() {
      await sql.close()
      await t.drop()
    },
  }
}

export const digestOfText = (text: string): string => sha256(text)

/** A refund of 800 euros that a finance lead has to approve in 48 hours, and the head of finance after them. */
export function refundRequest(w: { clock: { at: number } }, runId: string, change: Partial<ApprovalRequest> = {}): ApprovalRequest {
  return {
    scope: { areaId: 'finance', runId, caseId: 'case-1', releaseDigest: 'a'.repeat(64) },
    requestKey: 'refund/1',
    digest: digestOfText('800.00'),
    actionId: 'book-refund',
    input: { invoiceId: 'INV-4711', amount: '800.00' },
    title: 'Book a refund of 800.00 EUR for invoice INV-4711',
    amount: { value: '800.00', currency: 'EUR' },
    effect: 'final',
    observationIds: ['obs-1'],
    askedBy: 'refund-above-500',
    excluded: ['sam'],
    twoPeople: false,
    people: { role: 'role:finance-lead', standInRole: 'role:finance-head', deadline: new Date(w.clock.at + 48 * HOUR).toISOString(), end: new Date(w.clock.at + 96 * HOUR).toISOString() },
    ...change,
  }
}

export function reasonQuestion(w: { clock: { at: number } }, runId: string, change: Partial<QuestionRequest> = {}): QuestionRequest {
  return {
    scope: { areaId: 'finance', runId, caseId: 'case-1', releaseDigest: 'a'.repeat(64) },
    requestKey: 'ask-reason',
    title: 'Why was it sent back?',
    text: 'The letter of the customer does not say it.',
    form: {
      type: 'object',
      properties: { reason: { type: 'string', enum: ['broken', 'other'] }, note: { type: 'string', maxLength: 20_000 }, photo: { type: 'string', format: 'file' } },
      required: ['reason'],
    },
    people: { role: 'role:support', standInRole: null, deadline: new Date(w.clock.at + 24 * HOUR).toISOString(), end: new Date(w.clock.at + 24 * HOUR).toISOString() },
    ...change,
  }
}

