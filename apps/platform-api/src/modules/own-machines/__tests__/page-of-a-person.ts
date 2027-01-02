/** A page of a person in a workspace on a machine, as the web app opens it: through the platform and the connection of the machine to the runner itself. */
import { expect } from 'bun:test'
import { connectRpc, type RpcConn } from '../../../../../cloud-runner/src/__tests__/helpers/rpc-client.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { MachinesWorld } from './machines-world.ts'

/** With a thread, whose terminal is open in `folder`. The world needs `hasPages`. */
export async function pageOf(m: MachinesWorld, who: Person, workspaceId: string, folder: string): Promise<{ page: RpcConn; session: string }> {
  const address = `${m.network.url.replace(/^http/, 'ws')}/api/v1/orgs/${m.ctx.orgA.id}/workspaces/${workspaceId}/rpc`
  const page = await connectRpc(address, '', { headers: { cookie: who.cookie }, origin: m.network.url, timeoutMs: 60_000 })
  const [engine] = await page.invoke<Array<{ id: string }>>('workspaces:get')
  await page.invoke('window:switchWorkspace', engine!.id)
  const session = (await page.invoke<{ id: string }>('sessions:create', engine!.id, { workingDirectory: folder })).id
  expect((await page.invoke<{ running: boolean }>('terminal:open', session, { cwd: folder, cols: 200, rows: 50 })).running).toBe(true)
  return { page, session }
}
