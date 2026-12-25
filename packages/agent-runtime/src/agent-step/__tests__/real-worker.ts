/**
 * A program that runs agent steps with the real parts of the Runtime, as a process of its own: `bun real-worker.ts <settings
 * as JSON>`. It stops itself hard (SIGKILL) once for each run, at the step that the run's name says: `kept-3` right after the
 * result of the third durable step was kept, `lost-3` right before.
 *
 * Made up are the model behind the connection and the business system behind the gateway.
 */
import { SQL } from 'bun'
import { resolve } from 'node:path'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { readPackage } from '@nexgile/agent-spec/files'
import { createContentChecks, DEFAULT_CONTENT_POLICY, storedHiddenValues } from '../../content-checks/index.ts'
import type { ActionGateway, ActionResult, DurableContext, Json, RunScope } from '../../contracts/index.ts'
import { PostgresEngine } from '../../engine/index.ts'
import { createModelClient, dollarsFor, localSecrets, readModelSettings } from '../../models/index.ts'
import { InboxClockwork, PostgresQuestions } from '../../people/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { FolderObjects, openStore } from '../../store/index.ts'
import { agentRequests, runAgentStep } from '../index.ts'

export interface RealWorkerSettings {
  url: string
  folder: string
  /** The address of the made-up model. */
  model: string
  workerId: string
}

export const ALL_RUNS_ENDED = 'ended'
const PROGRAM = 'agent-step@1'
/** Made up, and the same for every process of the test. */
export const KEYS = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }

/** The agent of the example package, which may also ask two rules and book. */
export function examplePackage() {
  const folder = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/refund')
  const files = new Map(
    readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .filter((path) => statSync(resolve(folder, path)).isFile())
      .map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(resolve(folder, path)))] as const),
  )
  const result = readPackage(files)
  if (!result.ok) throw new Error(JSON.stringify(result.problems))
  const pkg = structuredClone(result.package.model)
  pkg.rules.goodwill = {
    ...pkg.rules['refund-allowed']!,
    id: 'goodwill',
    title: 'Goodwill',
    description: 'May this customer have the money all the same?',
    input: { type: 'object', properties: { invoiceId: { type: 'string' } }, required: ['invoiceId'] },
    output: { type: 'object', properties: { allowed: { type: 'boolean' } }, required: ['allowed'] },
    table: undefined,
    decided_by: 'role:finance-lead',
  }
  delete pkg.rules.goodwill.table
  Object.assign(pkg.agents['letter-reader']!, { mode: 'act', tools: ['read:get-invoice', 'rule:refund-allowed', 'rule:goodwill', 'action:book-refund'], max_tool_calls: 10 })
  return pkg
}

async function work(settings: RealWorkerSettings): Promise<void> {
  const clock = { now: () => new Date(), waitUntil: async (time: Date) => Bun.sleep(Math.max(0, time.getTime() - Date.now())) }
  const sql = new SQL(settings.url, { max: 4 })
  const objects = new FolderObjects(settings.folder)
  const store = await openStore({ url: settings.url, objects, allowOwner: true })
  const engine = new PostgresEngine({
    databaseUrl: settings.url, objects, workerId: settings.workerId, beatEveryMs: 50, deadAfterMs: 300, lookEveryMs: 50,
    // each stop hits the steps of all runs that are at work here
    maxInterruptions: 1_000,
  })
  const reading = readModelSettings({
    exchange_rates: { EUR: '1.10' },
    connections: { own: { kind: 'openai-compatible', address: settings.model, key: 'none' } },
    areas: { finance: { main: { connection: 'own', model: 'made-up', prices: { input: '3.00', output: '15.00' } } } },
  })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  const models = createModelClient({
    settings: () => reading.settings, secrets: localSecrets({}), network: { fetch: (input, init) => fetch(input, init), secrets: [] },
    reserveTested: async () => false, stops: { covering: async () => null }, tell: async () => {}, clock,
  })
  const record = new StoredRunRecord({ store, clock, keys: KEYS })
  const people = { store, record, engine, clock, log: { warn: () => {} } }
  const questions = new PostgresQuestions(people)
  // when the process dies between an answer and its signal, this one sends the signal again
  const clockwork = new InboxClockwork(people, { mail: null })
  const services = {
    models, record, questions,
    content: createContentChecks({ values: storedHiddenValues({ store, keys: KEYS }), policyOf: () => DEFAULT_CONTENT_POLICY }),
    gateway: bank(sql),
    stops: { covering: async () => null },
  }
  const { requestFor } = agentRequests({ dollarsFor: dollarsFor(reading.settings) })
  const pkg = examplePackage()

  engine.register(PROGRAM, async (ctx, input) => {
    const { scope, name } = input as unknown as { scope: RunScope; name: string }
    const request = requestFor({
      pkg, agentId: 'letter-reader', key: 'read-letter', scope, workflowId: 'refund', forPerson: null, observationIds: [], startedAt: '2027-01-04T09:00:00Z',
      input: { invoiceId: 'R-1', letter: 'My IBAN is DE89 3704 0044 0532 0130 00. I want my money back.' },
    })
    return (await runAgentStep(request, { ...services, ctx: mortal(ctx, name, sql) })) as unknown as Json
  })
  await engine.open()
  const runs = (await sql`select run_id, name, scope from trial_runs`) as Array<{ run_id: string; name: string; scope: Json }>
  await Promise.all(runs.map(({ run_id: runId, name, scope }) => engine.start({ runId, program: PROGRAM, input: { scope, name } })))

  for (;;) {
    const open = (await sql`select id from questions where state = 'open'`) as Array<{ id: string }>
    await clockwork.round()
    for (const { id } of open) await questions.answer({ areaId: 'finance', questionId: id, person: 'ada', answer: { allowed: true } })
    const [left] = await sql`select count(*)::int as runs from trial_runs t left join agent_engine_dbos.workflow_status s on s.workflow_uuid = t.run_id and s.status in ('SUCCESS', 'ERROR') where s.workflow_uuid is null`
    if (left.runs === 0) break
    await Bun.sleep(20)
  }
  console.log(ALL_RUNS_ENDED)
  await engine.close({ graceMs: 1_000 })
  await store.close()
  await sql.close()
}

/** A system that says what it is told, and writes down how often an action really happened. The key makes a second one the same. */
const bank = (sql: SQL): ActionGateway => ({
  async act({ scope, requestKey, tool }): Promise<ActionResult> {
    const receipt = `receipt of ${requestKey}`
    if (tool.kind === 'read') return { kind: 'done', output: { invoiceId: 'R-1', amount: '40.00', status: 'paid' }, receipt }
    await sql`insert into trial_bookings (run_id, request_key) values (${scope.runId}, ${requestKey}) on conflict (run_id, request_key) do update set asked = trial_bookings.asked + 1`
    return { kind: 'done', output: { refundId: 'F-1' }, receipt }
  },
})

/** The same context, in which the process dies once at the step that the name of the run says. */
function mortal(ctx: DurableContext, name: string, sql: SQL): DurableContext {
  const [when, at] = name.split('-')
  const dieHere = async (key: string, moment: string): Promise<void> => {
    if (when !== moment) return
    const [{ place }] = await sql`select count(*)::int as place from trial_steps where run_id = ${ctx.runId} and seq <= (select seq from trial_steps where run_id = ${ctx.runId} and key = ${key})`
    if (place !== Number(at)) return
    const first = await sql`insert into trial_deaths (run_id) values (${ctx.runId}) on conflict do nothing returning run_id`
    if (first.length > 0) process.kill(process.pid, 'SIGKILL')
  }
  return new Proxy(ctx, {
    get(target, field) {
      if (field !== 'step') {
        const value = Reflect.get(target, field, target) as unknown
        return typeof value === 'function' ? value.bind(target) : value
      }
      const step: DurableContext['step'] = async (key, work, options) => {
        const result = await target.step(
          key,
          async (attempt, signal) => {
            const done = await work(attempt, signal)
            await sql`insert into trial_steps (run_id, key) values (${ctx.runId}, ${key}) on conflict (run_id, key) do update set times = trial_steps.times + 1`
            await dieHere(key, 'lost')
            return done
          },
          options,
        )
        await dieHere(key, 'kept')
        return result
      }
      return step
    },
  })
}

if (import.meta.main) {
  await work(JSON.parse(process.argv[2]!) as RealWorkerSettings)
  process.exit(0)
}
