import { Client, Connection } from '@temporalio/client'
import type { Driver } from './contract'

export async function temporalDriver(taskQueue = 'trial'): Promise<Driver & { client: Client }> {
  const connection = await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? '127.0.0.1:7233' })
  const client = new Client({ connection })
  return {
    name: 'temporal', client,
    async start(runId, program, input) { await client.workflow.start(program, { workflowId: runId, taskQueue, args: [input], workflowIdReusePolicy: 'REJECT_DUPLICATE' }) },
    async signal(runId, name, signalId, value) { await client.workflow.getHandle(runId).signal('signal', name, signalId, value) },
    async status(runId) { try { return (await client.workflow.getHandle(runId).describe()).status.name } catch { return 'none' } },
    async result(runId, timeoutMs) {
      const handle = client.workflow.getHandle(runId)
      let timer: any
      const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), timeoutMs) })
      try { return await Promise.race([handle.result(), late]) } finally { clearTimeout(timer) }
    },
    async open() { return (await client.workflow.count(`ExecutionStatus='Running'`)).count },
    async close() { await connection.close() },
  }
}
