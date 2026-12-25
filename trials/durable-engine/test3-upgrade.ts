/** Test 3: 100 runs start on the old code, wait, and go on under the new code. `bun test3-upgrade.ts <engine> [runs]` */
import { driverOf, machine, prepareWorker, sleep, startWorker, type EngineName } from './common'
import { effectsPool, prepareEffects } from './effects'

const engine = (process.argv[2] ?? 'dbos') as EngineName
const RUNS = Number(process.argv[3] ?? 100)
await prepareEffects()
for (const code of ['v1', 'v2-naive', 'v2-patched']) prepareWorker(engine, code)
const OLD = 's1 s2 s3 s4 s5', NEW = 's1 s1b s2-renamed s3 s4 s5'
const stamp = Date.now()

async function way(name: string, program: string, v1: Record<string, string>, v2: Record<string, string>, repair?: Record<string, string>) {
  const driver = await driverOf(engine, v1.APP_VERSION === 'computed' ? {} : { version: v1.APP_VERSION! })
  const id = (n: number | string) => `t3-${engine}-${name.replace(/[^a-z0-9]+/gi, '_')}-${stamp}-${n}`
  const reached = async (step: string) => Number((await effectsPool.query(`select count(distinct run_id) n from effects where run_id like $1 and step=$2 and finished_at is not null`, [id('%'), step])).rows[0].n)
  const old = startWorker(engine, v1); await old.ready
  await Promise.all(Array.from({ length: RUNS }, (_, n) => driver.start(id(n), program, {})))
  while ((await reached('s2')) < RUNS) await sleep(50)
  await old.stop('SIGKILL')
  let worker = startWorker(engine, v2); await worker.ready
  await driver.start(id('new'), program === 'upgrade@1' ? 'upgrade@2' : program, {})
  await Promise.all([...Array.from({ length: RUNS }, (_, n) => id(n)), id('new')].map((r) => driver.signal(r, 'answer', 'a', 1)))
  const collect = async (limit: number) => {
    const tally: Record<string, number> = {}
    for (const r of await Promise.all(Array.from({ length: RUNS }, (_, n) => driver.result(id(n), limit).then((v) => v?.keys ? (v.keys.join(' ') === OLD ? 'finished with the old steps' : `finished with ${v.keys.join(' ')}`) : 'open', (e) => `failed: ${String(e.cause?.message ?? e.message ?? e).replace(/t3-\S+/g, 'RUN').slice(0, 170)}`)))) tally[r] = (tally[r] ?? 0) + 1
    return tally
  }
  const line: any = { test: 3, engine, way: name, runs: RUNS, after: await collect(name.startsWith('naive') || name.startsWith('computed') ? 6000 : 30_000) }
  line.statusOfOne = await driver.status(id(0))
  line.newRun = await driver.result(id('new'), 5000).then((v) => (v?.keys?.join(' ') === NEW ? 'the new steps' : v?.keys?.join(' ') ?? 'open'), (e) => String(e).slice(0, 100))
  if (repair) {
    await worker.stop('SIGKILL'); worker = startWorker(engine, repair); await worker.ready
    line.afterTheCodeWasRepaired = await collect(20_000)
  }
  console.log(JSON.stringify(line))
  await worker.stop('SIGKILL'); await driver.close()
}
console.log(JSON.stringify({ machine: machine() }))
const one = { APP_VERSION: 'v1' }
if (engine === 'dbos' && process.argv[4] !== 'skip-computed') {
  await way('computed version, no care', 'upgrade', { APP_VERSION: 'computed', CODE: 'v1' }, { APP_VERSION: 'computed', CODE: 'v2-naive' }, { APP_VERSION: 'computed', CODE: 'v1' })
}
await way('naive: one version, no care', 'upgrade', { ...one, CODE: 'v1' }, { ...one, CODE: 'v2-naive' }, { ...one, CODE: 'v2-patched' })
await way('the switch of the engine (patch)', 'upgrade', { ...one, CODE: 'v1' }, { ...one, CODE: 'v2-patched' })
await way('the version in the name of the program', 'upgrade@1', { ...one, CODE: 'v1' }, { ...one, CODE: 'v2-naive' })
await effectsPool.end(); process.exit(0)
