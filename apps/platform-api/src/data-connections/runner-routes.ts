/**
 * WIS-4 (#2366), on PLT-15's internal listener under its credential, workspace and rate-limit rules (schemas: `@nexgile/platform-client` internal/data.ts):
 *
 * POST /internal/v1/runner/data       runner.data      1,200 an hour per runner instance
 * POST /internal/v1/runner/data/ask   runner.dataAsk     600 an hour per runner instance
 * POST /internal/v1/runner/data/note  runner.dataNote    120 an hour per runner instance (WIS-5)
 *
 * The databases of the organisation, for the agents of a workspace. The workspace and the organisation come from the runner's credential, and the person from
 * the turn. That person must be in this workspace now and must have the right to ask, and gets what they would get on the page: the connections that are open for
 * them, only tables that may be seen, their own limits. The same function asks for the page and for a chat (ask.ts), so there is one check, one record and one
 * entry in the audit log. No password, address or account of a database is in an answer.
 *
 * WIS-5 (docs/cloud/data-questions.md): with a table, a question or an answer come the notes that people wrote about it, those that they kept and no other. An
 * agent can propose one, in the name of the person; it is given to nobody before a person took it over.
 *
 * The question ends when the runner goes away. The log has ids and numbers, never a statement, a name or a row.
 */
import { wordsOf } from '@nexgile/agent-ontology/sayings'
import type { OrgTx } from '@nexgile/db'
import { DATA_LIMITS, DATA_NOTE_LIMITS, type DataNoteAbout, type DataReason, type DataState, type DataTableName, type ROUTES } from '@nexgile/platform-client'
import { DATA_LINES_TYPE, DATA_WAIT_MS, RUNNER_DATA_LIMITS, type RunnerData, type RunnerDataLine, type RunnerDataNote, type RunnerDataProposed } from '@nexgile/platform-client/internal'
import { memberNow, standingIn } from '../authz/own-roles.ts'
import { memberAllows } from '../authz/policy.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { Logger } from '../observability/logger.ts'
import { runnerPrincipal, runnerRoute } from '../modules/runners/control-handlers.ts'
import { mapFor, type MapForNotes, meaningsOn } from '../company-map/notes/meanings.ts'
import { askableTables } from '../company-map/across/map.ts'
import { personAt } from '../relay/systems/store.ts'
import { ask, estimate } from './ask.ts'
import { type DataEnv, dataEnv, isThere } from './env.ts'
import { aboutWithDays } from './how-it-stood.ts'
import { countNotes, fits, insertNote, type KeptNote, notesFor, sameNote } from './notes.ts'
import { isHeardOutside } from './rows-of-person.ts'
import { costOf, ofTheDay } from './steps.ts'
import * as store from './store.ts'
import { stateOf } from './views.ts'

type Routes = typeof ROUTES

const NOTHING: RunnerData = { databases: [], tables: null, named: null, notes: null, map: null }
/**
 * What a runner of an older release hears in place of the reasons that came after it: with one that it does not know it would take the whole answer for a broken one, and its agent would ask
 * again. The sentence says what it is, for a runner of today too. `__tests__/before.test.ts` holds the reasons that each runner knows.
 */
const AS_BEFORE: Partial<Record<DataReason, DataReason>> = {
  calls: 'bytes', hour: 'too_many_at_once', people_only: 'too_many_at_once',
  rows_not_set: 'no_right', rows_no_value: 'no_right', rows_nobody: 'no_right', rows_others_read: 'no_right', rows_own_account: 'no_right',
}
export const forRunner = <T extends { reason: DataReason | null }>(answer: T): T => ({ ...answer, reason: answer.reason && (AS_BEFORE[answer.reason] ?? answer.reason) })
/** The same for a state that it does not know: nobody can ask it, and under Settings stands why. */
export const stateForRunner = (state: DataState): DataState => (state === 'confirm' ? 'failing' : state)
const nameOf = ({ schema, name }: DataTableName): string => `${schema}.${name}`

export const noteFor = ({ id, schema, table, term, note, person, at, entry, stopped, fits: isFit }: KeptNote & { fits: boolean }): RunnerDataNote => ({
  id, kind: term === null ? 'table' : 'term', about: term ?? (schema === null ? table! : nameOf({ schema, name: table! })), note, by: person, at: at.toISOString(), fits: isFit, ...(entry !== undefined && { entry }), ...(stopped !== undefined && { stopped }),
})
/** What people wrote about these tables and about the words of a question. */
async function notesOn(tx: OrgTx, map: MapForNotes | null, connectionId: string, of: { question?: string; tables?: readonly DataTableName[] }): Promise<{ items: RunnerDataNote[]; isMore: boolean }> {
  const all = await meaningsOn(tx, map, connectionId)
  const items = notesFor(all, { ...of, most: RUNNER_DATA_LIMITS.notes })
  // what the map says of other sources is no reason to ask once more here
  return { items: items.map(noteFor), isMore: items.length === RUNNER_DATA_LIMITS.notes && all.length > RUNNER_DATA_LIMITS.notes }
}
/** Only those that are about them. */
async function fitting(tx: OrgTx, map: MapForNotes | null, connectionId: string, { question = '', tables = [] }: { question?: string; tables?: readonly DataTableName[] }): Promise<{ items: RunnerDataNote[]; isMore: boolean }> {
  const words = wordsOf(question)
  const all = (await meaningsOn(tx, map, connectionId)).filter((note) => fits(note, { words, tables }))
  return { items: all.slice(0, RUNNER_DATA_LIMITS.notes).map((note) => noteFor({ ...note, fits: true })), isMore: all.length > RUNNER_DATA_LIMITS.notes }
}

/** This person is in this workspace now. One that is being deleted has nobody in it. */
export async function isIn(tx: OrgTx, workspaceId: string, person: string): Promise<boolean> {
  if (!(await personAt(tx, workspaceId, person))) return false
  const [there] = await tx.named('data.workspace_there')<{ id: string }>`
    select id from workspaces where org_id = ${tx.orgId} and id = ${workspaceId} and desired_state <> 'deleted' and state not in ('deleting', 'deleted')`
  return there !== undefined
}

/** Who asks, as the page knows them. Null: they are not in this workspace, or may not ask a database. */
async function askerIn(tx: OrgTx, workspaceId: string, person: string): Promise<{ userId: string; manages: boolean } | null> {
  if (!(await isIn(tx, workspaceId, person))) return null
  const standing = await standingIn(tx, person)
  return standing && memberAllows(standing, 'data.ask') ? { userId: person, manages: memberAllows(standing, 'data.manage') } : null
}

/** ACR-9: a program began the turn in the name of this person, who does not wait for it (`packages/server-core` databases.ts). */
export const isOfProgram = (from: readonly string[] | undefined): boolean => from?.some((one) => one.startsWith('start:')) ?? false

const WAIT = { line: 'wait' } as const
const FAILED = { line: 'no', why: 'failed' } as const
/** Lines while `run` takes, and its answer as the last one. Whoever reads them goes away: `run` is told, and nothing more is written. */
export function inLines<Line extends { line: string }>(run: (signal: AbortSignal) => Promise<Line>, { signal, log, everyMs = DATA_WAIT_MS }: { signal: AbortSignal; log: Logger; everyMs?: number }): ReadableStream<Uint8Array> {
  const gone = new AbortController()
  const either = AbortSignal.any([signal, gone.signal])
  const encoder = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    async start(to) {
      const write = (line: Line | typeof WAIT | typeof FAILED) => { if (!either.aborted) to.enqueue(encoder.encode(`${JSON.stringify(line)}\n`)) }
      write(WAIT)
      const waits = setInterval(() => write(WAIT), everyMs)
      // not awaited: the stream is given at once
      void run(either)
        .catch((error: unknown) => {
          if (!either.aborted) log.error('A question to a database could not be answered', { event: 'data.session_failed', err: error })
          return FAILED
        })
        .then((last) => {
          clearInterval(waits)
          write(last)
          if (!gone.signal.aborted) to.close()
        })
    },
    cancel() {
      gone.abort()
    },
  })
}

export function dataRunnerHandlers(deps: AppDeps, env: DataEnv = dataEnv(deps)): { [Id in 'runner.data' | 'runner.dataAsk' | 'runner.dataNote']: HandlerDef<Routes[Id]> } {
  return {
    'runner.data': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 1_200, windowSeconds: 3600 },
      audit: { none: 'it changes nothing: a session sees which databases its person may ask, and what is in them' },
      async handle(ctx, { body }): Promise<RunnerData> {
        const { orgId, homeWorkspaceId: workspaceId } = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        if (!env.isOn(orgId)) return NOTHING
        return deps.db.withOrg(orgId, async (tx) => {
          const who = await askerIn(tx, workspaceId, body.personId)
          if (!who) return NOTHING
          const rows = (body.what === 'list' ? await store.connectionsFor(tx, who) : [await store.connectionNamed(tx, body.connection, who)]).filter((row) => row !== null && isThere(env, orgId, row)) as store.ConnectionRow[]
          if (rows.length === 0) return NOTHING
          const today = await store.readToday(tx, rows.map(({ id }) => id), who.userId, new Date(env.now()))
          const databases = rows.map((row): RunnerData['databases'][number] => ({
            name: row.name, about: row.about, system: row.system, state: stateForRunner(stateOf(row)), tables: row.tablesSeen, readAt: row.catalogueAt?.toISOString() ?? null,
            limits: { seconds: row.limits.seconds, rows: row.limits.rows, bytes: row.limits.bytes, dayBytes: row.limits.personDayBytes, usedToday: ofTheDay(today.get(row.id)?.bytes ?? 0, { ...row, manages: who.manages }) },
          }))
          const [row] = rows
          if (body.what === 'list' || !row) return { databases, tables: null, named: null, notes: null, map: await mapOf(tx, who.userId) }
          const map = await mapFor(tx, env.mapIsOn(orgId), who.userId, env.now())
          if (body.what === 'notes') return { databases, tables: null, named: null, notes: await notesOn(tx, map, row.id, { question: body.question }), map: null }
          if (body.table !== undefined) {
            const found = await store.tablesCalled(tx, row.id, body.table, RUNNER_DATA_LIMITS.sameName)
            return { databases, tables: null, named: found.map(({ schema, name, kind, about, rows: count, columns, hidden, state, primaryKey }) => ({ schema, name, kind, about: aboutWithDays({ name, about, columns, hidden, primaryKey }), rows: state === 'own_rows' ? null : count, hidden: Object.keys(hidden).length, columns: columns.map((column) => ({ name: column.name, type: column.type, about: column.about, shown: hidden[column.name] ?? 'all' })) })), notes: await fitting(tx, map, row.id, { tables: found }), map: null }
          }
          const items = await store.pageOfTables(tx, row.id, { isAsked: true, limit: RUNNER_DATA_LIMITS.tables + 1, ...(body.query ? { query: body.query } : {}) })
          return { databases, tables: { schemas: await store.schemasOf(tx, row.id, true), items: items.slice(0, RUNNER_DATA_LIMITS.tables).map(({ state: _, ...table }) => table), isMore: items.length > RUNNER_DATA_LIMITS.tables }, named: null, notes: await notesOn(tx, map, row.id, { question: body.query ?? '' }), map: null }
        }, { name: 'data.of_session' })
      },
    },
    'runner.dataAsk': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 600, windowSeconds: 3600 },
      audit: { none: 'every question is written there with what became of it, in the name of the person (data.asked)' },
      async handle(ctx, { body }) {
        const { orgId, homeWorkspaceId: workspaceId, runnerInstanceId } = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const chatId = body.chatId ?? body.sessionId
        const run = async (signal: AbortSignal): Promise<RunnerDataLine> => {
          if (!env.isOn(orgId)) return { line: 'no', why: 'off' }
          const found = await deps.db.withOrg(orgId, async (tx) => {
            const who = await askerIn(tx, workspaceId, body.personId)
            return who && { who, row: await store.connectionNamed(tx, body.connection, who), isForOthers: await isHeardOutside(tx, { workspaceId, chatId, from: body.from ?? [] }) }
          }, { name: 'data.session_asks' })
          if (!found) return { line: 'no', why: 'no_right' }
          if (!found.row || !isThere(env, orgId, found.row)) return { line: 'no', why: 'no_connection' }
          const of = { orgId, connectionId: found.row.id, ...found.who, workspaceId, sessionId: body.sessionId, chatId, isForOthers: found.isForOthers, isProgram: isOfProgram(body.from), statement: body.statement }
          try {
            if (body.isEstimate) return { line: 'estimate', estimate: forRunner(await estimate(env, of, signal)) }
            const { question, answer } = await ask(env, { ...of, questionId: body.id, title: body.title ?? body.statement.trim().replace(/\s+/g, ' ').slice(0, DATA_LIMITS.titleChars), isHere: (tx) => isIn(tx, workspaceId, body.personId) }, signal)
            ctx.log.info('A session asked a database', { event: 'data.session_asked', org_id: orgId, workspace_id: workspaceId, runner_instance_id: runnerInstanceId, connection_id: of.connectionId, question_id: body.id, state: question.state, reason: question.reason, rows: question.rows, ms: question.ms })
            const { id, state, reason, message, ms, at, tables } = question
            return { line: 'answer', answer: forRunner({ id, state, reason, message, ...costOf(question, found.who.manages), ms, at: at.toISOString(), rows: answer, tables: tables.slice(0, 200), notes: await notesOfQuestion(orgId, question, found.who.userId) }) }
          } catch (error) {
            // it was deleted, or closed for this person, between the two steps
            if (error instanceof ApiError && error.code === 'not_found') return { line: 'no', why: 'no_connection' }
            throw error
          }
        }
        return { contentType: DATA_LINES_TYPE, body: inLines(run, { signal: ctx.signal, log: ctx.log }) }
      },
    },
    'runner.dataNote': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 120, windowSeconds: 3600 },
      audit: { none: 'the handler writes the audit row in the transaction of the change, in the name of the person (data.note_added)' },
      async handle(ctx, { body }): Promise<RunnerDataProposed> {
        const { orgId, homeWorkspaceId: workspaceId } = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        if (!env.isOn(orgId)) return { result: 'off', state: null }
        return deps.db.withOrg(orgId, async (tx): Promise<RunnerDataProposed> => {
          const who = await askerIn(tx, workspaceId, body.personId)
          if (!who) return { result: 'no_right', state: null }
          const row = await store.connectionNamed(tx, body.connection, who)
          if (!row || !isThere(env, orgId, row)) return { result: 'no_connection', state: null }
          await store.lockConnection(tx, row.id)
          let about: DataNoteAbout
          if ('term' in body.about) about = body.about
          else {
            const [table, another] = await store.tablesCalled(tx, row.id, body.about.table, 2)
            if (!table) return { result: 'no_table', state: null }
            if (another) return { result: 'several_tables', state: null }
            about = { schema: table.schema, table: table.name }
          }
          const same = await sameNote(tx, row.id, about, body.note)
          if (same) return { result: 'there', state: same.state }
          const { kept, proposed } = await countNotes(tx, row.id, true)
          if (proposed >= DATA_NOTE_LIMITS.proposed || kept >= DATA_NOTE_LIMITS.notes) return { result: 'full', state: null }
          const id = Bun.randomUUIDv7()
          await insertNote(tx, { id, connectionId: row.id, about, note: body.note, state: 'proposed', personId: who.userId, workspaceId, sessionId: body.sessionId, at: new Date(env.now()) })
          await env.audit.record({
            action: 'data.note_added', orgId, actor: { type: 'user', id: who.userId }, target: { type: 'data_connection', id: row.id }, outcome: 'success',
            details: { connection: row.name, note: id, about: 'term' in about ? 'term' : 'table', from_agent: true },
          }, tx)
          return { result: 'proposed', state: 'proposed' }
        }, { name: 'data.propose_note' })
      },
    },
  }

  /** Whether this person can ask with the company map (company-map/across/runner-routes.ts), so that a chat is offered its tools. */
  async function mapOf(tx: OrgTx, userId: string): Promise<RunnerData['map']> {
    const standing = env.mapIsOn(tx.orgId) ? await memberNow(tx, userId) : null
    const tables = standing === null ? 0 : await askableTables(tx, { userId, standing, isPerson: false }, env.now())
    return tables === 0 ? null : { tables }
  }

  /** What people say about the tables of a question and about the words of its title. An answer is given also when they cannot be read. */
  async function notesOfQuestion(orgId: string, { connectionId, title, tables }: store.QuestionRow, userId: string): Promise<RunnerDataNote[]> {
    try {
      return await deps.db.withOrg(orgId, async (tx) => (await fitting(tx, await mapFor(tx, env.mapIsOn(orgId), userId, env.now()), connectionId, { question: title, tables: await store.tablesNamed(tx, connectionId, tables) })).items, { name: 'data.notes_of_question' })
    } catch (error) {
      deps.logger.warn('The notes for a question could not be read', { event: 'data.notes_failed', org_id: orgId, connection_id: connectionId, err: error })
      return []
    }
  }
}
