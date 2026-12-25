/** Test 2, second part: the deadline of 1,000 runs passes while the worker (and, for Temporal, the server) is stopped. */
import { execFileSync } from 'node:child_process'
import { driverOf, machine, prepareWorker, sleep, startWorker, type EngineName } from './common'
import { effectsPool, prepareEffects } from './effects'

const engine = (process.argv[2] ?? 'dbos') as EngineName
const RUNS = Number(process.argv[3] ?? 1000)
await prepareEffects(); prepareWorker(engine)
let driver = await driverOf(engine)
const stamp = Date.now()
const id = (n: number) => `t2b-${engine}-${stamp}-${n}`
const count = async (step: string) => Number((await effectsPool.query(`select count(distinct run_id) n from effects where run_id like $1 and step=$2 and finished_at is not null`, [`t2b-${engine}-${stamp}-%`, step])).rows[0].n)
const worker = startWorker(engine); await worker.ready
const until = Date.now() + 25_000
for (let i = 0; i < RUNS; i += 50) await Promise.all(Array.from({ length: 50 }, (_, k) => driver.start(id(i + k), 'wait', { until })))
while ((await count('1-ask')) < RUNS) await sleep(100)
await sleep(1000)
const early = await count('2-go-on')
const waitedLeftMs = until - Date.now()
await worker.stop('SIGKILL'); await driver.close()
if (engine !== 'dbos') execFileSync('docker', ['kill', 'temporal'])
await sleep(Math.max(0, until - Date.now()) + 1000)
const t = performance.now()
if (engine !== 'dbos') execFileSync('docker', ['start', 'temporal'])
let again = startWorker(engine)
while (true) { try { await again.ready; break } catch { await sleep(500); again = startWorker(engine) } }
const readyMs = Math.round(performance.now() - t)
let last = 0
while ((last = await count('2-go-on')) < RUNS && performance.now() - t < 120_000) await sleep(100)
console.log(JSON.stringify({ test: '2b', engine, machine: machine(), runs: RUNS, wentOnBeforeTheStop: early, stoppedMsBeforeTheDeadline: waitedLeftMs, upAgainMs: readyMs, wentOn: last, allWentOnMs: Math.round(performance.now() - t) }))
await again.stop(); await effectsPool.end(); process.exit(0)
