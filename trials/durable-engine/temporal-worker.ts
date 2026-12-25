/** One Temporal worker process. */
import { heartbeat, Context } from '@temporalio/activity'
import { NativeConnection, Worker, bundleWorkflowCode, Runtime, DefaultLogger } from '@temporalio/worker'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { shiftClock } from './clock'
import { effectsPool, stepFunctions } from './effects'

const code = process.env.CODE ?? 'v1'
const file = `/tmp/trial-bundle-${code}.js`
Runtime.install({ logger: new DefaultLogger((process.env.TEMPORAL_LOG as any) ?? 'ERROR') })
if (process.env.BUNDLE === '1' || !existsSync(file)) {
  const { code: text } = await bundleWorkflowCode({
    workflowsPath: fileURLToPath(new URL('./temporal-workflows.ts', import.meta.url)),
    webpackConfigHook: (c) => { const webpack = require('webpack'); c.plugins = [...(c.plugins ?? []), new webpack.DefinePlugin({ TRIAL_CODE: JSON.stringify(code) })]; return c },
  })
  writeFileSync(file, text)
}
if (process.env.BUNDLE === '1') process.exit(0)
shiftClock()

const connection = await NativeConnection.connect({ address: process.env.TEMPORAL_ADDRESS ?? '127.0.0.1:7233' })
const worker = await Worker.create({
  connection, taskQueue: process.env.TASK_QUEUE ?? 'trial', identity: process.env.WORKER_ID ?? 'w1',
  workflowBundle: { code: readFileSync(file, 'utf8') },
  ...(process.env.CACHED ? { maxCachedWorkflows: Number(process.env.CACHED) } : {}),
  activities: {
    async runStep(call: { runId: string; key: string; name: string; input: any }) {
      const beat = setInterval(() => heartbeat(), 1000)
      try { return await stepFunctions[call.name]!({ ...call, signal: Context.current().cancellationSignal }) } finally { clearInterval(beat) }
    },
  },
})
console.log(`ready ${process.env.WORKER_ID ?? 'w1'} ${code}`)
await worker.run()
await connection.close(); await effectsPool.end()
