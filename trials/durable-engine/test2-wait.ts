/**
 * Test 2: 1,000 runs wait for an answer with a deadline in seven days. `bun test2-wait.ts <engine> [runs]`
 * A: memory, processor time and database size while they wait. B: stop hard, start again: how long until the worker is up.
 * C: half of them get the answer, and D: the deadline of the other half passes while everything is stopped.
 */
import { execFileSync } from 'node:child_process'
import pg from 'pg'
import { cpuSeconds, driverOf, machine, memoryOf, prepareWorker, sleep, startWorker, type EngineName } from './common'
import { effectsPool, PG, prepareEffects } from './effects'

const engine = (process.argv[2] ?? 'dbos') as EngineName
const RUNS = Number(process.argv[3] ?? 1000)
const WEEK = 7 * 24 * 3600 * 1000
await prepareEffects()
prepareWorker(engine)
const driver = await driverOf(engine)
const stamp = Date.now()
const id = (n: number) => `t2-${engine}-${stamp}-${n}`
const out: Record<string, unknown> = { test: 2, engine, machine: machine(), runs: RUNS }
const databases = engine === 'dbos' ? ['trial_dbos'] : ['temporal', 'temporal_visibility']
const admin = new pg.Client({ connectionString: `${PG}/postgres` }); await admin.connect()
const size = async () => Number((await admin.query(`select sum(pg_database_size(datname)) s from pg_database where datname = any($1)`, [databases])).rows[0].s)
const asked = async (step: string) => Number((await effectsPool.query(`select count(distinct run_id) n from effects where run_id like $1 and step=$2 and finished_at is not null`, [`t2-${engine}-${stamp}-%`, step])).rows[0].n)
const until = async (step: string, n: number, limitMs = 120_000) => { const t = performance.now(); while ((await asked(step)) < n) { if (performance.now() - t > limitMs) return null; await sleep(100) } return Math.round(performance.now() - t) }
const serverMemory = () => engine === 'dbos' ? 0 : memoryOf(Number(execFileSync('docker', ['inspect', '-f', '{{.State.Pid}}', 'temporal']).toString()))
const serverPid = () => Number(execFileSync('docker', ['inspect', '-f', '{{.State.Pid}}', 'temporal']).toString())

const idle = startWorker(engine); await idle.ready; await sleep(1500)
out.workerIdleMB = memoryOf(idle.child.pid!)
const sizeBefore = await size()
const D = Number(process.env.DEADLINE_IN_MS ?? 45_000)
const passesSoon = Date.now() + D
const t0 = performance.now()
for (let i = 0; i < RUNS; i += 50) await Promise.all(Array.from({ length: Math.min(50, RUNS - i) }, (_, k) => driver.start(id(i + k), 'wait', { until: Date.now() + WEEK })))
await until('1-ask', RUNS)
out.startedAllMs = Math.round(performance.now() - t0)
await sleep(2000)
const cpu0 = cpuSeconds(idle.child.pid!), server0 = engine === 'dbos' ? 0 : cpuSeconds(serverPid())
await sleep(10_000)
out.workerWaitingMB = memoryOf(idle.child.pid!)
out.workerProcessorPercentWhileWaiting = Math.round((cpuSeconds(idle.child.pid!) - cpu0) * 10)
out.serverMB = serverMemory()
if (engine !== 'dbos') out.serverProcessorPercentWhileWaiting = Math.round((cpuSeconds(serverPid()) - server0) * 10)
out.databaseGrowthKBperRun = Math.round(((await size()) - sizeBefore) / 1024 / RUNS * 10) / 10
await idle.stop('SIGKILL')

const half = Math.floor(RUNS / 2)
if (engine === 'dbos') {
  // The deadline is one number in the database, so a week can be made to pass.
  const sql = (driver as any).sql as pg.Pool
  const moved = await sql.query(`update dbos.operation_outputs set output = replace(output, substring(output from '[0-9]{13}'), $1) where function_name='DBOS.sleep' and workflow_uuid = any($2)`, [String(Date.now() - 1000), Array.from({ length: half }, (_, i) => id(i))])
  out.deadlinesMovedToThePast = moved.rowCount
}
const again = startWorker(engine)
out.restartReadyMs = Math.round(await again.ready)
if (engine === 'dbos') out.halfWentOnByTheDeadlineMs = await until('2-go-on', half)
await sleep(3000)
out.workerWaitingAfterRestartMB = memoryOf(again.child.pid!)
const first = engine === 'dbos' ? half : 0
const t1 = performance.now()
for (let i = first; i < RUNS; i += 50) await Promise.all(Array.from({ length: Math.min(50, RUNS - i) }, (_, k) => driver.signal(id(i + k), 'answer', 'a', 1)))
await until('2-go-on', RUNS)
out.answeredRuns = RUNS - first
out.allAnsweredWentOnMs = Math.round(performance.now() - t1)
await again.stop('SIGKILL')
const answers: Record<string, number> = {}
const check = startWorker(engine); await check.ready
for (let i = 0; i < RUNS; i += 50) for (const r of await Promise.all(Array.from({ length: Math.min(50, RUNS - i) }, (_, k) => driver.result(id(i + k), 30_000)))) answers[r?.answer ?? 'not finished'] = (answers[r?.answer ?? 'not finished'] ?? 0) + 1
out.answers = answers
await check.stop()
console.log(JSON.stringify(out))
await admin.end(); await driver.close(); await effectsPool.end(); process.exit(0)
