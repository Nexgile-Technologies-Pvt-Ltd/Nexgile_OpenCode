/** A worker as a process of its own, for the tests that stop one hard: `bun worker.ts <settings as JSON>`. */
import { SQL } from 'bun'
import { NotNow } from '../../contracts/index.ts'
import { FolderObjects } from '../../store/index.ts'
import { PostgresEngine } from '../index.ts'
import { EngineTables } from '../tables.ts'
import { readsProgram, STEP, trialProgram } from './trial.ts'

export interface WorkerSettings {
  url: string
  folder: string
  workerId: string
  version: '1' | '2'
  /** Runs to start, if they are not there. */
  start: { runIds: string[]; rounds: number; stepMs: number; program?: string } | null
  /** Answer the runs that wait. */
  answer: boolean
  /** How long a run waits for its answer: at least this long, and at most. Which time it is stays the same for one wait. */
  answerAfterMs: [number, number]
  /** When a run that only waits leaves the memory. */
  putAsideAfterMs: number
  deadAfterMs: number
  /** Write down how much memory this process has, again and again. */
  memory: boolean
}

const settings = JSON.parse(process.argv[2]!) as WorkerSettings
const sql = new SQL(settings.url, { max: 4 })
const engine = new PostgresEngine({
  databaseUrl: settings.url,
  objects: new FolderObjects(settings.folder),
  workerId: settings.workerId,
  codeVersion: settings.version,
  beatEveryMs: Math.floor(settings.deadAfterMs / 4),
  deadAfterMs: settings.deadAfterMs,
  lookEveryMs: Math.min(200, settings.putAsideAfterMs),
  putAsideAfterMs: settings.putAsideAfterMs,
  onNotice: (notice) => console.log(JSON.stringify(notice)),
})
/**
 * When the database said of a step that this worker may begin it. The work follows at once, unless the process stands still in this very
 * moment. No question before the work can exclude that (#1534), so the tests have to know it from a worker that begins what it may not.
 */
const allowedAt = new Map<string, number>()
const { beginStep } = EngineTables.prototype
EngineTables.prototype.beginStep = async function (runId, step, ...rest) {
  const attempt = await beginStep.call(this, runId, step, ...rest)
  allowedAt.set(`${runId} ${step}`, performance.now())
  return attempt
}
const began = async (runId: string, step: string, attempt: number) => {
  const stoodStill = performance.now() - allowedAt.get(`${runId} ${step}`)! >= settings.deadAfterMs / 2
  await sql`insert into trial_steps (run_id, step, attempt, worker, began_at, stood_still) values (${runId}, ${step}, ${attempt}, ${settings.workerId}, ${new Date()}, ${stoodStill})`
}
engine.register('trial@1', trialProgram(began))
// What its one step needs is away, for longer than any test
engine.register('away@1', (ctx) =>
  ctx.step('need', async () => {
    console.log(JSON.stringify({ asked: ctx.runId }))
    throw new NotNow('the store is away')
  }, { ...STEP, retryOn: 'any_error' }),
)
engine.register('reads@1', readsProgram(settings.version === '2' ? settings.workerId : null))
if (settings.version === '2') {
  engine.register('trial@2', trialProgram(began, true))
  // It fails until somebody has mended what it needs
  engine.register('mended@2', (ctx) =>
    ctx.step('entry', async () => {
      if ((await sql`select 1 from trial_steps where run_id = ${ctx.runId} and step = 'mended'`).length === 0) throw new Error('It is broken.')
      return 'mended'
    }, STEP),
  )
}
await engine.open()
console.log('open')

if (settings.start) {
  const { runIds, rounds, stepMs, program = `trial@${settings.version}` } = settings.start
  await Promise.all(runIds.map((runId) => engine.start({ runId, program, input: { rounds, stepMs } })))
}
;(process as NodeJS.EventEmitter).on('SIGTERM', () => {
  void engine.close({ graceMs: 5000 }).then(async () => {
    if (settings.memory || settings.answer) process.exit(0)
    // it ends by itself, as the real one: what the engine leaves behind would keep it alive
    await sql.close()
  })
})

if (settings.memory) setInterval(() => console.log(JSON.stringify({ rssMb: Math.round(process.memoryUsage().rss / 1e6) })), 200)

const [least, most] = settings.answerAfterMs.map((ms) => ms / 1000) as [number, number]
while (settings.answer) {
  const waiting = (await sql`
    select run_id, wait_key from agent_engine.waits where outcome is null and signal_name = 'go'
       and opened_at <= now() - make_interval(secs => ${least} + ${most - least} * (hashtext(run_id || wait_key) & 1023) / 1023.0)`.catch(() => [])) as Array<{ run_id: string; wait_key: string }>
  await Promise.all(waiting.map((w) => engine.signal({ runId: w.run_id, name: 'go', signalId: w.wait_key, value: 1 }).catch(() => {})))
  await Bun.sleep(20)
}
