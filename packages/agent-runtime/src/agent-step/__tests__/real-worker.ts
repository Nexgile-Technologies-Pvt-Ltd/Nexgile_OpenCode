/**
 * A program that runs agent steps with the real parts of the Runtime, as a process of its own: `bun real-worker.ts <settings
 * as JSON>`. It stops itself hard (SIGKILL) once for each run, at the step that the run's name says: `kept-3` right after the
 * result of the third durable step was kept, `lost-3` right before.
 *
 * Made up are the model behind the connection, the business system behind the gateway, the policies and the stops.
 */
import { SQL } from 'bun'
import { resolve } from 'node:path'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { readPackage } from '@nexgile/agent-spec/files'
import { ProcessBoxes } from '../../box/testing/index.ts'
import { StoredCalculations } from '../../calculations/index.ts'
import { CodeDesk } from '../../code/index.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, type MeaningFinder, storedHiddenValues } from '../../content-checks/index.ts'
import type { DurableContext, Json, RunScope, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import type { Printer } from '../../documents/index.ts'
import { PostgresEngine } from '../../engine/index.ts'
import { Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { attemptEvents, Gateway, StoredFacts, StoredRulesInUse } from '../../gateway/index.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { createModelClient, dollarsFor, localSecrets, readModelSettings } from '../../models/index.ts'
import { StoredObservations } from '../../observations/index.ts'
import { InboxClockwork, PostgresApprovals, PostgresQuestions, StoredCaseFiles, StoredFilesToSend } from '../../people/index.ts'
import { createPictureModels, type PictureModels } from '../../pictures/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { StoredStops } from '../../stops/index.ts'
import { FolderObjects, openStore, sha256 } from '../../store/index.ts'
import { StoredAgentMemory } from '../../agent-memory/index.ts'
import { StoredSourceAnswers } from '../../knowledge/index.ts'
import { letsAllThrough, PICTURE_KEY } from '../../testing/index.ts'
import { StoredBudgets, StoredRights } from '../../teams/index.ts'
import { StoredWrittenFiles, type WrittenFiles } from '../../written-files/index.ts'
import { agentRequests, runAgentStep } from '../index.ts'

export interface RealWorkerSettings {
  url: string
  folder: string
  /** The address of the made-up model. */
  model: string
  workerId: string
  /** When the test began. The clock of all processes starts there, on the day of `STARTED_AT`. */
  began: number
  /** The agent may also calculate with code. Its programs run as processes of this machine. */
  calculates?: boolean
  /** The agent may also write files. */
  writesFiles?: boolean
  /**
   * The agent may also have pictures made, by the provider at this address. Then `drawn-2` is right after the second answer of the provider has come, and
   * `saved-2` right after the second pictures are kept, before anybody knows of them.
   */
  draws?: string
}

export const ALL_RUNS_ENDED = 'ended'
const PROGRAM = 'agent-step@1'
/** The example is valid from 2027 on. */
export const STARTED_AT = new Date('2027-01-04T09:00:00Z')
/** The ledger waits 70 seconds until a call that nobody finished cannot be at work any more. Here they pass in less than 3. */
const TIMES_FASTER = 25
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
  // 600 euros need a yes, and 37 runs of one agent fit into a day
  pkg.actions['book-refund']!.limit = [{ sum_of: '${input.amount}', currency: 'EUR', max: '100000.00', per: 'day', for: 'agent' }]
  return pkg
}

async function work(settings: RealWorkerSettings): Promise<void> {
  const now = () => new Date(STARTED_AT.getTime() + (Date.now() - settings.began) * TIMES_FASTER)
  const waitUntil = async (time: Date, signal?: AbortSignal) => {
    while (now() < time && !signal?.aborted) await Bun.sleep(5)
    signal?.throwIfAborted()
  }
  const clock = { now, waitUntil }
  const sql = new SQL(settings.url, { max: 4 })
  const objects = new FolderObjects(settings.folder)
  const store = await openStore({ url: settings.url, objects, allowOwner: true })
  const engine = new PostgresEngine({
    databaseUrl: settings.url, objects, clock, workerId: settings.workerId, beatEveryMs: 50, deadAfterMs: 300, lookEveryMs: 50,
    // each stop hits the steps of all runs that are at work here
    maxInterruptions: 1_000,
  })
  const reading = readModelSettings({
    exchangeRates: { EUR: '1.10' },
    connections: {
      own: { kind: 'openai-compatible', address: settings.model, key: 'none' },
      ...(settings.draws !== undefined && { drawing: { kind: 'openai-compatible', address: settings.draws, key: { env: 'KEY' } } }),
    },
    areas: {
      finance: { main: { connection: 'own', model: 'made-up', prices: { input: '3.00', output: '15.00' } }, ...(settings.draws !== undefined && { picture: { connection: 'drawing', model: 'made-up-image-1', pictures: { price: '0.05' } } }) },
    },
  })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  const models = createModelClient({
    settings: () => reading.settings, secrets: localSecrets({}), network: { fetch: (input, init) => fetch(input, init), secrets: [] },
    reserveTested: async () => false, stops: { covering: async () => null }, tell: async () => {}, clock,
  })
  const record = new StoredRunRecord({ store, clock, keys: KEYS })
  const people = { store, record, engine, clock, content: letsAllThrough, log: { warn: () => {} } }
  const [questions, approvals] = [new PostgresQuestions(people), new PostgresApprovals(people)]
  // when the process dies between an answer and its signal, this one sends the signal again
  const clockwork = new InboxClockwork(people, { mail: null })
  const pkg = examplePackage()
  // each stop cuts off the calls of all runs that are at work here, and such a call counts with the most that it can have cost
  if (settings.writesFiles) pkg.agents['letter-reader']!.max_tool_calls = 11
  pkg.agents['letter-reader']!.budget = { money: { amount: '100.00', currency: 'EUR' } }
  // nobody is named here, and the real finder would begin anew in each process
  const nobody = { find: async (texts: readonly string[]) => texts.map(() => []) } as unknown as MeaningFinder
  const content = createContentChecks({ values: storedHiddenValues({ store, keys: KEYS }), policyOf: () => DEFAULT_CONTENT_POLICY, meanings: nobody })
  const stops = { covering: async () => null }
  const finance = madeUpFinance(sql, now)
  const rights = new StoredRights({ store, clock })
  const facts = new StoredFacts(store)
  const rules = new StoredRulesInUse({ facts, releases: { open: async () => pkg, active: async () => pkg }, clock })
  const gateway = new Gateway({
    packages: { load: async () => pkg, active: async () => pkg },
    facts,
    policy: { decide: async () => ({ allowed: true, decidedBy: [{ id: 'refunds-may', file: 'policies/refund.cedar' }], errors: [] }) },
    ledger: new PostgresLedger({ store, now, onChange: attemptEvents(record, store) }),
    observations: new StoredObservations({ store, keys: KEYS }),
    connectors: { of: async () => finance },
    rights,
    content, stops, approvals, record, clock, log: { warn: () => {} },
  })
  const boxes = new ProcessBoxes()
  const desk = new CodeDesk({ store, clock, record, content, stops: new StoredStops({ store, record, clock }), boxes, isHere: () => true })
  const files = new Files({ store, keys: KEYS, clock, rulesOf: () => USUAL_FILE_RULES, onError: (error) => console.error(error) })
  if (settings.calculates) pkg.agents['letter-reader']!.calculate = { seconds: 20 }
  if (settings.writesFiles) pkg.agents['letter-reader']!.write_files = {
    kinds: ['md', 'pdf', 'html'],
    data: [{ id: 'turnover', name: 'Turnover', shape: { type: 'object', properties: { month: { type: 'string', format: 'date' }, total: { type: 'string', format: 'decimal' } }, required: ['month', 'total'] } }],
  }
  if (settings.draws !== undefined) pkg.agents['letter-reader']!.write_files = { kinds: ['picture'] }
  const pictureModels = createPictureModels({
    settings: () => reading.settings, secrets: localSecrets({ KEY: PICTURE_KEY }), network: { fetch: (input, init) => fetch(input, init), secrets: [] }, clock, stops, isOn: () => true, tell: async () => {},
  })
  const writtenFiles = new StoredWrittenFiles({ store, keys: KEYS, clock, files, given: new StoredFilesToSend({ store, keys: KEYS, texts: new StoredCaseFiles({ store, keys: KEYS }), rulesFor: async () => 'nothing' }), isOn: () => true, office: null, printer: printsItsDigest })
  const services = { writtenFiles, calculations: new StoredCalculations({ desk, store, keys: KEYS, clock, files, observations: new StoredObservations({ store, keys: KEYS }) }), models, record, questions, content, stops, gateway, rules, rights, budgets: new StoredBudgets({ store, clock }), sources: new StoredSourceAnswers({ store, clock }), files: new StoredCaseFiles({ store, keys: KEYS }), memory: new StoredAgentMemory({ store, clock, content, keys: KEYS }) }
  const { requestFor } = agentRequests({ dollarsFor: dollarsFor(reading.settings) })

  engine.register(PROGRAM, async (ctx, input) => {
    const { scope, name } = input as unknown as { scope: RunScope; name: string }
    const request = requestFor({
      pkg, agentId: 'letter-reader', key: 'read-letter', scope, workflowId: 'refund', forPerson: null, observationIds: [], startedAt: STARTED_AT.toISOString(),
      input: { invoiceId: `R-${name}`, letter: 'My IBAN is DE89 3704 0044 0532 0130 00. I want my money back.' },
    })
    return (await runAgentStep(request, { ...services, ...(settings.draws !== undefined && mortalPictures({ pictureModels, writtenFiles }, name, scope.runId, sql)), ctx: mortal(ctx, name, sql) })) as unknown as Json
  })
  await engine.open()
  const runs = (await sql`select run_id, name, scope from trial_runs`) as Array<{ run_id: string; name: string; scope: Json }>
  await Promise.all(runs.map(({ run_id: runId, name, scope }) => engine.start({ runId, program: PROGRAM, input: { scope, name } })))

  for (;;) {
    const ids = async (rows: Promise<unknown>) => ((await rows) as Array<{ id: string }>).map(({ id }) => id)
    const [asked, wanted] = [await ids(sql`select id from questions where state = 'open'`), await ids(sql`select id from approvals where state = 'open'`)]
    await clockwork.round()
    for (const questionId of asked) await questions.answer({ areaId: 'finance', questionId, person: 'ada', answer: { allowed: true } })
    for (const approvalId of wanted) await approvals.decide({ areaId: 'finance', approvalId, person: 'ada', answer: 'yes', reason: null })
    const [left] = await sql`select count(*)::int as runs from trial_runs t left join agent_engine_dbos.workflow_status s on s.workflow_uuid = t.run_id and s.status in ('SUCCESS', 'ERROR') where s.workflow_uuid is null`
    if (left.runs === 0) break
    await Bun.sleep(20)
  }
  console.log(ALL_RUNS_ENDED)
  await engine.close({ graceMs: 1_000 })
  await store.close()
  await sql.close()
}

/** A program that prints, as far as a run sees it. */
const printsItsDigest: Printer = { print: async (_type, bytes) => ({ ok: true, pdf: new TextEncoder().encode(`%PDF-1.7 of ${sha256(bytes)}`) }) }

/** Keeps each refund under the key of the call, and how often it was asked for it. It holds its data beside the process, as a real one does. */
function madeUpFinance(sql: SQL, now: () => Date): ToolConnector {
  const done = (output: Json): ToolOutcome => ({ kind: 'done', output, at: now().toISOString(), version: null, more: false, notes: [] })
  return {
    kind: 'http',
    async read({ operation, input }) {
      if (operation.path !== '/refunds') return done({ invoiceId: input.invoiceId!, amount: '600.00', status: 'paid' })
      const [refund] = await sql`select count(*)::int as booked from trial_bookings where invoice = ${input.invoiceId}`
      return done(refund.booked > 0 ? { refundId: `F-${String(input.invoiceId)}`, status: 'booked' } : { status: 'none' })
    },
    async write({ input, key }) {
      await sql`insert into trial_bookings (invoice, key) values (${input.invoiceId}, ${key}) on conflict (key) do update set asked = trial_bookings.asked + 1`
      return done({ refundId: `F-${String(input.invoiceId)}` })
    },
  }
}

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
          async (attempt, signal, interrupted) => {
            const done = await work(attempt, signal, interrupted)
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

/** The same model and files, in which the process dies once inside of a step: `drawn` and `saved` of `RealWorkerSettings.draws`. */
function mortalPictures({ pictureModels, writtenFiles }: { pictureModels: PictureModels; writtenFiles: WrittenFiles }, name: string, runId: string, sql: SQL): { pictureModels: PictureModels; writtenFiles: WrittenFiles } {
  const [when, at] = name.split('-')
  const dieHere = async (moment: 'drawn' | 'saved'): Promise<void> => {
    if (when !== moment) return
    // one after the other, and another process may have made those before
    const [{ before }] = await sql`select count(*)::int as before from trial_steps where run_id = ${runId} and key like '%/tool-%'`
    if (before + 1 !== Number(at)) return
    const first = await sql`insert into trial_deaths (run_id) values (${runId}) on conflict do nothing returning run_id`
    if (first.length > 0) process.kill(process.pid, 'SIGKILL')
  }
  return {
    pictureModels: {
      of: (...args) => pictureModels.of(...args),
      async make(...args) {
        const made = await pictureModels.make(...args)
        await dieHere('drawn')
        return made
      },
    },
    writtenFiles: {
      write: (...args) => writtenFiles.write(...args), print: (...args) => writtenFiles.print(...args),
      async picturesOf(...args) {
        const kept = await writtenFiles.picturesOf(...args)
        // the death of another run came between
        if (kept.length > 0) await dieHere('saved')
        return kept
      },
      async keepPictures(...args) {
        const kept = await writtenFiles.keepPictures(...args)
        await dieHere('saved')
        return kept
      },
    },
  }
}

if (import.meta.main) {
  await work(JSON.parse(process.argv[2]!) as RealWorkerSettings)
  process.exit(0)
}
