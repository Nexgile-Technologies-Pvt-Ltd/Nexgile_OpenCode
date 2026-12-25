import { prepareEffects, judge, effectsPool } from './effects'
import { CASE_STEPS, driverOf, prepareWorker, startWorker, type EngineName } from './common'
await prepareEffects()
for (const engine of (process.argv[2] ?? 'dbos,temporal,temporal-node').split(',') as EngineName[]) {
  prepareWorker(engine)
  const d = await driverOf(engine)
  const w = startWorker(engine)
  console.log(engine, 'ready after', Math.round(await w.ready), 'ms')
  const id = `smoke-${engine}-${Date.now()}`
  await d.start(id, 'case', { ms: 20, deadlineMs: 2000 })
  await d.start(id + 'b', 'case', { ms: 20, deadlineMs: 20000 })
  for (let i = 0; i < 2; i++) await d.signal(id + 'b', 'answer', 'x1', { ok: true })
  const results = new Map([[id, await d.result(id, 15000)], [id + 'b', await d.result(id + 'b', 15000)]])
  console.log(engine, JSON.stringify([...results.values()].map((r: any) => r?.answer)), JSON.stringify(await judge(results as any, CASE_STEPS)), w.log().slice(-600))
  await w.stop(); await d.close()
}
await effectsPool.end()
