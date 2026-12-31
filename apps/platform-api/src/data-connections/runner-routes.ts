/**
 * WIS-4 (#2366), on PLT-15's internal listener under its credential, workspace and rate-limit rules (schemas: `@nexgile/platform-client` internal/data.ts):
 *
 * POST /internal/v1/runner/data       runner.data      1,200 an hour per runner instance
 * POST /internal/v1/runner/data/ask   runner.dataAsk     600 an hour per runner instance
 *
 * The databases of the organisation, for the agents of a workspace. The workspace and the organisation come from the runner's credential, and the person from
 * the turn. That person must be in this workspace now and must have the right to ask, and gets what they would get on the page: the connections that are open for
 * them, only tables that may be seen, their own limits. The same function asks for the page and for a chat (ask.ts), so there is one check, one record and one
 * entry in the audit log. No password, address or account of a database is in an answer.
 *
 * The question ends when the runner goes away. The log has ids and numbers, never a statement, a name or a row.
 */
import type { OrgTx } from '@nexgile/db'
import { DATA_LIMITS, type ROUTES } from '@nexgile/platform-client'
import { DATA_LINES_TYPE, DATA_WAIT_MS, RUNNER_DATA_LIMITS, type RunnerData, type RunnerDataLine } from '@nexgile/platform-client/internal'
import { standingIn } from '../authz/own-roles.ts'
import { memberAllows } from '../authz/policy.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { Logger } from '../observability/logger.ts'
import { runnerPrincipal, runnerRoute } from '../modules/runners/control-handlers.ts'
import { personAt } from '../relay/systems/store.ts'
import { ask, estimate } from './ask.ts'
import { type DataEnv, dataEnv } from './env.ts'
import * as store from './store.ts'
import { stateOf } from './views.ts'

type Routes = typeof ROUTES

const NOTHING: RunnerData = { databases: [], tables: null, named: null }

/** This person is in this workspace now. One that is being deleted has nobody in it. */
async function isIn(tx: OrgTx, workspaceId: string, person: string): Promise<boolean> {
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

/** Lines while `run` takes, and its answer as the last one. Whoever reads them goes away: `run` is told, and nothing more is written. */
export function inLines(run: (signal: AbortSignal) => Promise<RunnerDataLine>, { signal, log, everyMs = DATA_WAIT_MS }: { signal: AbortSignal; log: Logger; everyMs?: number }): ReadableStream<Uint8Array> {
  const gone = new AbortController()
  const either = AbortSignal.any([signal, gone.signal])
  const encoder = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    async start(to) {
      const write = (line: RunnerDataLine) => { if (!either.aborted) to.enqueue(encoder.encode(`${JSON.stringify(line)}\n`)) }
      write({ line: 'wait' })
      const waits = setInterval(() => write({ line: 'wait' }), everyMs)
      // not awaited: the stream is given at once
      void run(either)
        .catch((error: unknown): RunnerDataLine => {
          if (!either.aborted) log.error('A question to a database could not be answered', { event: 'data.session_failed', err: error })
          return { line: 'no', why: 'failed' }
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

export function dataRunnerHandlers(deps: AppDeps, env: DataEnv = dataEnv(deps)): { [Id in 'runner.data' | 'runner.dataAsk']: HandlerDef<Routes[Id]> } {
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
          const rows = body.what === 'list' ? await store.connectionsFor(tx, who) : [await store.connectionNamed(tx, body.connection, who)].filter((row) => row !== null)
          if (rows.length === 0) return NOTHING
          const today = await store.readToday(tx, rows.map(({ id }) => id), who.userId, new Date(env.now()))
          const databases = rows.map((row): RunnerData['databases'][number] => ({
            name: row.name, about: row.about, system: row.system, state: stateOf(row), tables: row.tablesSeen, readAt: row.catalogueAt?.toISOString() ?? null,
            limits: { seconds: row.limits.seconds, rows: row.limits.rows, bytes: row.limits.bytes, dayBytes: row.limits.personDayBytes, usedToday: today.get(row.id)?.bytes ?? 0 },
          }))
          const [row] = rows
          if (body.what === 'list' || !row) return { databases, tables: null, named: null }
          if (body.table !== undefined) {
            const found = await store.tablesCalled(tx, row.id, body.table, RUNNER_DATA_LIMITS.sameName)
            return { databases, tables: null, named: found.map(({ schema, name, kind, about, rows: count, columns, hidden }) => ({ schema, name, kind, about, rows: count, hidden: Object.keys(hidden).length, columns: columns.map((column) => ({ name: column.name, type: column.type, about: column.about, shown: hidden[column.name] ?? 'all' })) })) }
          }
          const items = await store.pageOfTables(tx, row.id, { isAsked: true, limit: RUNNER_DATA_LIMITS.tables + 1, ...(body.query ? { query: body.query } : {}) })
          return { databases, tables: { schemas: await store.schemasOf(tx, row.id, true), items: items.slice(0, RUNNER_DATA_LIMITS.tables).map(({ state: _, ...table }) => table), isMore: items.length > RUNNER_DATA_LIMITS.tables }, named: null }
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
        const run = async (signal: AbortSignal): Promise<RunnerDataLine> => {
          if (!env.isOn(orgId)) return { line: 'no', why: 'off' }
          const found = await deps.db.withOrg(orgId, async (tx) => {
            const who = await askerIn(tx, workspaceId, body.personId)
            return who && { who, row: await store.connectionNamed(tx, body.connection, who) }
          }, { name: 'data.session_asks' })
          if (!found) return { line: 'no', why: 'no_right' }
          if (!found.row) return { line: 'no', why: 'no_connection' }
          const of = { orgId, connectionId: found.row.id, ...found.who, statement: body.statement }
          try {
            if (body.isEstimate) return { line: 'estimate', estimate: await estimate(env, of, signal) }
            const { question, answer } = await ask(env, { ...of, questionId: body.id, workspaceId, sessionId: body.sessionId, title: body.title ?? body.statement.trim().replace(/\s+/g, ' ').slice(0, DATA_LIMITS.titleChars), isHere: (tx) => isIn(tx, workspaceId, body.personId) }, signal)
            ctx.log.info('A session asked a database', { event: 'data.session_asked', org_id: orgId, workspace_id: workspaceId, runner_instance_id: runnerInstanceId, connection_id: of.connectionId, question_id: body.id, state: question.state, reason: question.reason, rows: question.rows, ms: question.ms })
            const { id, state, reason, message, statedBytes, readBytes, usd, ms, at } = question
            return { line: 'answer', answer: { id, state, reason, message, statedBytes, readBytes, usd, ms, at: at.toISOString(), rows: answer } }
          } catch (error) {
            // it was deleted, or closed for this person, between the two steps
            if (error instanceof ApiError && error.code === 'not_found') return { line: 'no', why: 'no_connection' }
            throw error
          }
        }
        return { contentType: DATA_LINES_TYPE, body: inLines(run, { signal: ctx.signal, log: ctx.log }) }
      },
    },
  }
}
