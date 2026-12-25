/** Test 1: SIGKILL at random moments while 20 runs are open. `bun test1-stop.ts <engine> [kills]` */
import { between, CASE_STEPS, driverOf, machine, prepareWorker, sleep, startWorker, type EngineName } from './common'
import { effectsPool, judge, prepareEffects } from './effects'

const engine = (process.argv[2] ?? 'dbos') as EngineName
const kills = Number(process.argv[3] ?? 200)
const OPEN = 20
await prepareEffects()
prepareWorker(engine)
const driver = await driverOf(engine)
const stamp = Date.now()
const ids: string[] = []
const over = new Map<string, any>()
let stopping = false

async function one(n: number): Promise<void> {
  const id = `t1-${engine}-${stamp}-${n}`
  ids.push(id)
  await driver.start(id, 'case', { ms: 40, deadlineMs: 1500 })
  // Two of three runs get an answer, twice with the same id; the third one runs into its deadline.
  if (n % 3 !== 0) { await sleep(between(0, 1500)); await driver.signal(id, 'answer', 'a1', n); await driver.signal(id, 'answer', 'a1', n) }
  over.set(id, await driver.result(id, 240_000))
}
let count = 0
const lanes = Array.from({ length: OPEN }, async () => { while (!stopping) await one(count++).catch((e) => console.error('run', String(e).slice(0, 300))) })

const begun = performance.now()
const readyTimes: number[] = []
let hitAStep = 0
for (let i = 0; i < kills; i++) {
  const worker = startWorker(engine)
  readyTimes.push(await worker.ready)
  await sleep(between(20, 900))
  await worker.stop('SIGKILL')
}
stopping = true
const last = startWorker(engine)
await last.ready
await Promise.all(lanes)
const verdict = await judge(new Map(ids.map((id) => [id, over.get(id) ?? null])), CASE_STEPS)
hitAStep = verdict.stoppedWhileRunning + verdict.resultLost
readyTimes.sort((a, b) => a - b)
console.log(JSON.stringify({ test: 1, engine, machine: machine(), kills, seconds: Math.round((performance.now() - begun) / 1000), medianStartMs: Math.round(readyTimes[Math.floor(readyTimes.length / 2)]!), answers: Object.fromEntries(['signal', 'deadline'].map((k) => [k, [...over.values()].filter((r) => r?.answer === k).length])), stepsHitByAStop: hitAStep, ...verdict }))
await last.stop(); await driver.close(); await effectsPool.end()
process.exit(0)
