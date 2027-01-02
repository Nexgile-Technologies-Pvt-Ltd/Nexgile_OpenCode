/** A page of a person in a workspace on a machine, as the web app opens it: through the platform and the connection of the machine to the runner itself. */
import { expect } from 'bun:test'
import { connectRpc, HandshakeRefused, type RpcConn } from '../../../../../cloud-runner/src/__tests__/helpers/rpc-client.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { CLOSE } from '../../gateway/index.ts'
import { until, type MachinesWorld } from './machines-world.ts'

/** A workspace is "running" once its runner registered, and its port opens a moment later. The web app tries again when nobody answers there yet, and so does this. */
async function connected(m: MachinesWorld, who: Person, workspaceId: string): Promise<RpcConn> {
  const address = `${m.network.url.replace(/^http/, 'ws')}/api/v1/orgs/${m.ctx.orgA.id}/workspaces/${workspaceId}/rpc`
  const ask = () => connectRpc(address, '', { headers: { cookie: who.cookie }, origin: m.network.url, timeoutMs: 60_000 })
  const notYet = (err: unknown) => {
    if (err instanceof HandshakeRefused && err.closeCode === CLOSE.runnerDisconnected) return null
    throw err
  }
  return until(() => ask().catch(notYet), 90_000, 'a page of the workspace', 250).catch((err: unknown) => {
    for (const { log } of m.copies) for (const line of log.entries()) if (String(line.event).startsWith('gateway_')) console.log(`[page] ${JSON.stringify(line)}`)
    throw err
  })
}

/** With a thread, whose terminal is open in `folder`. The world needs `hasPages`. */
export async function pageOf(m: MachinesWorld, who: Person, workspaceId: string, folder: string): Promise<{ page: RpcConn; session: string }> {
  const page = await connected(m, who, workspaceId)
  const [engine] = await page.invoke<Array<{ id: string }>>('workspaces:get')
  await page.invoke('window:switchWorkspace', engine!.id)
  const session = (await page.invoke<{ id: string }>('sessions:create', engine!.id, { workingDirectory: folder })).id
  expect((await page.invoke<{ running: boolean }>('terminal:open', session, { cwd: folder, cols: 200, rows: 50 })).running).toBe(true)
  return { page, session }
}
