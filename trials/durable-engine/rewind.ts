/** What an operator can do with a run that failed in DBOS because of a mistake in the code: go back to the step that failed. */
import { driverOf, sleep, startWorker } from './common'
const driver = await driverOf('dbos', { version: 'v1' }) as any
const id = `rewind-${Date.now()}`
let w = startWorker('dbos', { CODE: 'v1', APP_VERSION: 'v1' }); await w.ready
await driver.start(id, 'upgrade', {}); await sleep(1000); await w.stop()
w = startWorker('dbos', { CODE: 'v2-naive', APP_VERSION: 'v1' }); await w.ready; await sleep(1500)
const broken = await driver.status(id)
await w.stop(); w = startWorker('dbos', { CODE: 'v2-patched', APP_VERSION: 'v1' }); await w.ready
// The two steps that were done stay done: the run goes back to the wait.
await driver.client.rewindWorkflow(id, { startStep: 2, queueName: 'runs' })
await driver.signal(id, 'answer', 'a', 1)
console.log(JSON.stringify({ corner: 'a failed run goes on after the code was repaired', engine: 'dbos', before: broken, after: await driver.result(id, 15_000).catch((e: any) => String(e)) }))
await w.stop(); process.exit(0)
